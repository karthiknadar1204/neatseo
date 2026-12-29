import { and, eq, sql } from "drizzle-orm";
import {
  type CurrentUser,
  type LivePublication,
  type CitationRelease,
} from "@repo/contracts";
import { freezeCitationBaseline } from "./citation-results";
import { readReviews, saveReview } from "./citation-store";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { articleSearchTerm } from "./keyword-rules";
import { inventories } from "./inventory-schema";
import { siteProfiles } from "./site-schema";
import { contentIdeas } from "./content-schema";
import { note } from "./content-service";
import { addTerms } from "./keyword-service";
import { keywordMarkets as markets } from "./keyword-schema";
import { marketFor } from "./keyword-store";
import { subscribers, queueNotice } from "./notification-planner";
import { alertEvents } from "./notification-schema";
import { matches, type ProviderScope } from "./provider-targets";
import type { PublicationJob } from "./publication-plan";
import { queueReinspection } from "./publication-reinspection";
import { required, type Tx } from "./tenant";

const minute = 60000;
const day = 1440 * minute;

export function scheduleLive(
  job: PublicationJob,
  url: string,
  now: Date,
  manual: boolean,
) {
  const at = now.toISOString();
  const mergedAt = job.view.mergedAt ?? job.view.checkedAt ?? at;
  const start = manual
    ? +now
    : Math.max(+now, Date.parse(mergedAt) + 2 * minute);
  job.due = new Date(start).toISOString();
  job.liveStartedAt = manual ? at : mergedAt;
  job.liveAttempts = 0;
  job.action = "verify-live";
  job.lease = null;
  job.live ??= {
    mergedAt,
    url,
    status: "pending",
    verifiedAt: null,
    checkedAt: null,
    nextCheck: null,
    reason: null,
    canonical: null,
    deployment: "unknown",
    tracking: "pending",
    indexing: { status: "pending", checkedAt: null, reason: null },
    sitemap: { status: "pending", url: null },
    history: [{ at: mergedAt, message: "Merged in GitHub." }],
    first: false,
  };
  job.live.nextCheck = job.due;
  if (!job.live.verifiedAt) job.live.status = "pending";
}

function log(live: LivePublication, at: string, message: string) {
  if (live.history.at(-1)?.message === message) return;
  live.history.push({ at, message });
  if (live.history.length > 50) live.history.splice(2, 1);
}

export function finishProbe(job: PublicationJob, now: Date) {
  const live = required(job.live);
  const at = now.toISOString();
  live.checkedAt = at;
  job.lease = null;
  job.liveAttempts = (job.liveAttempts ?? 0) + 1;
  const elapsed = +now - Date.parse(job.liveStartedAt ?? live.mergedAt);
  let delay: number | null = null;
  if (live.status === "live") {
    if (!live.verifiedAt) live.verifiedAt = at;
    job.view.reason = null;

    if (+now - Date.parse(live.verifiedAt) < 28 * day) {
      if (
        live.sitemap.status === "failed" ||
        live.sitemap.status === "invalid" ||
        live.indexing.status === "failed"
      )
        delay = job.liveAttempts < 4 ? 30 * minute : day;
      else if (["not-indexed", "unknown"].includes(live.indexing.status))
        delay = day;
    }
  } else {
    log(live, at, live.reason ?? "The article could not be verified.");
    if (elapsed < 2 * day && job.liveAttempts < 500) {
      live.status = "pending";
      delay = (elapsed < 60 * minute ? 5 : 30) * minute;
    } else live.status = "failed";
  }
  job.due = delay === null ? null : new Date(+now + delay).toISOString();
  live.nextCheck = job.due;
}

async function track(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
  idea: typeof contentIdeas.$inferSelect,
  now: Date,
  firstCheck: boolean,
): Promise<LivePublication["tracking"]> {
  const keyword = articleSearchTerm(run.input.keyword);
  if (!keyword) return "unavailable";
  const market = run.input.market;
  const current = await marketFor(tx, scope, market);
  const existing = current?.tracked.find((t) => t.keyword === keyword);
  if (!existing) {
    if (!firstCheck) return "unavailable";
    const tracked = addTerms(current?.tracked ?? [], [keyword], now);
    const term = required(tracked.at(-1));
    term.publication = true;
    if (idea.volume !== null || idea.difficulty !== null || idea.intent)
      term.reported = {
        source: "publication",
        recordedAt: now.toISOString(),
        volume: idea.volume ?? undefined,
        kd: idea.difficulty ?? undefined,
        intent: idea.intent ?? undefined,
      };
    await tx
      .insert(markets)
      .values({ ...scope, ...market, tracked })
      .onConflictDoUpdate({
        target: [
          markets.workspaceId,
          markets.projectId,
          markets.country,
          markets.language,
        ],
        set: { tracked },
      });
  }
  return current?.enabled ? "active" : "paused";
}

