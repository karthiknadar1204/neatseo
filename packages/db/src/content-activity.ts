import type {
  ArticleSummary,
  LivePublication,
  OverviewEvent,
  Publication,
} from "@repo/contracts";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { articleRuns as runs } from "./article-schema";
import { inventories } from "./inventory-schema";
import { disconnectedProviders } from "./alert-analysis";
import { matches, type ProviderScope } from "./provider-targets";
import { researchRuns as research } from "./research-schema";
import type { searchContext } from "./search-dashboard";
import { siteProfiles } from "./site-schema";
import type { Tx } from "./tenant";

type Context = Awaited<ReturnType<typeof searchContext>>;
const limit = 50;

async function articles(tx: Tx, scope: ProviderScope, url: string) {
  return tx
    .select({
      id: runs.id,
      createdAt: runs.createdAt,
      updatedAt: runs.updatedAt,
      status: runs.status,
      stage: runs.stage,
      nextAt: runs.nextAt,
      retry: sql<boolean>`case when status='queued' and reason is not null and task is null then
        context#>>'{recovery,stage}'=stage or
        exists(select from jsonb_array_elements(memo->step->'receipts') r where r->>'status' in ('unavailable','failed','rejected'))
        else false end`,
      title: sql<string>`coalesce(context#>>'{publication,live,editedTitle}',editorial#>>'{revisions,-1,title}',plan->>'title',input->>'keyword')`,
      keyword: sql<string>`input->>'keyword'`,
      review: sql<ArticleSummary["review"]>`editorial->>'state'`,
      written: sql<string | null>`editorial#>>'{revisions,0,at}'`,
      repairs: sql<
        { at: string; revision: number }[]
      >`(select coalesce(jsonb_agg(jsonb_build_object('at',r->'at','revision',r->'revision')),'[]'::jsonb) from jsonb_array_elements(editorial->'revisions') r where r->>'origin'='repair')`,
      native: sql<
        ArticleSummary["nativeStatus"]
      >`context#>>'{native,view,status}'`,
      publication: sql<Publication | null>`context#>'{publication,view}'`,
      live: sql<LivePublication | null>`context#>'{publication,live}'`,
      retryPublication: sql<
        string | null
      >`case when (context#>>'{publication,attempts}')::int > 0 and context#>>'{publication,lease}' is null then context#>>'{publication,due}' end`,
      latest: sql<boolean>`row_number() over(partition by idea_id order by created_at desc,id desc)=1`,
    })
    .from(runs)
    .where(
      and(matches(scope, runs), sql`${runs.input}#>>'{profile,url}'=${url}`),
    )
    .orderBy(desc(runs.updatedAt), desc(runs.id))
    .limit(limit);
}

type Run = Awaited<ReturnType<typeof articles>>[number];

function articleEvents(run: Run, owner: boolean) {
  const events: OverviewEvent[] = [];
  const { id, status, stage, review, publication, live, native } = run;
  function record(
    key: string,
    at: string,
    title: string,
    status: OverviewEvent["status"],
    action: string,
    tab: NonNullable<OverviewEvent["tab"]>,
    extra?: { retryAt?: string; detail?: string },
  ) {
    events.push({
      id: id + "-" + key,
      at,
      title,
      detail: extra?.detail ?? run.title,
      status,
      action,
      articleId: id,
      target: "article",
      tab,
      retryAt: extra?.retryAt ?? null,
    });
  }
  record(
    "topic",
    run.createdAt.toISOString(),
    "Topic selected",
    "info",
    "View article",
    "activity",
    { detail: run.keyword },
  );
  if (run.written)
    record(
      "draft",
      run.written,
      "Article written",
      "info",
      "View draft",
      "draft",
    );
  for (const { revision, at } of run.repairs)
    record(
      "repair-" + revision,
      at,
      "Editorial repair completed",
      "info",
      "View revisions",
      "activity",
      { detail: "Revision " + revision + " · " + run.title },
    );
  if (publication?.number && publication.url) {
    const rollback = publication.rollbackOf
      ? "Rollback pull request"
      : "Pull request";
    const title = publication.openedAt
      ? rollback + " opened"
      : rollback + " requested";
    record(
      "pr-" + publication.number,
      publication.openedAt ?? publication.createdAt,
      title + " · #" + publication.number,
      "info",
      "View publication",
      "preview",
    );
  }
  if (
    !run.latest ||
    review === "discarded" ||
    status === "cancelled" ||
    live?.status === "live" ||
    live?.status === "rolled-back" ||
    live?.status === "removed"
  )
    return events;
  const updated = run.updatedAt.toISOString();
  const action = owner ? "Review issue" : "View article";
  function attention(title: string, tab: NonNullable<OverviewEvent["tab"]>) {
    record("issue", updated, title, "attention", action, tab);
  }
  function retry(at: string) {
    record(
      "retry",
      updated,
      "Automatic retry scheduled",
      "pending",
      "View progress",
      "activity",
      { retryAt: at },
    );
  }
  if (status === "queued" && run.retry && run.nextAt) {
    retry(run.nextAt.toISOString());
  } else if (status === "paused") {
    attention("Article paused", "activity");
  } else if (status === "parked") {
    attention("Article set aside", "activity");
  } else if (status === "failed" || status === "uncertain") {
    attention(
      stage === "verify"
        ? "Verification interrupted"
        : "Article preparation interrupted",
      "activity",
    );
  } else if (status === "completed") {
    if (run.retryPublication) retry(run.retryPublication);
    else if (live?.status === "failed")
      attention("Deployment verification failed", "preview");
    else if (live?.status === "pending" && live.nextCheck && live.reason)
      retry(live.nextCheck);
    else if (
      publication &&
      ["blocked", "conflict", "failed", "stale"].includes(publication.status)
    )
      attention("Publication needs attention", "preview");
    else if (native === "failed" || native === "stale")
      attention("Website preview needs attention", "preview");
    else if (review === "blocked")
      attention("Editorial review needs attention", "review");
    else if (review === "ready")
      record(
        "ready",
        updated,
        "Ready for approval",
        "pending",
        owner ? "Review article" : "View article",
        "review",
      );
  }
  return events;
}

