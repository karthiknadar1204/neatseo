import { executionModels, supplierLabels } from "@repo/contracts";
import { eq, inArray, isNull, like, or, and, sql } from "drizzle-orm";
import type { ContentObservations } from "./content-observations";
import { readGoogleLinks } from "./google-service";
import { alertEvents, deliveries } from "./notification-schema";
import { searchDaily } from "./google-schema";
import {
  searchComparisons,
  searchDecline,
  settledThrough,
} from "./content-health";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { day, pageKey } from "./search-history";
import type { Tx } from "./tenant";

export const seoAlert = or(
  like(alertEvents.kind, "content-%"),
  eq(alertEvents.kind, "publication"),
  inArray(alertEvents.key, [
    "grant:search",
    "grant:analytics",
    "failure:search",
    "failure:analytics",
  ]),
);

export const seoDelivery = and(
  isNull(deliveries.reportId),
  or(
    eq(deliveries.key, "first-publication"),
    like(deliveries.key, "editorial:%"),
    like(deliveries.key, "content:%"),
    like(deliveries.key, "immediate:content:%"),
    like(deliveries.key, "daily:content:%"),
    like(deliveries.key, "weekly:content:%"),
    like(deliveries.key, "google:%"),
  ),
);

export async function googleAlerts(tx: Tx, scope: ProviderScope) {
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  return links.flatMap(({ error, property }) => {
    if (!error) return [];
    const name =
      property.service === "search" ? "Search Console" : "Google Analytics";
    const access = error === "reconnect" || error === "forbidden";
    const kind = access ? "grant" : "failure";
    return [
      {
        kind,
        key: kind + ":" + property.service,
        title: name + (access ? " access lost" : " sync failed"),
        detail: access
          ? "Reconnect the Google account with read access to this property."
          : "Check the latest import and retry the sync.",
      },
    ];
  });
}