async function publicationNotice(
  tx: Tx,
  scope: ProviderScope,
  articleId: string,
  live: LivePublication,
  title: string,
  now: Date,
) {
  const [prior] = await tx
    .select({ id: runs.id })
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        sql`${runs.context}#>>'{publication,live,verifiedAt}' is not null`,
      ),
    )
    .limit(1);
  live.first = !prior;
  const subject = prior ? "Publication verified" : "Your first article is live";
  const body = title + " · " + live.url;
  const key = prior ? "content:live:" + articleId : "first-publication";
  const [alert] = await tx
    .insert(alertEvents)
    .values({
      ...scope,
      key,
      kind: "publication",
      title: subject,
      detail: body,
      resolvedAt: now,
    })
    .returning({ id: alertEvents.id });
  for (const recipient of await subscribers(tx, scope)) {
    if (!recipient.settings.alerts || recipient.createdAt > now) continue;
    await queueNotice(tx, scope, recipient, {
      key: prior ? "immediate:content:publication:" + articleId : key,
      subject,
      body,
      alertIds: [required(alert).id],
    });
  }
}

export async function recordCitationRelease(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  ideaId: string,
  articleId: string,
  release: CitationRelease & { commit: string | null },
) {
  const reviews = await readReviews(tx, scope, site);
  for (const row of reviews) {
    if (row.ideaId !== ideaId || (row.articleId && row.articleId !== articleId))
      continue;
    if (release.rolledBack) {
      if (!row.release || row.release.rolledBack) continue;
      await saveReview(tx, scope, {
        ...row,
        status: "rolled-back",
        release: {
          ...row.release,
          rolledBack: true,
          rollback: { at: release.at, commit: release.commit },
        },
      });
      continue;
    }
    if (row.release || row.stage !== "approved") continue;
    const baseline = await freezeCitationBaseline(
      tx,
      scope,
      row.baseline,
      release,
    );
    await saveReview(tx, scope, {
      ...row,
      articleId,
      stage: "published",
      status: "published",
      baseline,
      release,
      url: release.url,
    });
  }
}

