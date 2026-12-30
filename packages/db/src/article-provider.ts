import { selectionCurrent } from "./context-selection";
import { saveReceipt } from "./checkpoint";
import {
  sourceFor,
  disabledImprovement,
  disabledEditReason,
} from "./native-plan";
import { sourceIdentity } from "./publication-policy";
import {
  generatePicture,
  openPictureAccount,
  pictureModel,
  pictureCostMicros,
} from "./article-picture";
import { isDeepStrictEqual } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import type {
  CurrentUser,
  SetupRepository,
  ExecutionRole,
  ModelTask,
  ModelAttempt,
} from "@repo/contracts";
import type { Database } from "./index";
import { researchSite } from "./research-site";
import { researchAuthorization } from "./research-input";
import { requestId } from "./research-provider";
import { articleAuthorization } from "./article-input";
import { scheduledArticle } from "./article-recovery";
import {
  articleRuns as runs,
  type ArticleRun,
  type ArticleStep,
} from "./article-schema";
import {
  ArticleModelError,
  ArticleUncertain,
  MissingJudgment,
  MissingOutline,
  ArticleWait,
  WriterWait,
  type ArticleRuntime,
} from "./article-runtime";
import { keywordTasks as tasks } from "./keyword-schema";
import { keywordService } from "./keyword-service";
import { runKeywordJobs } from "./keyword-jobs";
import type { KeywordProvider } from "./keyword-store";
import { modelExecutions } from "./model-schema";
import { isPending } from "./model-background";
import { modelExecution } from "./model-execution";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";
import { articleSearchTerm, day } from "./keyword-rules";
import { currentCitationFacts } from "./citation-evidence";

export class ArticlePaused extends Error {}
export class AutomationPaused extends ArticlePaused {}
export type ReadPage = (
  url: string,
  language: string,
) => ReturnType<ArticleRuntime["read"]>;
export function leaseFor(
  scope: ProviderScope,
  run: Pick<ArticleRun, "id" | "nextAt">,
) {
  return and(
    matches(scope, runs),
    eq(runs.id, run.id),
    eq(runs.status, "running"),
    eq(runs.nextAt, run.nextAt!),
  );
}
export async function authorizeArticle(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
  vault: string,
  actor: string,
) {
  const { site, current, market, stored } = await researchSite(tx, scope);
  const { input, context } = run;
  if (
    input.citation &&
    !(await currentCitationFacts(
      tx,
      scope,
      input.citation.diagnosis.contextVersions,
    ))
  )
    throw new ArticlePaused(
      "Evidence for this change has expired or been withdrawn. Review the proposal again.",
    );
  if (
    site &&
    (await disabledImprovement(
      tx,
      scope,
      site,
      run.ideaId,
      !!input.improvement,
    ))
  )
    throw new AutomationPaused(disabledEditReason);
  if (site?.content?.pause)
    throw new AutomationPaused(site.content.pause.reason);
  if (context.check && !context.check.manual && !site?.content?.enabled)
    throw new AutomationPaused("Automatic writing is disabled.");
  if (
    !current ||
    site?.url !== input.profile.url ||
    actor !== run.requesterId ||
    market.language !== input.market.language ||
    market.country !== input.market.country ||
    JSON.stringify(stored?.research?.blockedTopics ?? []) !==
      JSON.stringify(input.profile.blockedTopics) ||
    (input.target &&
      !current.snapshot?.pages.some((page) => page.url === input.target)) ||
    (input.improvement &&
      [
        input.improvement.url,
        ...input.improvement.related.map((p) => p.url),
      ].some((url) => {
        const before = input.pages.find((p) => p.url === url);
        return (
          !before ||
          !current.snapshot?.pages.some(
            (p) =>
              p.url === url &&
              p.fingerprint === before.fingerprint &&
              (!before.articleLinks ||
                isDeepStrictEqual(before.articleLinks, p.articleLinks)) &&
              (!before.linkedSections ||
                isDeepStrictEqual(before.linkedSections, p.linkedSections)),
          )
        );
      }))
  )
    throw new ArticlePaused(
      "The website or research settings changed. Check the article before continuing.",
    );
  if (
    !(await selectionCurrent(
      tx,
      scope,
      context.verification?.business ?? input.business,
      new Date(),
    ))
  )
    throw new ArticlePaused(
      "A selected business fact changed. Recheck the evidence before continuing.",
    );
  const { authorization } = await researchAuthorization(tx, scope, vault);
  if (
    (await articleAuthorization(tx, scope, authorization)) !==
    context.authorization
  )
    throw new ArticlePaused(
      "The provider or model changed. Restore the selection or restart this article.",
    );
}

