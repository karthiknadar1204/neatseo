import { and, DrizzleQueryError, gte, ne, sql } from "drizzle-orm";
import { databaseFailure } from "./checkpoint";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { JudgmentUnavailable } from "./article-runtime";
import { writerTasks } from "./article-task";
import { day } from "./keyword-rules";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export type FailureKind =
  "quality" | "unreadable" | "infra" | "exhausted" | "uncertain";

export function scheduledArticle({ context }: ArticleRun) {
  return (
    context.check?.manual === false &&
    context.previous !== "review" &&
    !context.verification?.manual
  );
}
export type ArticleRecovery = {
  stage: ArticleRun["stage"];
  attempts: number;
  failure?: FailureKind;
  slot?: "returned" | "grace" | "spent";
};

export function cheapUnreadable(run: ArticleRun) {
  let cost = 0;
  for (const step of Object.values(run.memo)) {
    for (const item of step.receipts ?? []) {
      if (item.costMicros === null && item.status === "complete") return false;
      cost += item.costMicros ?? 0;
    }
  }
  return run.stage === "research" && cost < 10000;
}

export function failureAttempt(row: ArticleRun) {
  const prior = row.context.recovery;
  return prior?.stage === row.stage ? prior.attempts + 1 : 1;
}

export function articleDatabaseFailure(
  stage: ArticleRun["stage"],
  error: unknown,
) {
  const failure = databaseFailure(error);
  if (failure || stage !== "verify" || !(error instanceof DrizzleQueryError))
    return failure;
  const cause = error.cause;
  if (
    !cause ||
    cause.name !== "Error" ||
    ("code" in cause && /^[0-9A-Z]{5}$/.test(String(cause.code)))
  )
    return null;
  return "interrupted verification query";
}

export function providerFailure(row: ArticleRun, error: unknown) {
  if (error instanceof JudgmentUnavailable) return true;
  if (
    Object.entries(row.memo).some(
      ([key, step]) =>
        !key.startsWith("previous-") &&
        ["unavailable", "rejected", "failed"].includes(
          step.receipts?.at(-1)?.status ?? "",
        ),
    )
  )
    return true;
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      /fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN|HTTP (?:401|403|429|5\d\d)|temporarily unavailable|credential is missing/i.test(
        error.message,
      ))
  );
}

export function retryArticle(row: ArticleRun, manual: boolean) {
  const memo = structuredClone(row.memo);
  for (const [key, step] of Object.entries(memo)) {
    if (
      key.startsWith("previous-") ||
      (row.stage === "verify" && step.search) ||
      step.batch ||
      step.answer ||
      memo[key + "-shorter"]
    )
      continue;
    const status = step.receipts?.at(-1)?.status;
    if (status === "uncertain") continue;
    if (
      (status && status !== "complete") ||
      (manual &&
        row.status === "failed" &&
        row.stage === "plan" &&
        key === "plan-2")
    ) {
      memo["previous-" + key + "-" + (step.retry ?? 0)] = {
        receipts: step.receipts,
      };
      memo[key] = { retry: (step.retry ?? 0) + 1 };
    }
  }
  if (manual && row.task)
    for (const task of writerTasks(row.task))
      memo[task.step] = { retry: (memo[task.step]?.retry ?? 0) + 1 };
  return memo;
}

export async function attemptOutcome(
  tx: Tx,
  scope: ProviderScope,
  row: ArticleRun,
  failure: FailureKind,
) {
  const [prior] = await tx
    .select({
      tried: sql<boolean>`count(*) filter (where ${runs.status} = 'completed' or
      (${runs.status} = 'parked' and ${runs.context}#>>'{recovery,slot}' is distinct from 'returned')) > 0`,
      same: sql<number>`count(*) filter (where ${runs.ideaId} = ${row.ideaId}
      and ${runs.context}#>>'{recovery,failure}' = ${failure})::int`,
    })
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        ne(runs.id, row.id),
        sql`${runs.input}#>>'{profile,url}' = ${row.input.profile.url}`,
      ),
    );
  const retry =
    (prior?.same ?? 0) + 1 <
    (failure === "infra" ? 3 : failure === "exhausted" ? 2 : 1);
  const slot =
    failure === "infra" || failure === "unreadable"
      ? "returned"
      : !prior?.tried && row.context.previous !== "review"
        ? "grace"
        : "spent";
  const recovery: ArticleRecovery = {
    failure,
    stage: row.stage,
    attempts: failureAttempt(row),
    slot,
  };
  return { retry, recovery };
}

export async function priorStarts(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  now: Date,
) {
  const rows = await tx
    .select({ at: runs.createdAt, status: runs.status })
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        gte(runs.createdAt, new Date(+now - 7 * day)),
        sql`${runs.input}#>>'{profile,url}' = ${site}`,
        sql`${runs.context}->>'previous' <> 'review' and (
          (${runs.status} = 'parked' and ${runs.context}#>>'{recovery,slot}' = 'spent') or
          (${runs.status} = 'completed' and ${runs.editorial}->>'state' = 'discarded'
            and ${runs.context}#>>'{recovery,slot}' is distinct from 'grace')
        )`,
      ),
    );
  return rows;
}
