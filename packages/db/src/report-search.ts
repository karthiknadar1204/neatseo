import {
  searchCitations,
  setupProperty,
  type ContentReport,
} from "@repo/contracts";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { ContentObservations } from "./content-observations";
import { readGoogleLinks } from "./google-service";
import { searchDaily } from "./google-schema";
import { trackedRanks, measurements } from "./keyword-rules";
import { keywordMarkets, keywordTasks } from "./keyword-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { day, earlier, pageKey } from "./search-history";
import type { Tx } from "./tenant";

type Traffic = { clicks: number; impressions: number };
type Rank = ContentReport["rankings"][number];

export async function reportRankings(
  tx: Tx,
  scope: ProviderScope,
  hostname: string,
  now: Date,
): Promise<Rank[]> {
  const markets = await tx
    .select({
      country: keywordMarkets.country,
      language: keywordMarkets.language,
      tracked: keywordMarkets.tracked,
    })
    .from(keywordMarkets)
    .where(matches(scope, keywordMarkets));
  if (!markets.some((m) => m.tracked.length)) return [];
  const tasks = await tx
    .select()
    .from(keywordTasks)
    .where(
      and(
        matches(scope, keywordTasks),
        eq(keywordTasks.status, "complete"),
        gte(keywordTasks.settledAt, new Date(+now - 30 * day)),
        lte(keywordTasks.settledAt, now),
        sql`input->>'domain'=${hostname.replace(/^www\./, "")}`,
      ),
    )
    .orderBy(desc(keywordTasks.settledAt), desc(keywordTasks.id));
  const ranks: Rank[] = [];
  for (const { country, language, tracked } of markets) {
    const selected = tasks.filter(
      (t) => t.input.country === country && t.input.language === language,
    );
    const metrics = new Map(measurements(selected).map((m) => [m.keyword, m]));
    for (const term of trackedRanks(tracked, selected, [], now)) {
      const { keyword, checkedAt, position, url } = term;
      const history = term.history.map(({ checkedAt, position, url }) => ({
        checkedAt,
        position,
        url,
      }));
      const previous = history[0]?.position ?? null;
      const movement =
        history.length < 2
          ? "unknown"
          : previous === position
            ? "steady"
            : previous === null
              ? "entered"
              : position === null
                ? "left"
                : previous > position
                  ? "up"
                  : "down";
      const metric = metrics.get(keyword);
      const summary = searchCitations(hostname, [term]);
      ranks.push({
        aiOverview: !summary.checked
          ? null
          : !summary.shown
            ? "absent"
            : summary.cited
              ? "cited"
              : "missed",
        country,
        language,
        keyword,
        checkedAt,
        position,
        previous,
        url,
        movement,
        history,
        volume: metric?.volume ?? term.reported?.volume ?? null,
        difficulty: metric?.difficulty ?? term.reported?.kd ?? null,
      });
    }
  }
  return ranks.sort(
    (a, b) =>
      (a.position ?? Infinity) - (b.position ?? Infinity) ||
      (b.volume ?? -1) - (a.volume ?? -1) ||
      a.keyword.localeCompare(b.keyword),
  );
}

function totals(traffic: Traffic[]) {
  return traffic.reduce(
    (sum, d) => ({
      clicks: sum.clicks + d.clicks,
      impressions: sum.impressions + d.impressions,
    }),
    { clicks: 0, impressions: 0 },
  );
}

type SearchWindow = {
  search: ContentReport["search"];
  pages: Map<string, Traffic>;
};

export async function savedReportSearch(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  now: Date,
): Promise<SearchWindow> {
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  const archived = links.find(
    (l) =>
      l.error === "reconnect" &&
      l.property.service === "search" &&
      setupProperty(site, l.property),
  );
  if (!archived) return { search: null, pages: new Map() };
  const { rows } = await tx.execute<{ through: string | null }>(sql`
  select max(date)::text as through from ${searchDaily} where ${matches(scope, searchDaily)}
  and link_id=${archived.id} and published and not provisional and report='totals' and date<=${now.toISOString().slice(0, 10)}`);
  const through = rows[0]?.through;
  return through
    ? searchWindow(tx, scope, archived.id, through)
    : { search: null, pages: new Map() };
}

export async function reportSearch(
  tx: Tx,
  scope: ProviderScope,
  observations: ContentObservations,
): Promise<SearchWindow> {
  const through = observations.history.at(-1)?.date;
  return observations.link && through
    ? searchWindow(tx, scope, observations.link.id, through)
    : { search: null, pages: new Map() };
}

async function searchWindow(
  tx: Tx,
  scope: ProviderScope,
  linkId: string,
  through: string,
): Promise<SearchWindow> {
  const pages = new Map<string, Traffic>();
  const from = earlier(through, 27);
  const where = sql`${matches(scope, searchDaily)} and link_id=${linkId} and published and not provisional`;
  const { rows: daily } = await tx.execute<Traffic & { date: string }>(sql`
 select date::text as date,sum(clicks)::float8 as clicks,sum(impressions)::float8 as impressions
 from ${searchDaily} where ${where} and report='totals' and date between ${earlier(through, 89)} and ${through} group by date order by date`);
  const days = daily.filter((d) => d.date >= from);
  const prior = daily.filter(
    (d) => d.date >= earlier(from, 28) && d.date < from,
  );
  const current = totals(days),
    previous = totals(prior);
  const trend = (field: keyof Traffic) =>
    previous[field]
      ? Math.round((current[field] / previous[field] - 1) * 1000) / 10
      : null;
  const { rows: queries } = await tx.execute<
    Traffic & {
      query: string;
      position: number | null;
      positionImpressions: number;
    }
  >(sql`
 select lower(trim(key)) as query,sum(clicks)::float8 as clicks,sum(impressions)::float8 as impressions,
 coalesce(sum(impressions) filter(where position is not null),0)::float8 as "positionImpressions",
 (sum(position*impressions)/nullif(sum(impressions) filter(where position is not null),0))::float8 as position
 from ${searchDaily} where ${where} and report='queries' and date between ${from} and ${through} and trim(key)<>''
 group by 1 order by clicks desc,impressions desc,query limit 100`);
  const { rows } = await tx.execute<Traffic & { key: string }>(sql`
 select key,sum(clicks)::float8 as clicks,sum(impressions)::float8 as impressions
 from ${searchDaily} where ${where} and report='pages' and date between ${from} and ${through} group by key`);
  for (const row of rows) {
    const key = pageKey(row.key);
    if (!key) continue;
    const previous = pages.get(key);
    pages.set(key, {
      clicks: row.clicks + (previous?.clicks ?? 0),
      impressions: row.impressions + (previous?.impressions ?? 0),
    });
  }
  return {
    pages,
    search: {
      from,
      through,
      daily,
      queries: queries.map(({ positionImpressions, ...row }) =>
        positionImpressions === row.impressions
          ? row
          : { ...row, positionImpressions },
      ),
      ...current,
      days: days.length,
      trend:
        days.length === 28 && prior.length === 28
          ? { clicks: trend("clicks"), impressions: trend("impressions") }
          : null,
    },
  };
}
