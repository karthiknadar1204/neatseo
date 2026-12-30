import {
  dataForSeoTaskId,
  object,
  rankDepthLadder,
  records,
  type KeywordInput,
  type KeywordRates,
  type KeywordResponse,
  type ObjectFields,
  type RankDepth,
} from "@repo/contracts";
import {
  keywordPlan,
  rankPlan,
  organic,
  type KeywordPlan,
} from "./keyword-plan";
import { interrupted, keywordReceipt } from "./keyword-receipt";
import { directTimeoutMs } from "./timeouts";
import {
  snapshotReceipt,
  snapshotResult,
  snapshotWindow,
} from "./keyword-recovery";

export { keywordPlan, rankPlan } from "./keyword-plan";
export { keywordReceipt } from "./keyword-receipt";
export { suggestKeywords } from "./keyword-suggest";

async function dispatch(
  key: string,
  path: string,
  task: ObjectFields | null,
  timeout: number,
) {
  if (!/^[^:\s]+:\S+$/.test(key)) return { status: 401, data: null };
  const encoded = Buffer.from(key).toString("base64");
  const response = await fetch("https://api.dataforseo.com/v3/" + path, {
    method: task ? "POST" : "GET",
    headers: {
      Authorization: "Basic " + encoded,
      "Content-Type": "application/json",
    },
    body: task ? JSON.stringify([task]) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  const raw = await response.text();
  if (!response.ok || raw.includes(encoded) || raw.includes(key))
    return { status: response.status, data: null };
  return { status: response.status, data: JSON.parse(raw) as unknown };
}

async function execute(key: string, plan: KeywordPlan) {
  try {
    const { data, status } = await dispatch(
      key,
      plan.path,
      plan.task,
      plan.task?.resolve_goto_urls === true
        ? 265000
        : plan.operation === "snapshot"
          ? directTimeoutMs
          : 25000,
    );
    return data ? keywordReceipt(plan, data) : interrupted(plan, status);
  } catch {
    return interrupted(plan, 0);
  }
}

export function retryDepths(input: KeywordInput): RankDepth[] {
  if (input.operation === "rank") return [input.depth];
  if (input.operation === "live") return rankDepthLadder(input.depth);
  return [input.depth, input.depth, input.depth];
}

export function retryableRejection(result: KeywordResponse) {
  return (
    result.status === "failed" &&
    result.costMicros === 0 &&
    (result.code === 40101 || result.code >= 50000)
  );
}

export async function runKeyword(
  key: string,
  input: KeywordInput,
): Promise<KeywordResponse> {
  const steps = retryDepths(input);
  const attempts: NonNullable<KeywordResponse["attempts"]> = [];
  for (const [i, depth] of steps.entries()) {
    if (i) await Bun.sleep(input.operation === "live" || i === 1 ? 1000 : 3000);
    const result = await execute(key, keywordPlan({ ...input, depth }));
    if (i === steps.length - 1 || !retryableRejection(result)) {
      if (input.operation === "live" && result.status === "complete")
        result.effectiveDepth = depth;
      if (attempts.length) result.attempts = attempts;
      return result;
    }
    attempts.push({ id: result.id, code: result.code, depth });
  }
  throw new Error("Missing keyword operation");
}

export function pollRank(
  key: string,
  id: string,
  postedMicros: number,
  sweep: boolean,
  tag: string,
) {
  return execute(key, rankPlan(id, postedMicros, sweep, tag));
}

export async function recoverSnapshot(
  key: string,
  input: KeywordInput,
  postedAt: Date,
): Promise<KeywordResponse | null> {
  if (input.operation !== "snapshot") return null;
  const window = snapshotWindow(postedAt, Date.now());
  if (!window) return null;
  try {
    const plan = keywordPlan(input);
    const list = await dispatch(key, "serp/id_list", window, 15000);
    const lookup = snapshotReceipt(plan, list.data);
    if (!lookup) return null;
    const result = await dispatch(key, lookup.path, null, 15000);
    return snapshotResult(plan, lookup, result.data);
  } catch {
    return null;
  }
}

async function freeLookup(key: string, path: string) {
  try {
    const { data } = await dispatch(key, path, null, 10000);
    if (!object(data) || data.status_code !== 20000 || data.tasks_error !== 0)
      return null;
    const [task] = records(data.tasks);
    if (!task || task.status_code !== 20000) return null;
    return task.result === null && task.result_count === 0
      ? []
      : records(task.result);
  } catch {
    return null;
  }
}

export function keywordRates(price: unknown): KeywordRates {
  const rates: KeywordRates = {};
  const read = (
    operation: keyof KeywordRates,
    path: string,
    perRow: boolean,
  ) => {
    const table = (path + ".priority_normal")
      .split(".")
      .reduce<unknown>(
        (node, part) => (object(node) ? node[part] : null),
        price,
      );
    if (!Array.isArray(table)) return;
    const rate = (type: string) => {
      const cost = table.find(
        (item) => object(item) && item.cost_type === type,
      )?.cost;
      if (typeof cost !== "number" || !(cost > 0)) return null;
      const micros = Math.ceil(cost * 1_000_000);
      return Number.isSafeInteger(micros * 1001) ? micros : null;
    };
    const requestMicros = rate("per_request");
    const rowMicros = perRow ? rate("per_result") : 0;
    if (requestMicros && rowMicros !== null)
      rates[operation] = { requestMicros, rowMicros };
  };
  read("domain", "backlinks.summary.live", true);
  read("overview", "dataforseo_labs.keyword_overview.live", true);
  read("suggestions", "dataforseo_labs.keyword_suggestions.live", true);
  read("related", "dataforseo_labs.related_keywords.live", true);
  read("difficulty", "dataforseo_labs.bulk_keyword_difficulty.live", true);
  read("rank", "serp.task_post", false);
  read("live", "serp.live.regular", false);
  read("snapshot", "serp.live.advanced", false);
  return rates;
}

export async function keywordPricing(key: string) {
  const row = (await freeLookup(key, "appendix/user_data"))?.[0];
  if (
    !row ||
    !object(row.money) ||
    typeof row.login !== "string" ||
    row.login.toLowerCase() !== key.split(":")[0]?.toLowerCase()
  )
    return null;
  const amount = row.money.balance;
  return typeof amount === "number" && Number.isFinite(amount)
    ? { balance: amount, rates: keywordRates(row.price) }
    : null;
}

export async function readyRanks(key: string) {
  const rows = await freeLookup(key, organic + "/tasks_ready");
  if (!rows) return null;
  return rows.flatMap((row) =>
    typeof row.id === "string" && dataForSeoTaskId.test(row.id) ? [row.id] : [],
  );
}

export async function discoverTrends(
  key: string,
  input: { target: string; location: number; language: string; tag: string },
) {
  const plan = {
    keywords: [input.target],
    location_code: input.location,
    language_code: input.language,
    time_range: "past_30_days",
    item_types: ["google_trends_queries_list"],
    tag: input.tag,
  };
  const { data } = await dispatch(
    key,
    "keywords_data/google_trends/explore/live",
    plan,
    45000,
  );
  const task = object(data) ? records(data.tasks)[0] : undefined;
  const result = records(task?.result)[0];
  const items = records(result?.items);
  const cost =
    typeof task?.cost === "number" ? Math.round(task.cost * 1e6) : null;
  const signals = items.flatMap((item) => {
    if (!object(item.data)) return [];
    return records(item.data.rising)
      .slice(0, 25)
      .flatMap((r) =>
        typeof r.query === "string"
          ? [
              {
                url:
                  "https://trends.google.com/trends/explore?" +
                  new URLSearchParams({ q: r.query, date: "today 1-m" }),
                title: r.query,
                signal:
                  "Rising search for " +
                  input.target +
                  (typeof r.value === "number" ? " · " + r.value : ""),
              },
            ]
          : [],
      );
  });
  return {
    signals,
    id: typeof task?.id === "string" ? task.id : input.tag,
    code: typeof task?.status_code === "number" ? task.status_code : 0,
    cost,
  };
}

export async function discoveryRank(key: string, input: KeywordInput) {
  const plan = keywordPlan(input);
  if (input.operation !== "live" || !plan.task)
    throw new Error("Expected a live results page");
  return execute(key, {
    ...plan,
    task: { ...plan.task, resolve_goto_urls: true },
  });
}
