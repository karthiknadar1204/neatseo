import { selectionCurrent } from "./context-selection";
import { researchSite } from "./research-site";
import type { ResearchResult } from "./research-schema";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
  CurrentUser,
  KeywordResponse,
  KeywordMetric,
} from "@repo/contracts";
import type { Database } from "./index";
import type { ResearchModel } from "./research-choices";
import type { ResearchPurchase } from "./research-engine";
import {
  researchRuns as runs,
  type ResearchRun,
  type Checkpoint,
} from "./research-schema";
import { researchAuthorization } from "./research-input";
import { databaseFailure } from "./checkpoint";
import {
  ResearchPaused,
  ResearchInterrupted,
  ResearchWaiting,
} from "./research-pause";
import { ModelBusy, modelExecution } from "./model-execution";
import { keywordService } from "./keyword-service";
import { keywordTasks as tasks, type KeywordTask } from "./keyword-schema";
import { runKeywordJobs } from "./keyword-jobs";
import { type KeywordProvider } from "./keyword-store";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { type Tx, WorkspaceError } from "./tenant";

export const incompleteCheckpoint = "INCOMPLETE_CHECKPOINT";

export function requestId(runId: string, key: string) {
  const id = createHash("sha256")
    .update(runId + "." + key)
    .digest("hex");
  return [
    id.slice(0, 8),
    id.slice(8, 12),
    "5" + id.slice(13, 16),
    "8" + id.slice(17, 20),
    id.slice(20, 32),
  ].join("-");
}
const steps: Record<string, string> = {
  "judge-search": "Reviewing Search Console demand",
  domain: "Checking domain strength",
  propose: "Proposing searches",
  overview: "Measuring proposals",
  suggestions: "Exploring related searches",
  difficulty: "Recovering missing difficulty",
  snapshot: "Comparing ranking pages",
  judge: "Qualifying opportunities",
  widen: "Exploring new subjects",
};
function stage(key: string) {
  return steps[key] ?? steps[key.split("-")[0]!] ?? key;
}

function checkpointFailure(key: string, code: string) {
  return (
    "Research stopped while saving progress for " + stage(key) + ". " + code
  );
}

export const judgmentConflict = checkpointFailure("judge", "REQUEST_CONFLICT");

type ReceiptTask = Pick<KeywordTask, "id" | "status"> & {
  costMicros: number | null;
};
function keywordReceipts(key: string, saved: Checkpoint, rows: ReceiptTask[]) {
  return rows.map((row) => {
    const cached = saved.reused.includes(row.id);
    return {
      key: stage(key),
      id: row.id,
      status: row.status,
      cached,
      costMicros: cached ? 0 : row.costMicros,
      provider: "DataForSEO",
    };
  });
}

export async function reconcileResearchReceipts(
  tx: Tx,
  scope: ProviderScope,
  runs: Pick<ResearchRun, "checkpoints">[],
) {
  const missing = runs
    .flatMap((run) => Object.entries(run.checkpoints))
    .filter(([, item]) => item.ids.length && !item.receipts.length);
  if (!missing.length) return;
  const ids = [...new Set(missing.flatMap(([, item]) => item.ids))];
  const rows = await tx
    .select({
      id: tasks.id,
      status: tasks.status,
      costMicros: sql<
        number | null
      >`(${tasks.response}->>'costMicros')::double precision`,
    })
    .from(tasks)
    .where(
      and(matches(scope, tasks), inArray(tasks.id, ids), isNull(tasks.nextAt)),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const [key, item] of missing) {
    const settled = item.ids
      .map((id) => byId.get(id))
      .filter((row) => row !== undefined);
    if (settled.length === item.ids.length)
      item.receipts = keywordReceipts(key, item, settled);
  }
}

