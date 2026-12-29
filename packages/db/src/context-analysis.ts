import type {
  ContextAnalysis,
  ContextClaim,
  ContextPassage,
  ContextReceipt,
  ModelRoute,
} from "@repo/contracts";
import { and, eq, isNull, sql } from "drizzle-orm";
import { executionPlan } from "./automation";
import { locked, type ContextJob } from "./business-context";
import { saveReceipt } from "./checkpoint";
import {
  contextClaims,
  contextPassageId,
  contextRules,
  discussionInputs,
  discussionRules,
  extractionRules,
  extractionTask,
  interpretable,
  validatedClaims,
} from "./context-analysis-claims";
import { relatedClaims } from "./context-comparison";
import { reconcileFacts } from "./context-facts";
import { localContext } from "./context-local";
import {
  contextDocuments,
  contextSources,
  type SourceRow,
} from "./context-schema";
import { contextDigest, readSources } from "./context-store";
import type { Database } from "./index";
import { pinnedModelKey } from "./model-execution";
import { submitModel } from "./model-provider";
import { matches, type ProviderScope } from "./provider-targets";
import { setScope, type Tx, WorkspaceError } from "./tenant";
export { contextPages } from "./context-analysis-pages";

const marker = (sourceId: string, id: string) => contextDigest([sourceId, id]);
const unresolved =
  "The provider may have accepted the request. Check the original receipt before trying again.";
function allowed(s: SourceRow, route: ModelRoute) {
  return (
    s.sealed &&
    s.status === "current" &&
    !s.failures &&
    !s.sync?.withhold &&
    s.sync?.ai?.supplier === route.supplier &&
    s.sync.ai.model === route.model
  );
}

async function material(
  tx: Tx,
  scope: ProviderScope,
  source: SourceRow,
  route: ModelRoute,
) {
  const sources = await readSources(tx, scope);
  const byId = new Map(
    sources.filter((s) => allowed(s, route)).map((s) => [s.id, s]),
  );
  const documents = await tx
    .select()
    .from(contextDocuments)
    .where(
      and(matches(scope, contextDocuments), isNull(contextDocuments.retiredAt)),
    )
    .orderBy(contextDocuments.id);
  const work = new Map<string, ContextPassage>();
  const cache = new Map<string, ContextClaim[]>();
  const previous: ContextClaim[] = [];
  for (const document of documents) {
    const current = byId.get(document.sourceId);
    if (!current) continue;
    for (const passage of document.passages) {
      if (!interpretable(passage)) continue;
      const id = contextPassageId(route, passage);
      if (current.id === source.id) work.set(id, passage);
      const result = contextClaims(current, passage);
      if (!result) continue;
      cache.set(id, result);
      previous.push(...result.filter((c) => !c.uncertain));
    }
    if (current.id !== source.id) continue;
    for (const { passage } of discussionInputs(current, document.passages)) {
      const id = contextPassageId(route, passage);
      work.set(id, passage);
      const result = contextClaims(current, passage);
      if (result) cache.set(id, result);
    }
  }
  const results: ContextAnalysis["results"] = {};
  for (const id of work.keys()) {
    const existing = cache.get(id);
    if (!existing) continue;
    results[id] = existing;
    work.delete(id);
  }
  return { work, results, previous };
}

async function persist(
  tx: Tx,
  scope: ProviderScope,
  s: SourceRow,
  analysis: ContextAnalysis,
  refresh: boolean,
) {
  await tx
    .update(contextSources)
    .set({ sync: { ...s.sync, analysis, analysisRetry: false } })
    .where(eq(contextSources.id, s.id));
  if (refresh)
    await reconcileFacts(
      tx,
      scope,
      await readSources(tx, scope),
      await localContext(tx, scope),
    );
}

export function contextBatch(
  sourceId: string,
  work: Map<string, ContextPassage>,
  receipts: ContextReceipt[],
  retry: boolean,
) {
  const denied = new Set<string>();
  let unknown = false;
  const needed = new Set([...work.keys()].map((id) => marker(sourceId, id)));
  for (const receipt of receipts) {
    const uncertain =
      receipt.status === "running" || receipt.status === "unresolved";
    if (receipt.status === "running") {
      receipt.status = "unresolved";
      receipt.reason = unresolved;
    }
    if (!uncertain && (retry || receipt.status !== "failed")) continue;
    for (const id of receipt.inputs) {
      if (!needed.has(id)) continue;
      denied.add(id);
      unknown ||= uncertain;
    }
  }
  const batch = new Map<string, ContextPassage>();
  let length = 0;
  let discussions: boolean | undefined;
  for (const [id, p] of work) {
    if (denied.has(marker(sourceId, id))) continue;
    discussions ??= p.kind === "feedback";
    if (discussions !== (p.kind === "feedback")) break;
    const size = JSON.stringify(p).length;
    if (batch.size && (batch.size >= 16 || length + size > 16000)) break;
    batch.set(id, p);
    length += size;
  }
  return { batch, unknown, blocked: denied.size };
}

async function approve(
  tx: Tx,
  scope: ProviderScope,
  route: ModelRoute,
  vault: string,
) {
  const plan = await executionPlan(tx, scope, "extractor").catch(
    (error: unknown) => {
      if (
        error instanceof WorkspaceError &&
        error.code === "CONNECTION_UNAVAILABLE"
      )
        return null;
      throw error;
    },
  );
  if (
    !plan ||
    route.supplier !== plan.primary.supplier ||
    route.model !== plan.primary.model
  )
    return null;
  const key = await pinnedModelKey(tx, scope, plan.primary, vault);
  return key ? { plan, key } : null;
}

