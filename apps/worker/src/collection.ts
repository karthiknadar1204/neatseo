import { collectionEligible } from "@repo/contracts";
import {
  count,
  nonblank,
  object,
  records,
  type ObjectFields,
} from "./answer-evidence";
import { collectionTimeoutMs } from "./timeouts";
import { markets, observation } from "./collection-evidence";
import type { Completion, RequestSpec, Submission } from "./openai";

const taskId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const uncertain = { state: "unknown", error: "SUBMISSION_UNCERTAIN" } as const;

function target(input: RequestSpec) {
  const { route, question, market, language } = input;
  const location = markets.get(market)?.location;
  if (
    !location ||
    language !== "en" ||
    route.channel !== "app" ||
    route.supplier !== "dataforseo" ||
    (route.login !== "signed-out" &&
      !(
        route.login === "unknown" &&
        market === "United States" &&
        input.funding === "customer" &&
        ["app", "gemini-app", "google-overview", "google-mode"].includes(
          route.id,
        )
      )) ||
    input.purpose !== "measurement" ||
    route.search !== input.search ||
    route.model !== input.model ||
    !count(input.price.observation) ||
    input.price.observation < 4000 ||
    !collectionEligible(route.id, question)
  )
    return null;

  const fields = {
    location_code: location,
    language_code: language,
    keyword: question.replaceAll("%", "%25").replaceAll("+", "%2B"),
    tag: input.attemptId,
  };
  switch (route.id) {
    case "app":
      return {
        path: "ai_optimization/chat_gpt/llm_scraper",
        body: { ...fields, force_web_search: input.search },
      };
    case "gemini-app":
      return { path: "ai_optimization/gemini/llm_scraper", body: fields };
    case "google-mode":
      if (route.model !== "Google Search" || !input.search) return null;
      return {
        path: "serp/google/ai_mode",
        body: { ...fields, device: "desktop", resolve_goto_urls: true },
      };
    case "google-overview":
      if (route.model !== "Google Search" || !input.search) return null;
      return {
        path: "serp/google/organic",
        body: {
          ...fields,
          device: "desktop",
          resolve_goto_urls: true,
          depth: 10,
          max_crawl_pages: 1,
          resolve_poisoned_results: false,
          load_async_ai_overview: true,
        },
      };
    default:
      return null;
  }
}

function receipt(
  data: ObjectFields,
  path: string,
  attemptId: string,
  operation: "live" | "submit" | "retrieve" | "complete",
) {
  const tasks = records(data.tasks);
  const task = tasks[0];
  if (
    data.tasks_count !== 1 ||
    tasks.length !== 1 ||
    !task ||
    !nonblank(task.id) ||
    !taskId.test(task.id) ||
    !object(task.data) ||
    task.data.tag !== attemptId ||
    !Array.isArray(task.path)
  )
    return null;
  const actual = task.path.join("/");
  const organic = path === "serp/google/organic";
  const live =
    actual === "v3/" + path + "/live/advanced" ||
    (organic && actual === "v3/" + path + "/advanced/live");
  const posted = organic && actual === "v3/" + path + "/task_post";
  const retrieved =
    organic && actual === "v3/" + path + "/task_get/advanced/" + task.id;
  const valid = {
    live,
    submit: posted,
    retrieve: retrieved,
    complete: live || retrieved,
  };
  if (!valid[operation]) return null;
  return { task, id: task.id };
}

export function retryableSearchFailure(data: ObjectFields, task: ObjectFields) {
  return (
    data.status_code === 20000 &&
    data.cost === 0 &&
    task.status_code === 40101 &&
    task.cost === 0 &&
    task.result_count === 0 &&
    task.result === null
  );
}

type Plan = NonNullable<ReturnType<typeof target>>;
type Operation = "live" | "submit" | "retrieve";

