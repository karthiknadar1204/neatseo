import { proofChanged } from "./context-dependencies";
import { linkSources, type LinkSource } from "./native-backlinks";
import { requestPublication } from "./publication-plan";
import { and, eq, sql } from "drizzle-orm";
import type {
  ArticleDetail,
  ModelAttempt,
  ModelTask,
  NativePreview,
  NativeImplementation,
  SetupRepository,
} from "@repo/contracts";
import { type Database } from "./index";
import { spendingAccess } from "./provider-access";
import { setupActor } from "./setup";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs, latestManuscript } from "./article-schema";
import { articleService } from "./article-service";
import { type Tx, WorkspaceError } from "./tenant";
import { CycleHold, guardAutomation, inspecting } from "./content-continuation";
import {
  approved,
  binding,
  sourceFor,
  canAddLinks,
  disabledEditReason,
  disabledImprovement,
  staleCitation,
  reviewChanged,
} from "./native-plan";
import { researchSite } from "./research-site";
import { sealSecret, openSecret } from "./vault";
import { modelExecution } from "./model-execution";
import { modelExecutions } from "./model-schema";
import { requestId } from "./research-provider";
import { note } from "./content-service";

export type NativeBuild = {
  projectId: string;
  independentReview?: boolean;
  linkSources?: LinkSource[];
  view: NativePreview;
  repo: SetupRepository;
  native: NativeImplementation;
  article: ArticleDetail;
  site: string;
  exclusions: string[];
  language: string;
  files: Map<string, string>;
  diagnostics: string[];
  generate: (key: string, task: ModelTask) => Promise<string>;
  progress: (step: string) => Promise<void>;
};
export class InterruptedPreview extends Error {
  constructor(
    message: string,
    readonly review?: string,
  ) {
    super(message);
  }
}
export class NativeFailure extends Error {
  static interrupted(message: string) {
    return new InterruptedPreview(message);
  }
  static inconclusive(view: NativePreview) {
    return new InterruptedPreview(
      "The visual response was incomplete. Rechecking with browser measurements.",
      requestId(view.id, "visual-" + view.repairs),
    );
  }
}
type BuildCosts = {
  charges: Record<string, number>;
  view: Pick<NativePreview, "id" | "costMicros">;
};
function recordCosts(job: BuildCosts, id: string, attempts: ModelAttempt[]) {
  job.charges[id] = attempts.reduce(
    (sum, a) => sum + (a.usage?.costMicros ?? 0),
    0,
  );
  job.view.costMicros = Object.values(job.charges).reduce((a, b) => a + b, 0);
}
function retryable(attempt: ModelAttempt | undefined) {
  return (
    attempt?.failure === "invalid_output" ||
    attempt?.failure === "invalid_json" ||
    attempt?.failure === "truncated" ||
    (attempt?.failure === "rejected" && attempt.status === 429)
  );
}
export async function reconcileReview(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  job: BuildCosts,
  review: string,
) {
  const [record] = await tx
    .select({
      status: modelExecutions.status,
      attempts: modelExecutions.attempts,
      updated: modelExecutions.updatedAt,
    })
    .from(modelExecutions)
    .where(
      and(
        matches(scope, modelExecutions),
        eq(modelExecutions.requesterId, actorId),
        eq(modelExecutions.role, "patcher"),
        eq(modelExecutions.requestKey, review),
      ),
    );
  if (!record) return false;
  if (record.status === "running" && +record.updated > Date.now() - 240000)
    throw new InterruptedPreview(
      "Waiting for the visual review result.",
      review,
    );
  recordCosts(job, review, record.attempts);
  if (record.status === "uncertain" || record.status === "running")
    throw new NativeFailure(
      "The earlier visual review has no confirmed receipt. Reconcile it with the provider before another paid assessment.",
    );
  if (record.status === "failed" && !retryable(record.attempts.at(-1)))
    throw new NativeFailure(
      "The visual review was declined. Check the provider connection and model settings.",
    );
  return true;
}
export function nativeIdentity(
  { workspaceId, projectId }: ProviderScope,
  articleId: string,
  view: NativePreview,
) {
  return Buffer.from(
    JSON.stringify([
      workspaceId,
      projectId,
      articleId,
      view.id,
      view.sha,
      view.revision,
    ]),
  );
}
export function websiteGenerator(
  database: Database,
  actor: Parameters<typeof modelExecution>[1],
  scope: ProviderScope,
  vault: string,
  job: BuildCosts,
  current: (tx: Tx) => Promise<unknown>,
) {
  const { view } = job;
  const provider = modelExecution(database, actor, scope, vault);
  return async function generate(key: string, task: ModelTask) {
    const id = requestId(view.id, key);
    const visual =
      task.kind === "generate" &&
      task.images?.length &&
      /(?:^|-)visual-\d+$/.test(key);
    const execution = await provider
      .guardedRun("patcher", task, id, async (tx) => {
        await current(tx);
      })
      .catch((error) => {
        if (
          error instanceof WorkspaceError &&
          error.code === "REQUEST_CONFLICT"
        )
          throw new InterruptedPreview(
            "Checking for an earlier model result.",
            visual ? id : undefined,
          );
        throw error;
      });
    recordCosts(job, id, execution.attempts);
    const last = execution.attempts.at(-1);
    const text = last?.text;
    if (!text || execution.status !== "completed") {
      if (execution.status === "running")
        throw new InterruptedPreview("Waiting for an active model request.");
      if (visual && (execution.status === "uncertain" || retryable(last)))
        throw new InterruptedPreview(
          "Checking the earlier visual review before reassessment.",
          id,
        );
      if (execution.status === "uncertain")
        throw new NativeFailure(
          "The model request has no confirmed result. Check provider activity before starting another build.",
        );
      throw new NativeFailure(
        "The configured editing model could not finish the website changes. Check the provider connection and model limits.",
      );
    }
    return text;
  };
}
type Due = ProviderScope & { actorId: string; articleId: string };
async function due(database: Database, projectId: string | null) {
  const { rows } = await database.db.execute<Due>(
    sql`select * from neatseo.native_due(${projectId})`,
  );
  return rows;
}
export async function dueNativeProjects(
  database: Database,
  projectId: string | null,
) {
  return [...new Set((await due(database, projectId)).map((r) => r.projectId))];
}
export async function runNativeJob(
  database: Database,
  vault: string,
  projectId: string,
  build: (input: NativeBuild) => Promise<"ready" | "continue">,
) {
  const first = (await due(database, projectId))[0];
  if (!first) return false;
  const { workspaceId, actorId, articleId } = first;
  const scope = { workspaceId, projectId };
  const actor = await setupActor(database, actorId);
  if (!actor) return false;
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const where = and(matches(scope, runs), eq(runs.id, articleId));
  const leased = await access("spend.write", async (tx) => {
    const [row] = await tx
      .select({ context: runs.context })
      .from(runs)
      .where(where)
      .for("update");
    const job = row?.context.native;
    if (
      !job?.due ||
      Date.parse(job.due) > Date.now() ||
      !["queued", "running"].includes(job.view.status)
    )
      return null;
    if (await inspecting(tx, scope)) {
      job.due = new Date(Date.now() + 5 * 60000).toISOString();
      await tx.update(runs).set({ context: row!.context }).where(where);
      return null;
    }
    job.due = new Date(Date.now() + 12 * 60000).toISOString();
    delete job.held;
    job.view.status = "running";
    job.view.phase = "prepare";
    job.view.step = "Checking repository access";
    await tx
      .update(runs)
      .set({ context: row!.context, updatedAt: new Date() })
      .where(where);
    return job;
  });
  if (!leased) return false;
  const job = leased;
  const { view } = job;
  const lease = and(
    where,
    sql`${runs.context}#>>'{native,view,id}'=${view.id} and ${runs.context}#>>'{native,due}'=${job.due}`,
  );
  const identity = nativeIdentity(scope, articleId, view);
  const invalid = () =>
    new NativeFailure(
      "The approved revision, website or GitHub connection changed. Recheck the repository before rebuilding.",
    );
  async function current(tx: Tx) {
    const [row] = await tx
      .select({
        ideaId: runs.ideaId,
        citation: sql<
          import("@repo/contracts").CitationBrief | null
        >`${runs.input}->'citation'`,
        improvement: sql<boolean>`${runs.input}->>'improvement' is not null`,
        initial: sql<string[]>`${runs.input}->'ownerFacts'`,
        internalLinks: sql<boolean>`(${runs.input}->>'internalLinks')::boolean`,
        plan: runs.plan,
        draft: runs.draft,
        template: sql<
          import("@repo/contracts").PinnedTemplate | null
        >`${runs.input}->'template'`,
        editorial: runs.editorial,
        requester: runs.requesterId,
        status: runs.status,
      })
      .from(runs)
      .where(and(lease, latestManuscript));
    if (
      !row ||
      row.requester !== actorId ||
      row.status !== "completed" ||
      approved(row) !== view.revision
    )
      throw invalid();
    const { site, current, prefs } = await researchSite(tx, scope);
    if (site?.setup?.githubJob)
      throw new CycleHold(
        "Waiting for repository inspection.",
        new Date(Date.now() + 5 * 60000),
      );
    const source = site && sourceFor(site, actorId);
    if (!source || !site || binding(source) !== job.binding) throw invalid();
    if (row.citation && site.content?.pause)
      throw new CycleHold(site.content.pause.reason, null);
    const hold = await staleCitation(tx, scope, site, row.ideaId, row.citation);
    if (hold) throw new NativeFailure(hold);
    if (await disabledImprovement(tx, scope, site, row.ideaId, row.improvement))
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
        "Recheck the article with the current owner facts and all selected claims.",
      );
    const linkEditing = row.internalLinks && canAddLinks(site);
    if (!linkEditing && view.incoming?.length)
      throw new NativeFailure(
        "Permission to add links to existing articles changed. Rebuild the preview.",
      );
    if (job.automatic && site) await guardAutomation(tx, scope, site, false);
    return {
      site,
      linkEditing,
      source: {
        ...source,
        exclusions: current?.exclusions ?? [],
        language: prefs!.language,
      },
    };
  }
  async function persist(tx: Tx) {
    const [updated] = await tx
      .update(runs)
      .set({
        context: sql`jsonb_set(${runs.context},'{native}',${JSON.stringify(job)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(lease)
      .returning({ id: runs.id });
    if (!updated) throw invalid();
  }
  async function progress(step: string) {
    view.step = step;
    await access("spend.write", persist);
  }
  const generate = websiteGenerator(
    database,
    actor,
    scope,
    vault,
    job,
    current,
  );
  try {
    const { site, source, linkEditing } = await access("spend.read", current);
    const review = job.pendingReview;
    const independentReview = review
      ? await access("spend.read", (tx) =>
          reconcileReview(tx, scope, actorId, job, review),
        )
      : false;
    const article = await articleService(database, actor, scope, vault).detail(
      articleId,
    );
    if (
      article.implementation?.id !== view.id ||
      article.implementation.status === "stale"
    )
      throw invalid();
    const files = new Map<string, string>(
      job.sealed ? JSON.parse(openSecret(identity, job.sealed, vault)) : [],
    );
    const incoming =
      site &&
      linkEditing &&
      article.plan?.mode === "new" &&
      view.incoming === undefined &&
      ["markdown", "mdx"].includes(source.native.articles.kind)
        ? await access("spend.read", (tx) =>
            linkSources(tx, scope, site, source.repo),
          )
        : undefined;
    const result = await build({
      ...source,
      projectId,
      independentReview,
      linkSources: incoming,
      article,
      view,
      files,
      diagnostics: job.diagnostics,
      progress,
      generate,
    });
    if (!files.size && !job.diagnostics.length)
      throw new NativeFailure("No website files changed.");
    delete job.pendingReview;
    job.sealed = sealSecret(identity, JSON.stringify([...files]), vault);
    const more = result === "continue";
    job.due = more ? new Date().toISOString() : null;
    view.status = more ? "queued" : "ready";
    if (!more) view.step = "Preview verified";
    await access("spend.write", async (tx) => {
      const { site } = await current(tx);
      await persist(tx);
      if (!more && site?.setup?.publishing) {
        const publication = await requestPublication(
          tx,
          scope,
          actorId,
          site,
          { action: "automatic", id: articleId, build: view.id },
          new Date(),
        );
        if (publication)
          await note(
            actor,
            tx,
            scope,
            "GitHub · automatic · " + publication.branch,
          );
      }
      if (!more)
        await note(
          actor,
          tx,
          scope,
          "Verified website preview · " + view.route,
        );
    });
    return more;
  } catch (error) {
    if (error instanceof CycleHold) {
      view.status = "queued";
      view.step = error.message;
      job.held = true;
      await access("spend.write", async (tx) => {
        job.due = await error.nextCheck(tx, scope);
        await persist(tx);
      });
      return false;
    }
    const interruptions = job.interruptions ?? 0;
    const transient =
      error instanceof InterruptedPreview ||
      (error instanceof WorkspaceError && error.code === "GITHUB_UNAVAILABLE");
    if (transient && interruptions < 3) {
      job.interruptions = interruptions + 1;
      if (error instanceof InterruptedPreview && error.review)
        job.pendingReview = error.review;
      view.status = "queued";
      view.step = "Resuming preview after interruption";
      view.reason =
        error instanceof InterruptedPreview
          ? error.message
          : "GitHub is temporarily unavailable.";
      job.due = new Date(Date.now() + 60000 * 2 ** interruptions).toISOString();
      await access("spend.write", persist);
      return false;
    }
    view.status = "failed";
    view.step = "Preview stopped";
    view.reason =
      error instanceof NativeFailure || error instanceof InterruptedPreview
        ? error.message.slice(0, 800)
        : error instanceof WorkspaceError &&
            error.code === "CONNECTION_UNAVAILABLE"
          ? "Connect an editing model to build a native page."
          : "The isolated website build could not finish. Verify repository access, model settings and sandbox availability.";
    job.due = null;
    await access("spend.write", persist).catch((e) => {
      if (!(e instanceof NativeFailure)) throw e;
    });
    return false;
  }
}