export function articleProvider(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  provider: KeywordProvider,
  readPage: ReadPage,
  run: ArticleRun,
): ArticleRuntime {
  const {
    memo,
    input,
    context: { settings },
  } = run;
  const current = leaseFor(scope, run);
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const keywords = keywordService(database, actor, scope, vault, provider);
  const models = modelExecution(database, actor, scope, vault);
  const started = Date.now();
  const checks = new Map<string, Promise<ModelAttempt>>();
  const yieldIfNeeded = () => {
    if (Date.now() - started > 40000)
      throw new ArticleWait("Continuing from saved progress");
  };
  async function guard(tx: Tx) {
    yieldIfNeeded();
    const [row] = await tx.select({ id: runs.id }).from(runs).where(current);
    if (!row) throw new ArticlePaused("Article interrupted");
    await authorizeArticle(tx, scope, run, vault, actor.id);
  }
  async function save(tx: Tx, key: string, value: ArticleStep) {
    const [row] = await tx
      .update(runs)
      .set({
        step: key,
        updatedAt: new Date(),
        memo: sql`${runs.memo} || ${JSON.stringify({ [key]: value })}::jsonb`,
      })
      .where(current)
      .returning({ id: runs.id });
    if (!row) throw new ArticlePaused("Article interrupted");
    memo[key] = value;
  }
  const checkpoint = (key: string, step: ArticleStep) =>
    saveReceipt(() => access("spend.write", (tx) => save(tx, key, step)));
  const unconfirmed = (message: string): never => {
    if (scheduledArticle(run) || run.stage === "verify")
      throw new ArticleWait(
        "Waiting to recheck the original provider receipt.",
        new Date(Date.now() + 60000),
      );
    throw new ArticleUncertain(message);
  };
  async function execute(
    key: string,
    role: ExecutionRole,
    task: ModelTask,
    reduced: boolean,
  ) {
    const saved = memo[key] ?? {};
    const id = requestId(run.id, key + (saved.retry ? "." + saved.retry : ""));
    const receipts = (attempts: ModelAttempt[]) =>
      attempts.map((a) => ({
        step: key,
        id: a.responseId ?? id,
        status: a.failure ?? "complete",
        provider: a.actualModel ?? a.route.model,
        costMicros: a.usage?.costMicros ?? null,
      }));
    const validate = (
      answer: ModelAttempt,
    ): Promise<ModelAttempt> | ModelAttempt => {
      if (
        !reduced &&
        role === "writer" &&
        answer.failure === "truncated" &&
        !memo[key]?.batch &&
        !memo[key]?.answer
      ) {
        return execute(key + "-shorter", role, task, true);
      }
      if (answer.failure === "uncertain")
        throw new ArticleUncertain(
          "The provider did not confirm this request.",
        );
      if (
        answer.failure &&
        (role !== "planner" ||
          ["rejected", "unavailable", "refused"].includes(answer.failure))
      )
        throw new ArticleModelError(
          "The " +
            role +
            " response failed (" +
            answer.failure +
            "). Check the provider before resuming.",
        );
      return answer;
    };
    if (saved.answer) return validate(saved.answer);
    if (saved.receipts) {
      const [prior] = await access("spend.read", (tx) =>
        tx
          .select({
            attempts: modelExecutions.attempts,
            ...((role === "judge" || role === "planner") &&
            saved.receipts?.at(-1)?.status === "uncertain"
              ? { task: modelExecutions.task }
              : {}),
            status: modelExecutions.status,
          })
          .from(modelExecutions)
          .where(
            and(
              matches(scope, modelExecutions),
              eq(modelExecutions.role, role),
              eq(modelExecutions.requesterId, actor.id),
              eq(modelExecutions.requestKey, id),
            ),
          ),
      );
      const last = prior?.attempts.at(-1);
      if (
        role === "planner" &&
        prior?.status === "uncertain" &&
        !last?.responseId &&
        saved.receipts.at(-1)?.status === "uncertain" &&
        saved.receipts.at(-1)?.id === id &&
        isDeepStrictEqual(prior.task, task)
      )
        throw new MissingOutline(
          "The outline request was interrupted before its response ID was saved.",
        );
      if (
        prior?.status === "uncertain" &&
        !last &&
        task.kind === "judge" &&
        saved.receipts.at(-1)?.id === id &&
        isDeepStrictEqual(prior.task, task)
      )
        throw new MissingJudgment(
          "The reviewer did not save a result for this claim. The original request was not repeated.",
        );
      if (
        !last ||
        !prior ||
        prior.status === "uncertain" ||
        prior.status === "running"
      )
        throw new ArticleUncertain(
          "The original model response is unconfirmed.",
        );
      if (saved.receipts.at(-1)?.status === "uncertain")
        await checkpoint(key, { ...saved, receipts: receipts(prior.attempts) });
      return validate(last);
    }
    yieldIfNeeded();
    const delegated = role === "extractor" ? "researcher" : role;
    if (
      settings.mode === "agent" &&
      task.kind === "generate" &&
      settings.delegate.some((r) => r === delegated)
    ) {
      const expiresAt = new Date(Date.now() + day);
      if (run.task?.step === key)
        throw new ArticleModelError(
          "The agent task expired. Resume to issue a new task.",
        );
      const pending = {
        id,
        step: key,
        task,
        role,
        expiresAt: expiresAt.toISOString(),
        error: null,
      };
      await access("spend.read", guard);
      throw new WriterWait([pending]);
    }
    let answer: ModelAttempt | undefined;
    let attempts: ModelAttempt[] = [];
    if (settings.mode === "batch" && task.kind === "generate") {
      const { batchModel } = await import("./article-batch");
      const result = await batchModel(
        database,
        actor,
        scope,
        vault,
        task,
        saved.batch,
        async (batch) => {
          await access("spend.write", async (tx) => {
            if (batch.status === "submitting" || batch.status === "uploading")
              await guard(tx);
            await save(tx, key, { ...saved, batch });
          });
        },
        id,
        role,
      );
      if (result) {
        answer = result;
        attempts = memo[key]?.batch?.attempts ?? [answer];
      }
    }
    if (!answer) {
      const row = reduced
        ? await models.retryTruncatedDraft(task, id, guard)
        : await models.articleRun(role, task, id, guard);
      if (row.status === "running" || isPending(row.attempts.at(-1)))
        throw new ArticleWait(
          "Awaiting model confirmation",
          new Date(Date.now() + 15000),
        );
      attempts = row.attempts;
      answer = attempts.at(-1);
      if (
        !answer ||
        row.status === "uncertain" ||
        answer.failure === "uncertain"
      ) {
        const records = receipts(attempts);
        if (answer?.failure !== "uncertain")
          records.push({
            step: key,
            provider: row.plan.primary.model,
            id,
            costMicros: null,
            status: "uncertain",
          });
        await checkpoint(key, { ...saved, receipts: records });
        if (task.kind === "judge" && !attempts.length)
          throw new MissingJudgment(
            "The reviewer did not save a result for this claim. The original request was not repeated.",
          );
        if (role === "planner" && !answer?.responseId)
          throw new MissingOutline(
            "The outline request was interrupted before its response ID was saved.",
          );
        return unconfirmed(
          "Model usage could not be confirmed. Check provider history before restarting.",
        );
      }
    }
    await checkpoint(key, {
      ...memo[key],
      receipts: receipts(attempts),
      ...(memo[key]?.batch ? { answer } : {}),
    });
    return validate(answer);
  }
  async function picture(prompt: string) {
    if (memo.picture) return memo.picture.picture ?? null;
    const receipt = {
      step: "picture",
      provider: pictureModel,
      id: requestId(run.id, "picture"),
      costMicros: null,
      status: "uncertain",
    };
    const credentials = await access("spend.write", async (tx) => {
      await guard(tx);
      const { site } = await researchSite(tx, scope);
      const connection = site?.content?.picture;
      if (
        !connection ||
        connection.owner !== actor.id ||
        connection.version !== run.context.pictureVersion ||
        site.content?.site !== input.profile.url
      )
        return null;
      const account = openPictureAccount(
        scope,
        input.profile.url,
        connection,
        vault,
      );
      await save(tx, "picture", { receipts: [receipt] });
      return account;
    });
    if (!credentials) return null;
    const svg = await generatePicture(credentials, prompt).catch(
      () => undefined,
    );
    const status = svg
      ? "complete"
      : svg === null
        ? "unavailable"
        : "uncertain";
    await access("spend.write", (tx) =>
      save(tx, "picture", {
        ...(svg && { picture: svg }),
        receipts: [
          { ...receipt, status, costMicros: svg ? pictureCostMicros : null },
        ],
      }),
    );
    return svg ?? null;
  }
  return {
    settings,
    ...(run.context.pictureVersion && { picture }),
    model(key, role, task) {
      if (role !== "judge") return execute(key, role, task, false);
      const previous = checks.get(key);
      if (previous) return previous;
      const check = execute(key, role, task, false);
      checks.set(key, check);
      return check;
    },
    async read(key, url, language) {
      const prior = memo[key]?.read;
      if (prior) return prior;
      yieldIfNeeded();
      const read = await readPage(url, language);
      await checkpoint(key, { read });
      return read;
    },
    async wait(key, ms) {
      const wake = memo[key]?.wake;
      const at = wake ? new Date(wake) : new Date(Date.now() + ms);
      if (!wake)
        await access("spend.write", (tx) =>
          save(tx, key, { wake: at.toISOString() }),
        );
      if (+at > Date.now())
        throw new ArticleWait("Waiting for a source redirect", at);
    },
    async search(key, keyword) {
      let id = memo[key]?.search;
      if (!id) {
        const quote = await keywords.quote({
          ...input.market,
          operation: "snapshot",
          fresh: true,
          depth: 20,
          limit: 100,
          keywords: [articleSearchTerm(keyword)],
        });
        const search = quote.receiptIds[0];
        if (!search)
          throw new ArticleModelError("No search receipt was issued.");
        await access("spend.write", async (tx) => {
          await guard(tx);
          await keywords.queueResearch(tx, quote, true);
          await save(tx, key, { search });
        });
        id = search;
      }
      if (!memo[key]?.receipts)
        await runKeywordJobs(database, vault, scope.projectId, provider, id);
      const [saved] = await access("spend.read", (tx) =>
        tx
          .select()
          .from(tasks)
          .where(and(matches(scope, tasks), eq(tasks.id, id))),
      );
      const row = saved && (await keywords.recoverSnapshot(saved));
      if (row?.nextAt)
        throw new ArticleWait(
          "Waiting for fresh results",
          new Date(Math.max(+row.nextAt, Date.now() + 5000)),
        );
      const previous = memo[key]?.receipts;
      const missing = !row?.response || row.status === "uncertain";
      if (!previous || (!missing && previous.at(-1)?.status === "uncertain"))
        await access("spend.write", (tx) =>
          save(tx, key, {
            search: id,
            receipts: [
              {
                step: key,
                provider: "DataForSEO",
                id,
                costMicros: row?.response?.costMicros ?? null,
                status: missing ? "uncertain" : row.status,
              },
            ],
          }),
        );
      if (!row?.response || row.status === "uncertain") {
        const message = "The search provider did not confirm usage.";
        if (previous) throw new ArticleUncertain(message);
        if (row?.status === "uncertain" && row.postedAt)
          throw new ArticleWait(
            "Rechecking the original search receipt",
            new Date(Date.now() + 60000),
          );
        return unconfirmed(message);
      }
      if (row.response.status !== "complete")
        throw new ArticleModelError(
          "Search results are unavailable. Check the provider before retrying.",
        );
      return row.response;
    },
  };
}

export async function notifyPendingWriter(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  run: ArticleRun,
  wake: (
    repo: SetupRepository,
    projectId: string,
    taskId: string,
  ) => Promise<void>,
) {
  if (run.context.settings.mode !== "agent") return;
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const pending = await access("spend.read", async (tx, role) => {
    if (role !== "owner") return;
    const { site } = await researchSite(tx, scope);
    const config = site?.content;
    if (
      !site ||
      config?.pause ||
      !config?.writerDispatch ||
      config.writer?.mode !== "agent" ||
      site.url !== run.input.profile.url
    )
      return;
    const source = sourceFor(site, actor.id);
    if (
      !source?.repo.canPublish ||
      config.writerDispatch !== sourceIdentity(source)
    )
      return;
    const [article] = await tx
      .select({ task: runs.task })
      .from(runs)
      .where(
        and(
          matches(scope, runs),
          eq(runs.id, run.id),
          eq(runs.requesterId, actor.id),
          eq(runs.status, "waiting"),
        ),
      );
    if (!article?.task || Date.parse(article.task.expiresAt) <= Date.now())
      return;
    return { repo: source.repo, taskId: article.task.id };
  });
  if (pending) await wake(pending.repo, scope.projectId, pending.taskId);
}
