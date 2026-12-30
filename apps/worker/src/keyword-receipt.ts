import {
  count,
  dataForSeoTaskId,
  object,
  partialSerpCode,
  records,
  type KeywordResponse,
  type ObjectFields,
} from "@repo/contracts";
import type { KeywordPlan } from "./keyword-plan";
import {
  domainStrength,
  keywordMetrics,
  organicResults,
  searchFeatures,
} from "./keyword-results";

function micros(value: unknown) {
  if (typeof value !== "number" || value < 0) return null;
  const scaled = value * 1_000_000;
  const rounded = Math.round(scaled);
  return count(rounded) && Math.abs(scaled - rounded) < 0.000001
    ? rounded
    : null;
}

type Failure = NonNullable<KeywordResponse["failure"]>;
function reason(code: number): Failure {
  if ([401, 40100, 40104, 40207].includes(code)) return "credentials";
  if ([402, 40200, 40203, 40210].includes(code)) return "balance";
  if ([40105, 40401, 40403].includes(code)) return "expired";
  if ([429, 40101, 40202, 40209].includes(code) || code >= 50000)
    return "transient";
  if (code === 403 || code === 40201 || code === 40400) return "unavailable";
  return "invalid";
}

export function interrupted(plan: KeywordPlan, code: number): KeywordResponse {
  const failure = reason(code);
  if (plan.id)
    return {
      id: plan.id,
      status: "pending",
      failure: code ? failure : "transient",
      code,
      costMicros: plan.postedMicros,
    };
  const rejected = [400, 401, 402, 403, 422, 429].includes(code);
  return {
    id: null,
    status: rejected ? "failed" : "uncertain",
    failure: rejected ? failure : "unavailable",
    code,
    costMicros: 0,
  };
}

function readResult(
  plan: KeywordPlan,
  task: ObjectFields,
): Partial<KeywordResponse> {
  const results =
    task.result == null && task.result_count === 0 ? [] : records(task.result);
  if (
    results.length > 1 ||
    (task.result_count != null && results.length !== task.result_count)
  )
    throw new Error("Invalid result count");
  const row = results[0];
  if (plan.operation === "domain")
    return { strength: domainStrength(row ?? null) };
  if (
    !row &&
    (plan.operation === "rank" ||
      plan.operation === "live" ||
      plan.operation === "snapshot")
  )
    throw new Error("Missing search results");
  const items =
    !row || (row.items == null && row.items_count === 0)
      ? []
      : records(row.items);
  if (
    plan.operation === "rank" ||
    plan.operation === "live" ||
    plan.operation === "snapshot"
  ) {
    const search: Partial<KeywordResponse> = {
      results: organicResults(items),
      ...(plan.advanced ? searchFeatures(items) : {}),
    };
    if (task.status_code === partialSerpCode) {
      if (!search.results?.length) delete search.results;
      if (!search.aiOverview) delete search.aiOverview;
      if (!search.aiReferences?.length) delete search.aiReferences;
      if (!search.forumBlocks) delete search.forumBlocks;
      if (!search.peopleAlsoAsk?.length) delete search.peopleAlsoAsk;
      if (!search.relatedSearches?.length) delete search.relatedSearches;
    }
    return search;
  }
  return {
    metrics: keywordMetrics(items, plan.operation, plan.language),
    returned: items.length,
  };
}

export function keywordReceipt(
  plan: KeywordPlan,
  data: unknown,
): KeywordResponse {
  if (!object(data) || !count(data.status_code)) return interrupted(plan, 0);
  const total = micros(data.cost);
  if (data.status_code >= 40000 && data.tasks_count === 0 && total === 0) {
    const code = data.status_code;
    return {
      id: plan.id,
      code,
      status: plan.id ? "pending" : "failed",
      failure: reason(code),
      costMicros: plan.postedMicros,
    };
  }
  const tasks = data.tasks;
  const row = Array.isArray(tasks) && tasks.length === 1 ? tasks[0] : null;
  if (!object(row)) return interrupted(plan, data.status_code);
  const code = count(row.status_code) ? row.status_code : 0;
  const id =
    typeof row.id === "string" && dataForSeoTaskId.test(row.id) ? row.id : null;
  const billed = micros(row.cost);
  const same =
    id &&
    (!plan.id || id === plan.id) &&
    Array.isArray(row.path) &&
    row.path.join("/") === "v3/" + plan.path;
  const echoed = object(row.data) ? row.data.tag : null;
  const tagMatches = plan.tag === echoed;
  if (
    !same ||
    !tagMatches ||
    !code ||
    data.status_code !== 20000 ||
    data.tasks_count !== 1 ||
    billed === null ||
    total !== billed ||
    (plan.id && plan.postedMicros > 0 && billed > plan.postedMicros)
  ) {
    const ambiguous = interrupted(plan, code);
    if (plan.id || !same || !tagMatches) return ambiguous;
    return { ...ambiguous, id, costMicros: billed ?? total ?? 0 };
  }
  const partial =
    code === partialSerpCode &&
    (plan.operation === "snapshot" ||
      plan.operation === "live" ||
      (plan.operation === "rank" && !!plan.id));
  const costMicros =
    plan.id && ((code !== 20000 && !partial) || !billed)
      ? plan.postedMicros
      : billed;
  const receipt = { id, code, costMicros };
  if (plan.operation === "rank" && [20100, 40601, 40602].includes(code))
    return { ...receipt, status: "pending" };
  if (!partial && code >= 40000)
    return { ...receipt, status: "failed", failure: reason(code) };
  if (!partial && (code !== 20000 || (plan.operation === "rank" && !plan.id)))
    return { ...receipt, status: "uncertain", failure: "invalid" };
  try {
    const result = readResult(plan, row);
    return partial
      ? { ...receipt, ...result, status: "failed", failure: "partial" }
      : { ...receipt, ...result, status: "complete" };
  } catch {
    return {
      ...receipt,
      status: "failed",
      failure: partial ? "partial" : "invalid",
    };
  }
}
