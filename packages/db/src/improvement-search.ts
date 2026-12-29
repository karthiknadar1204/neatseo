import { setupProperty, type SearchDay } from "@repo/contracts";
import { sql } from "drizzle-orm";
import { readGoogleLinks } from "./google-service";
import type { ProviderScope } from "./provider-targets";
import { earlier, metrics, pageKey } from "./search-history";
import type { Tx } from "./tenant";

type Row = {
  url: string;
  query: string;
  history: SearchDay[];
};

export type Traffic = {
  history: SearchDay[];
  queries: { query: string; history: SearchDay[]; impressions: number }[];
};

export async function improvementSearch(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  urls: string[],
  now: Date,
) {
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  const link = links.find((row) => setupProperty(site, row.property));
  const traffic = new Map<string, Traffic>();
  const dates: string[] = [];
  if (!link)
    return {
      traffic,
      dates,
      notice:
        "Refresh and decline checks need a complete Search Console import for this site.",
    };
  const days = await tx.execute<{ date: string }>(sql`
    select date::text from search_daily
    where link_id=${link.id} and report='totals' and published and not provisional
      and date<=${now.toISOString().slice(0, 10)}::date
    order by date desc limit 28`);
  dates.push(...days.rows.map((d) => d.date).reverse());
  if (link.error || link.status === "failed" || link.limited) {
    const action =
      link.error === "reconnect"
        ? "Reconnect Search Console"
        : "Complete the Search Console import";
    return {
      traffic,
      dates,
      notice:
        action +
        " before evaluating declines or refreshing rankings. Only previously saved dates are shown.",
    };
  }
  const last = dates.at(-1);
  if (!last)
    return {
      traffic,
      dates,
      notice: "No finalized Search Console dates are available.",
    };
  const recent = dates.slice(-14);
  const rows = await tx.execute<Row>(sql`
    with measured as (
      select date,clicks,impressions,position,
        case when report='pairs' then lower(btrim(key)) else '' end as query,
        case when report='pairs' then source else key end as address
      from search_daily where link_id=${link.id} and published and not provisional
        and (report='pages' or (report='pairs' and btrim(key)<>'')) and date=any(${sql.param(dates)}::date[])
    ), observed as (
      select *,regexp_replace(lower(split_part(split_part(address,'?',1),'#',1)),'^https?://(www[.])?|/+$','','g') as url
      from measured where address ~* '^https?://'
    ), daily as (
      select url,query,date,sum(clicks) as clicks,sum(impressions) as impressions,
        coalesce(sum(impressions) filter(where position is not null),0)::float8 as "positionImpressions",
        sum(position*impressions)/nullif(sum(impressions) filter(where position is not null),0) as position
      from observed where url=any(${sql.param(urls.map(pageKey))}::text[])
      group by url,query,date
    )
    select url,query,jsonb_agg(jsonb_build_object('date',date,'clicks',clicks,'impressions',impressions,'position',position,'positionImpressions',"positionImpressions") order by date) as history
    from daily group by url,query order by url,query`);
  for (const row of rows.rows) {
    const item = traffic.get(row.url) ?? { history: [], queries: [] };
    if (row.query) {
      const history = row.history.filter(
        (d) => recent.includes(d.date) && d.position !== null,
      );
      const { impressions } = metrics(history);
      if (impressions > 0)
        item.queries.push({ query: row.query, history, impressions });
    } else item.history = row.history;
    traffic.set(row.url, item);
  }
  for (const item of traffic.values())
    item.queries.sort((a, b) => b.impressions - a.impressions);
  const notice =
    dates.length < 28 || dates[0] !== earlier(last, 27)
      ? "Decline checks need 28 consecutive finalized Search Console days."
      : null;
  return { traffic, dates, notice };
}
