import { proofChanged } from "./context-dependencies";
import { scheduleLive, recordLive, finishProbe } from "./publication-live";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type {
  Publication,
  CurrentUser,
  LivePublication,
  SetupRepository,
  PublicationAction,
} from "@repo/contracts";
import type { Database } from "./index";
import { spendingAccess } from "./provider-access";
import { setupActor } from "./setup";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs, latestManuscript } from "./article-schema";
import { articleService } from "./article-service";
import { type Tx, WorkspaceError } from "./tenant";
import {
  sourceFor,
  type NativeJob,
  canAddLinks,
  disabledEditReason,
  disabledImprovement,
  staleCitation,
  reviewChanged,
} from "./native-plan";
import {
  InterruptedPreview,
  NativeFailure,
  reconcileReview,
  type NativeBuild,
  nativeIdentity,
  websiteGenerator,
} from "./native-jobs";
import { contentIdeas } from "./content-schema";
import { siteProfiles } from "./site-schema";
import {
  newPublication,
  publicationRevision,
  samePublicationSource,
  type PublicationJob,
} from "./publication-plan";
import { CycleHold, guardAutomation, inspecting } from "./content-continuation";
import { completeMerge, consent, scopedMerge } from "./publication-policy";
import { researchSite } from "./research-site";
import { requestId } from "./research-provider";
import { sealSecret, openSecret } from "./vault";
import { note } from "./content-service";

export type PublicationBuild = {
  citation?: {
    actor: CurrentUser;
    scope: ProviderScope;
    diagnosis: import("@repo/contracts").CitationDiagnosis;
  };
  view: Publication;
  verification?: {
    absent?: boolean;
    ownerHash?: string;
    live: LivePublication;
    actor: CurrentUser;
    scope: ProviderScope;
  };
  repo: SetupRepository;
  files: Map<string, string>;
  title: string;
  route: string;
  action: PublicationAction | "watch";
  automatic: boolean;
  native: NativeBuild;
  repairPass: (
    sha: string,
    pass: number,
  ) => Promise<Pick<NativeBuild, "generate" | "independentReview">>;
  memo: Record<string, unknown>;
  readOnly?: boolean;
  guard: () => Promise<void>;
  checkpoint: () => Promise<void>;
};
type Outcome = "done" | "poll" | "continue";
type Due = ProviderScope & { actorId: string; articleId: string };
const minute = 60000;
const leaseMs = 15 * minute;
const maxAttempts = 3;

async function due(database: Database, projectId: string | null) {
  const { rows } = await database.db.execute<Due>(
    sql`select * from neatseo.publication_due(${projectId})`,
  );
  return rows;
}
export async function duePublicationProjects(
  database: Database,
  projectId: string | null,
) {
  return [...new Set((await due(database, projectId)).map((r) => r.projectId))];
}

function payload(
  scope: ProviderScope,
  articleId: string,
  native: NativeJob,
  job: PublicationJob,
  vault: string,
) {
  const identity = nativeIdentity(scope, articleId, native.view);
  const key = (id: string) =>
    Buffer.from(JSON.stringify([identity.toString(), job.source, id]));
  const restore = (
    sealed: string,
    id: string,
  ): { files: [string, string][]; memo: Record<string, unknown> } =>
    JSON.parse(openSecret(key(id), sealed, vault));
  const previous = job.previous;
  const { files: entries, memo } = job.sealed
    ? restore(job.sealed, job.view.id)
    : {
        files: previous?.sealed
          ? restore(previous.sealed, previous.view.id).files
          : JSON.parse(openSecret(identity, native.sealed!, vault)),
        memo: previous
          ? {
              originalBase: previous.view.baseSha,
              originalHead: previous.view.headSha,
            }
          : {},
      };
  const files = new Map<string, string>(entries);
  if (
    !files.size ||
    (!job.sealed &&
      !previous &&
      (files.size !== native.view.files.length ||
        native.view.files.some((f) => !files.has(f.path))))
  )
    throw new NativeFailure(
      "The verified website files no longer match the preview.",
    );
  return {
    files,
    memo,
    seal: () =>
      sealSecret(
        key(job.view.id),
        JSON.stringify({ files: [...files], memo }),
        vault,
      ),
  };
}

