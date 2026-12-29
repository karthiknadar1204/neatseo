import type { ArticleWindow, GoogleLink, SearchDay } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import { normalizeKeyword } from "./research-choices-math";
import { day, earlier, metrics, pageKey } from "./search-history";
import type { Tx } from "./tenant";

type Period = Pick<ArticleWindow, "from" | "to" | "days">;
const length = 28;

export function windows(
  timeZone: string,
  publishedAt: string,
  now: Date,
  lastReport: string | null,
) {
  const dates = new Intl.DateTimeFormat("sv-SE", { timeZone });
  const published = dates.format(Date.parse(publishedAt));
  const first = earlier(published, -1);
  const today = dates.format(now);
  const yesterday = earlier(today, 1);
  const end =
    lastReport &&
    lastReport >= earlier(first, 1 - length) &&
    lastReport < yesterday
      ? lastReport
      : yesterday;
  const from = earlier(end, length - 1);
  const days = Math.max(
    0,
    Math.min(length, (Date.parse(end) - Date.parse(published)) / day),
  );
  return {
    published,
    yesterday,
    before: {
      from: earlier(published, length),
      to: earlier(published, 1),
      days: length,
      complete: true,
    },
    after: {
      from: from > first ? from : first,
      to: end < first ? first : end,
      days,
      complete: days === length,
    },
  };
}

export async function searchTraffic(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink | undefined,
  period: Period,
  url: string,
  exists: boolean,
  keyword: string,
): Promise<ArticleWindow["search"]> {
  const empty = {
    days: 0,
    daily: [],
    clicks: null,
    impressions: null,
    position: null,
    siteClicks: null,
    siteImpressions: null,
    queries: [],
  };
  if (!link || !period.days) return empty;
  const { rows } = await tx.execute<
    SearchDay & { report: string; query: string }
  >(sql`
    with samples as (
      select report,date,clicks,impressions,position,
        case when report='pairs' then regexp_replace(lower(btrim(key)),'[[:space:]]+',' ','g') else '' end as query,
        regexp_replace(regexp_replace(lower(case when report='pairs' then source else key end),
          '^https?://(www[.])?', ''), '/*([?#].*)?$', '') as page
      from search_daily where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
        and link_id=${link.id} and published and not provisional
        and date between ${period.from} and ${period.to}
        and report in ('pages','totals','pairs')
    ), grouped as (
      select report,case when report='pairs' then null else date end as day,query,
        sum(clicks)::float8 as clicks,sum(impressions)::float8 as impressions,
        coalesce(sum(impressions) filter(where position is not null),0)::float8 as "positionImpressions",
        sum(position*impressions)/nullif(sum(impressions) filter(where position is not null),0) as position
      from samples where report='totals' or (${exists} and page=${pageKey(url)?.replace(/\/$/, "")})
      group by report,day,query
    ), ranked as (
      select *,row_number() over(partition by report order by clicks desc,impressions desc,query) as rank
      from grouped
    )
    select report,day::text as date,query,clicks,impressions,position,"positionImpressions"
    from ranked where report<>'pairs' or rank<=25 or query=${normalizeKeyword(keyword)} order by day,rank`);
  const totals = rows.filter((row) => row.report === "totals");
  const daily = rows
    .filter((row) => row.report === "pages")
    .map(({ date, clicks, impressions, position, positionImpressions }) => ({
      date,
      positionImpressions,
      clicks,
      impressions,
      position,
    }));
  const queries = rows
    .filter((row) => row.report === "pairs")
    .map(({ query, clicks, impressions, position, positionImpressions }) => ({
      query,
      ...(positionImpressions !== undefined &&
        positionImpressions < impressions && { positionImpressions }),
      clicks,
      impressions,
      position,
    }));
  const site = totals.length ? metrics(totals) : null;
  const page = daily.length ? metrics(daily) : null;
  return {
    days: totals.length,
    daily,
    queries,
    clicks: page?.clicks ?? null,
    impressions: page?.impressions ?? null,
    position: page?.position ?? null,
    ...(page?.positionImpressions !== undefined && {
      positionImpressions: page.positionImpressions,
    }),
    siteClicks: site?.clicks ?? null,
    siteImpressions: site?.impressions ?? null,
  };
}
