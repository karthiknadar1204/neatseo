import { currentReview } from "./article-review-state";
import { activityMessage, type ContentReport } from "@repo/contracts";
import { articleRuns } from "./article-schema";
import { cycleOverview } from "./content-cycle";
import { contentState } from "./content-view";
import { matches, type ProviderScope } from "./provider-targets";
import {
  reportRankings,
  reportSearch,
  savedReportSearch,
} from "./report-search";
import { isTrendJob } from "./discovery-state";
import { researchRuns } from "./research-schema";
import { day, pageKey } from "./search-history";
import type { Tx } from "./tenant";
import { sql } from "drizzle-orm";

type Article = ContentReport["articles"][number];
type Activity = ContentReport["activity"][number];
type Warning = ContentReport["warnings"][number];

async function articleHistory(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  ownerFacts: string[],
) {
  const { rows } = await tx.execute<
    Omit<
      Article,
      "id" | "updatedAt" | "indexedAt" | "impressions" | "clicks"
    > & {
      id: string;
      createdAt: string;
      updatedAt: string;
      ideaId: string;
      latest: boolean;
      revision: string | null;
      verifiedAt: string | null;
      first: boolean;
    }
  >(sql`
  select id,idea_id as "ideaId",created_at as "createdAt",updated_at as "updatedAt",status,stage,
  task->>'id' as "taskId",task->>'step' as "taskStep",task->>'expiresAt' as "taskExpiresAt",
  context#>>'{publication,live,sitemap,status}' as sitemap,context#>>'{publication,live,indexing,status}' as indexing,
  coalesce(editorial#>>'{revisions,-1,title}',draft->>'title',plan->>'title',input->>'keyword',step) as title,
  input->>'keyword' as keyword, ${currentReview(ownerFacts).review} as review,editorial#>>'{revisions,-1,revision}' as revision,
  context#>>'{settings,mode}' as mode,context#>>'{native,view,status}' as build,
  context#>>'{publication,view,status}' as publication,context#>>'{publication,view,url}' as pr,
  context#>>'{publication,live,verifiedAt}' as "verifiedAt",coalesce(context#>>'{publication,live,first}'='true',false) as first,
  context#>>'{publication,live,status}' as live,context#>>'{publication,live,url}' as page,
  coalesce(context#>>'{publication,live,publishedAt}',context#>>'{publication,live,verifiedAt}') as "publishedAt",
  coalesce(context#>>'{publication,live,reason}',context#>>'{publication,view,reason}',context#>>'{native,view,reason}',reason) as reason,
  (coalesce((context#>>'{native,view,costMicros}')::bigint,0)+coalesce((context#>>'{publication,view,costMicros}')::bigint,0)+
    (select coalesce(sum((r->>'costMicros')::bigint),0) from jsonb_each(memo) m,jsonb_array_elements(m.value->'receipts') r))::float8 as "costMicros",
  row_number() over(partition by idea_id order by created_at desc,id desc)=1 as latest
  from ${articleRuns} where ${matches(scope, articleRuns)} and input#>>'{profile,url}'=${site}
  order by created_at desc,id desc`);
  return rows.map((r) => ({ ...r, reason: activityMessage(r.reason) }));
}

async function researchHistory(
  tx: Tx,
  scope: ProviderScope,
  site: string,
): Promise<Activity[]> {
  const { rows } = await tx.execute<
    Omit<Activity, "createdAt" | "finishedAt"> & {
      createdAt: string;
      finishedAt: string | null;
    }
  >(sql`
 select id,'research' as section,case when request->>'shadow'='true' then 'Research preview' when request->>'scheduled'='true' then 'Scheduled research' else 'Research' end as type,
 status, created_at as "createdAt", finished_at as "finishedAt",
 coalesce(reason,case when result is not null then concat(coalesce(result->>'measured','0'),' measured · ',coalesce(result->>'passed','0'),' passed') end,step) as detail,
 (select coalesce(sum((r->>'costMicros')::bigint),0) from jsonb_each(checkpoints) m,jsonb_array_elements(m.value->'receipts') r
 where r->>'cached' is distinct from 'true')::float8 as "costMicros"
 from ${researchRuns} where ${matches(scope, researchRuns)} and input#>>'{profile,url}'=${site}
 order by created_at desc,id desc limit 101`);
  return rows.map((r) => ({
    ...r,
    detail: activityMessage(r.detail),
    createdAt: new Date(r.createdAt).toISOString(),
    finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null,
  }));
}

