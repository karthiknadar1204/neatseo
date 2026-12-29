import {
  googleMatch,
  keywordMarketCode,
  searchCitations,
  setupProperty,
  type GoogleLink,
  type GoogleSearchEvidence,
  type SearchEvidenceFilters,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { readGoogleLinks } from "./google-service";
import { analyticsDaily, searchDaily } from "./google-schema";
import { keywordMarkets, keywordTasks } from "./keyword-schema";
import { trackedRanks } from "./keyword-rules";
import { matches, type ProviderScope } from "./provider-targets";
import { siteProfiles } from "./site-schema";
import { projects } from "./workspace-schema";
import { required, type Tx } from "./tenant";

export type ReferralSource = (
  host: string,
  tag: string | undefined,
) => string | null;
type Summary = GoogleSearchEvidence["overviews"];
type Traffic = NonNullable<GoogleSearchEvidence["analytics"]>;

async function sampledOverviews(
  tx: Tx,
  scope: ProviderScope,
  domain: string,
  timeZone: string,
  { from, to, market }: SearchEvidenceFilters,
): Promise<Summary> {
  const countryCode = market && keywordMarketCode(market);
  const markets = await tx
    .select({
      country: keywordMarkets.country,
      language: keywordMarkets.language,
      tracked: keywordMarkets.tracked,
    })
    .from(keywordMarkets)
    .where(
      and(
        matches(scope, keywordMarkets),
        market
          ? sql`${keywordMarkets.country}=${countryCode ?? market}`
          : undefined,
      ),
    );
  const tracked = markets.reduce((sum, m) => sum + m.tracked.length, 0);
  const result: Summary = {
    tracked,
    shown: 0,
    cited: 0,
    absent: 0,
    failed: 0,
    unknown: 0,
    failedAttempts: 0,
    appearanceRate: null,
    citationRate: null,
    latest: [],
  };
  if (!tracked || !domain) return result;
  const tasks = await tx
    .select()
    .from(keywordTasks)
    .where(
      and(
        matches(scope, keywordTasks),
        sql`input->>'operation'='rank' and input->>'domain'=${domain} and input->>'sweep'='true'
      and coalesce(settled_at,created_at) >= ${from}::date::timestamp at time zone ${timeZone}
      and coalesce(settled_at,created_at) < (${to}::date+1)::timestamp at time zone ${timeZone}`,
        market ? sql`input->>'country'=${countryCode}` : undefined,
      ),
    );
  const now = new Date();
  for (const { country, language, tracked } of markets) {
    const keywords = new Set(tracked.map((t) => t.keyword));
    const observations = tasks.filter(
      (t) =>
        t.input.country === country &&
        t.input.language === language &&
        keywords.has(t.input.keywords[0]!),
    );
    const latest = new Map<string, { at: string; failed: boolean }>();
    for (const t of observations) {
      const keyword = t.input.keywords[0]!;
      const at = (t.settledAt ?? t.createdAt).toISOString();
      const failed = t.status === "failed" || t.status === "expired";
      if (failed) result.failedAttempts++;
      if (at > (latest.get(keyword)?.at ?? ""))
        latest.set(keyword, { at, failed });
    }
    for (const term of trackedRanks(tracked, observations, [], now)) {
      const { keyword } = term;
      const last = term.history.filter((h) => h.aiOverview != null).at(-1);
      const attempt = latest.get(keyword);
      if (!last) {
        const outcome = attempt?.failed ? "failed" : "unknown";
        result[outcome]++;
        if (attempt)
          result.latest.push({
            country,
            language,
            keyword,
            checkedAt: attempt.at,
            outcome,
          });
        continue;
      }
      const { shown, cited } = searchCitations(domain, [term]);
      result.shown += shown;
      result.cited += cited;
      if (!shown) result.absent++;
      result.latest.push({
        country,
        language,
        keyword,
        checkedAt: last.checkedAt,
        outcome: cited ? "cited" : shown ? "missed" : "absent",
      });
    }
  }
  const checked = result.shown + result.absent;
  result.citationRate = result.shown ? result.cited / result.shown : null;
  result.appearanceRate = checked ? result.shown / checked : null;
  result.latest.sort(
    (a, b) =>
      b.checkedAt.localeCompare(a.checkedAt) ||
      a.keyword.localeCompare(b.keyword),
  );
  return result;
}

async function searchCounts(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink,
  { from, to }: SearchEvidenceFilters,
): Promise<GoogleSearchEvidence["search"]> {
  const {
    rows: [counts],
  } = await tx.execute<
    Pick<
      NonNullable<GoogleSearchEvidence["search"]>,
      "clicks" | "impressions" | "ctr" | "days" | "preliminary" | "through"
    >
  >(sql`
    select sum(clicks)::float8 as clicks,sum(impressions)::float8 as impressions,
      sum(clicks)::float8 / nullif(sum(impressions),0) as ctr,
      count(distinct date)::int as days,max(date)::text as through,
      coalesce(bool_or(provisional),false) as preliminary
    from ${searchDaily} where ${matches(scope, searchDaily)} and link_id=${link.id}
      and published and report='generativeAi' and date between ${from} and ${to}`);
  return {
    scope: "generativeAi",
    syncFailed: link.status === "failed",
    ...required(counts),
  };
}

async function referrals(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink,
  { from, to }: SearchEvidenceFilters,
  identify: ReferralSource,
): Promise<Traffic> {
  const { rows } = await tx.execute<
    Traffic["pages"][number] & { days: number; through: string | null }
  >(sql`
    with traffic as (
      select date,regexp_replace(key,'[?#].*$','') as page,lower(trim(source)) as source,sessions,key_events
      from ${analyticsDaily} where ${matches(scope, analyticsDaily)} and link_id=${link.id}
        and report='sessions' and published and date between ${from} and ${to}
    )
    select source,page,sum(sessions)::float8 as sessions,sum(key_events)::float8 as "keyEvents",
      count(distinct date)::int as days,max(date)::text as through
    from traffic group by grouping sets ((source,page),())`);
  const period = rows.find((r) => r.source === null);
  const totals: Traffic = {
    days: period?.days ?? 0,
    through: period?.through ?? null,
    sessions: 0,
    keyEvents: 0,
    pages: [],
    limited: link.limited,
    syncFailed: link.status === "failed",
  };
  const pages = new Map<string, Traffic["pages"][number]>();
  for (const row of rows) {
    if (!row.source) continue;
    const url = URL.parse(
      row.source.includes("://") ? row.source : "https://" + row.source,
    );
    const host =
      url &&
      !url.username &&
      !url.password &&
      ["https:", "http:"].includes(url.protocol)
        ? url.hostname
        : "";
    const source = identify(host, row.source);
    if (!source) continue;
    totals.sessions += row.sessions;
    totals.keyEvents += row.keyEvents;
    const page =
      row.page.startsWith("/") && !row.page.startsWith("//")
        ? row.page
        : "Unreported page";
    const key = JSON.stringify([source, page]);
    const entry = pages.get(key) ?? { source, page, sessions: 0, keyEvents: 0 };
    entry.sessions += row.sessions;
    entry.keyEvents += row.keyEvents;
    pages.set(key, entry);
  }
  totals.pages = [...pages.values()]
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        b.keyEvents - a.keyEvents ||
        a.page.localeCompare(b.page),
    )
    .slice(0, 5);
  return totals;
}

