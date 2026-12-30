import {
  googleMatch,
  type ArticleListStats,
  type ArticlePerformance,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { readGoogleLinks } from "./google-service";
import type { ProviderScope } from "./provider-targets";
import { normalizeKeyword } from "./research-choices-math";
import { pageKey, sitePage } from "./search-history";
import type { Tx } from "./tenant";

type Target = {
  id: string;
  keyword: string;
  country: string;
  language: string;
  domain: string;
  site: string;
};
type Demand = Pick<ArticlePerformance, "volume" | "difficulty" | "tracked">;
type Listing = Target & Pick<ArticleListStats, "url" | "publishedAt">;
type Traffic = Pick<
  ArticleListStats,
  "days" | "to" | "clicks28d" | "impressions28d" | "position"
>;

export async function articleDemand(
  tx: Tx,
  scope: ProviderScope,
  targets: Target[],
  now: Date,
) {
  const records = targets.map(
    ({ id, keyword, country, language, domain, site }) => ({
      id,
      keyword: normalizeKeyword(keyword),
      country,
      language,
      domain,
      site,
    }),
  );
  const { rows } = await tx.execute<Demand & { id: string }>(sql`
    with requested as (
      select * from jsonb_to_recordset(${JSON.stringify(records)}::jsonb)
        as term(id uuid,keyword text,country text,language text,domain text,site text)
    ), tracked as (
      select distinct on (m.country,m.language,keyword) m.country,m.language,
        regexp_replace(lower(btrim(term->>'keyword')),'[[:space:]]+',' ','g') as keyword,
        term->'reported' as reported
      from keyword_markets m cross join lateral jsonb_array_elements(m.tracked) term
      where m.workspace_id=${scope.workspaceId} and m.project_id=${scope.projectId}
      order by m.country,m.language,keyword,term->>'createdAt' desc
    ), measured as (
      select k.input->>'domain' as domain,t.country,t.language,t.keyword,
        (array_agg((metric->>'volume')::int order by settled_at desc,id)
          filter(where metric->>'volume' is not null))[1] as volume,
        (array_agg((metric->>'difficulty')::float8 order by settled_at desc,id)
          filter(where metric->>'difficulty' is not null))[1] as difficulty
      from keyword_tasks k cross join lateral jsonb_array_elements(k.response->'metrics') as metric
      join tracked t on t.keyword=regexp_replace(lower(btrim(metric->>'keyword')),'[[:space:]]+',' ','g')
        and t.country=k.input->>'country' and t.language=k.input->>'language'
      where k.workspace_id=${scope.workspaceId} and k.project_id=${scope.projectId}
        and k.status='complete' and k.settled_at<=${now} and t.keyword in (select keyword from requested)
      group by 1,2,3,4
    ), ideas as (
      select distinct on (site,term) * from (
        select site,regexp_replace(lower(btrim(keyword)),'[[:space:]]+',' ','g') as term,volume,difficulty,created_at,id
        from content_ideas where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
          and (volume is not null or difficulty is not null)
      ) i where term in (select keyword from requested) order by site,term,created_at desc,id desc
    )
    select r.id,t.keyword is not null as tracked,
      coalesce(m.volume,(t.reported->>'volume')::int,i.volume) as volume,
      coalesce(m.difficulty,(t.reported->>'kd')::float8,i.difficulty) as difficulty
    from requested r left join tracked t using(keyword,country,language)
    left join measured m using(keyword,country,language,domain)
    left join ideas i on i.term=r.keyword and i.site=r.site`);
  return new Map(rows.map(({ id, ...item }) => [id, item]));
}

async function trafficByPage(
  tx: Tx,
  scope: ProviderScope,
  articles: Listing[],
  now: Date,
) {
  const pages = new Map<string, Traffic>();
  if (!articles.some((a) => a.url)) return pages;
  const link = (
    await readGoogleLinks(tx, scope.workspaceId, scope.projectId)
  ).find(
    (l) =>
      l.property.service === "search" && l.status !== "failed" && !l.limited,
  );
  if (!link) return pages;
  const paths = articles.flatMap(({ url }) =>
    url && googleMatch(url, link.property)
      ? [pageKey(url)?.replace(/\/$/, "")]
      : [],
  );
  if (!paths.length) return pages;
  const { rows } = await tx.execute<Traffic & { page: string }>(sql`
    with recent as (
      select max(date) as latest from search_daily
      where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
        and link_id=${link.id} and published and not provisional and report='totals'
        and date<(${now}::timestamptz at time zone ${link.property.timeZone})::date
    ), reports as (
      select date,report,clicks,impressions,position,
        regexp_replace(regexp_replace(lower(key),'^https?://(www[.])?', ''), '/*([?#].*)?$', '') as page
      from search_daily cross join recent
      where workspace_id=${scope.workspaceId} and project_id=${scope.projectId} and link_id=${link.id}
        and published and not provisional and report in ('totals','pages') and date between latest-27 and latest
    ), coverage as (
      select max(date)::text as "to",count(*)::int as days from reports where report='totals'
    ), traffic as (
      select page,sum(clicks)::float8 as "clicks28d",sum(impressions)::float8 as "impressions28d",
        sum(position*impressions)/nullif(sum(impressions) filter(where position is not null),0) as position
      from reports where report='pages' and page=any(${sql.param(paths)}::text[]) group by page
    )
    select * from (select distinct unnest(${sql.param(paths)}::text[]) as page) p cross join coverage
    left join traffic using(page)`);
  for (const { page, ...metrics } of rows) pages.set(page, metrics);
  return pages;
}

export async function readArticleListStats(
  tx: Tx,
  scope: ProviderScope,
  articles: readonly { id: string; ideaId: string }[],
  now: Date,
): Promise<Map<string, ArticleListStats>> {
  const list = new Map<string, ArticleListStats>();
  if (!articles.length) return list;
  const { rows } = await tx.execute<Listing>(sql`
    with selected_ideas as materialized (
      select id,site from content_ideas
      where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
        and id=any(${sql.param(articles.map((a) => a.ideaId))}::uuid[])
        and site=(select url from site_profiles
          where workspace_id=${scope.workspaceId} and project_id=${scope.projectId})
    )
    select a.id,a.input->>'keyword' as keyword,a.input#>>'{market,country}' as country,
      a.input#>>'{market,language}' as language,a.input#>>'{profile,domain}' as domain,i.site,
      coalesce(a.context#>>'{publication,live,publishedAt}',a.context#>>'{publication,live,verifiedAt}') as "publishedAt",
      case when a.context#>>'{publication,live,status}'='live' then a.context#>>'{publication,live,url}' end as url
    from article_runs a
    join selected_ideas i on i.id=a.idea_id
    where a.workspace_id=${scope.workspaceId} and a.project_id=${scope.projectId}
      and a.input#>>'{profile,url}'=i.site and a.id=any(${sql.param(articles.map((a) => a.id))}::uuid[])`);
  if (!rows.length) return list;
  for (const article of rows)
    if (
      !article.publishedAt ||
      !article.url ||
      !sitePage(article.url, article.site)
    )
      article.url = null;
  const demand = await articleDemand(tx, scope, rows, now);
  const traffic = await trafficByPage(tx, scope, rows, now);
  for (const { id, url, publishedAt } of rows) {
    const term = demand.get(id);
    const page = url && pageKey(url);
    const data = page ? traffic.get(page.replace(/\/$/, "")) : null;
    list.set(id, {
      url,
      publishedAt,
      volume: term?.volume ?? null,
      difficulty: term?.difficulty ?? null,
      days: data?.days ?? 0,
      to: data?.to ?? null,
      clicks28d: data?.clicks28d ?? null,
      impressions28d: data?.impressions28d ?? null,
      position: data?.position ?? null,
    });
  }
  return list;
}
