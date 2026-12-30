import { proofChanged } from "./context-dependencies";
import { scheduleLive } from "./publication-live";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  publicationLocked,
  pageReviewCriteria,
  type ArticleCommand,
  type Publication,
  type LivePublication,
  type PublicationAction,
} from "@repo/contracts";
import { articleRuns as runs, latestManuscript } from "./article-schema";
import {
  approved,
  reviewedRevision,
  binding,
  sourceFor,
  type NativeJob,
  canAddLinks,
  disabledImprovement,
  staleCitation,
  reviewChanged,
} from "./native-plan";
import { consent, reserveMerge, sourceIdentity } from "./publication-policy";
import { scheduledArticle } from "./article-recovery";
import { changed } from "./content-service";
import { ongoing } from "./article-input";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";

type Command = Extract<ArticleCommand, { build: string }>;
type Site = Parameters<typeof sourceFor>[0];
type Source = NonNullable<ReturnType<typeof sourceFor>>;
export type PublicationJob = {
  held?: boolean;
  view: Publication;
  live?: LivePublication;
  liveStartedAt?: string;
  liveAttempts?: number;
  missingSince?: string;
  ownerHash?: string;
  rollbackTried?: boolean;
  store?: boolean;
  source: string;
  policy?: string;
  assisted?: boolean;
  action: PublicationAction | "watch";
  lease: string | null;
  due: string | null;
  attempts: number;
  round: number;
  sealed: string | null;
  charges: Record<string, number>;
  previous?: Pick<PublicationJob, "view" | "sealed">;
};

export function samePublicationSource(
  source: Source,
  job: PublicationJob,
  native: NativeJob,
) {
  if (!source.repo.canPublish || sourceIdentity(source) !== job.source)
    return false;
  if (job.view.status === "merged" || job.view.rollbackOf) return true;
  return (
    native.binding ===
    binding({
      ...source,
      repo: { ...source.repo, sha: native.view.sha },
    })
  );
}

export function newPublication(
  native: NativeJob,
  source: Source,
  now: Date,
  autoMerge: boolean,
  previous: PublicationJob | null,
): PublicationJob {
  const id = randomUUID();
  const rollbackOf = previous
    ? {
        number: previous.view.number!,
        url: previous.view.url!,
        mergeSha: previous.view.mergeSha!,
      }
    : null;
  return {
    view: {
      id,
      build: native.view.id,
      revision: native.view.revision,
      status: "queued",
      step: rollbackOf ? "Preparing rollback" : "Preparing pull request",
      reason: null,
      branch: "neatseo/" + (rollbackOf ? "rollback" : "article") + "-" + id,
      baseSha: source.repo.sha,
      headSha: null,
      number: null,
      url: null,
      mergeSha: null,
      autoMerge,
      rollbackOf,
      checks: [],
      repairs: 0,
      updates: 0,
      rebuilds: 0,
      costMicros: 0,
      createdAt: now.toISOString(),
      checkedAt: null,
    },
    source: sourceIdentity(source),
    store: source.native.articles.kind === "structured",
    ...(previous
      ? {
          previous: { view: previous.view, sealed: previous.sealed },
          rollbackTried: true,
          live: previous.live,
          liveStartedAt: previous.liveStartedAt,
          liveAttempts: previous.liveAttempts,
        }
      : {}),
    action: rollbackOf ? "rollback-pr" : "publish",
    lease: null,
    due: now.toISOString(),
    attempts: 0,
    round: 0,
    sealed: null,
    charges: {},
  };
}

export function publicationRevision(
  run: Parameters<typeof approved>[0],
  job: PublicationJob | null | undefined,
) {
  const revision = approved(run);
  if (revision || !job) return revision;
  const type = run.plan?.archetype;
  const scores = run.editorial?.revisions.at(-1)?.report?.scores;
  if (
    (type !== "comparison" && type !== "audience") ||
    !scores ||
    Object.keys(pageReviewCriteria[type]).some((key) =>
      Object.hasOwn(scores, key),
    )
  )
    return null;
  const rollback = job.view.rollbackOf;
  const merged = rollback ? job.previous?.view : job.view;
  if (
    merged?.status !== "merged" ||
    !merged.number ||
    !merged.url ||
    !merged.mergeSha ||
    !merged.headSha ||
    merged.revision !== job.view.revision ||
    merged.build !== job.view.build ||
    (rollback &&
      (rollback.mergeSha !== merged.mergeSha ||
        rollback.number !== merged.number ||
        rollback.url !== merged.url))
  )
    return null;
  return reviewedRevision(run);
}

