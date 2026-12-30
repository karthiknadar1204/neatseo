import { and, eq, inArray, sql } from "drizzle-orm";
import {
  resourceId,
  type ArticleDetail,
  type ModelAttempt,
  type ModelTask,
  type ProviderTrace,
  type TraceQuery,
} from "@repo/contracts";
import { articleRuns, type ArticleStep } from "./article-schema";
import { keywordTasks } from "./keyword-schema";
import { modelExecutions } from "./model-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { researchRuns } from "./research-schema";
import { articleRequestId } from "./trace-previews";
import { requestId, reconcileResearchReceipts } from "./research-provider";
import { required, type Tx } from "./tenant";
import { keywordSections } from "./provider-trace-keyword";
import { modelSections, type PageSource } from "./provider-trace-model";

type Receipt = ArticleDetail["receipts"][number] & { cached?: boolean };
type Context = { tx: Tx; scope: ProviderScope; requester: string };
function summary(receipt: Receipt): ProviderTrace {
  return {
    step: receipt.step,
    receipt: receipt.id,
    provider: receipt.provider,
    status: receipt.status,
    costMicros: receipt.costMicros,
    cached: receipt.cached ?? false,
    startedAt: null,
    durationMs: null,
    searchCalls: null,
    inputTokens: null,
    outputTokens: null,
    unavailable: "This receipt has no matching saved request details.",
    sections: [],
  };
}

export async function reconcileArticleSearches(
  { tx, scope, requester }: Context,
  receipts: Receipt[],
) {
  const pending = receipts.filter(
    (r) =>
      r.status === "uncertain" &&
      r.provider === "DataForSEO" &&
      resourceId.safeParse(r.id).success,
  );
  if (!pending.length) return;
  const rows = await tx
    .select({
      id: keywordTasks.id,
      status: keywordTasks.status,
      costMicros: sql<number>`(${keywordTasks.response}->>'costMicros')::integer`,
    })
    .from(keywordTasks)
    .where(
      and(
        matches(scope, keywordTasks),
        eq(keywordTasks.requesterId, requester),
        inArray(
          keywordTasks.id,
          pending.map((r) => r.id),
        ),
        inArray(keywordTasks.status, ["complete", "failed"]),
        sql`${keywordTasks.response}->>'id' is not null`,
      ),
    );
  for (const receipt of pending) {
    const settled = rows.find((r) => r.id === receipt.id);
    if (settled) {
      receipt.status = settled.status;
      receipt.costMicros = settled.costMicros;
    }
  }
}

async function keywordTrace(
  { tx, scope, requester }: Context,
  trace: ProviderTrace,
) {
  if (!resourceId.safeParse(trace.receipt).success) return trace;
  const [task] = await tx
    .select({
      input: keywordTasks.input,
      response: keywordTasks.response,
      createdAt: keywordTasks.createdAt,
      settledAt: keywordTasks.settledAt,
    })
    .from(keywordTasks)
    .where(
      and(
        matches(scope, keywordTasks),
        eq(keywordTasks.requesterId, requester),
        eq(keywordTasks.id, trace.receipt),
      ),
    );
  if (!task) return trace;
  const response = task.response;
  return {
    ...trace,
    ...(trace.status === "uncertain" &&
      response?.id &&
      (response.status === "complete" || response.status === "failed") && {
        status: response.status,
        costMicros: response.costMicros,
      }),
    startedAt: task.createdAt.toISOString(),
    durationMs:
      !trace.cached && task.settledAt
        ? task.settledAt.getTime() - task.createdAt.getTime()
        : null,
    sections: keywordSections(task.input, task.response),
    unavailable: task.response
      ? null
      : "The provider returned no saved result for this task.",
  };
}

