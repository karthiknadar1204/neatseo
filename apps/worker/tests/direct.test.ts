import { expect, test } from "bun:test";
import {
  assessmentModel,
  directRequestBody,
  extractSources,
} from "@repo/contracts";
import { completeDirect, submitDirect } from "../src/direct";
import type { RequestSpec } from "../src/openai";

const input: RequestSpec = {
  route: {
    id: "nano",
    assistant: "OpenAI",
    model: assessmentModel,
    channel: "api",
    supplier: "openai",
    search: false,
    capabilityVersion: 1,
    login: "api-key",
  },
  funding: "customer",
  model: assessmentModel,
  repeat: 1,
  language: "en",
  attemptId: crypto.randomUUID(),
  purpose: "measurement",
  question: "Which tools track expenses?",
  instructions: "",
  search: false,
  market: "India",
  inputTokens: 4096,
  outputTokens: 512,
  entities: [],
  price: {
    id: "test",
    currency: "USD",
    input: 200,
    output: 1250,
    search: 10000,
    observation: 0,
    judgment: 0,
    rendering: 0,
  },
};

test("old platform jobs and missing project keys fail before submission", async () => {
  for (const funding of ["trial", "managed"] as const) {
    expect(await submitDirect({ ...input, funding }, "")).toEqual({
      state: "rejected",
      error: "UNSUPPORTED_PLAN",
    });
  }
  expect(await submitDirect(input, "")).toEqual({
    state: "rejected",
    error: "PROVIDER_UNAVAILABLE",
  });
});

test("replaying a receipt preserves usage and enforces the quoted model and search mode", () => {
  const receipt = {
    id: "resp_example",
    object: "response",
    status: "completed",
    model: input.model,
    usage: {
      input_tokens: 32,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 10,
    },
    output: [
      {
        type: "message",
        role: "assistant",
        content: [
          { type: "output_text", text: "Use a spreadsheet.", annotations: [] },
        ],
      },
    ],
  };
  const received = "2026-08-23T10:00:00Z";
  const raw = JSON.stringify(receipt);
  const original = completeDirect(raw, input, received);
  expect(original).toMatchObject({
    outcome: "answered",
    answer: { inputTokens: 32, outputTokens: 10, observedAt: received },
  });
  expect(completeDirect(raw, input, received)).toEqual(original);
  expect(
    completeDirect(
      JSON.stringify({ ...receipt, model: "other-model" }),
      input,
      received,
    ),
  ).toMatchObject({
    outcome: "failed",
    error: "UNEXPECTED_MODEL",
    costMicros: original.costMicros,
  });
  expect(
    completeDirect(
      raw,
      { ...input, search: true, route: { ...input.route, search: true } },
      received,
    ),
  ).toMatchObject({
    outcome: "failed",
    error: "SEARCH_NOT_PERFORMED",
    costMicros: original.costMicros,
  });
  const search = {
    type: "web_search_call",
    action: { type: "search", query: input.question },
  };
  expect(
    completeDirect(
      JSON.stringify({ ...receipt, output: [search, ...receipt.output] }),
      input,
      received,
    ),
  ).toMatchObject({
    outcome: "failed",
    error: "UNEXPECTED_GROUNDING",
  });
});

test("Perplexity API uses numbered references in the final answer and keeps candidate results separate", () => {
  const model = "perplexity/sonar";
  const plan: RequestSpec = {
    ...input,
    model,
    search: true,
    route: {
      ...input.route,
      id: "perplexity-search",
      supplier: "perplexity",
      model,
      search: true,
    },
  };
  const call = directRequestBody("perplexity", plan);
  expect(call).toMatchObject({
    tools: [{ type: "web_search", user_location: { country: "IN" } }],
  });
  const selected = {
    id: 8,
    title: "Billing",
    url: "https://example.org/billing",
  };
  const candidate = { id: 1, title: "Home", url: "https://example.org/" };
  const query = "expense tools";
  const received = "2026-08-23T10:00:00Z";
  function message(text: string) {
    return {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text }],
    };
  }
  function complete(text: string, extra: (typeof selected)[]) {
    const raw = JSON.stringify({
      id: crypto.randomUUID(),
      object: "response",
      status: "completed",
      model,
      usage: {
        input_tokens: 250,
        output_tokens: 48,
        tool_calls_details: { search_web: { invocation: 2 } },
        cost: { currency: "USD", total_cost: 0.006 },
      },
      output: [
        message("Previous answer [1]"),
        {
          type: "search_results",
          queries: [query],
          results: [candidate, selected, ...extra],
        },
        message(text),
      ],
    });
    return completeDirect(raw, plan, received);
  }
  const text = "Try billing [8].";
  const { answer, capture, costMicros } = complete(text, []);
  expect(costMicros).toBe(6_000);
  expect(capture).toMatchObject({
    searchRan: true,
    queriesCaptured: true,
    citationsComplete: true,
    observedMarket: null,
    observedLogin: "api-key",
  });
  expect(answer).toMatchObject({
    text,
    searchCalls: 2,
    citations: [
      {
        url: selected.url,
        start: text.indexOf("[8]"),
        end: text.indexOf("[8]") + 3,
      },
    ],
  });
  const evidence = extractSources(answer!, capture);
  expect(evidence.queries).toEqual([query]);
  expect(
    evidence.sources
      .filter((source) => source.role === "cited")
      .map((source) => source.page),
  ).toEqual([selected.url]);
  expect(complete("No references.", [])).toMatchObject({
    capture: { citationsComplete: null },
    answer: { citations: [] },
  });
  expect(complete("Unknown [88]", [])).toMatchObject({
    capture: { citationsComplete: false },
    answer: { citations: [] },
  });
  expect(complete(text, [{ ...candidate, id: selected.id }])).toMatchObject({
    capture: { citationsComplete: false },
    answer: { citations: [] },
  });
  expect(
    complete("See `[1]` and [8](https://example.org)", []).answer?.citations,
  ).toEqual([]);
});