export function publicationState(
  site: Site,
  ownerId: string,
  native: NativeJob | null,
  job: PublicationJob | null,
  revision: number | null,
  editable: boolean,
  staleReview?: boolean,
) {
  const actions: PublicationAction[] = [];
  const view = job
    ? {
        ...job.view,
        monitoring:
          !!job.due &&
          (job.view.status !== "merged" || Date.parse(job.due) <= Date.now()),
      }
    : null;
  const result = { publication: view, publicationActions: actions };
  const source = sourceFor(site, ownerId);
  if (
    (staleReview || (native?.view.incoming?.length && !canAddLinks(site))) &&
    !view?.rollbackOf &&
    view?.status !== "merged"
  ) {
    if (editable && view?.number && view.headSha) actions.push("close-pr");
    if (editable && view?.autoMerge) actions.push("stop-auto-merge");
    return result;
  }
  const verified = !!(
    source?.repo.canPublish &&
    revision &&
    native?.sealed &&
    native.view.status === "ready" &&
    native.view.revision === revision
  );
  if (!job || !view) {
    if (editable && verified && native.binding === binding(source))
      actions.push("publish");
    return result;
  }
  if (
    editable &&
    view.autoMerge &&
    publicationLocked(view.status) &&
    view.status !== "merged"
  )
    actions.push("stop-auto-merge");
  if (
    !verified ||
    job.view.build !== native.view.id ||
    view.revision !== revision ||
    !samePublicationSource(source, job, native)
  ) {
    if (publicationLocked(view.status) && view.status !== "merged")
      result.publication = {
        ...view,
        status: "stale",
        monitoring: false,
        step: "Repository access changed",
        reason:
          "Verify the original repository and approved article before continuing.",
      };
    return result;
  }
  if (
    !editable ||
    job.live?.status === "removed" ||
    job.lease ||
    view.status === "queued" ||
    view.status === "running"
  )
    return result;
  if (
    view.status === "merged" &&
    view.number &&
    view.url &&
    view.mergeSha &&
    view.headSha &&
    !view.rollbackOf
  )
    actions.push("rollback-pr", "verify-live");
  const paused = job.policy && job.policy !== consent(site)?.id;
  if (paused && publicationLocked(view.status) && view.status !== "merged") {
    actions.push("refresh-pr");
    if (view.number && view.headSha) {
      actions.push("close-pr");
      if (view.status === "ready") actions.push("merge-pr");
    }
    return result;
  }
  if (
    ["failed", "blocked", "conflict", "stale"].includes(view.status) ||
    (view.status === "empty" && native.binding === binding(source))
  )
    actions.push("retry-pr");
  if (
    ["open", "checking", "ready", "blocked", "conflict", "failed"].includes(
      view.status,
    ) &&
    view.number &&
    view.headSha
  ) {
    actions.push("refresh-pr", "close-pr");
    if (view.status === "ready") actions.push("merge-pr");
  }
  return result;
}

