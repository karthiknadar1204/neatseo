import { applyFormat, articleFormatTask } from "./format-selection";
import { invalidSupport, proofChanged } from "./context-dependencies";
import {
  articleDatabaseFailure,
  attemptOutcome,
  cheapUnreadable,
  failureAttempt,
  providerFailure,
  retryArticle,
  scheduledArticle,
  type FailureKind,
} from "./article-recovery";
import { day } from "./keyword-rules";
import { contentIdeas } from "./content-schema";
import { checkTemplate } from "./article-writer-intake";
import { and, eq, lte, sql } from "drizzle-orm";
import type { WorkspaceRole } from "@repo/contracts";
import type { Database } from "./index";
import type { KeywordProvider } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import {
  articleProvider,
  notifyPendingWriter,
  authorizeArticle,
  AutomationPaused,
  ArticlePaused,
  leaseFor,
  type ReadPage,
} from "./article-provider";
import {
  ArticleWait,
  WriterWait,
  ArticleUncertain,
  ArticlePark,
  ArticleModelError,
} from "./article-runtime";
import { approved, queueNative, sourceFor } from "./native-plan";
import { consent, scheduledMerge } from "./publication-policy";
import { writerQueue } from "./article-task";
import { linkRevision } from "./citation-link";
import { newHistory } from "./editorial-service";
import { reviewPass, reviewContext } from "./editorial-workflow";
import { preferences, queueNotice } from "./notification-planner";
import { collectEvidence } from "./article-evidence";
import { planArticle, outlineSignature, writeArticle } from "./article-writer";
import { spendingAccess } from "./provider-access";
import { setupActor } from "./setup";
import { changeIdea, note, saveContent } from "./content-service";
import { automationSettings, inspecting } from "./content-continuation";
import { contentState, type ContentState } from "./content-view";
import { holdResearch, type ContentSource } from "./content-jobs";
import { WorkspaceError, type Tx } from "./tenant";

export function applyEditorialDecision(
  row: ArticleRun,
  patch: Partial<ArticleRun>,
  state: ContentState,
  role: WorkspaceRole,
) {
  const history = patch.editorial;
  const revision = history?.revisions.at(-1);
  if (history?.state !== "ready" || !revision) return;
  const {
    actor,
    now,
    config,
    research: { site },
  } = state;
  if (
    !revision.report ||
    revision.report.issues.some((issue) => issue.severity === "block") ||
    revision.report.claims.some((c) => c.verdict === "unjudged") ||
    invalidSupport(
      revision,
      row.input.ownerFacts,
      site?.setup?.editorial?.ownerFacts ?? [],
      now,
    )
  ) {
    history.state = "blocked";
    patch.step = "Verification required";
    patch.reason =
      "Review the current owner facts and retry incomplete checks.";
    return;
  }
  if (
    row.context.draftOnly ||
    row.context.verification?.manual ||
    row.context.verification?.rewrite ||
    history.decisions.length ||
    !history.revisions.every(
      (item, index) => item.origin === (index ? "repair" : "writer"),
    )
  )
    return;
  if (
    site?.setup?.editorial?.review === true &&
    (role !== "owner" ||
      !config.enabled ||
      config.pause ||
      state.alarm ||
      config.owner !== actor ||
      actor !== row.requesterId ||
      state.active?.id !== row.ideaId ||
      row.context.previous !== "scheduled" ||
      row.context.verification?.manual !== false ||
      !scheduledArticle(row) ||
      !sourceFor(site, actor) ||
      !scheduledMerge(consent(site), row.ideaId, row.id))
  )
    return;
  const plan = patch.plan ?? row.plan;
  const draft = patch.draft ?? row.draft;
  const decision = {
    at: now.toISOString(),
    revision: revision.revision,
    action: "automatic" as const,
  };
  const accepted = {
    ...history,
    state: "approved" as const,
    decisions: [...history.decisions, decision],
  };
  if (
    approved({ input: row.input, plan, draft, editorial: accepted }) !==
    revision.revision
  )
    return;
  patch.editorial = accepted;
  patch.step = "Approved for implementation";
  patch.context = {
    ...(patch.context ?? row.context),
    native: queueNative(site, actor, plan, accepted, now, false),
  };
}