export async function disconnectedProviders(tx: Tx, scope: ProviderScope) {
  const rows = await tx
    .select({
      supplier: connections.supplier,
      status: connections.status,
      updatedAt: connections.updatedAt,
      granted: sql<boolean>`neatseo.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
    })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        inArray(connections.status, ["verified", "revoked"]),
      ),
    );
  const missing = new Map<typeof connections.$inferSelect.supplier, Date>();
  for (const row of rows) {
    const { supplier, updatedAt } = row;
    if (
      supplier !== "dataforseo" &&
      !executionModels.some((m) => m.supplier === supplier)
    )
      continue;
    const previous = missing.get(supplier);
    if (!previous || updatedAt > previous) missing.set(supplier, updatedAt);
  }
  for (const row of rows)
    if (row.status === "verified" && row.granted) missing.delete(row.supplier);
  return [...missing].map(([supplier, at]) => ({
    supplier,
    at,
    label: supplierLabels[supplier],
  }));
}

export async function providerAlerts(tx: Tx, scope: ProviderScope) {
  const missing = await disconnectedProviders(tx, scope);
  return missing.map(({ supplier, label }) => ({
    kind: "content-provider",
    key: "content:provider:" + supplier,
    title: label + " disconnected",
    detail:
      "Add and verify a replacement key in Connections to restore provider access.",
  }));
}

type Milestone = { date: string; clicks: number; impressions: number };
const searchMilestones = {
  clicks: [100000, 10000, 1000, 100, 10, 1],
  impressions: [1000000, 100000, 10000, 1000],
};

const watchPrefix = "content:search:watch:";

export function matchesThreshold(
  event: Pick<typeof alertEvents.$inferSelect, "key" | "kind" | "drop">,
  threshold: number | undefined,
) {
  if (event.kind !== "content-search") return true;
  if (threshold === undefined) return !event.key.startsWith(watchPrefix);
  return (
    event.key.startsWith(watchPrefix) &&
    event.drop !== null &&
    event.drop >= threshold
  );
}

function declineAlert(
  key: string,
  decline: { days: number; actual: number; expected: number },
) {
  const drop = Math.floor(100 - (100 * decline.actual) / decline.expected);
  return {
    kind: "content-search",
    key,
    drop,
    title: "Search impressions down " + drop + "%",
    detail: `Search Console recorded ${decline.actual} impressions in the last ${decline.days} settled days, against ${Math.round(decline.expected)} expected. Review the affected queries and pages in Analytics.`,
  };
}

export function thresholdAlerts(
  { link, history }: ContentObservations,
  now: Date,
  thresholds: number[],
) {
  if (!link || link.limited || link.error || !thresholds.length) return [];
  const [largest] = searchComparisons(history, now)
    .map((window) => declineAlert(watchPrefix + link.id, window))
    .sort((a, b) => b.drop - a.drop);
  return largest && thresholds.some((value) => largest.drop >= value)
    ? [largest]
    : [];
}

export async function searchAlerts(
  tx: Tx,
  scope: ProviderScope,
  observations: ContentObservations,
  publications: {
    page: string | null;
    verifiedAt: string | null;
    live: string | null;
    publication: string | null;
  }[],
  previous: { key: string; createdAt: Date }[],
  now: Date,
) {
  const { link, history } = observations;
  if (!link || link.limited || link.error) return [];
  const decline = searchDecline(history, now);
  if (decline)
    return [declineAlert("content:search:decline:" + link.id, decline)];

  const prefix = "content:search:milestone:";
  const recent = previous.filter((e) => e.key.startsWith(prefix));
  if (recent.some((e) => +now - +e.createdAt < 7 * day)) return [];
  const articles = new Map<string, string>();
  for (const run of publications) {
    if (
      run.live !== "live" ||
      run.publication !== "merged" ||
      !run.page ||
      !run.verifiedAt
    )
      continue;
    const path = pageKey(run.page);
    const from = run.verifiedAt.slice(0, 10);
    if (!path) continue;
    const start = articles.get(path);
    if (!start || from < start) articles.set(path, from);
  }
  if (!articles.size) return [];
  const settled = settledThrough(now);
  const { rows } = await tx.execute<Milestone>(sql`
    select date::text, sum(sum(clicks)) over(order by date)::float8 as clicks,
      sum(sum(impressions)) over(order by date)::float8 as impressions
    from ${searchDaily}
    join jsonb_each_text(${JSON.stringify(Object.fromEntries(articles))}::jsonb) a(path, first_day)
      on lower(rtrim(regexp_replace(regexp_replace(search_daily.key,'[?#].*$',''),'^https?://(www[.])?','','i'),'/'))=rtrim(a.path,'/')
      and date>=a.first_day::date
    where ${matches(scope, searchDaily)} and link_id=${link.id}
      and report='pages' and published and not provisional and date<=${settled}
    group by date order by date
  `);
  for (const metric of ["clicks", "impressions"] as const) {
    const threshold = searchMilestones[metric].find(
      (n) => (rows.at(-1)?.[metric] ?? 0) >= n,
    );
    if (!threshold) continue;
    const key = prefix + metric + ":" + threshold;
    const reached = rows.find((r) => r[metric] >= threshold);
    if (
      !reached ||
      +now - Date.parse(reached.date) > 14 * day ||
      recent.some(
        (e) =>
          e.key === key ||
          e.createdAt.toISOString().slice(0, 10) >= reached.date,
      )
    )
      continue;
    const title =
      threshold === 1
        ? "First Google click on a published article"
        : "Published articles reached " +
          threshold.toLocaleString("en-US") +
          " " +
          metric +
          " on Google";
    return [
      {
        kind: "content-milestone",
        key,
        title,
        detail: `Search Console recorded ${reached.clicks} clicks and ${reached.impressions} impressions on your verified articles through ${reached.date}. See the individual pages in Analytics.`,
      },
    ];
  }
  return [];
}
