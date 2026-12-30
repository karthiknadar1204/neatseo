import {
  googleMatch,
  bestRank,
  type ArticlePerformance,
  type ArticleRank,
  type ArticleWindow,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { articleDemand } from "./article-performance-list";
import { searchTraffic, windows } from "./article-performance-google";
import { organicTraffic } from "./organic-traffic";
import type { ArticleRun } from "./article-schema";
import { contentIdeas } from "./content-schema";
import { readGoogleLinks } from "./google-service";
import { keywordTasks } from "./keyword-schema";
import { inMarket } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { normalizeKeyword } from "./research-choices-math";
import { day, earlier, pageKey, sitePage } from "./search-history";
import { siteProfiles } from "./site-schema";
import { required, type Tx, WorkspaceError } from "./tenant";

type Article = Pick<ArticleRun, "workspaceId" | "projectId" | "ideaId"> & {
  input: Pick<ArticleRun["input"], "keyword" | "market"> & {
    profile: Pick<ArticleRun["input"]["profile"], "domain" | "url">;
  };
  plan: { mode: "new" | "edit" } | null;
};
type Live = Pick<ArticlePerformance, "url" | "publishedAt" | "verifiedAt">;

async function origin(tx: Tx, scope: ProviderScope, run: Article) {
  const [item] = await tx
    .select({
      id: contentIdeas.id,
      title: contentIdeas.title,
      source: contentIdeas.source,
      rationale: contentIdeas.rationale,
      runId: contentIdeas.runId,
      timeZone: siteProfiles.timeZone,
    })
    .from(contentIdeas)
    .innerJoin(
      siteProfiles,
      and(
        matches(scope, siteProfiles),
        eq(siteProfiles.url, contentIdeas.site),
      ),
    )
    .where(
      and(
        matches(scope, contentIdeas),
        eq(contentIdeas.id, run.ideaId),
        eq(contentIdeas.site, run.input.profile.url),
      ),
    );
  return required(item);
}

async function demand(tx: Tx, scope: ProviderScope, run: Article, now: Date) {
  const { market, profile } = run.input;
  const terms = await articleDemand(
    tx,
    scope,
    [
      {
        id: run.ideaId,
        keyword: run.input.keyword,
        country: market.country,
        language: market.language,
        site: profile.url,
        domain: profile.domain,
      },
    ],
    now,
  );
  return {
    ...required(terms.get(run.ideaId)),
    keyword: run.input.keyword,
    country: market.country,
    language: market.language,
  };
}

async function rankings(
  tx: Tx,
  scope: ProviderScope,
  run: Article,
  page: string,
  timeZone: string,
  from: string,
  publishedAt: string,
  now: Date,
) {
  const { market, profile, keyword } = run.input;
  const rows = await tx
    .select({
      checkedAt: keywordTasks.settledAt,
      date: sql<string>`(settled_at at time zone ${timeZone})::date::text`,
      response: keywordTasks.response,
      depth: sql<number>`(input->>'depth')::int`,
    })
    .from(keywordTasks)
    .where(
      and(
        inMarket(scope, market, profile.domain),
        sql`
      status='complete' and input->>'operation'='rank' and jsonb_typeof(response->'results')='array'
      and regexp_replace(lower(btrim(input#>>'{keywords,0}')),'[[:space:]]+',' ','g')=${normalizeKeyword(keyword)}
      and settled_at >= (${from}::date::timestamp at time zone ${timeZone})
      and settled_at <= ${now}`,
      ),
    )
    .orderBy(desc(keywordTasks.settledAt), desc(keywordTasks.id));
  const observations = rows.flatMap(({ response, depth, checkedAt, date }) => {
    if (
      !checkedAt ||
      (depth < 100 && !bestRank(response?.results ?? [], profile.domain))
    )
      return [];
    const positions = response?.results
      ?.filter(
        (result) =>
          result.url && pageKey(result.url) === page && result.position > 0,
      )
      .map((result) => result.position);
    const rank: ArticleRank = {
      checkedAt: checkedAt.toISOString(),
      depth: response?.effectiveDepth ?? depth,
      position: positions?.length ? Math.min(...positions) : null,
    };
    const cited =
      response?.aiOverview &&
      response.aiReferences?.some(
        (ref) => ref.url && pageKey(ref.url) === page,
      );
    return [{ rank, date, overview: response?.aiOverview, cited }];
  });
  const start = Date.parse(publishedAt);
  const since = observations.filter(
    ({ rank }) => Date.parse(rank.checkedAt) >= start,
  );
  const best = since.reduce<ArticleRank | null>(
    (best, { rank }) =>
      rank.position !== null &&
      (best?.position == null || rank.position < best.position)
        ? rank
        : best,
    null,
  );
  function period(
    p: Pick<ArticleWindow, "from" | "to" | "days">,
    exists: boolean,
  ): ArticleWindow["ranking"] {
    const items = observations.filter(
      ({ date }) => exists && p.days && date >= p.from && date <= p.to,
    );
    const history = items.map(({ rank }) => rank);
    const latest = history[0];
    if (!latest)
      return { checks: 0, position: null, checkedAt: null, depth: null };
    const overviews = {
      checks: items.filter(({ overview }) => overview != null).length,
      shown: items.filter(({ overview }) => overview).length,
      cited: items.filter(({ cited }) => cited).length,
    };
    return { checks: items.length, history, overviews, ...latest };
  }
  return {
    period,
    summary: {
      current: since[0]?.rank ?? null,
      previous: since[1]?.rank ?? null,
      best,
    },
  };
}

export async function readArticlePerformance(
  tx: Tx,
  scope: ProviderScope,
  run: Article,
  publication: Live,
  now: Date,
): Promise<ArticlePerformance> {
  const { url, publishedAt } = publication;
  if (
    run.workspaceId !== scope.workspaceId ||
    run.projectId !== scope.projectId ||
    !sitePage(url, run.input.profile.url)
  )
    throw new WorkspaceError(404, "NOT_FOUND");
  const page = required(pageKey(url));
  const { timeZone: siteZone, ...idea } = await origin(tx, scope, run);
  const keyword = await demand(tx, scope, run, now);
  const newPage = run.plan?.mode !== "edit";
  const links = (
    await readGoogleLinks(tx, scope.workspaceId, scope.projectId)
  ).filter(
    (link) =>
      !link.limited &&
      link.status !== "failed" &&
      googleMatch(url, link.property),
  );
  const search = links.find((link) => link.property.service === "search");
  const analytics = links.find((link) => link.property.service === "analytics");
  const timeZone =
    search?.property.timeZone ??
    analytics?.property.timeZone ??
    (siteZone || "UTC");
  const latest =
    search &&
    (
      await tx.execute<{ date: string | null }>(sql`
    select max(date)::text as date from search_daily
    where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
    and link_id=${search.id} and published and not provisional and report='totals'
    and date<(${now}::timestamptz at time zone ${timeZone})::date`)
    ).rows[0]?.date;
  const dates = windows(timeZone, publishedAt, now, latest ?? null);
  const gaZone = analytics?.property.timeZone ?? timeZone;
  const lastGa =
    analytics &&
    (
      await tx.execute<{ date: string | null }>(sql`
      select max(date)::text as date from analytics_daily
      where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
      and link_id=${analytics.id} and published and report='sessions'
      and date<(${now}::timestamptz at time zone ${gaZone})::date`)
    ).rows[0]?.date;
  const gaDates = windows(gaZone, publishedAt, now, lastGa ?? null);
  const rankZone = siteZone || timeZone;
  const rankDates = windows(rankZone, publishedAt, now, null);
  const rank = await rankings(
    tx,
    scope,
    run,
    page,
    rankZone,
    rankDates.before.from,
    publishedAt,
    now,
  );
  const from = newPage ? dates.published : earlier(dates.published, -1);
  const to = latest ?? dates.yesterday;
  const days = Math.max(0, 1 + (Date.parse(to) - Date.parse(from)) / day);
  const history = await searchTraffic(
    tx,
    scope,
    search,
    { from, to, days },
    url,
    true,
    run.input.keyword,
  );
  async function window(side: "before" | "after"): Promise<ArticleWindow> {
    const period = dates[side];
    const exists = !newPage || side === "after";
    return {
      ...period,
      search: await searchTraffic(
        tx,
        scope,
        search,
        period,
        url,
        exists,
        run.input.keyword,
      ),
      analytics: await organicTraffic(
        tx,
        scope,
        analytics,
        gaDates[side],
        exists ? url : null,
      ),
      ranking: rank.period(rankDates[side], exists),
    };
  }
  const before = await window("before");
  const after = await window("after");
  const pageComparable = !newPage && after.complete;
  return {
    ...publication,
    ...keyword,
    asOf: now.toISOString(),
    idea,
    newPage,
    timeZone,
    periods: {
      search: { timeZone, ...dates },
      analytics: { timeZone: gaZone, ...gaDates },
      ranking: { timeZone: rankZone, ...rankDates },
    },
    history: {
      connected: !!search,
      from,
      to,
      search: history,
      ranking: rank.summary,
    },
    before,
    after,
    comparable: {
      search:
        pageComparable &&
        [before, after].every(
          (p) => p.search.days === p.days && p.search.impressions !== null,
        ),
      analytics:
        !newPage &&
        gaDates.after.complete &&
        before.analytics.days === gaDates.before.days &&
        after.analytics.days === gaDates.after.days,
      ranking:
        !newPage &&
        rankDates.after.complete &&
        [before, after].every((p) => p.ranking.position !== null),
    },
  };
}