export async function dueArticleProjects(database: Database) {
  const { rows } = await database.db.execute<{ projectId: string }>(
    sql`select "projectId" from neatseo.article_due(null)`,
  );
  return rows.map((r) => r.projectId);
}
type ArticleLease = ProviderScope & {
  actorId: string;
  articleId: string;
  expiresAt: string;
};

export async function claimArticle(
  database: Database,
  projectId: string,
): Promise<ArticleLease | null> {
  const { rows } = await database.db.execute<
    ProviderScope & { actorId: string }
  >(sql`select * from neatseo.article_due(${projectId})`);
  const entry = rows[0];
  if (!entry) return null;
  const { workspaceId, actorId } = entry;
  const actor = await setupActor(database, actorId);
  if (!actor) return null;
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  return access("spend.write", async (tx) => {
    if (await inspecting(tx, scope)) {
      await tx
        .update(runs)
        .set({
          nextAt: new Date(Date.now() + 5 * 60000),
          reason: "Waiting for repository inspection.",
        })
        .where(and(matches(scope, runs), lte(runs.nextAt, new Date())));
      return null;
    }
    const [leased] = await tx
      .update(runs)
      .set({
        status: "running",
        reason: null,
        updatedAt: new Date(),
        nextAt: new Date(Date.now() + 300000),
      })
      .where(and(matches(scope, runs), lte(runs.nextAt, new Date())))
      .returning({ id: runs.id, nextAt: runs.nextAt });
    if (!leased?.nextAt) return null;
    return {
      ...scope,
      actorId,
      articleId: leased.id,
      expiresAt: leased.nextAt.toISOString(),
    };
  });
}