export async function readSearchEvidence(
  tx: Tx,
  scope: ProviderScope,
  filters: SearchEvidenceFilters,
  identify: ReferralSource,
): Promise<GoogleSearchEvidence> {
  const [project] = await tx
    .select({ url: siteProfiles.url, timeZone: siteProfiles.timeZone })
    .from(projects)
    .leftJoin(siteProfiles, matches(scope, siteProfiles))
    .where(
      and(
        eq(projects.workspaceId, scope.workspaceId),
        eq(projects.id, scope.projectId),
      ),
    );
  const { url, timeZone } = required(project);
  const domain = url ? new URL(url).hostname.replace(/^www\./, "") : "";
  const links = url
    ? await readGoogleLinks(tx, scope.workspaceId, scope.projectId)
    : [];
  const search = links.find(
    (l) =>
      l.property.service === "search" && url && setupProperty(url, l.property),
  );
  const analytics = links.find(
    (l) => l.property.service === "analytics" && googleMatch(url, l.property),
  );
  return {
    overviews: await sampledOverviews(
      tx,
      scope,
      domain,
      timeZone || "UTC",
      filters,
    ),
    search: search ? await searchCounts(tx, scope, search, filters) : null,
    analytics: analytics
      ? await referrals(tx, scope, analytics, filters, identify)
      : null,
  };
}