export async function reportPipeline(tx: Tx, scope: ProviderScope, now: Date) {
  const state = await contentState(tx, scope, "", undefined, now, null);
  const { config, observations, alarm, timing: pace } = state;
  const { site, stored, current, ideas, settings: schedule } = state.research;
  const url = site?.url ?? "";
  const { row, warnings } = await cycleOverview(tx, state);
  const runs = await articleHistory(
    tx,
    scope,
    url,
    site?.setup?.editorial?.ownerFacts ?? [],
  );
  const research = await researchHistory(tx, scope, url);
  const discoveryState =
    stored?.discovery?.site === url ? stored.discovery : null;
  const discovery = discoveryState?.history.slice() ?? [];
  if (discoveryState?.pending) discovery.unshift(discoveryState.pending.job);
  const discoveryCost = (job: (typeof discovery)[number]) =>
    job.receipts.reduce(
      (sum, receipt) => sum + (receipt.cached ? 0 : (receipt.costMicros ?? 0)),
      0,
    );
  const activity = [
    ...research,
    ...discovery.filter(isTrendJob).map((job) => ({
      id: job.id,
      type: "Discovery · " + job.action,
      section: "trends" as const,
      status: job.status,
      detail: job.subject + " · " + job.step,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      costMicros: discoveryCost(job),
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const queue = state.displayed.filter(
    (idea) => idea.status === "approved" && !state.checks.has(idea.id),
  );
  const paused = config.pause?.reason ?? alarm?.reason ?? null;
  const pending = new Set(
    ideas.filter((i) => i.status === "review").map((i) => i.id),
  );
  const issues: (Warning & { key: string })[] = [];
  function add(
    kind: string,
    articleId: string | null,
    title: string,
    detail: string,
    id: string,
  ) {
    issues.push({
      kind: "content-" + kind,
      articleId,
      title,
      detail,
      key: ["content", kind, id].join(":"),
    });
  }
  if (config.pause?.rule === "manual")
    add(
      "paused",
      null,
      "Content automation paused",
      config.pause.reason + " Resume automation from the queue when ready.",
      config.pause.at,
    );
  else if (paused)
    add(
      "health",
      null,
      config.pause
        ? "Content automation paused"
        : "Content automation needs attention",
      paused,
      config.pause?.rule ?? alarm!.rule,
    );
  for (const reason of warnings)
    add("pipeline", null, "Publishing needs attention", reason, reason);
  if (research[0]?.status === "failed")
    add(
      "research",
      null,
      "Research stopped",
      research[0].detail ?? "Check the research history.",
      research[0].id,
    );
  for (const run of runs) {
    if (!run.latest) continue;
    if (run.review === "discarded" || run.review === "approved")
      pending.delete(run.ideaId);
    if (
      run.review === "discarded" ||
      run.live === "rolled-back" ||
      run.live === "removed" ||
      run.publication === "closed"
    )
      continue;
    const detail = run.title + (run.reason ? " · " + run.reason : "");
    if (run.live === "failed")
      add(
        "verification",
        run.id,
        "Live page verification failed",
        detail,
        run.id,
      );
    else if (
      run.publication &&
      ["failed", "conflict", "stale", "blocked"].includes(run.publication)
    )
      add(
        "publication",
        run.id,
        "GitHub publication needs attention",
        detail,
        run.id,
      );
    else if (run.sitemap === "invalid" || run.sitemap === "failed")
      add("verification", run.id, "Check the sitemap", detail, run.id);
    else if (run.build === "failed" || run.build === "stale")
      add("build", run.id, "Website build needs attention", detail, run.id);
    else if (
      run.status === "completed" &&
      pending.has(run.ideaId) &&
      (run.review === "ready" || run.review === "blocked")
    )
      add(
        "review",
        run.id,
        run.review === "blocked"
          ? "Editorial checks blocked a draft"
          : "A draft is ready for review",
        detail,
        run.id + ":" + run.revision,
      );
    else if (
      ["failed", "uncertain", "paused"].includes(run.status) &&
      !queue.some((i) => i.id === run.ideaId)
    )
      add("writer", run.id, "Writing stopped", detail, run.id);
  }
  const production = (since: number) => ({
    published: runs.filter(
      (r) =>
        r.publication === "merged" &&
        r.live === "live" &&
        r.verifiedAt &&
        Date.parse(r.verifiedAt) >= since,
    ).length,
    inFlight: runs.filter(
      (r) =>
        Date.parse(r.createdAt) >= since &&
        r.latest &&
        ["queued", "running", "waiting"].includes(r.status),
    ).length,
  });
  const start = Date.parse(now.toISOString().slice(0, 10));
  return {
    runs,
    issues,
    observations,
    activity,
    pendingTakes:
      discoveryState?.topics
        ?.filter((t) => t.status === "expanded")
        .flatMap((t) => t.takes)
        .filter(
          (t) =>
            t.status === "pending" &&
            Date.parse(t.createdAt) >= +now - 14 * day,
        ).length ?? 0,
    site,
    summary: {
      site: site?.url ?? null,
      generatedAt: now.toISOString(),
      enabled: config.enabled,
      refill: schedule.enabled,
      quota: pace.quota,
      started: pace.usedThisWeek,
      thisWeek: production(start - ((now.getUTCDay() + 6) % 7) * day),
      thisMonth: production(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      ),
      nextArticleAt:
        config.enabled && queue.length
          ? (pace.dates[0]?.toISOString() ?? null)
          : null,
      setup: {
        search: !!observations.link && observations.history.length > 0,
        github:
          !!site?.setup?.repository?.canPublish &&
          !site.setup.reconnect &&
          site.setup.repositoryReview?.verdict === "match",
        inventory: current?.status ?? null,
      },
      pace: pace.reason,
      paused,
      approved: queue.length,
      pending: ideas.filter((i) => i.status === "pending").length,
      next: queue.slice(0, 3).map((i) => i.title),
      pendingReview: pending.size,
      verified: row.verified,
      lastVerifiedAt: row.latest,
      lastResearchAt: row.last ? new Date(row.last).toISOString() : null,
      costMicros:
        row.cost + discovery.reduce((sum, job) => sum + discoveryCost(job), 0),
    },
  };
}

export async function readContentReport(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
): Promise<ContentReport> {
  const { runs, issues, observations, activity, site, summary, pendingTakes } =
    await reportPipeline(tx, scope, now);
  const { search, pages } =
    site && !observations.link
      ? await savedReportSearch(tx, scope, site.url, now)
      : await reportSearch(tx, scope, observations);
  const rankings = site
    ? await reportRankings(tx, scope, site.hostname, now)
    : [];
  const inventory = new Map(
    observations.articles.map((a) => [pageKey(a.page), a]),
  );
  const articles: Article[] = [];
  for (const {
    updatedAt,
    createdAt: _createdAt,
    ideaId: _id,
    latest: _latest,
    revision: _revision,
    first: _first,
    verifiedAt: _verifiedAt,
    ...row
  } of runs) {
    if (row.live === "removed") continue;
    const key =
      row.page && row.live === "live" && row.publication === "merged"
        ? pageKey(row.page)
        : null;
    const traffic = key ? pages.get(key) : null;
    const existing = key ? inventory.get(key) : null;
    if (key) inventory.delete(key);
    articles.push({
      ...row,
      updatedAt: new Date(updatedAt).toISOString(),
      indexedAt: existing?.indexedAt ?? null,
      clicks: traffic?.clicks ?? null,
      impressions: traffic?.impressions ?? null,
    });
  }
  for (const [key, page] of inventory) {
    const traffic = key ? pages.get(key) : null;
    articles.push({
      id: null,
      title: page.title || page.page,
      keyword: page.keyword,
      status: "Existing page",
      stage: null,
      review: null,
      build: null,
      publication: null,
      live: null,
      mode: null,
      sitemap: null,
      indexing: null,
      taskId: null,
      taskStep: null,
      taskExpiresAt: null,
      reason: null,
      pr: null,
      page: page.page,
      publishedAt: page.publishedAt,
      indexedAt: page.indexedAt,
      updatedAt: null,
      clicks: traffic?.clicks ?? null,
      impressions: traffic?.impressions ?? null,
      costMicros: 0,
    });
  }
  const warnings = issues.map(({ key: _key, ...warning }) => warning);
  const actions = warnings.map((w) => w.title + " · " + w.detail);
  const falling = rankings
    .filter((r) => r.movement === "left" || r.movement === "down")
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))[0];
  if (falling)
    actions.push(
      `Review “${falling.keyword}”. It moved from #${falling.previous} to ${falling.position ? "#" + falling.position : "outside the top 100"}.`,
    );
  const phrases = new Set(
    [
      ...rankings.map((r) => r.keyword),
      ...articles.flatMap((a) => [a.title, a.keyword]),
    ].flatMap((s) => (s ? [s.toLowerCase().trim()] : [])),
  );
  const near = search?.queries
    .filter(
      (q) =>
        q.position !== null &&
        q.position >= 5 &&
        q.position <= 15 &&
        phrases.has(q.query.toLowerCase().trim()),
    )
    .sort((a, b) => b.impressions - a.impressions)[0];
  if (near)
    actions.push(
      `Review the page ranking for “${near.query}” at position ${near.position!.toFixed(1)} with ${near.positionImpressions === undefined ? near.impressions : near.positionImpressions + " of " + near.impressions} impressions.`,
    );
  if (pendingTakes)
    actions.push(
      `Review ${pendingTakes} pending article ${pendingTakes === 1 ? "idea" : "ideas"} in Trends.`,
    );
  const unmeasured = rankings.filter((r) => !r.checkedAt);
  if (unmeasured.length)
    actions.push(
      `Check rankings for ${unmeasured.length} tracked ${unmeasured.length === 1 ? "keyword" : "keywords"} without a recent result.`,
    );
  if (summary.pending)
    actions.push(
      `Review ${summary.pending} pending topic${summary.pending === 1 ? "" : "s"} in the content queue.`,
    );
  if (!site) actions.push("Verify the website to report on content.");
  else if (!observations.link && !search)
    actions.push(
      "Connect Search Console to track article traffic and indexing.",
    );
  if (site && !rankings.length)
    actions.push("Track keywords to measure ranking changes.");
  return {
    ...summary,
    search,
    rankings,
    actions: actions.slice(0, 3),
    articles: articles.slice(0, 300),
    activity: activity.slice(0, 100),
    truncated: activity.length > 100 || articles.length > 300,
    warnings,
  };
}
