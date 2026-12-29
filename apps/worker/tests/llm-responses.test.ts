import { expect, test } from "bun:test";
import { extractSources } from "@repo/contracts";
import { completeCollection, submitCollection } from "../src/collection";
import { collectionPlan } from "../src/collection-target";
import type { RequestSpec } from "../src/openai";

function measurement(provider: "claude" | "perplexity"): RequestSpec {
  const model = provider === "claude" ? "claude-haiku-4-5-20251001" : "sonar";
  return {
    route: {
      id: provider + "-response",
      assistant: provider,
      model,
      channel: "api",
      supplier: "dataforseo",
      search: true,
      capabilityVersion: 1,
      login: "api-key",
    },
    purpose: "measurement",
    funding: "customer",
    model,
    repeat: 1,
    language: "en",
    market: "Canada",
    search: true,
    attemptId: crypto.randomUUID(),
    question: "Which materials work for a 100% cotton + wool blend?",
    instructions: "",
    inputTokens: 1024,
    outputTokens: 2048,
    entities: [],
    price: {
      id: provider + "-v1",
      currency: "USD",
      input: 0,
      output: 0,
      search: 0,
      observation: 600,
      judgment: 0,
      rendering: 0,
    },
  };
}

const first = { title: "First", url: "https://example.org/one" };
const second = { title: "Second", url: "https://example.org/two" };

function receipt(input: RequestSpec, sections: object[]) {
  const claude = input.route.id === "claude-response";
  const provider = claude ? "claude" : "perplexity";
  const data = {
    model_name: input.model,
    user_prompt: input.question,
    web_search_country_iso_code: "CA",
    max_output_tokens: 2048,
    tag: input.attemptId,
    ...(claude && { web_search: true, force_web_search: true }),
  };
  const path = "ai_optimization/" + provider + "/llm_responses";
  expect(collectionPlan(input)).toEqual({ path, body: data });
  const result = {
    model_name: input.model,
    input_tokens: 2600,
    output_tokens: 175,
    web_search: true,
    money_spent: 0.015026,
    datetime: "2026-02-19 13:22:39 +00:00",
    items: [
      { type: "reasoning", sections: [{ type: "text", text: "Hidden" }] },
      { type: "message", sections },
    ],
    fan_out_queries: claude ? ["wool blends"] : null,
    search_results: [first, second],
  };
  const task = {
    id: crypto.randomUUID(),
    path: ("v3/" + path + "/live").split("/"),
    data: {
      ...data,
      api: "ai_optimization",
      se: provider,
      function: "llm_responses",
    },
    result_count: 1,
    status_code: 20000,
    cost: 0.015626,
    result: [result],
  };
  const raw = () =>
    JSON.stringify({
      status_code: 20000,
      cost: 0.015626,
      tasks_count: 1,
      tasks_error: 0,
      tasks: [task],
    });
  return { task, result, read: () => completeCollection(raw(), input) };
}

test("Claude joins text sections verbatim and places citations on their section", () => {
  const input = measurement("claude");
  const { read } = receipt(input, [
    { type: "text", text: "Wool", annotations: null },
    { type: "text", text: " ", annotations: null },
    { type: "text", text: "blends", annotations: [first] },
  ]);
  expect(read()).toMatchObject({
    outcome: "answered",
    costMicros: 15626,
    capture: {
      searchRan: true,
      queriesCaptured: true,
      citationsComplete: true,
      observedMarket: null,
      observedLogin: "api-key",
    },
    answer: {
      text: "Wool blends",
      observedModel: input.model,
      observedAt: "2026-02-19T13:22:39.000Z",
      inputTokens: 2600,
      outputTokens: 175,
      citations: [{ ...first, start: 5, end: 11 }],
      searches: [{ queries: ["wool blends"], urls: [first.url, second.url] }],
    },
  });
});

test("Sonar citations include numbered references and exclude unreferenced search results", () => {
  const text = "Wool.[2][2] `[1]` [1](https://example.org/manual)";
  const { read } = receipt(measurement("perplexity"), [
    { type: "text", text, annotations: [first, second] },
  ]);
  const { answer, capture } = read();
  expect(answer?.citations).toEqual([
    { ...second, start: 5, end: 8 },
    { ...second, start: 8, end: 11 },
  ]);
  expect(capture).toMatchObject({
    citationsComplete: true,
    queriesCaptured: null,
  });
  const { sources } = extractSources(answer!, capture);
  expect(sources.filter((s) => s.role === "returned")).toHaveLength(2);
  expect(
    sources.filter((s) => s.firstCitation).map((s) => s.originalUrl),
  ).toEqual([second.url]);
});

test("missing annotations stay unknown and invalid links yield partial citation coverage", () => {
  const input = measurement("perplexity");
  for (const [text, annotations, complete] of [
    ["Wool", null, null],
    ["Wool[1]", [], false],
    ["Wool[1][2]", [first, { url: "javascript:invalid" }], false],
  ] as const) {
    const { read } = receipt(input, [{ type: "text", text, annotations }]);
    expect(read()).toMatchObject({
      outcome: "answered",
      capture: { citationsComplete: complete },
    });
  }
});

test("invalid receipts and incomplete or refused responses preserve only confirmed charges", () => {
  const input = measurement("claude");
  const { read, task, result } = receipt(input, [{ type: "refusal" }]);
  expect(read()).toMatchObject({ outcome: "refused", costMicros: 15626 });
  result.items = [];
  expect(read()).toMatchObject({
    error: "INCOMPLETE_ANSWER",
    costMicros: 15626,
  });
  result.output_tokens = input.outputTokens;
  expect(read()).toMatchObject({ error: "OUTPUT_LIMIT", costMicros: 15626 });
  result.web_search = false;
  expect(read()).toMatchObject({
    error: "SEARCH_NOT_PERFORMED",
    costMicros: 15626,
  });
  result.model_name = "different";
  expect(read()).toMatchObject({
    error: "UNEXPECTED_MODEL",
    costMicros: 15626,
  });
  task.data.user_prompt = "Other question";
  expect(read()).toMatchObject({ error: "INVALID_RESULT", costMicros: 15626 });
  task.cost = 0;
  expect(read()).toMatchObject({
    outcome: "unknown_submission",
    costMicros: null,
  });
  task.data.tag = crypto.randomUUID();
  expect(read()).toMatchObject({ error: "INVALID_RECEIPT", costMicros: null });
});

test("the worker rejects unavailable credentials and unsupported response plans before submission", async () => {
  const input = measurement("perplexity");
  expect(await submitCollection(input, "")).toEqual({
    state: "rejected",
    error: "PROVIDER_UNAVAILABLE",
  });
  for (const changes of [
    { outputTokens: 4097 },
    { price: { ...input.price, observation: 0 } },
    { question: "a".repeat(501) },
    { market: "Unknown" },
    { search: false },
    { funding: "trial" },
    { purpose: "onboarding" },
    { route: { ...input.route, supplier: "openai" } },
  ] as const) {
    expect(collectionPlan({ ...input, ...changes })).toBeNull();
  }
});
