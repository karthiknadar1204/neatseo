import { count, object, type ObjectFields } from "./answer-evidence";
import { collectionPlan } from "./collection-target";
import type { RequestSpec } from "./openai";
import { collectionTimeoutMs } from "./timeouts";

const origin = "https://api.dataforseo.com/v3/";
const listLimit = 1000;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function utc(ms: number) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " +00:00";
}

function singleTask(data: unknown, expectedCost: number) {
  if (
    !object(data) ||
    data.status_code !== 20000 ||
    data.cost !== expectedCost ||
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
    task.cost !== expectedCost ||
    !Array.isArray(task.result) ||
    task.result_count !== task.result.length
  )
    return null;
  return task;
}

function accepted(status: unknown) {
  return status === 20000 || status === "20000";
}

function taskPath(path: string) {
  return path.endsWith("/llm_responses") ? "/task_get" : "/task_get/advanced";
}

function receipt(row: unknown, path: string, input: RequestSpec) {
  if (!object(row) || !object(row.metadata)) return null;
  const {
    id,
    url,
    status,
    cost,
    metadata: { tag, keyword },
  } = row;
  const plan = collectionPlan(input);
  if (plan?.path !== path) return null;
  const response = "user_prompt" in plan.body;
  const suffix = response
    ? "live"
    : path === "serp/google/organic"
      ? "task_post"
      : "live/advanced";
  const metadata = row.metadata;
  if (
    typeof id !== "string" ||
    !uuid.test(id) ||
    url !== "v3/" + path + "/" + suffix ||
    !accepted(status) ||
    typeof cost !== "number" ||
    cost <= 0 ||
    !count(Math.round(cost * 1_000_000)) ||
    Math.round(cost * 1_000_000) / 1_000_000 !== cost ||
    tag !== input.attemptId ||
    (response
      ? !Object.entries(plan.body).every(
          ([key, value]) => metadata[key] === value,
        )
      : keyword !== input.question)
  )
    return null;
  return {
    id,
    url,
    status,
    cost,
    metadata: response ? plan.body : { tag, keyword },
  };
}

export function recoveryReceipt(data: unknown, input: RequestSpec) {
  const plan = input.funding === "customer" && collectionPlan(input);
  const task = singleTask(data, 0);
  if (
    !plan ||
    !task ||
    !Array.isArray(task.result) ||
    task.result.length >= listLimit ||
    !task.result.every(object)
  )
    return null;
  const matches = task.result.filter(
    (row) =>
      object(row.metadata) &&
      row.metadata.tag === input.attemptId &&
      accepted(row.status),
  );
  return matches.length === 1 ? receipt(matches[0], plan.path, input) : null;
}

export function readRecoveryCost(
  data: ObjectFields,
  task: ObjectFields,
  path: string,
  input: RequestSpec,
): number | null {
  const row = receipt(data.recovery, path, input);
  const request = task.data;
  if (
    !row ||
    input.funding !== "customer" ||
    singleTask(data, path.startsWith("serp/") ? row.cost : 0)?.id !== row.id ||
    task.id !== row.id ||
    !object(request) ||
    request.tag !== input.attemptId ||
    !Array.isArray(task.path) ||
    !Array.isArray(task.result) ||
    task.result.length !== 1 ||
    !object(task.result[0]) ||
    (input.route.channel === "api"
      ? !Object.entries(row.metadata).every(
          ([key, value]) => request[key] === value,
        )
      : task.result[0].keyword !== input.question)
  )
    return null;
  const expected = "v3/" + path + taskPath(path);
  const actual = task.path.join("/");
  if (
    actual !== expected + "/" + row.id &&
    !(path === "serp/google/ai_mode" && actual === expected)
  )
    return null;
  return row.cost;
}

export async function recoverCollection(
  input: RequestSpec,
  key: string,
  submittedAt: string,
): Promise<{ id: string; raw: string } | null> {
  const plan = input.funding === "customer" && collectionPlan(input);
  const submitted = Date.parse(submittedAt);
  const now = Date.now();
  if (
    !plan ||
    !Number.isFinite(submitted) ||
    submitted > now ||
    !/^[^:\s]+:\S+$/.test(key)
  )
    return null;
  const token = Buffer.from(key).toString("base64");
  const options = {
    headers: {
      Authorization: "Basic " + token,
      "Content-Type": "application/json",
    },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(35_000),
  } as const;
  try {
    const [api] = plan.path.split("/");
    const list = await fetch(origin + api + "/id_list", {
      ...options,
      method: "POST",
      body: JSON.stringify([
        {
          datetime_from: utc(submitted - collectionTimeoutMs),
          datetime_to: utc(Math.min(now, submitted + collectionTimeoutMs)),
          include_metadata: true,
          limit: listLimit,
        },
      ]),
    });
    if (!list.ok) return null;
    const recovery = recoveryReceipt(await list.json(), input);
    if (!recovery) return null;
    const response = await fetch(
      origin + plan.path + taskPath(plan.path) + "/" + recovery.id,
      {
        ...options,
        method: "GET",
      },
    );
    if (!response.ok) return null;
    const data: unknown = await response.json();
    const task = singleTask(
      data,
      plan.path.startsWith("serp/") ? recovery.cost : 0,
    );
    if (!object(data) || !task || "recovery" in data) return null;
    const recovered = { ...data, recovery };
    if (readRecoveryCost(recovered, task, plan.path, input) === null)
      return null;
    const raw = JSON.stringify(recovered);
    if (raw.includes(key) || raw.includes(token)) return null;
    return { id: recovery.id, raw };
  } catch {
    return null;
  }
}