export function researchProvider(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  provider: KeywordProvider,
  run: ResearchRun,
) {
  const { input, checkpoints } = run;
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const models = modelExecution(database, actor, scope, vault);
  const keywords = keywordService(database, actor, scope, vault, provider);
  const started = Date.now();
  const results = new Map<string, KeywordResponse>();
  const current = and(
    matches(scope, runs),
    eq(runs.id, run.id),
    eq(runs.status, "running"),
    eq(runs.nextAt, run.nextAt!),
  );
  async function checkpoint(tx: Tx, key: string, value: Checkpoint) {
    const [saved] = await tx
      .update(runs)
      .set({
        step: stage(key),
        checkpoints: sql`${runs.checkpoints} || ${JSON.stringify({ [key]: value })}::jsonb`,
      })
      .where(current)
      .returning({ id: runs.id });
    if (!saved) throw new ResearchPaused();
    checkpoints[key] = value;
  }
  async function before(tx: Tx) {
    if (Date.now() - started > 45000) throw new ResearchPaused();
    const { site, market, stored, profile, prefs } = await researchSite(
      tx,
      scope,
    );
    const settings = stored?.research;
    if (
      site?.url !== input.profile.url ||
      !profile ||
      input.profile.priority?.kind !== prefs?.priority?.kind ||
      input.profile.priority?.text !== prefs?.priority?.text ||
      JSON.stringify(input.profile.disabledTypes ?? []) !==
        JSON.stringify(prefs?.disabledTypes ?? []) ||
      market.country !== input.market.country ||
      market.language !== input.market.language ||
      (run.request.scheduled && (!settings?.enabled || site?.content?.pause)) ||
      JSON.stringify(input.profile.blockedTopics) !==
        JSON.stringify(settings?.blockedTopics ?? [])
    )
      throw new ResearchPaused("Configuration changed");
    if (
      !(await selectionCurrent(tx, scope, input.business, new Date())) ||
      (await researchAuthorization(tx, scope, vault)).authorization !==
        input.authorization
    )
      throw new ResearchPaused("Configuration changed");
  }
  async function recorded<T>(key: string, perform: () => Promise<T>) {
    const prior = checkpoints[key];
    const attempts = prior?.retries ?? 0;
    try {
      return await perform();
    } catch (error) {
      if (error instanceof ResearchInterrupted) throw error;
      if (error instanceof ModelBusy) {
        const retry = error.retryAt(attempts);
        if (!retry)
          throw new ResearchInterrupted(
            "The research model stayed busy. Retry when other model requests finish.",
          );
        await access("spend.write", (tx) =>
          checkpoint(tx, key, {
            ...(prior ?? { ids: [], reused: [], receipts: [] }),
            retries: attempts + 1,
          }),
        );
        throw new ResearchWaiting(retry, "Waiting for the research model");
      }
      const databaseError = databaseFailure(error);
      if (databaseError) {
        console.warn(
          JSON.stringify({
            event: "research_checkpoint_retry",
            stage: stage(key),
            reason: databaseError,
          }),
        );
        throw new ResearchPaused();
      }
      const saved = checkpoints[key];
      if (saved?.receipts.length) throw error;
      const retries = saved?.retries ?? 0;
      if (
        saved?.ids.length &&
        retries < 2 &&
        !(error instanceof WorkspaceError)
      ) {
        await access("spend.write", (tx) =>
          checkpoint(tx, key, { ...saved, retries: retries + 1 }),
        );
        console.warn(
          JSON.stringify({
            event: "research_receipt_retry",
            key,
            reason: error instanceof Error ? error.name : "unknown",
          }),
        );
        throw ResearchWaiting.forReceipt(new Date(Date.now() + 15000));
      }
      const code =
        error instanceof WorkspaceError ? error.code : incompleteCheckpoint;
      console.warn(
        JSON.stringify({
          event: "research_checkpoint_failed",
          stage: stage(key),
          code,
          key,
          reason: error instanceof Error ? error.name : "unknown",
        }),
      );
      throw new ResearchInterrupted(checkpointFailure(key, code));
    }
  }
  const model: ResearchModel = async (role, task, key) => {
    const id = requestId(run.id, key);
    const row = await models.guardedRun(role, task, id, async (tx) => {
      await before(tx);
      await checkpoint(tx, key, { ids: [id], reused: [], receipts: [] });
    });
    if (row.status === "running") throw ResearchWaiting.forModel();
    if (!checkpoints[key]?.receipts.length)
      await access("spend.write", (tx) =>
        checkpoint(tx, key, {
          ids: [id],
          reused: [],
          receipts: !row.attempts.length
            ? [
                {
                  key: stage(key),
                  id,
                  status: row.status,
                  cached: false,
                  costMicros: null,
                  provider: row.plan.primary.model,
                },
              ]
            : row.attempts.map((a) => ({
                key: stage(key),
                id: a.responseId ?? id,
                status: a.failure ?? "complete",
                cached: false,
                costMicros: a.usage?.costMicros ?? null,
                provider: a.actualModel ?? a.route.model,
              })),
        }),
      );
    const answer = row.attempts.at(-1);
    if (!answer || row.status === "uncertain")
      throw new Error("Unconfirmed model result");
    return answer;
  };
  const previous = new Set(
    Object.values(checkpoints).flatMap((item) => item.ids),
  );
  let replay: Promise<Map<string, KeywordTask>> | undefined;
  function readTasks(ids: string[]) {
    return access("spend.read", (tx) =>
      tx
        .select()
        .from(tasks)
        .where(and(matches(scope, tasks), inArray(tasks.id, ids))),
    );
  }
  async function loadTasks(ids: string[]) {
    if (!ids.every((id) => previous.has(id))) return readTasks(ids);
    replay ??= readTasks([...previous]).then(
      (rows) => new Map(rows.map((row) => [row.id, row])),
    );
    const cache = await replay;
    const rows = ids
      .map((id) => cache.get(id))
      .filter((row) => row !== undefined);
    if (rows.length === ids.length && rows.every((row) => !row.nextAt))
      return rows;
    return readTasks(ids);
  }

  async function reserve(
    key: string,
    request: Parameters<ResearchPurchase>[1],
  ) {
    const quote = await keywords.quote({
      ...input.market,
      ...request,
      ...(request.operation === "suggestions" && { requireDifficulty: true }),
      depth: 10,
      fresh: false,
    });
    const ids = quote.receiptIds;
    const reused = ids.slice(quote.count);
    const item = { ids, reused, receipts: [] };
    await access("spend.write", async (tx) => {
      await before(tx);
      await keywords.queueResearch(tx, quote, run.request.scheduled);
      await checkpoint(tx, key, item);
    });
    return item;
  }
  let reserving = Promise.resolve();
  function reserveInOrder(
    key: string,
    request: Parameters<ResearchPurchase>[1],
  ) {
    const pending = reserving.then(() => reserve(key, request));
    reserving = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  const purchase: ResearchPurchase = async (key, request) => {
    let saved = checkpoints[key];
    try {
      saved ??= await reserveInOrder(key, request);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      const failure: Checkpoint = {
        ids: [],
        reused: [],
        receipts: [
          {
            key: stage(key),
            id: requestId(run.id, key),
            status: error.code,
            cached: false,
            costMicros: 0,
            provider: "DataForSEO",
          },
        ],
      };
      await access("spend.write", (tx) => checkpoint(tx, key, failure));
      throw error;
    }
    if (!saved.ids.length) throw new Error(saved.receipts[0]?.status);
    const paid = saved.ids.find((id) => !saved.reused.includes(id));
    if (paid && !saved.receipts.length) {
      try {
        await runKeywordJobs(database, vault, scope.projectId, provider, paid);
      } catch (error) {
        // A rejected dispatch can still hold a paid receipt.
        console.warn(
          JSON.stringify({
            event: "research_keyword_reconcile",
            key,
            taskId: paid,
            reason:
              databaseFailure(error) ??
              (error instanceof Error ? error.name : "unknown"),
          }),
        );
      }
    }
    const rows = await loadTasks(saved.ids);
    if (rows.length !== saved.ids.length)
      throw new ResearchInterrupted("Recorded keyword receipt unavailable");
    const waiting = rows.find((row) => row.nextAt)?.nextAt;
    if (waiting) throw ResearchWaiting.forReceipt(waiting);
    const settled = ordered(rows, saved.ids);
    const index = settled.findIndex((r) => r.id === paid);
    if (
      index !== -1 &&
      !saved.receipts.length &&
      settled[index]!.status === "uncertain"
    )
      settled[index] = await keywords.recoverSnapshot(settled[index]!);
    const current = settled[index] ?? settled[0]!;
    const response: KeywordResponse = current.response
      ? { ...current.response }
      : {
          id: null,
          costMicros: 0,
          code: 0,
          status: "failed",
          failure: "unavailable",
        };
    if (request.operation === "difficulty" || request.operation === "overview")
      response.metrics = mergedDifficulty(settled, request.keywords);
    if (request.operation === "suggestions" && response.metrics)
      response.metrics = response.metrics.slice(0, request.limit);
    if (!saved.receipts.length)
      await access("spend.write", (tx) =>
        checkpoint(tx, key, {
          ...saved,
          receipts: keywordReceipts(
            key,
            saved,
            settled.map((row) => ({
              ...row,
              costMicros: row.response?.costMicros ?? null,
            })),
          ),
        }),
      );
    results.set(key, response);
    return {
      response,
      cached: !paid,
      settledAt: +(current.settledAt ?? current.createdAt),
    };
  };
  function saveDemand(result: ResearchResult) {
    return access("spend.write", async (tx) => {
      const [changed] = await tx
        .update(runs)
        .set({ result })
        .where(current)
        .returning({ id: runs.id });
      if (!changed) throw new ResearchPaused();
    });
  }
  const runModel: ResearchModel = (role, task, key) =>
    recorded(key, () => model(role, task, key));
  const runPurchase: ResearchPurchase = (key, request) =>
    recorded(key, () => purchase(key, request));
  return { model: runModel, purchase: runPurchase, results, saveDemand };
}
function ordered(rows: KeywordTask[], ids: string[]) {
  const map = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => map.get(id)!);
}

export function mergedDifficulty(
  rows: Pick<KeywordTask, "input" | "response">[],
  keywords: string[],
) {
  const scores = new Map<string, KeywordMetric | undefined>();
  for (const row of rows) {
    const values = new Map(row.response?.metrics?.map((m) => [m.keyword, m]));
    for (const keyword of row.input.keywords)
      if (!scores.has(keyword)) scores.set(keyword, values.get(keyword));
  }
  return keywords.flatMap((k) => scores.get(k) ?? []);
}
