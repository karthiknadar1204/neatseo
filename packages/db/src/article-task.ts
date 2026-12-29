import type { WriterTask } from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import { executionPlan } from "./automation";
import { unconfirmed } from "./model-provider";
import {
  articleRuns as runs,
  type ArticleRun,
  type PendingWriter,
} from "./article-schema";
import { type Tx, required } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { executionRoles } from "@repo/contracts";

export function writerTasks(pending: PendingWriter): WriterTask[] {
  const { remaining, ...task } = pending;
  return [task, ...(remaining ?? [])];
}

export function writerQueue(tasks: WriterTask[]): PendingWriter {
  const [first, ...remaining] = tasks;
  return { ...required(first), ...(remaining.length && { remaining }) };
}

export async function articleTaskAnswer(
  tx: Tx,
  scope: ProviderScope,
  row: ArticleRun,
  pending: WriterTask,
  answer: string,
) {
  const other = writerTasks(required(row.task)).filter(
    (t) => t.id !== pending.id,
  );
  const task = pending.task;
  if (task.kind !== "generate") throw new Error("Unexpected review task");
  const text = answer
    .trim()
    .replace(/^```(?:json|markdown|svg|xml)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const where = and(matches(scope, runs), eq(runs.id, row.id));
  let valid = !!text;
  if (task.format === "json") {
    try {
      valid = typeof JSON.parse(text) === "object" && text !== "null";
    } catch {
      valid = false;
    }
  }
  if (task.format === "svg") valid = /^<svg[\s>]/i.test(text);
  if (!valid) {
    const failed = !!pending.error;
    const message = "Return a valid " + task.format + " response.";
    await tx
      .update(runs)
      .set({
        updatedAt: new Date(),
        task: writerQueue([{ ...pending, error: message }, ...other]),
        ...(failed
          ? row.context.check && !row.context.verification?.manual
            ? { status: "queued" as const, reason: message, nextAt: new Date() }
            : { status: "failed" as const, reason: message, nextAt: null }
          : {}),
      })
      .where(where);
    return {
      status: failed ? ("failed" as const) : ("retry" as const),
      message,
    };
  }
  const role = required(executionRoles.find((r) => r === pending.role));
  const plan = required(await executionPlan(tx, scope, role));
  const memo = row.memo;
  memo[pending.step] = {
    answer: {
      ...unconfirmed(plan.primary, 0, null),
      failure: null,
      actualModel: "agent",
      responseId: pending.id,
      text,
    },
    receipts: [
      {
        step: pending.step,
        provider: "agent",
        id: pending.id,
        costMicros: 0,
        status: "complete",
      },
    ],
  };
  await tx
    .update(runs)
    .set({
      updatedAt: new Date(),
      nextAt: other.length ? new Date(other[0]!.expiresAt) : new Date(),
      memo,
      task: other.length ? writerQueue(other) : null,
      status: other.length ? "waiting" : "queued",
      reason: null,
    })
    .where(where);
  return {
    status: "submitted" as const,
    message: other.length
      ? "Waiting for remaining writer tasks."
      : "Article queued for continuation.",
  };
}
