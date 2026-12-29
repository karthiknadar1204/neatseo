import { expect, test } from "bun:test";
import {
  readRecoveryCost,
  recoverCollection,
  recoveryReceipt,
} from "../src/collection-recovery";
import type { RequestSpec } from "../src/openai";

function measurement(id: string): RequestSpec {
  const model = id.startsWith("google-") ? "Google Search" : "Web app";
  return {
    route: {
      id,
      assistant: id,
      model,
      channel: "app",
      supplier: "dataforseo",
      search: true,
      capabilityVersion: 2,
      login: "unknown",
    },
    purpose: "measurement",
    funding: "customer",
    model,
    repeat: 1,
    language: "en",
    market: "United States",
    search: true,
    attemptId: crypto.randomUUID(),
    question: "Where can I find a used bicycle?",
    instructions: "",
    inputTokens: 1024,
    outputTokens: 512,
    entities: [],
    price: {
      id: id + "-v1",
      currency: "USD",
      input: 0,
      output: 0,
      search: 0,
      observation: 4000,
      judgment: 0,
      rendering: 0,
    },
  };
}

function receipt(input: RequestSpec, path: string) {
  return {
    id: crypto.randomUUID(),
    url: "v3/" + path,
    metadata: { tag: input.attemptId, keyword: input.question },
    status: "20000",
    cost: 0.004,
  };
}

function response(result: object[]) {
  return {
    status_code: 20000,
    tasks_count: 1,
    tasks_error: 0,
    cost: 0,
    tasks: [
      { status_code: 20000, cost: 0, result_count: result.length, result },
    ],
  };
}

test("one exact submission supplies the original cost for a free GET on each channel", () => {
  for (const [route, path, method] of [
    ["app", "ai_optimization/chat_gpt/llm_scraper", "live/advanced"],
    ["gemini-app", "ai_optimization/gemini/llm_scraper", "live/advanced"],
    ["google-mode", "serp/google/ai_mode", "live/advanced"],
    ["google-overview", "serp/google/organic", "task_post"],
  ] as const) {
    const input = measurement(route);
    const original = receipt(input, path + "/" + method);
    if (route === "google-overview")
      expect(
        recoveryReceipt(response([{ ...original, status: 20100 }]), input),
      ).toBeNull();
    const unrelated = receipt(measurement(route), path + "/" + method);
    const history = response([
      unrelated,
      { ...original, status: "40101", cost: 0 },
      { ...original, metadata: { ...original.metadata, device: "desktop" } },
    ]);
    const recovery = recoveryReceipt(history, input);
    expect(recovery).toEqual(original);
    const get = response([{ keyword: input.question }]);
    if (path.startsWith("serp/")) get.cost = original.cost;
    const task = {
      ...get.tasks[0]!,
      cost: get.cost,
      id: original.id,
      data: original.metadata,
      path: ("v3/" + path + "/task_get/advanced/" + original.id).split("/"),
    };
    const data = { ...get, tasks: [task], recovery };
    expect(readRecoveryCost(data, task, path, input)).toEqual(original.cost);
    for (const invalid of [
      { ...task, id: crypto.randomUUID() },
      { ...task, path: original.url.split("/") },
      { ...task, data: unrelated.metadata },
      { ...task, result: [{ keyword: input.question + " different" }] },
      { ...task, cost: original.cost + 0.001 },
    ]) {
      expect(
        readRecoveryCost({ ...data, tasks: [invalid] }, invalid, path, input),
      ).toBeNull();
    }
    task.path.pop();
    expect(readRecoveryCost(data, task, path, input)).toBe(
      route === "google-mode" ? original.cost : null,
    );
  }
});

test("unrelated, ambiguous, truncated and unpaid submissions stay unresolved", () => {
  const input = measurement("app");
  const row = receipt(
    input,
    "ai_optimization/chat_gpt/llm_scraper/live/advanced",
  );
  const valid = response([row]);
  for (const data of [
    { ...valid, cost: 0.004 },
    { ...valid, tasks_error: 1 },
    { ...valid, tasks_count: 2 },
    response([]),
    response([row, { ...row, id: crypto.randomUUID() }]),
    response([{ ...row, url: row.url + "/other" }]),
    response([{ ...row, status: "40101" }]),
    response([{ ...row, cost: 0 }]),
    response([{ ...row, id: "../../task_post" }]),
    response([{ ...row, metadata: { ...row.metadata, keyword: "other" } }]),
    response([
      { ...row, metadata: { ...row.metadata, tag: crypto.randomUUID() } },
    ]),
    response([row, ...Array(999).fill({})]),
  ])
    expect(recoveryReceipt(data, input)).toBeNull();
});

test("invalid dates, credentials and non-collection plans cannot initiate lookup", async () => {
  const input = measurement("app");
  const now = new Date().toISOString();
  expect(await recoverCollection(input, "a:b", "invalid")).toBeNull();
  expect(await recoverCollection(input, "", now)).toBeNull();
  expect(
    await recoverCollection({ ...input, purpose: "assessment" }, "a:b", now),
  ).toBeNull();
});

test("model response receipts must match the paid prompt, model, market and requested search options", () => {
  for (const [provider, model] of [
    ["claude", "claude-haiku-4-5-20251001"],
    ["perplexity", "sonar"],
  ] as const) {
    const input = measurement(provider + "-response");
    input.model = model;
    input.route = { ...input.route, model, channel: "api", login: "api-key" };
    input.price.observation = 600;
    const path = "ai_optimization/" + provider + "/llm_responses";
    const metadata = {
      tag: input.attemptId,
      model_name: model,
      user_prompt: input.question,
      web_search_country_iso_code: "US",
      max_output_tokens: input.outputTokens,
      ...(provider === "claude" && {
        web_search: true,
        force_web_search: true,
      }),
    };
    const row = { ...receipt(input, path + "/live"), metadata, cost: 0.02381 };
    const recovery = recoveryReceipt(response([row]), input);
    expect(recovery).toEqual(row);
    const get = response([{ model_name: model }]);
    const task = {
      ...get.tasks[0]!,
      id: row.id,
      data: metadata,
      path: ("v3/" + path + "/task_get/" + row.id).split("/"),
    };
    expect(
      readRecoveryCost({ ...get, tasks: [task], recovery }, task, path, input),
    ).toBe(row.cost);
    for (const mismatch of [
      { model_name: "different" },
      { user_prompt: "different" },
      { web_search_country_iso_code: "GB" },
      { tag: crypto.randomUUID() },
      { max_output_tokens: input.outputTokens + 1 },
      ...(provider === "claude" ? [{ force_web_search: false }] : []),
    ]) {
      const changed = { ...metadata, ...mismatch };
      expect(
        recoveryReceipt(response([{ ...row, metadata: changed }]), input),
      ).toBeNull();
      const wrongTask = { ...task, data: changed };
      expect(
        readRecoveryCost(
          { ...get, tasks: [wrongTask], recovery },
          wrongTask,
          path,
          input,
        ),
      ).toBeNull();
    }
  }
});