async function recordSupersededCall(
  database: Database,
  job: ContextJob,
  id: string,
  responseId: string | null,
  costMicros: number | null,
) {
  const { workspaceId, projectId, actorId, sourceId } = job;
  await database.db.transaction(async (tx) => {
    await setScope(tx, actorId, workspaceId, projectId, "");
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`,
    );
    const [row] = await tx
      .select()
      .from(contextSources)
      .where(
        and(
          matches(job, contextSources),
          eq(contextSources.id, sourceId),
          eq(contextSources.ownerId, actorId),
        ),
      );
    const analysis = row?.sync?.analysis;
    const receipt = analysis?.receipts.find((r) => r.id === id);
    if (!row || !analysis || !receipt || receipt.status !== "running") return;
    receipt.responseId = responseId;
    receipt.costMicros = costMicros;
    receipt.status =
      responseId && costMicros !== null ? "failed" : "unresolved";
    receipt.reason =
      receipt.status === "unresolved"
        ? unresolved
        : "The selection changed during extraction. Usage recorded and results discarded.";
    if (!analysis.receipts.some((r) => r.status === "running"))
      analysis.status = receipt.status;
    await tx
      .update(contextSources)
      .set({ sync: { ...row.sync, analysis } })
      .where(eq(contextSources.id, sourceId));
  });
}

export async function analyzeContext(
  database: Database,
  job: ContextJob,
  vault: string,
) {
  const start = await locked(database, job, async (tx, scope, s) => {
    const route = s.sync?.ai;
    if (!route || !allowed(s, route)) return null;
    const { work, results, previous } = await material(tx, scope, s, route);
    const receipts = s.sync?.analysis?.receipts ?? [];
    const { batch, unknown, blocked } = contextBatch(
      s.id,
      work,
      receipts,
      s.sync?.analysisRetry === true,
    );
    const authorization =
      batch.size && !unknown ? await approve(tx, scope, route, vault) : null;
    const partial = Object.values(results).some((claims) =>
      claims.some((c) => c.uncertain),
    );
    const analysis: ContextAnalysis = {
      rules: contextRules,
      receipts,
      model: route.model,
      results,
      pending: work.size,
      status: unknown
        ? "unresolved"
        : blocked
          ? "failed"
          : !work.size
            ? partial
              ? "partial"
              : "complete"
            : authorization
              ? "running"
              : "waiting",
    };
    if (!authorization) {
      await persist(tx, scope, s, analysis, true);
      return null;
    }
    const { key, plan } = authorization;
    const rules =
      batch.values().next().value?.kind === "feedback"
        ? discussionRules
        : extractionRules;
    const inputs = [...batch.keys()].map((id) => marker(s.id, id));
    const id = contextDigest([
      scope.workspaceId,
      scope.projectId,
      s.id,
      rules,
      plan.primary,
      inputs,
      receipts.length,
    ]);
    const receipt: ContextReceipt = {
      id,
      supplier: route.supplier,
      model: route.model,
      rules,
      at: new Date().toISOString(),
      status: "running",
      count: batch.size,
      inputs,
      responseId: null,
      costMicros: null,
    };
    analysis.receipts.push(receipt);
    analysis.status = "running";
    await persist(tx, scope, s, analysis, false);
    const examples = await relatedClaims(tx, scope, batch, previous);
    return {
      id,
      key,
      plan,
      batch,
      examples,
      task: extractionTask(batch, examples),
      blocked,
    };
  });
  if (!start) return { more: false };
  const { key, plan, batch, task, id, blocked } = start;
  const attempt = await submitModel(
    plan.primary,
    task,
    plan.effort,
    key,
    id,
    false,
    80_000,
  );
  const answers =
    attempt.text && !attempt.failure
      ? validatedClaims(batch, JSON.parse(attempt.text), start.examples)
      : undefined;
  const more = await saveReceipt(() =>
    locked(database, job, async (tx, scope, s) => {
      const analysis = s.sync?.analysis;
      const receipt = analysis?.receipts.find((r) => r.id === id);
      if (
        !analysis ||
        !receipt ||
        !allowed(s, plan.primary) ||
        receipt.status !== "running"
      )
        return false;
      receipt.responseId = attempt.responseId;
      receipt.costMicros = attempt.usage?.costMicros ?? null;
      if (!answers) {
        receipt.status =
          attempt.failure === "uncertain" ? "unresolved" : "failed";
        receipt.reason =
          receipt.status === "unresolved"
            ? unresolved
            : attempt.failure === "rejected"
              ? "Provider declined the request. Check the connection and quota before retrying."
              : "The model returned incomplete or unsupported facts. Review the original passages and retry.";
        analysis.status = receipt.status;
        await persist(tx, scope, s, analysis, true);
        return false;
      }
      receipt.status = Object.values(answers).some((items) =>
        items.some((c) => c.uncertain),
      )
        ? "partial"
        : "complete";
      Object.assign(analysis.results, answers);
      analysis.pending -= batch.size;
      const next = analysis.pending > blocked;
      const partial = Object.values(analysis.results).some((items) =>
        items.some((c) => c.uncertain),
      );
      analysis.status = next
        ? "running"
        : blocked
          ? "failed"
          : partial
            ? "partial"
            : "complete";
      await persist(tx, scope, s, analysis, !next);
      return next;
    }),
  );
  if (more === null)
    await saveReceipt(() =>
      recordSupersededCall(
        database,
        job,
        id,
        attempt.responseId,
        attempt.usage?.costMicros ?? null,
      ),
    );
  return { more: more === true };
}