async function archivedTrace(
  { tx, scope, requester }: Context,
  trace: ProviderTrace,
): Promise<ProviderTrace> {
  if (!resourceId.safeParse(trace.receipt).success) return trace;
  const [run] = await tx
    .select({
      createdAt: modelExecutions.createdAt,
      attempts: sql<
        Array<
          Pick<ModelAttempt, "durationMs" | "usage" | "failure"> & {
            provider: string;
          }
        >
      >`(
      select jsonb_agg(jsonb_build_object(
        'provider',coalesce(a->>'actualModel',a#>>'{route,model}'),
        'durationMs',a->'durationMs','usage',a->'usage','failure',a->'failure'
      )) from jsonb_array_elements(${modelExecutions.attempts}) a
    )`,
    })
    .from(modelExecutions)
    .where(
      and(
        matches(scope, modelExecutions),
        eq(modelExecutions.requesterId, requester),
        eq(modelExecutions.role, "patcher"),
        eq(modelExecutions.requestKey, trace.receipt),
      ),
    );
  if (
    !run?.attempts?.length ||
    run.attempts.reduce(
      (total, row) => total + (row.usage?.costMicros ?? 0),
      0,
    ) !== trace.costMicros
  )
    return trace;
  const total = (field: "inputTokens" | "outputTokens" | "searchCalls") =>
    run.attempts.every((a) => a.usage)
      ? run.attempts.reduce((sum, a) => sum + (a.usage?.[field] ?? 0), 0)
      : null;
  return {
    ...trace,
    startedAt: run.createdAt.toISOString(),
    inputTokens: total("inputTokens"),
    outputTokens: total("outputTokens"),
    searchCalls: total("searchCalls"),
    unavailable: null,
    sections: [
      {
        title: "Attempts",
        kind: "attempts",
        items: run.attempts.map((row, index) => ({
          label: "Attempt " + (index + 1),
          value: row.provider,
          detail: row.failure ?? "Complete",
          durationMs: row.durationMs,
        })),
      },
    ],
  };
}

type Execution = {
  task: ModelTask | null;
  attempts: ModelAttempt[];
  startedAt: string | null;
  source: PageSource | null;
  key: string;
};

function modelTrace(
  trace: ProviderTrace,
  execution: Execution,
  index: number,
  request: string,
): ProviderTrace {
  const attempt = execution.attempts[index];
  if (
    !attempt ||
    (attempt.responseId ?? request) !== trace.receipt ||
    (attempt.actualModel ?? attempt.route.model) !== trace.provider ||
    (attempt.failure ?? "complete") !== trace.status
  )
    return trace;
  return {
    ...trace,
    startedAt: execution.startedAt,
    durationMs: trace.provider === "agent" ? null : attempt.durationMs,
    searchCalls: attempt.usage?.searchCalls ?? null,
    inputTokens: attempt.usage?.inputTokens ?? null,
    outputTokens: attempt.usage?.outputTokens ?? null,
    sections: modelSections(
      execution.task,
      attempt,
      execution.source,
      execution.key,
      execution.attempts,
    ),
    unavailable: null,
  };
}

async function savedModel(
  { tx, scope, requester }: Context,
  trace: ProviderTrace,
  request: string,
  index: number,
  extraction: string | null,
  key: string,
) {
  const executions = modelExecutions;
  const sameProject = and(
    matches(scope, executions),
    eq(executions.requesterId, requester),
  );
  const [row] = await tx
    .select({
      task: executions.task,
      attempts: executions.attempts,
      createdAt: executions.createdAt,
    })
    .from(executions)
    .where(and(sameProject, eq(executions.requestKey, request)));
  if (!row) return;
  let source: PageSource | null = null;
  if (extraction) {
    const [pair] = await tx
      .select({
        url: sql<string | null>`${executions.task}#>>'{state,url}'`,
        title: sql<string | null>`${executions.task}#>>'{state,title}'`,
      })
      .from(executions)
      .where(and(sameProject, eq(executions.requestKey, extraction)));
    source = pair ?? null;
  }
  return modelTrace(
    trace,
    { ...row, startedAt: row.createdAt.toISOString(), source, key },
    index,
    request,
  );
}