function monitoringExpired(job: PublicationJob, now: Date) {
  return (
    job.round >= 400 ||
    +now - Date.parse(job.view.createdAt) >= 30 * 24 * 60 * minute
  );
}

function settlePublication(job: PublicationJob, result: Outcome, now: Date) {
  const { view, previous } = job;
  const ended = ["merged", "closed", "rolled-back", "empty", "stale"].includes(
    view.status,
  );
  if (ended || result === "done") view.autoMerge = false;
  view.checkedAt = now.toISOString();
  job.lease = null;
  job.attempts = 0;
  job.due = null;
  job.action = "watch";
  if (previous && (view.status === "closed" || view.status === "empty")) {
    job.view = {
      ...previous.view,
      reason:
        "The rollback did not change the site. The original merge is recorded.",
      checkedAt: view.checkedAt,
    };
    job.sealed = previous.sealed;
    if (job.live?.nextCheck) {
      job.action = "verify-live";
      job.due = job.live.nextCheck;
    }
    delete job.previous;
    return;
  }
  if (ended || result === "done") return;
  job.round++;
  if (monitoringExpired(job, now)) {
    view.autoMerge = false;
    if (view.status !== "ready") {
      view.status = "blocked";
      view.step = "Monitoring paused";
    }
    view.reason =
      view.status === "ready"
        ? "Monitoring ended. Check the latest commit before merging manually."
        : "The monitoring period ended. Check the pull request on GitHub or refresh its status.";
    return;
  }
  if (result === "continue") {
    job.due = now.toISOString();
    return;
  }
  const quick = view.status === "checking" || view.status === "open";
  const delay =
    quick && view.autoMerge && job.round === 1
      ? 2
      : quick && job.round <= 12
        ? 4
        : view.autoMerge && job.round <= 6
          ? 10
          : 120;
  job.due = new Date(+now + delay * minute).toISOString();
}