export async function runArticleJob(
  database: Database,
  vault: string,
  projectId: string,
  provider: KeywordProvider,
  read: ReadPage,
  source: ContentSource,
  wake?: (
    repo: import("@repo/contracts").SetupRepository,
    projectId: string,
    taskId: string,
  ) => Promise<void>,
  reservation?: ArticleLease | null,
) {
  const idle = { status: "idle", more: false } as const;
  const lease =
    reservation === undefined
      ? await claimArticle(database, projectId)
      : reservation;
  if (
    !lease ||
    lease.projectId !== projectId ||
    Date.parse(lease.expiresAt) <= Date.now()
  )
    return idle;
  const { workspaceId, actorId } = lease;
  const actor = await setupActor(database, actorId);
  if (!actor) return idle;
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const where = leaseFor(scope, {
    id: lease.articleId,
    nextAt: new Date(lease.expiresAt),
  });
  const [run] = await access("spend.read", (tx) =>
    tx.select().from(runs).where(where),
  );
  if (!run) return idle;
  async function checkpoint(tx: Tx, patch: Partial<ArticleRun>) {
    const [row] = await tx
      .update(runs)
      .set({ ...patch, updatedAt: new Date() })
      .where(where)
      .returning({
        id: runs.id,
        stage: runs.stage,
        status: runs.status,
        nextAt: runs.nextAt,
        review: sql<
          string | null
        >`case when ${runs.status} in ('completed','parked') then ${runs.editorial}->>'state' end`,
      });
    if (!row) return idle;
    return {
      ...row,
      nextAt: row.nextAt?.toISOString() ?? null,
      more:
        !!row.nextAt &&
        +row.nextAt <= Date.now() &&
        (row.status === "queued" || row.status === "waiting"),
    };
  }
  async function finish(
    row: ArticleRun,
    patch: Partial<ArticleRun>,
    failure: FailureKind | null,
  ) {
    return access("spend.write", async (tx, role) => {
      const now = new Date();
      const state = await contentState(tx, scope, actorId, vault, now, null);
      const idea = state.active;
      if (
        !idea ||
        idea.id !== row.ideaId ||
        state.config.site !== row.input.profile.url
      )
        return checkpoint(tx, {
          status: "cancelled",
          reason: "The selected topic changed.",
          nextAt: null,
          task: null,
        });
      if (patch.editorial?.state === "ready")
        await proofChanged(
          tx,
          scope,
          patch.editorial,
          state.research.site?.setup?.editorial?.ownerFacts ?? [],
          now,
        );
      applyEditorialDecision(row, patch, state, role);
      const history = patch.editorial;
      const revision = history?.revisions.at(-1);
      const rejected =
        history?.state === "blocked" && !row.context.verification?.manual;
      if (rejected && row.context.check && row.context.previous !== "review") {
        patch.status = "parked";
        patch.step = "Parked after editorial checks";
      }
      const cause = failure ?? (rejected ? "quality" : null);
      const outcome = cause
        ? await attemptOutcome(tx, scope, row, cause)
        : null;
      if (outcome)
        patch.context = {
          ...(patch.context ?? row.context),
          recovery: outcome.recovery,
        };
      const outcomeRow = await checkpoint(tx, {
        ...patch,
        nextAt: null,
        task: null,
      });
      if (outcomeRow.status === "idle") return idle;
      const { config } = state;
      const previous = row.context.previous;
      const slot = outcome?.recovery.slot;
      if (slot === "grace") {
        const tomorrow = (Math.floor(+row.createdAt / day) + 1) * day;
        config.earliest = new Date(
          Math.max(
            tomorrow,
            row.context.earliest ? Date.parse(row.context.earliest) : 0,
          ),
        ).toISOString();
      }
      if (patch.status === "completed") {
        await changeIdea(tx, state, idea, {
          status: "review",
          title: patch.plan?.title ?? idea.title,
          ...(slot === "grace" && { startedAt: null }),
          position: null,
          reason: null,
        });
        config.message = patch.step ?? "Draft ready for review";
        if (
          history &&
          revision &&
          (history.state === "ready" || history.state === "blocked")
        ) {
          const owner = (await preferences(tx, scope, actorId)).at(-1);
          if (owner?.settings.alerts)
            await queueNotice(tx, scope, owner, {
              key: ["editorial", row.id, revision.revision].join(":"),
              subject: config.message,
              body: revision.title,
              alertIds: [],
            });
        }
      } else {
        const revision = previous === "review";
        await changeIdea(tx, state, idea, {
          status: revision ? "review" : outcome?.retry ? "approved" : "parked",
          position: null,
          startedAt: revision ? idea.startedAt : null,
          reason: patch.reason,
        });
        config.message = (rejected ? patch.step : patch.reason) ?? "Set aside";
        if (slot === "returned" || revision)
          config.earliest = row.context.earliest;
        const check = row.context.check;
        if (
          slot === "returned" &&
          check &&
          !check.writeNow &&
          (check.manual || config.enabled) &&
          !config.pause
        ) {
          if (failure === "unreadable" && check.refused + 1 < 4)
            config.check = { ...check, refused: check.refused + 1 };
          else if (config.enabled)
            config.earliest = new Date(+now + day / 4).toISOString();
        }
      }
      const more = !config.pause && (config.enabled || !!config.check);
      await saveContent(tx, state, config, more ? now : null);
      await note(
        actor!,
        tx,
        scope,
        config.message.slice(0, 180) + " · " + idea.keyword,
      );
      return outcomeRow;
    });
  }
  try {
    if (run.task && Date.parse(run.task.expiresAt) <= Date.now())
      return finish(
        run,
        {
          status: "parked",
          reason:
            "The delegated writing task expired or delegation was turned off.",
        },
        "infra",
      );
    if (run.task?.error)
      return finish(
        run,
        { status: "parked", reason: run.task.error },
        "exhausted",
      );
    if (await holdResearch(database, actor, scope, vault, source))
      throw new AutomationPaused("Content automation is paused.");
    await access("spend.read", (tx) =>
      authorizeArticle(tx, scope, run, vault, actorId),
    );
    if (
      run.input.citation?.diagnosis.outcome === "link" ||
      run.input.improvement?.linkOnly
    )
      return await finish(run, linkRevision(run.input, new Date()), null);
    const runtime = articleProvider(
      database,
      actor,
      scope,
      vault,
      provider,
      read,
      run,
    );
    const { input, evidence, plan } = run;
    if (run.context.formatOptions) {
      const { formatOptions, ...context } = run.context;
      const decision = await runtime.model(
        "page-format",
        "judge",
        articleFormatTask(input),
      );
      const classified = applyFormat(input, formatOptions, decision.answers);
      if (classified.submission && classified.template)
        checkTemplate(
          classified.submission,
          classified.template,
          (_, reason) => {
            throw new ArticlePark(reason);
          },
        );
      return await access("spend.write", async (tx) => {
        const result = await checkpoint(tx, {
          input: classified,
          context,
          status: "queued",
          nextAt: new Date(),
          step: "Collecting evidence",
        });
        if (result.status === "idle") return idle;
        const original = {
          owner: actorId,
          authorization: context.authorization,
          request: run.id,
        };
        await tx
          .update(contentIdeas)
          .set({
            verification: sql`coalesce(${contentIdeas.verification}, ${JSON.stringify(original)}::jsonb) || jsonb_build_object('format', ${classified.format}::text)`,
            changedAt: new Date(),
          })
          .where(
            and(
              matches(scope, contentIdeas),
              eq(contentIdeas.id, run.ideaId),
              eq(contentIdeas.status, "scheduled"),
            ),
          );
        return result;
      });
    }
    if (!evidence) {
      const sheet = await collectEvidence(input, runtime);
      return await access("spend.write", (tx) =>
        checkpoint(tx, {
          status: "queued",
          nextAt: new Date(),
          stage: "plan",
          step: "Reviewing the outline",
          evidence: sheet,
        }),
      );
    }
    if (!plan) {
      const outline = await planArticle(input, evidence, runtime);
      const signature = outlineSignature(
        outline.title,
        outline.sections.map((s) => s.heading),
        input.keyword,
      );
      return await access("spend.write", (tx) =>
        checkpoint(tx, {
          status: run.context.outlineReview ? "paused" : "queued",
          nextAt: run.context.outlineReview ? null : new Date(),
          stage: "write",
          step: run.context.outlineReview
            ? "Waiting for outline approval"
            : "Writing the article",
          plan: outline,
          signature,
        }),
      );
    }
    if (!run.draft) {
      const draft = await writeArticle(input, evidence, plan, runtime);
      if (run.memo.picture) delete run.memo.picture.picture;
      return await access("spend.write", (tx) =>
        checkpoint(tx, {
          draft,
          stage: "verify",
          ...(run.memo.picture && { memo: run.memo }),
          status: "queued",
          nextAt: new Date(),
          step: "Checking facts and editorial quality",
          context: {
            ...run.context,
            verification: {
              start: input.citationOriginal ? 2 : 1,
              manual: false,
              passes: 0,
              patches: 0,
              numeric: false,
            },
          },
          editorial: newHistory(
            plan,
            draft,
            new Date(),
            input.citationOriginal,
          ),
        }),
      );
    }
    const ctx = await access("spend.read", (tx) =>
      reviewContext(tx, scope, run),
    );
    const reviewed = await reviewPass(run, ctx, runtime);
    if (reviewed.editorial.state === "checking")
      return await access("spend.write", (tx) =>
        checkpoint(tx, { ...reviewed, status: "queued", nextAt: new Date() }),
      );
    return await finish(run, { ...reviewed, status: "completed" }, null);
  } catch (error) {
    if (error instanceof ArticlePark)
      return finish(
        run,
        {
          status: "parked",
          reason: error.message,
          unread: error.details?.unread ?? null,
        },
        error.details?.unreadable && cheapUnreadable(run)
          ? "unreadable"
          : "quality",
      );
    if (error instanceof ArticleUncertain && scheduledArticle(run))
      return finish(
        run,
        {
          status: "parked",
          step: "Set aside after unconfirmed provider usage",
          reason: error.message + " The original request was not resubmitted.",
        },
        "uncertain",
      );
    const wait = error instanceof ArticleWait;
    const nextAt = wait ? (error.until ?? new Date()) : null;
    const status = wait
      ? "waiting"
      : error instanceof ArticlePaused
        ? "paused"
        : error instanceof ArticleUncertain
          ? "uncertain"
          : "failed";
    const failure = articleDatabaseFailure(run.stage, error);
    const reason = failure
      ? "The database was temporarily unavailable. Saved results will be reused when work resumes."
      : error instanceof WorkspaceError
        ? error.code
        : error instanceof ArticleWait ||
            error instanceof ArticleModelError ||
            error instanceof ArticlePaused ||
            error instanceof ArticleUncertain
          ? error.message
          : "The article could not finish. Check the last step before resuming.";
    if (status === "failed")
      console.error(
        "Article step failed",
        run.id,
        run.stage,
        failure ?? (error instanceof Error ? error.name : "unknown"),
        error instanceof Error && error.cause instanceof Error
          ? {
              name: error.cause.name,
              code: "code" in error.cause ? error.cause.code : undefined,
            }
          : null,
        error instanceof Error
          ? error.stack
              ?.split("\n")
              .find((l) => l.trimStart().startsWith("at "))
          : null,
      );
    if (
      status === "failed" &&
      (failure ||
        (run.context.check && !run.context.verification?.manual) ||
        (run.context.verification?.parked && providerFailure(run, error)))
    ) {
      const attempts = failureAttempt(run);
      if (
        attempts >= 5 &&
        (!run.context.check || run.context.verification?.manual)
      )
        return access("spend.write", (tx) =>
          checkpoint(tx, { status: "failed", nextAt: null, reason }),
        );
      if (attempts >= 5)
        return finish(
          run,
          { status: "parked", reason },
          failure || providerFailure(run, error) ? "infra" : "exhausted",
        );
      return access("spend.write", (tx) =>
        checkpoint(tx, {
          status: "queued",
          step: "Retrying " + run.stage + " after attempt " + attempts,
          reason,
          ...(!failure && { memo: retryArticle(run, false) }),
          nextAt: new Date(Date.now() + 2 ** attempts * 60000),
          context: { ...run.context, recovery: { stage: run.stage, attempts } },
        }),
      );
    }
    const changed = await access("spend.write", async (tx) => {
      if (error instanceof WriterWait) {
        const task = writerQueue(error.tasks);
        return checkpoint(tx, {
          status,
          nextAt,
          reason,
          step: task.step,
          task,
        });
      }
      if (!(error instanceof AutomationPaused))
        return checkpoint(tx, { status, nextAt, reason });
      const config = await automationSettings(tx, scope);
      if (
        !config?.pause &&
        (!run.context.check || run.context.check.manual || config?.enabled)
      )
        return checkpoint(tx, {
          status: "queued",
          nextAt: new Date(),
          reason: null,
        });
      return checkpoint(tx, {
        status,
        nextAt,
        reason,
        context: { ...run.context, held: true },
      });
    });
    if (changed.status === "waiting" && wake)
      await notifyPendingWriter(database, actor, scope, run, wake).catch(
        () => {},
      );
    return changed;
  }
}