export async function overviewActivity(
  tx: Tx,
  scope: ProviderScope,
  context: Context,
  owner: string | null,
) {
  const events: OverviewEvent[] = [];
  const { url, releases } = context;
  if (!context.verified) return events;
  const [site] = await tx
    .select({
      pause: sql<string | null>`${siteProfiles.content}#>>'{pause,at}'`,
      scan: inventories.status,
      profile: inventories.profileStatus,
      finished: inventories.finishedAt,
    })
    .from(siteProfiles)
    .leftJoin(
      inventories,
      and(
        matches(scope, inventories),
        eq(inventories.url, url),
        eq(inventories.exclusions, siteProfiles.exclusions),
      ),
    )
    .where(and(matches(scope, siteProfiles), eq(siteProfiles.url, url)));
  if (site?.pause)
    events.push({
      id: "paused-" + site.pause,
      at: site.pause,
      title: "Automation paused",
      detail: new URL(url).hostname,
      status: "attention",
      target: "queue",
      articleId: null,
      action: "View queue",
      retryAt: null,
    });
  if (
    owner &&
    site?.finished &&
    (site.scan === "completed" || site.scan === "failed")
  ) {
    const success =
      site.scan === "completed" &&
      site.profile !== "failed" &&
      site.profile !== "uncertain";
    events.push({
      id: "scan-" + site.finished.toISOString(),
      at: site.finished.toISOString(),
      title: success
        ? "Website analysis completed"
        : "Website analysis interrupted",
      detail: new URL(url).hostname,
      status: success ? "success" : "attention",
      target: "website",
      articleId: null,
      action: success ? "View website" : "Review scan",
      retryAt: null,
    });
  }
  if (owner) {
    const providers = await disconnectedProviders(tx, scope);
    for (const provider of providers) {
      events.push({
        id: "provider-" + provider.supplier,
        at: provider.at.toISOString(),
        title: "Provider disconnected",
        detail: provider.label,
        status: "attention",
        target: "connections",
        articleId: null,
        action: "Check connections",
        retryAt: null,
      });
    }
  }
  const checks = await tx
    .select({
      id: research.id,
      status: research.status,
      finished: research.finishedAt,
      measured: sql<number | null>`(${research.result}->>'measured')::int`,
      passed: sql<number | null>`(${research.result}->>'passed')::int`,
    })
    .from(research)
    .where(
      and(
        matches(scope, research),
        isNotNull(research.finishedAt),
        sql`${research.input}#>>'{profile,url}'=${url} and ${research.request}->>'shadow' is distinct from 'true'`,
      ),
    )
    .orderBy(desc(research.finishedAt), desc(research.id))
    .limit(limit);
  for (const [i, check] of checks.entries()) {
    if (!check.finished) continue;
    const success = check.status === "completed";
    const failed = check.status === "failed";
    events.push({
      id: check.id,
      at: check.finished.toISOString(),
      title: success
        ? "Research completed"
        : failed
          ? "Research interrupted"
          : "Research skipped",
      detail:
        success && check.measured !== null && check.passed !== null
          ? check.measured + " measured · " + check.passed + " passed"
          : new URL(url).hostname,
      status: success ? "success" : failed && !i ? "attention" : "info",
      target: owner ? "research" : "queue",
      articleId: null,
      action: owner ? "View research" : "View queue",
      retryAt: null,
    });
  }
  const verified = new Map(releases.map((r) => [r.id, r]));
  for (const run of await articles(tx, scope, url)) {
    events.push(...articleEvents(run, !!owner));
    const release = verified.get(run.id);
    if (!release || run.status !== "completed" || !run.live?.verifiedAt)
      continue;
    events.push({
      id: release.id + "-live",
      at: run.live.verifiedAt,
      title:
        run.live.deployment === "failure"
          ? "Public page verified"
          : "Deployment verified",
      detail: run.title,
      status: "success",
      target: "article",
      articleId: release.id,
      action: "View publication",
      tab: "preview",
      retryAt: null,
    });
    const inspection = run.live.indexing;
    if (inspection?.status === "failed" && inspection.checkedAt && owner)
      events.push({
        id: release.id + "-inspection",
        at: inspection.checkedAt,
        title: "Google inspection failed",
        detail: run.title,
        status: "attention",
        target: "google",
        articleId: null,
        action: "Check Google connection",
        retryAt: run.live.nextCheck ?? null,
      });
    else if (release.indexedAt)
      events.push({
        id: release.id + "-indexed",
        at: release.indexedAt,
        title: "Google indexed the article",
        detail: run.title,
        status: "success",
        target: "article",
        articleId: release.id,
        action: "View performance",
        tab: "performance",
        retryAt: null,
      });
  }
  return events
    .sort(
      (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id),
    )
    .slice(0, limit);
}