const invalid = () => new WorkspaceError(409, "GITHUB_CHANGED");
export async function acquirePublication(
  database: Database,
  vault: string,
  projectId: string,
) {
  const first = (await due(database, projectId))[0];
  if (!first) return null;
  const { workspaceId, actorId, articleId } = first;
  const scope = { workspaceId, projectId };
  const actor = await setupActor(database, actorId);
  if (!actor) return null;
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const where = and(matches(scope, runs), eq(runs.id, articleId));
  const leaseId = randomUUID();
  const claimed = await access("spend.write", async (tx) => {
    const [row] = await tx
      .select({ context: runs.context })
      .from(runs)
      .where(where)
      .for("update");
    const job: (PublicationJob & { pendingReview?: string }) | undefined =
      row?.context.publication;
    if (!job?.due || Date.parse(job.due) > Date.now()) return null;
    if (await inspecting(tx, scope)) {
      job.due = new Date(Date.now() + 5 * 60000).toISOString();
      await tx.update(runs).set({ context: row!.context }).where(where);
      return null;
    }
    const action = job.action;
    if (monitoringExpired(job, new Date())) job.view.autoMerge = false;
    delete job.held;
    job.lease = leaseId;
    job.due = new Date(Date.now() + leaseMs).toISOString();
    if (action === "verify-live") {
      if (job.view.status !== "merged" || !job.live || !job.view.mergeSha)
        throw invalid();
      job.live.status = "checking";
      job.live.nextCheck = null;
    } else {
      job.view.status = "running";
      job.view.step = "Checking GitHub";
    }
    if (action === "merge-pr" || action === "close-pr") job.action = "watch";
    await tx
      .update(runs)
      .set({ context: row!.context, updatedAt: new Date() })
      .where(where);
    return { job, action, native: row!.context.native };
  });
  if (!claimed) return null;
  const { action, native, job } = claimed;
  const { view } = job;
  const recovery = action === "verify-live" || !!view.rollbackOf;
  const lease = and(
    where,
    sql`${runs.context}#>>'{publication,view,id}'=${view.id} AND ${runs.context}#>>'{publication,lease}'=${leaseId} AND (${runs.context}#>>'{publication,due}')::timestamptz>now()`,
  );
  async function current(tx: Tx) {
    const [row] = await tx
      .select({
        requester: runs.requesterId,
        status: runs.status,
        ideaId: runs.ideaId,
        citation: sql<
          import("@repo/contracts").CitationBrief | null
        >`${runs.input}->'citation'`,
        improvement: sql<boolean>`${runs.input}->>'improvement' is not null`,
        initial: sql<string[]>`${runs.input}->'ownerFacts'`,
        plan: runs.plan,
        draft: runs.draft,
        template: sql<
          import("@repo/contracts").PinnedTemplate | null
        >`${runs.input}->'template'`,
        editorial: runs.editorial,
        previewId: sql<string>`${runs.context}#>>'{native,view,id}'`,
        previewStatus: sql<string>`${runs.context}#>>'{native,view,status}'`,
        address: sql<string>`${runs.input}#>>'{profile,url}'`,
      })
      .from(runs)
      .where(and(lease, latestManuscript));
    if (
      !row ||
      row.status !== "completed" ||
      row.requester !== actorId ||
      row.previewId !== view.build ||
      row.previewStatus !== "ready" ||
      publicationRevision(row, recovery ? job : null) !== view.revision
    )
      throw invalid();
    const { site, current, prefs } = await researchSite(tx, scope);
    if (site?.setup?.githubJob)
      throw new CycleHold(
        "Waiting for repository inspection.",
        new Date(Date.now() + 5 * 60000),
      );
    const source = site && sourceFor(site, actorId);
    if (
      !source ||
      source.site !== row.address ||
      !native ||
      !samePublicationSource(source, job, native)
    )
      throw invalid();
    if (
      site &&
      !view.rollbackOf &&
      action !== "verify-live" &&
      action !== "close-pr"
    ) {
      if (row.citation && site.content?.pause)
        throw new CycleHold(site.content.pause.reason, null);
      const hold = await staleCitation(
        tx,
        scope,
        site,
        row.ideaId,
        row.citation,
      );
      if (hold) throw new NativeFailure(hold);
      if (
        await disabledImprovement(tx, scope, site, row.ideaId, row.improvement)
      )
        throw new NativeFailure(disabledEditReason);
      if (
        (await proofChanged(
          tx,
          scope,
          row.editorial,
          site.setup?.editorial?.ownerFacts ?? [],
          new Date(),
        )) ||
        reviewChanged(row.editorial, row.initial, site)
      )
        throw new NativeFailure(
          "Owner facts changed or checks are incomplete. Recheck editorial approval before publishing.",
        );
      if (native.view.incoming?.length && !canAddLinks(site))
        throw new NativeFailure(
          "Permission to edit existing articles changed. Rebuild the preview before publishing.",
        );
    }
    if (
      site &&
      action !== "verify-live" &&
      (view.autoMerge || (job.policy && ["publish", "watch"].includes(action)))
    )
      await guardAutomation(tx, scope, site, true);
    const policy = consent(site!);
    const grant = scopedMerge(policy, job, row.ideaId, articleId);
    if (job.policy && view.autoMerge && policy?.mode !== "merge" && !grant)
      throw invalid();
    const paused =
      action !== "verify-live" && !!job.policy && policy?.id !== job.policy;
    if (
      paused &&
      (view.autoMerge ||
        !["refresh-pr", "merge-pr", "close-pr"].includes(action))
    )
      throw invalid();
    return {
      ...source,
      citation: !recovery && action !== "close-pr" ? row.citation : null,
      policy,
      grant,
      paused,
      exclusions: current?.exclusions ?? [],
      language: prefs!.language,
    };
  }
  async function persist(tx: Tx, data: PublicationJob) {
    const [updated] = await tx
      .update(runs)
      .set({
        context: sql`jsonb_set(${runs.context},'{publication}',${JSON.stringify(data)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(lease)
      .returning({ id: runs.id });
    if (!updated) throw invalid();
  }
  let saved = structuredClone(job);
  let activeReview: string | undefined;
  async function fail(error: unknown) {
    if (error instanceof CycleHold) {
      saved.held = true;
      saved.lease = null;
      saved.charges = job.charges;
      saved.view.costMicros = view.costMicros;
      if (action !== "verify-live") saved.view.status = "queued";
      saved.view.step = error.message;
      await access("spend.write", async (tx) => {
        saved.due = await error.nextCheck(tx, scope);
        await persist(tx, saved);
      });
      return false;
    }
    if (action === "verify-live" && saved.live) {
      saved.live.status = "failed";
      saved.live.reason =
        "Check the website, repository connection and approved revision.";
      finishProbe(saved, new Date());
      if (error instanceof WorkspaceError && error.code === "GITHUB_CHANGED") {
        saved.live.status = "failed";
        saved.live.nextCheck = saved.due = null;
      }
      await access("spend.write", (tx) => persist(tx, saved)).catch((e) => {
        if (!(e instanceof WorkspaceError && e.code === "GITHUB_CHANGED"))
          throw e;
      });
      return false;
    }
    const interrupted = error instanceof InterruptedPreview;
    if (interrupted && error.review)
      saved.pendingReview = activeReview ?? error.review;
    const retry =
      (interrupted ||
        (error instanceof WorkspaceError &&
          error.code === "GITHUB_UNAVAILABLE")) &&
      saved.attempts < maxAttempts;
    const stale =
      error instanceof WorkspaceError &&
      ["GITHUB_CHANGED", "GITHUB_ACCESS"].includes(error.code);
    saved.lease = null;
    saved.due = retry
      ? new Date(Date.now() + 2 ** ++saved.attempts * minute).toISOString()
      : null;
    saved.charges = job.charges;
    saved.view.costMicros = view.costMicros;
    saved.view.status = retry ? "checking" : stale ? "stale" : "failed";
    saved.view.step = retry
      ? interrupted
        ? "Resuming website repair"
        : "Retrying GitHub"
      : stale
        ? "Repository access changed"
        : "GitHub update stopped";
    if (!retry) saved.view.autoMerge = false;
    saved.view.reason =
      error instanceof NativeFailure || interrupted
        ? error.message.slice(0, 800)
        : stale
          ? "Recheck the repository connection and approved revision."
          : retry
            ? "Checking for an earlier GitHub response before retrying."
            : "Check repository access and the last GitHub operation before retrying.";
    await access("spend.write", (tx) => persist(tx, saved)).catch((e) => {
      if (!(e instanceof WorkspaceError && e.code === "GITHUB_CHANGED"))
        throw e;
    });
    return false;
  }
  try {
    if (
      !native?.sealed ||
      native.view.id !== view.build ||
      native.view.revision !== view.revision
    )
      throw invalid();
    const source = await access("spend.read", current);
    const article = await articleService(database, actor, scope, vault).detail(
      articleId,
    );
    if (!article.plan || article.publication?.id !== view.id) throw invalid();
    const { files, memo, seal } = payload(scope, articleId, native, job, vault);
    const readOnly = source.paused && action === "refresh-pr";
    const guard = async () => {
      if (readOnly) throw invalid();
      await access("spend.read", current);
    };
    const checkpoint = async () => {
      job.sealed = seal();
      job.due = new Date(Date.now() + leaseMs).toISOString();
      await access("spend.write", async (tx) => {
        await current(tx);
        await persist(tx, job);
      });
      saved = structuredClone(job);
    };
    const generate = websiteGenerator(
      database,
      actor,
      scope,
      vault,
      job,
      async (tx) => {
        if (source.paused) throw invalid();
        await current(tx);
      },
    );
    const build: PublicationBuild = {
      ...(source.citation && {
        citation: { actor, scope, diagnosis: source.citation.diagnosis },
      }),
      view,
      action,
      automatic:
        !job.assisted &&
        (source.policy?.mode === "merge" ||
          (!!source.grant && view.autoMerge)) &&
        !!source.policy &&
        job.policy === source.policy.id,
      readOnly,
      verification:
        action === "verify-live" && job.live
          ? { live: job.live, actor, scope, ownerHash: job.ownerHash }
          : undefined,
      repo: source.repo,
      files,
      memo,
      guard,
      checkpoint,
      async repairPass(sha, pass) {
        const prefix = sha + "-" + view.repairs + "-";
        const key = requestId(view.id, prefix + "visual-" + pass);
        activeReview = key;
        const independentReview =
          job.pendingReview === key &&
          (await access("spend.read", (tx) =>
            reconcileReview(tx, scope, actorId, job, key),
          ));
        return {
          independentReview,
          generate: (key, task) => generate(prefix + key, task),
        };
      },
      title: article.plan.title,
      route: native.view.route,
      native: {
        ...source,
        projectId,
        article,
        files,
        view: { ...structuredClone(native.view), id: view.id },
        diagnostics: [],
        generate,
        progress: async (step) => {
          view.step = step;
          await access("spend.write", async (tx) => {
            await current(tx);
            saved.view.step = step;
            saved.due = new Date(Date.now() + leaseMs).toISOString();
            await persist(tx, saved);
          });
        },
      },
    };
    async function finish(result: Outcome) {
      const now = new Date();
      const previous = view.status;
      if (action !== "verify-live") {
        job.sealed = seal();
        delete job.pendingReview;
        settlePublication(job, source.paused ? "done" : result, now);
        if (view.status === "merged" && view.mergeSha)
          scheduleLive(
            job,
            new URL(build.route, build.native.site).href,
            now,
            false,
          );
      }
      await access("spend.write", async (tx) => {
        const checked = await current(tx);
        if (
          checked.grant &&
          checked.policy &&
          (view.status === "merged" || view.status === "closed")
        )
          await completeMerge(tx, scope, checked.policy, checked.grant);
        if (
          job.live &&
          (action === "verify-live" || view.status === "rolled-back")
        )
          await recordLive(tx, scope, actor!, articleId, job, now);
        if (action === "verify-live" && job.live) {
          if (build.verification?.absent)
            job.missingSince ??= now.toISOString();
          else delete job.missingSince;
          const eligible =
            job.store &&
            !job.rollbackTried &&
            !job.live.verifiedAt &&
            job.live.deployment !== "pending" &&
            job.missingSince &&
            +now - Date.parse(job.missingSince) >= 2 * 3600000 &&
            checked.policy?.mode === "merge" &&
            checked.policy.id === job.policy &&
            view.number &&
            view.url &&
            view.mergeSha;
          if (eligible) {
            job.live.status = "failed";
            job.live.nextCheck = null;
            const undo = newPublication(native!, checked, now, true, job);
            undo.policy = job.policy;
            await persist(tx, undo);
            await note(
              actor!,
              tx,
              scope,
              "Preparing a guarded rollback after repeated missing article responses · " +
                job.live.url,
            );
            return;
          }
        }
        await persist(tx, job);
        if (action === "verify-live") return;
        if (
          job.view.status === "closed" &&
          job.view.number &&
          !job.view.rollbackOf
        ) {
          const [discarded] = await tx
            .update(runs)
            .set({
              editorial: sql`jsonb_set(jsonb_set(${runs.editorial},'{state}','"discarded"'),'{decisions}',(${runs.editorial}->'decisions') || ${JSON.stringify([{ action: "discard", revision: view.revision, at: now.toISOString() }])}::jsonb)`,
            })
            .where(and(where, latestManuscript))
            .returning({ ideaId: runs.ideaId });
          if (!discarded) throw invalid();
          await tx
            .update(contentIdeas)
            .set({
              status: "approved",
              startedAt: null,
              position: null,
              changedAt: now,
              reason: "Pull request closed without merging.",
            })
            .where(
              and(
                matches(scope, contentIdeas),
                eq(contentIdeas.id, discarded.ideaId),
                eq(contentIdeas.status, "review"),
              ),
            );
          await tx
            .update(siteProfiles)
            .set({ contentAt: now })
            .where(
              and(
                matches(scope, siteProfiles),
                sql`${siteProfiles.content}->>'enabled'='true' and ${siteProfiles.content}->>'pause' is null`,
              ),
            );
        }
        if (
          result === "done" ||
          action !== "watch" ||
          saved.view.number !== view.number
        )
          await note(
            actor!,
            tx,
            scope,
            "GitHub · " +
              (view.number ? "#" + view.number : "branch") +
              " · " +
              previous,
          );
      });
      return result === "continue" && !!job.due;
    }
    return { build, finish, fail };
  } catch (error) {
    await fail(error);
    return null;
  }
}

export async function runPublicationJob(
  database: Database,
  vault: string,
  projectId: string,
  run: (input: PublicationBuild) => Promise<Outcome>,
) {
  const claim = await acquirePublication(database, vault, projectId);
  if (!claim) return false;
  try {
    return await claim.finish(await run(claim.build));
  } catch (error) {
    return claim.fail(error);
  }
}