export async function requestPublication(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  site: Site,
  command: Command | { action: "automatic"; id: string; build: string },
  now: Date,
) {
  const automatic = command.action === "automatic";
  const policy = automatic ? consent(site) : null;
  if (automatic && !policy) return null;
  const where = and(
    matches(scope, runs),
    eq(runs.id, command.id),
    latestManuscript,
  );
  const [run] = await tx.select().from(runs).where(where).for("update");
  const native = run?.context.native;
  const limit = run?.context.continuation;
  if (automatic && (run?.context.draftOnly || native?.previewOnly || limit?.stop==="preview" || (limit && limit.policyId!==policy?.id))) return null;
  if (
    command.action === "publish" &&
    command.expectedMode &&
    (command.expectedMode !== (consent(site)?.mode ?? "manual") ||
      (command.autoMerge && command.expectedMode !== "merge"))
  )
    changed();
  if (
    !run ||
    !native ||
    run.requesterId !== actorId ||
    run.status !== "completed" ||
    run.input.profile.url !== site.url ||
    native.view.id !== command.build ||
    (!automatic && run.updatedAt.toISOString() !== command.updatedAt)
  )
    changed();
  const existing = run.context.publication ?? null;
  const old = existing?.view;
  if (existing?.live?.status === "removed") return automatic ? null : changed();
  if (
    !automatic &&
    command.action !== "publish" &&
    (old?.id !== command.publication || old.headSha !== command.head)
  )
    changed();
  const source = sourceFor(site, actorId);
  if (command.action !== "stop-auto-merge" && !source?.repo.canPublish)
    throw new WorkspaceError(409, "NATIVE_REPOSITORY");
  if (
    !old?.rollbackOf &&
    (automatic ||
      ["publish", "retry-pr", "merge-pr"].includes(command.action)) &&
    (await staleCitation(tx, scope, site, run.ideaId, run.input.citation))
  ) {
    if (automatic) return null;
    changed();
  }
  const { publicationActions } = publicationState(
    site,
    actorId,
    native,
    existing,
    publicationRevision(run, existing),
    true,
    (await proofChanged(
      tx,
      scope,
      run.editorial,
      site.setup?.editorial?.ownerFacts ?? [],
      new Date(),
    )) ||
      reviewChanged(run.editorial, run.input.ownerFacts, site) ||
      (await disabledImprovement(
        tx,
        scope,
        site,
        run.ideaId,
        !!run.input.improvement,
      )),
  );
  if (automatic) {
    if (existing || !publicationActions.includes("publish")) return null;
  } else if (!publicationActions.includes(command.action)) changed();
  let job: PublicationJob;
  if (
    automatic ||
    command.action === "publish" ||
    command.action === "rollback-pr" ||
    old?.status === "empty"
  ) {
    if (!source) changed();
    if (command.action !== "rollback-pr") {
      const [busy] = await tx
        .select({ id: runs.id })
        .from(runs)
        .where(and(ongoing(scope), eq(runs.ideaId, run.ideaId)))
        .limit(1);
      if (busy && automatic) return null;
      if (busy) changed();
    }
    job = newPublication(
      native,
      source,
      now,
      automatic
        ? policy?.mode === "merge" && limit?.stop!=="pr"
        : command.action === "publish" && command.autoMerge,
      command.action === "rollback-pr" ? existing : null,
    );
    if (existing) {
      job.charges = existing.charges;
      job.view.costMicros = existing.view.costMicros;
    }
    if (policy) job.policy = policy.id;
    if (!limit && policy?.mode === "request" && native.automatic && scheduledArticle(run))
      job.view.autoMerge = await reserveMerge(
        tx,
        scope,
        policy,
        run.ideaId,
        run.id,
        job.view.id,
      );
  } else if (command.action === "verify-live") {
    if (!existing) changed();
    job = existing;
    scheduleLive(job, new URL(native.view.route, site.url).href, now, true);
  } else {
    if (!existing) changed();
    job = existing;
    const { view } = job;
    const stop = command.action === "stop-auto-merge";
    if (stop || command.action === "merge-pr" || command.action === "close-pr")
      view.autoMerge = false;
    job.attempts = 0;
    job.lease = null;
    job.action = stop ? "watch" : command.action;
    job.due = now.toISOString();
    view.status = "queued";
    view.reason = null;
    view.step = stop ? "Automatic merge disabled" : "Waiting for GitHub";
  }
  if (!automatic) job.assisted = true;
  await tx
    .update(runs)
    .set({
      context: { ...run.context, publication: job },
      updatedAt: new Date(Math.max(+now, +run.updatedAt + 1)),
    })
    .where(where);
  return job.view;
}