export async function researchTrace(
  context: Context,
  id: string,
  query: TraceQuery,
) {
  const { tx, scope, requester } = context;
  const [run] = await tx
    .select({ checkpoints: researchRuns.checkpoints })
    .from(researchRuns)
    .where(
      and(
        matches(scope, researchRuns),
        eq(researchRuns.requesterId, requester),
        eq(researchRuns.id, id),
      ),
    );
  await reconcileResearchReceipts(tx, scope, [required(run)]);
  const rows = Object.entries(required(run).checkpoints).flatMap(
    ([key, checkpoint]) =>
      checkpoint.receipts.flatMap((receipt, index) =>
        receipt.key === query.step && receipt.id === query.receipt
          ? [{ key, checkpoint, receipt, index }]
          : [],
      ),
  );
  const { key, checkpoint, receipt, index } = required(
    rows[Number(query.attempt ?? 0)],
  );
  const trace = summary({ ...receipt, step: receipt.key });
  if (receipt.provider === "DataForSEO")
    return checkpoint.ids.includes(receipt.id)
      ? keywordTrace(context, trace)
      : trace;
  const request = requestId(id, key);
  if (!checkpoint.ids.includes(request)) return trace;
  return (await savedModel(context, trace, request, index, null, key)) ?? trace;
}

type Match = {
  key: string;
  index: number;
  receipt: Receipt;
  retry: number | null;
  extractionRetry: number | null;
  answer: ArticleStep["answer"] | null;
  batch: Pick<
    NonNullable<ArticleStep["batch"]>,
    "attempts" | "startedAt"
  > | null;
};

export async function articleTrace(
  context: Context,
  id: string,
  query: TraceQuery,
  url: string,
) {
  const { tx, scope, requester } = context;
  const memo = articleRuns.memo;
  const pair = query.step.replace(/-review-\d+$/, "-extract");
  const [run] = await tx
    .select({
      match: sql<Match | null>`(select jsonb_build_object(
      'key', m.key, 'index', r.ordinality - 1, 'receipt', r.receipt,
      'retry', m.value->'retry', 'extractionRetry', ${memo}->${pair}::text->'retry',
      'answer', m.value->'answer', 'batch', m.value->'batch'
    ) from jsonb_each(${memo}) m,
      jsonb_array_elements(m.value->'receipts') with ordinality r(receipt,ordinality)
      where r.receipt->>'step'=${query.step} and r.receipt->>'id'=${query.receipt}
      offset ${Number(query.attempt ?? 0)} limit 1)`,
    })
    .from(articleRuns)
    .where(
      and(
        matches(scope, articleRuns),
        eq(articleRuns.requesterId, requester),
        eq(articleRuns.id, id),
        sql`${articleRuns.input}#>>'{profile,url}'=${url}`,
      ),
    );
  const { key, index, receipt, retry, extractionRetry, answer, batch } =
    required(run?.match);
  const trace = summary(receipt);
  if (receipt.provider === "DataForSEO") return keywordTrace(context, trace);
  if (receipt.status === "recorded" && key === "previous-" + receipt.id)
    return archivedTrace(context, trace);
  const request = articleRequestId(id, receipt.step, key, retry);
  const extraction =
    pair !== query.step
      ? requestId(id, pair + (extractionRetry ? "." + extractionRetry : ""))
      : null;
  const saved = await savedModel(
    context,
    trace,
    request,
    index,
    extraction,
    receipt.step,
  );
  if (saved) return saved;
  if (!batch && !answer) return trace;
  return modelTrace(
    trace,
    {
      task: null,
      attempts: batch?.attempts ?? (answer ? [answer] : []),
      startedAt: batch?.startedAt ?? null,
      source: null,
      key: receipt.step,
    },
    index,
    request,
  );
}
