import {
  articleState,
  activityMessage,
  runProgress,
  type CurrentUser,
} from "@repo/contracts";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { currentSummary } from "./article-service";
import { articleRuns as articles } from "./article-schema";
import { checks } from "./check-schema";
import { contextSources } from "./context-schema";
import { propertyLinks, syncCursors } from "./google-schema";
import { verifiedSite } from "./inventory";
import { inventories } from "./inventory-schema";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { consent } from "./publication-policy";
import { researchRuns as research } from "./research-schema";
import { siteProfiles } from "./site-schema";
import type { Database } from "./index";
import type { Tx } from "./tenant";

type Job = {
  kind: string;
  id: string;
  status: string;
  step: string;
  actorId?: string;
  parentId?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  nextAt?: string | null;
  costMicros?: number | null;
  attempts?: number | null;
  reason?: string | null;
  details?: Record<string, unknown>;
};
async function visibilityRun(tx: Tx, scope: ProviderScope, id: string) {
  const [comparison] = await tx
    .select({
      info: sql`neatseo.run_progress(${checks.comparisonId})`,
      actorId: checks.ownerId,
      createdAt: checks.createdAt,
    })
    .from(checks)
    .where(and(matches(scope, checks), eq(checks.comparisonId, id)))
    .limit(1);
  if (!comparison) return;
  const progress = runProgress.parse(comparison.info);
  const status = progress.pending
    ? "running"
    : progress.unknown
      ? "unresolved"
      : progress.canceled === progress.planned
        ? "canceled"
        : progress.failed === progress.planned
          ? "failed"
          : progress.partial
            ? "partial"
            : "completed";
  return {
    kind: "visibility",
    id,
    actorId: comparison.actorId,
    status,
    step: `${progress.planned - progress.pending} of ${progress.planned} checks finished`,
    createdAt: comparison.createdAt.toISOString(),
    updatedAt: progress.finishedAt,
    costMicros: progress.spentMicros,
    details: { progress },
  };
}
async function manuscripts(
  tx: Tx,
  scope: ProviderScope,
  id: string | undefined,
) {
  const site = await verifiedSite(tx, scope);
  if (!site) return [];
  const build = sql<string | null>`${articles.context}#>>'{native,view,id}'`;
  const release = sql<
    string | null
  >`${articles.context}#>>'{publication,view,id}'`;
  const rows = await tx
    .select({
      ...currentSummary(site),
      actorId: articles.requesterId,
      build,
      release,
      attempts: sql<
        number | null
      >`(${articles.context}#>>'{recovery,attempts}')::int`,
      publicationAttempts: sql<
        number | null
      >`(${articles.context}#>>'{publication,attempts}')::int`,
      pullRequest: sql<
        string | null
      >`${articles.context}#>>'{publication,view,url}'`,
      liveAttempts: sql<
        number | null
      >`(${articles.context}#>>'{publication,liveAttempts}')::int`,
      batches: sql<
        { id: string | null; status: string }[]
      >`(select coalesce(jsonb_agg(jsonb_build_object('id',v->'batch'->'id','status',v->'batch'->'status')),'[]'::jsonb) from jsonb_each(${articles.memo}) m(k,v) where v->'batch'->>'status' in ('uploading','submitting','pending'))`,
    })
    .from(articles)
    .where(
      and(
        matches(scope, articles),
        sql`${articles.input}#>>'{profile,url}'=${site.url}`,
        id
          ? or(eq(articles.id, id), sql`${build}=${id}`, sql`${release}=${id}`)
          : undefined,
      ),
    )
    .orderBy(desc(articles.updatedAt))
    .limit(100);
  return rows.map((r) => {
    const dates = {
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      nextAt: r.nextAt?.toISOString() ?? null,
    };
    const workflow = articleState({ ...r, ...dates }, !consent(site));
    return {
      kind: "article",
      id: r.id,
      parentId: r.ideaId,
      actorId: r.actorId,
      ...dates,
      status: r.status,
      step: r.step,
      reason: activityMessage(
        r.liveReason ?? r.publicationReason ?? r.nativeReason ?? r.reason,
      ),
      nextAt:
        r.liveNextAt ?? r.publicationNextAt ?? r.nativeNextAt ?? dates.nextAt,
      attempts: r.attempts,
      costMicros: r.costMicros,
      details: {
        workflow,
        stage: r.stage,
        review: r.review,
        revision: r.revision,
        superseded: r.superseded,
        task: r.taskId,
        batches: r.batches,
        build: r.build,
        preview: r.nativeStatus,
        release: r.release,
        publication: r.publicationStatus,
        pullRequest: r.pullRequest,
        publicationAttempts: r.publicationAttempts,
        live: r.liveStatus,
        liveAttempts: r.liveAttempts,
      },
    };
  });
}
export function projectJobs(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  scopes: string[],
  id?: string,
): Promise<Job[]> {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  return access("spend.read", async (tx) => {
    const rows: Job[] = [];
    const [site] = await tx
      .select({
        url: siteProfiles.url,
        setup: siteProfiles.setup,
        editedAt: siteProfiles.editedAt,
        contentAt: siteProfiles.contentAt,
      })
      .from(siteProfiles)
      .where(matches(scope, siteProfiles));
    const setup = site?.setup;
    const launch = setup?.launch;
    if (launch && (!id || id === launch.id))
      rows.push({
        kind: "setup",
        id: launch.id,
        status: launch.status,
        step: launch.stage,
        reason: activityMessage(launch.error),
        nextAt: launch.article?.nextCheck ?? null,
        details: { article: launch.article?.id },
      });
    const inspection = setup?.repositoryReview?.inspection;
    const preview = inspection?.preview;
    const sandbox =
      setup?.githubJob ??
      (preview?.status === "complete" ? preview.id : setup?.inspection);
    if (sandbox && (!id || sandbox === id))
      rows.push({
        kind: "sandbox",
        id: sandbox,
        parentId: launch?.id,
        status: setup?.githubJob
          ? "queued"
          : (preview?.status ??
            (setup?.inspectionFailed ? "failed" : "pending")),
        step: "Repository inspection",
        updatedAt: inspection?.inspectedAt,
        reason:
          preview && "reason" in preview
            ? activityMessage(preview.reason)
            : null,
      });
    const [scan] = await tx
      .select({
        id: inventories.id,
        started: inventories.startedAt,
        finished: inventories.finishedAt,
        status: inventories.status,
        profile: inventories.profileStatus,
        attempts: inventories.attempts,
        profileAttempts: inventories.profileAttempts,
        error: inventories.error,
        profileError: inventories.profileError,
        due: inventories.nextAt,
      })
      .from(inventories)
      .where(
        and(
          matches(scope, inventories),
          id ? eq(inventories.id, id) : undefined,
        ),
      );
    if (scan) {
      const profile = scan.status === "completed" && scan.profile !== "idle";
      rows.push({
        kind: "scan",
        id: scan.id,
        status: profile ? scan.profile : scan.status,
        step: profile ? "Business profile" : "Website scan",
        createdAt: scan.started?.toISOString(),
        updatedAt: scan.finished?.toISOString(),
        nextAt: scan.due?.toISOString(),
        attempts: profile ? scan.profileAttempts : scan.attempts,
        reason: activityMessage(profile ? scan.profileError : scan.error),
        details: { scan: scan.status, profile: scan.profile },
      });
    }
    const imports = await tx
      .select({
        id: propertyLinks.id,
        status: syncCursors.status,
        attempts: syncCursors.attempts,
        report: syncCursors.report,
        service: propertyLinks.service,
        created: propertyLinks.createdAt,
        synced: propertyLinks.syncedAt,
        next: syncCursors.nextAt,
        error: syncCursors.error,
      })
      .from(propertyLinks)
      .innerJoin(
        syncCursors,
        and(
          matches(scope, syncCursors),
          eq(propertyLinks.id, syncCursors.linkId),
        ),
      )
      .where(
        and(
          matches(scope, propertyLinks),
          isNull(propertyLinks.unlinkedAt),
          id ? eq(propertyLinks.id, id) : undefined,
        ),
      );
    for (const record of imports)
      rows.push({
        kind: "google",
        id: record.id,
        status: record.status,
        step: record.service + (record.report ? " · " + record.report : ""),
        createdAt: record.created.toISOString(),
        updatedAt: record.synced?.toISOString(),
        nextAt: record.next.toISOString(),
        attempts: record.attempts,
        details: { error: record.error },
      });
    if (scopes.includes("context")) {
      const sources = await tx
        .select({
          id: contextSources.id,
          actorId: contextSources.ownerId,
          provider: contextSources.provider,
          status: contextSources.status,
          next: contextSources.nextAt,
          attempted: contextSources.attemptedAt,
          successful: contextSources.succeededAt,
          reason: contextSources.error,
        })
        .from(contextSources)
        .where(
          and(
            matches(scope, contextSources),
            eq(contextSources.ownerId, actor.id),
            sql`${contextSources.provider} in ('notion','google-docs')`,
            id ? eq(contextSources.id, id) : undefined,
          ),
        )
        .orderBy(desc(contextSources.attemptedAt))
        .limit(100);
      for (const s of sources)
        rows.push({
          kind: "context",
          id: s.id,
          actorId: s.actorId,
          status: s.status,
          step: s.provider,
          updatedAt: (s.attempted ?? s.successful)?.toISOString(),
          nextAt: s.next?.toISOString(),
          reason: activityMessage(s.reason),
        });
    }
    const comparison = id ? await visibilityRun(tx, scope, id) : undefined;
    if (comparison) rows.push(comparison);
    const observations = comparison ? [] : await tx
      .select({
        id: checks.id,
        parentId: checks.comparisonId,
        actorId: checks.ownerId,
        status: checks.status,
        step: checks.outcome,
        created: checks.createdAt,
        finished: checks.finishedAt,
        due: checks.dueAt,
        costMicros: checks.costMicros,
      })
      .from(checks)
      .where(
        and(
          matches(scope, checks),
          id ? eq(checks.id, id) : undefined,
        ),
      )
      .orderBy(desc(checks.createdAt), desc(checks.ordinal))
      .limit(100);
    for (const o of observations)
      rows.push({
        kind: "visibility",
        id: o.id,
        parentId: o.parentId,
        actorId: o.actorId,
        status: o.status,
        step: o.step,
        createdAt: o.created.toISOString(),
        updatedAt: o.finished?.toISOString(),
        nextAt: o.finished ? null : o.due.toISOString(),
        costMicros: o.costMicros,
      });
    if (site) {
      const runs = await tx
        .select({
          id: research.id,
          actorId: research.requesterId,
          status: research.status,
          step: research.step,
          reason: research.reason,
          created: research.createdAt,
          finished: research.finishedAt,
          due: research.nextAt,
          attempts: sql<
            number | null
          >`(select sum((v->>'retries')::int)::int from jsonb_each(${research.checkpoints}) m(k,v))`,
          costMicros: sql<
            number | null
          >`(select sum((r->>'costMicros')::bigint)::int from jsonb_each(${research.checkpoints}) m, jsonb_array_elements(m.value->'receipts') r where r->>'cached' is distinct from 'true')`,
        })
        .from(research)
        .where(
          and(
            matches(scope, research),
            sql`${research.input}#>>'{profile,url}'=${site.url}`,
            id ? eq(research.id, id) : undefined,
          ),
        )
        .orderBy(desc(research.createdAt))
        .limit(100);
      for (const run of runs)
        rows.push({
          kind: "research",
          id: run.id,
          actorId: run.actorId,
          status: run.status,
          step: run.step ?? "Keyword research",
          reason: activityMessage(run.reason),
          createdAt: run.created.toISOString(),
          updatedAt: run.finished?.toISOString(),
          nextAt: run.due?.toISOString(),
          costMicros: run.costMicros,
          details: { checkpointRetries: run.attempts },
        });
    }
    if (
      scopes.some((s) =>
        ["writer", "editorial", "automation", "publication"].includes(s),
      )
    )
      rows.push(...(await manuscripts(tx, scope, id)));
    return rows;
  });
}