async function collect(
  plan: Plan,
  key: string,
  operation: Operation,
  id: string | null,
  signal: AbortSignal,
): Promise<Submission> {
  const token = Buffer.from(key).toString("base64");
  const suffix =
    operation === "retrieve"
      ? "task_get/advanced/" + id
      : operation === "submit"
        ? "task_post"
        : "live/advanced";
  const body =
    operation === "submit" ? { ...plan.body, priority: 2 } : plan.body;
  try {
    const response = await fetch(
      "https://api.dataforseo.com/v3/" + plan.path + "/" + suffix,
      {
        method: operation === "retrieve" ? "GET" : "POST",
        headers: {
          Authorization: "Basic " + token,
          "Content-Type": "application/json",
        },
        body: operation === "retrieve" ? undefined : JSON.stringify([body]),
        redirect: "error",
        cache: "no-store",
        signal,
      },
    );
    const raw = await response.text();
    const data: unknown = JSON.parse(raw);
    if (!object(data) || raw.includes(key) || raw.includes(token))
      return uncertain;
    if (
      operation !== "retrieve" &&
      data.cost === 0 &&
      data.tasks_count === 0 &&
      count(data.status_code) &&
      data.status_code >= 40000 &&
      data.status_code < 40600
    )
      return { state: "rejected", error: "DATAFORSEO_" + data.status_code };
    if (!response.ok) return uncertain;
    const result = receipt(data, plan.path, plan.body.tag, operation);
    if (!result || (id !== null && id !== result.id)) return uncertain;
    const status = result.task.status_code;
    if (
      operation === "submit" &&
      data.status_code === 20000 &&
      data.cost === 0 &&
      result.task.cost === 0 &&
      count(status) &&
      status >= 40000
    )
      return { state: "rejected", error: "DATAFORSEO_" + status };
    if (
      operation === "submit" ||
      (operation === "retrieve" &&
        (status === 20100 || status === 40601 || status === 40602))
    ) {
      if (
        data.status_code !== 20000 ||
        (operation === "submit" && status !== 20100)
      )
        return uncertain;
      return { state: "pending", id: result.id, raw };
    }
    return { state: "final", id: result.id, raw };
  } catch {
    return uncertain;
  }
}

export async function retrieveCollection(
  input: RequestSpec,
  id: string,
  key: string,
): Promise<Submission> {
  const plan = target(input);
  if (
    !plan ||
    input.funding !== "customer" ||
    input.route.id !== "google-overview" ||
    !taskId.test(id) ||
    !/^[^:\s]+:\S+$/.test(key)
  )
    return uncertain;
  return collect(
    plan,
    key,
    "retrieve",
    id,
    AbortSignal.timeout(collectionTimeoutMs),
  );
}

export async function submitCollection(
  input: RequestSpec,
  key: string,
): Promise<Submission> {
  const plan = input.funding === "customer" ? target(input) : null;
  if (!plan) return { state: "rejected", error: "UNSUPPORTED_PLAN" };
  if (!/^[^:\s]+:\S+$/.test(key))
    return { state: "rejected", error: "PROVIDER_UNAVAILABLE" };
  const signal = AbortSignal.timeout(collectionTimeoutMs);
  if (input.route.id === "google-overview")
    return collect(plan, key, "submit", null, signal);
  const started = performance.now();
  const live = await collect(plan, key, "live", null, signal);
  if (live.state !== "final" || input.route.id !== "google-mode") return live;
  const data = JSON.parse(live.raw);
  if (
    !retryableSearchFailure(data, data.tasks[0]) ||
    performance.now() - started > collectionTimeoutMs / 2
  )
    return live;
  console.warn(
    JSON.stringify({
      event: "search_retry",
      target: input.route.id,
      attemptId: input.attemptId,
      receiptId: live.id,
      code: data.tasks[0].status_code,
    }),
  );
  await Bun.sleep(2000);
  return collect(plan, key, "live", null, signal);
}

function failure(error: string, costMicros: number | null): Completion {
  return {
    outcome: costMicros === null ? "unknown_submission" : "failed",
    costMicros,
    answer: null,
    proposals: null,
    capture: null,
    error,
  };
}

export function completeCollection(
  raw: string,
  input: RequestSpec,
): Completion {
  let cost: number | null = null;
  try {
    const plan = target(input);
    const data: unknown = JSON.parse(raw);
    if (!plan || !object(data)) return failure("INVALID_RECEIPT", null);
    const row = receipt(data, plan.path, input.attemptId, "complete");
    if (!row || data.status_code !== 20000)
      return failure("INVALID_RECEIPT", null);
    const task = row.task;
    const status = task.status_code;
    if (!count(status) || [20100, 40601, 40602].includes(status))
      return failure("SUBMISSION_UNCERTAIN", null);
    if (
      typeof task.cost !== "number" ||
      task.cost !== data.cost ||
      !count(task.cost * 1_000_000)
    )
      return failure("MISSING_USAGE", null);
    cost = task.cost * 1_000_000;
    if ([40501, 40505, 40507].includes(status))
      return { ...failure("UNSUPPORTED_PLAN", cost), outcome: "unsupported" };
    if (status !== 20000) return failure("DATAFORSEO_" + status, cost);
    const results = records(task.result);
    const result = results[0];
    if (
      data.tasks_error !== 0 ||
      task.result_count !== 1 ||
      results.length !== 1 ||
      !result ||
      result.keyword !== input.question ||
      result.location_code !== plan.body.location_code ||
      result.language_code !== input.language
    )
      return failure("INVALID_RESULT", cost);
    return observation(result, input, cost);
  } catch {
    return failure("ANALYSIS_FAILED", cost);
  }
}
