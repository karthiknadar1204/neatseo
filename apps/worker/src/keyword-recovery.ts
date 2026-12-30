import { dataForSeoTaskId, object, type ObjectFields } from "@repo/contracts";
import { organic, rankPlan, type KeywordPlan } from "./keyword-plan";
import { keywordReceipt } from "./keyword-receipt";
import { collectionTimeoutMs } from "./timeouts";

const listLimit = 1000;

export function snapshotWindow(postedAt: Date, now: number) {
  const sent = postedAt.getTime();
  if (!Number.isFinite(sent) || sent > now) return null;
  const utc = (ms: number) =>
    new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " +00:00";
  return {
    datetime_from: utc(sent - collectionTimeoutMs),
    datetime_to: utc(Math.min(now, sent + collectionTimeoutMs)),
    include_metadata: true,
    limit: listLimit,
  };
}

function matches(plan: KeywordPlan, metadata: unknown) {
  return (
    plan.task !== null &&
    object(metadata) &&
    Object.entries(plan.task).every(([key, value]) => metadata[key] === value)
  );
}

function single(data: unknown, cost: number): ObjectFields | null {
  if (
    !object(data) ||
    data.status_code !== 20000 ||
    data.cost !== cost ||
    data.tasks_count !== 1 ||
    data.tasks_error !== 0 ||
    !Array.isArray(data.tasks) ||
    data.tasks.length !== 1
  )
    return null;
  const [task] = data.tasks;
  if (
    !object(task) ||
    task.status_code !== 20000 ||
    task.cost !== cost ||
    !Array.isArray(task.result) ||
    task.result_count !== task.result.length
  )
    return null;
  return task;
}

export function snapshotReceipt(plan: KeywordPlan, data: unknown) {
  const rows = single(data, 0)?.result;
  if (
    plan.operation !== "snapshot" ||
    !Array.isArray(rows) ||
    rows.length >= listLimit ||
    !rows.every(object)
  )
    return null;
  const found = rows.filter(
    (row) =>
      object(row.metadata) &&
      row.metadata.tag === plan.tag &&
      (row.status === 20000 || row.status === "20000"),
  );
  const [row] = found;
  if (
    found.length !== 1 ||
    !row ||
    typeof row.id !== "string" ||
    !dataForSeoTaskId.test(row.id) ||
    (row.url !== "v3/" + plan.path &&
      !(
        row.url === "v3/" + organic + "/task_get/advanced" &&
        object(row.metadata) &&
        row.metadata.function === "live"
      )) ||
    !matches(plan, row.metadata) ||
    typeof row.cost !== "number" ||
    row.cost < 0
  )
    return null;
  const cost = Math.round(row.cost * 1_000_000);
  if (!Number.isSafeInteger(cost) || cost / 1_000_000 !== row.cost) return null;
  return rankPlan(row.id, cost, true, plan.tag);
}

export function snapshotResult(
  plan: KeywordPlan,
  lookup: KeywordPlan,
  data: unknown,
) {
  if (lookup.postedMicros === 0) {
    if (
      !object(data) ||
      data.status_code !== 20000 ||
      data.tasks_error !== 1 ||
      data.cost !== 0 ||
      !Array.isArray(data.tasks)
    )
      return null;
    const [task] = data.tasks;
    if (
      !object(task) ||
      !matches(plan, task.data) ||
      task.result_count !== 0 ||
      task.result !== null
    )
      return null;
    const failure = keywordReceipt(lookup, data);
    return failure.status === "failed" &&
      failure.code >= 40000 &&
      failure.costMicros === 0
      ? failure
      : null;
  }
  const task = single(data, lookup.postedMicros / 1_000_000);
  if (!task || !matches(plan, task.data) || task.result_count !== 1)
    return null;
  const result = keywordReceipt(lookup, data);
  return result.status === "complete" &&
    result.id === lookup.id &&
    result.costMicros === lookup.postedMicros
    ? result
    : null;
}