export async function recordLive(
  tx: Tx,
  scope: ProviderScope,
  actor: CurrentUser,
  articleId: string,
  job: PublicationJob,
  now: Date,
) {
  const live = required(job.live);
  const [stored] = await tx
    .select()
    .from(runs)
    .where(and(matches(scope, runs), eq(runs.id, articleId)))
    .for("update");
  const run = required(stored);
  const where = and(
    matches(scope, contentIdeas),
    eq(contentIdeas.id, run.ideaId),
    eq(contentIdeas.site, run.input.profile.url),
  );
  const previous = run.context.publication?.live;
  if (job.view.status === "rolled-back") {
    live.status = "rolled-back";
    live.nextCheck = null;
    log(live, now.toISOString(), "Rollback merged in GitHub.");
    if (run.input.citation && previous?.verifiedAt)
      await recordCitationRelease(
        tx,
        scope,
        run.input.profile.url,
        run.ideaId,
        articleId,
        {
          url: live.canonical ?? live.url,
          at: now.toISOString(),
          created: run.plan?.mode === "new",
          rolledBack: true,
          commit: job.view.mergeSha,
        },
      );
    const replaced = sql`exists (
      select 1 from ${contentIdeas} as active
      where active.workspace_id=${scope.workspaceId} and active.project_id=${scope.projectId}
      and active.site=${contentIdeas.site} and active.keyword=${contentIdeas.keyword}
      and active.status not in ('rejected','failed','published')
    )`;
    await tx
      .update(contentIdeas)
      .set({
        status: sql`case when ${replaced} then 'rejected' else 'review' end`,
        reason: sql`case when ${replaced} then 'Rolled back. A newer update is already in the queue.' end`,
        changedAt: now,
      })
      .where(and(where, eq(contentIdeas.status, "published")));
    return;
  }
  finishProbe(job, now);
  if (live.status !== "live") {
    if (live.status === "failed")
      await note(actor, tx, scope, "Live verification stopped · " + live.url);
    return;
  }
  const [item] = await tx.select().from(contentIdeas).where(where);
  const firstCheck = !previous?.verifiedAt;
  if (
    previous?.sitemap.status !== live.sitemap.status &&
    live.sitemap.status === "submitted"
  )
    log(live, now.toISOString(), "Submitted the sitemap to Search Console.");
  if (
    previous?.indexing.status !== live.indexing.status ||
    previous?.indexing.reason !== live.indexing.reason
  ) {
    const inspection = live.indexing;
    if (inspection.checkedAt)
      log(
        live,
        inspection.checkedAt,
        inspection.status === "indexed"
          ? "Google confirmed indexing."
          : "Search Console · " + (inspection.reason ?? inspection.status),
      );
  }
  const idea = required(item);
  live.tracking = await tx
    .transaction((nested) => track(nested, scope, run, idea, now, firstCheck))
    .catch(() => {
      log(
        live,
        now.toISOString(),
        "Could not save keyword tracking. You can add the keyword in Rankings.",
      );
      return "unavailable" as const;
    });
  if (firstCheck || previous?.indexing.status !== live.indexing.status) {
    await tx
      .update(siteProfiles)
      .set({ contentAt: now })
      .where(
        and(
          matches(scope, siteProfiles),
          eq(siteProfiles.url, run.input.profile.url),
          sql`${siteProfiles.content}->>'enabled'='true' and ${siteProfiles.content}->>'pause' is null and ${siteProfiles.content}->>'check' is null`,
        ),
      );
    await tx
      .update(markets)
      .set({ researchAt: now })
      .where(
        and(
          matches(scope, markets),
          eq(markets.country, run.input.market.country),
          eq(markets.language, run.input.market.language),
          sql`${markets.research}->>'enabled'='true' and ${markets.researchAt} is not null`,
        ),
      );
  }
  if (firstCheck) {
    if (
      run.input.citation &&
      job.view.status === "merged" &&
      job.view.mergeSha &&
      live.canonical &&
      live.verifiedAt
    ) {
      const changedUrls = new Set<string>();
      if (!run.input.improvement?.linkOnly) changedUrls.add(live.canonical);
      for (const link of run.input.improvement?.links ?? [])
        changedUrls.add(link.from);
      for (const link of run.context.native?.view.incoming ?? [])
        changedUrls.add(new URL(link.path, live.canonical).href);
      await recordCitationRelease(
        tx,
        scope,
        run.input.profile.url,
        run.ideaId,
        articleId,
        {
          url: live.canonical,
          at: live.verifiedAt,
          created: run.plan?.mode === "new",
          rolledBack: false,
          commit: job.view.mergeSha,
          revision: job.view.revision,
          previousCommit: job.view.baseSha,
          changedUrls: [...changedUrls],
        },
      );
    }
    log(
      live,
      now.toISOString(),
      "Verified the public article and canonical URL.",
    );
    await tx
      .update(contentIdeas)
      .set({ status: "published", reason: null, changedAt: now })
      .where(where);
    await tx
      .update(inventories)
      .set({ nextAt: now })
      .where(
        and(
          matches(scope, inventories),
          eq(inventories.url, run.input.profile.url),
          eq(inventories.status, "completed"),
          sql`${inventories.profileStatus} not in ('running','queued','uncertain')`,
        ),
      );
    if (await queueReinspection(tx, scope, run, job))
      log(
        live,
        now.toISOString(),
        "Queued a repository check for the merged revision.",
      );
    await publicationNotice(
      tx,
      scope,
      articleId,
      live,
      run.plan?.title ?? run.input.keyword,
      now,
    );
    await note(actor, tx, scope, "Verified publication · " + live.url);
  }
  if (
    previous?.indexing.status !== live.indexing.status &&
    live.indexing.status === "indexed"
  )
    await note(actor, tx, scope, "Google confirmed indexing · " + live.url);
}
