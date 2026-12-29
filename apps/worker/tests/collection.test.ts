import { expect, test } from "bun:test";
import { extractSources } from "@repo/contracts";
import { completeCollection, submitCollection } from "../src/collection";

type Request = Parameters<typeof completeCollection>[1];

function request(id: string): Request {
  const model =
    id === "google-overview" || id === "google-mode"
      ? "Google Search"
      : "Web app";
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
    funding: "customer",
    model,
    repeat: 1,
    language: "en",
    attemptId: crypto.randomUUID(),
    purpose: "measurement",
    question: "albert einstein",
    instructions: "",
    search: true,
    market: "United States",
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

function receipt(input: Request, path: string, result: object) {
  return JSON.stringify({
    status_code: 20000,
    cost: 0.004,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: crypto.randomUUID(),
        status_code: 20000,
        cost: 0.004,
        result_count: 1,
        path: path.split("/"),
        data: { tag: input.attemptId },
        result: [
          {
            keyword: input.question,
            language_code: input.language,
            location_code: 2840,
            datetime: "2026-02-19 13:22:39 +00:00",
            ...result,
          },
        ],
      },
    ],
  });
}

test("ChatGPT and Gemini preserve supplier sources independently of login, queries and web search evidence", () => {
  const source = {
    url: "https://en.wikipedia.org/wiki/Albert_Einstein",
    title: "Albert Einstein",
  };
  for (const [id, product] of [
    ["app", "chat_gpt"],
    ["gemini-app", "gemini"],
  ] as const) {
    const input = request(id);
    const path = "v3/ai_optimization/" + product + "/llm_scraper/live/advanced";
    const raw = receipt(input, path, {
      markdown: "Albert Einstein",
      sources: [source],
      search_results: id === "app" ? [source] : null,
      items: [{ sources: [source] }],
    });
    const result = completeCollection(raw, input);
    expect(result).toMatchObject({
      outcome: "answered",
      costMicros: 4000,
      capture: {
        searchRan: id === "app" ? true : null,
        observedMarket: null,
        observedLogin: null,
        queriesCaptured: null,
        citationsComplete: true,
      },
      answer: { text: "Albert Einstein", citations: [source] },
    });
    expect(result.answer?.citations).toHaveLength(1);
    expect(completeCollection(raw, request(id)).outcome).toBe(
      "unknown_submission",
    );
    const missing = receipt(input, path, { markdown: "Text" });
    expect(
      completeCollection(missing, input).capture?.citationsComplete,
    ).toBeNull();
    const unresolved = receipt(input, path, {
      markdown: "Text",
      sources: [
        {
          url: "https://vertexaisearch.cloud.google.com/redirect",
          domain: "example.org",
        },
      ],
    });
    expect(completeCollection(unresolved, input).capture).toMatchObject({
      citationsComplete: false,
      domains: ["example.org"],
    });
  }
});

test("Google distinguishes absent overviews from answers and rejects mismatched markets", () => {
  const input = request("google-overview");
  const path = "v3/serp/google/organic/advanced/live";
  const page = {
    type: "organic",
    check_url: "https://www.google.com/search?q=albert%20einstein&hl=en&gl=US",
    items_count: 1,
  };
  const organic = {
    ...page,
    item_types: ["organic"],
    items: [
      { type: "organic", url: "https://en.wikipedia.org/wiki/Albert_Einstein" },
    ],
  };
  expect(
    completeCollection(receipt(input, path, organic), input),
  ).toMatchObject({
    outcome: "no_overview",
    costMicros: 4000,
    answer: null,
    capture: { observedMarket: "United States", observedLogin: null },
  });
  const overview = {
    ...page,
    item_types: ["ai_overview"],
    items: [
      {
        type: "ai_overview",
        items: [
          {
            type: "ai_overview_element",
            text: "Albert Einstein",
            references: [],
          },
        ],
      },
    ],
  };
  expect(
    completeCollection(receipt(input, path, overview), input),
  ).toMatchObject({
    outcome: "answered",
    answer: { text: "Albert Einstein" },
    capture: { citationsComplete: true, searchRan: true },
  });
  for (const mismatch of [
    { location_code: 2356 },
    { check_url: page.check_url.replace("US", "IN") },
    { keyword: "other person" },
  ]) {
    expect(
      completeCollection(
        receipt(input, path, { ...organic, ...mismatch }),
        input,
      ).outcome,
    ).toBe("failed");
  }
});

test("Google credits resolved publishers and leaves redirect-only references unattributed", () => {
  const input = request("google-overview");
  const publisher = {
    url: "https://publisher.org/page",
    domain: "publisher.org",
  };
  const redirects = [
    { url: "https://google.com/goto?url=opaque", domain: "google.com" },
    {
      url: "https://www.google.co.uk/url?q=opaque",
      domain: "WWW.Google.co.uk",
    },
    {
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/opaque",
      domain: "vertexaisearch.cloud.google.com",
    },
  ];
  for (const references of [
    [publisher],
    redirects,
    [publisher, ...redirects],
  ]) {
    const raw = receipt(input, "v3/serp/google/organic/live/advanced", {
      type: "organic",
      check_url:
        "https://www.google.com/search?q=albert%20einstein&hl=en&gl=US",
      items: [
        {
          type: "ai_overview",
          items: [{ text: "See " + redirects[0]!.url, references }],
        },
      ],
    });
    const { answer, capture } = completeCollection(raw, input);
    expect(capture).toMatchObject({
      citationsComplete: references.length === 1,
      domains: [],
      observedLogin: null,
    });
    expect(answer?.bodyLinks).toEqual([]);
    expect(
      extractSources(answer!, capture).sources.map(({ host }) => host),
    ).toEqual(references.includes(publisher) ? ["publisher.org"] : []);
  }
});

test("unknown sessions are limited to approved US customer routes", async () => {
  const input = request("app");
  for (const blocked of [
    { ...request("google-mode"), market: "India" },
    { ...input, market: "India" },
    { ...input, funding: "trial" as const },
    {
      ...input,
      route: { ...input.route, login: "signed-out" as const },
      funding: "managed" as const,
    },
  ]) {
    expect(await submitCollection(blocked, "")).toEqual({
      state: "rejected",
      error: "UNSUPPORTED_PLAN",
    });
  }
});

test("AI Mode requires its own verified route, result and search parameters", () => {
  const base = request("google-mode");
  const input = {
    ...base,
    model: "Google Search",
    route: {
      ...base.route,
      login: "signed-out" as const,
      model: "Google Search",
    },
  };
  const path = "v3/serp/google/ai_mode/live/advanced";
  const check_url =
    "https://www.google.com/search?q=albert%20einstein&hl=en&gl=US&udm=50";
  const source = {
    type: "ai_overview_reference",
    url: "https://example.org/biography",
    title: "Biography",
  };
  const response = {
    type: "ai_mode",
    check_url,
    items_count: 1,
    item_types: ["ai_overview"],
    items: [
      {
        type: "ai_overview",
        items: [
          {
            type: "ai_overview_element",
            text: "A biography.",
            references: [source],
          },
        ],
      },
    ],
  };
  const raw = receipt(input, path, response);
  expect(completeCollection(raw, input)).toMatchObject({
    outcome: "answered",
    capture: {
      searchRan: true,
      observedLogin: null,
      observedMarket: "United States",
      citationsComplete: true,
    },
    answer: {
      text: "A biography.",
      observedModel: null,
      citations: [{ url: source.url }],
    },
  });
  expect(completeCollection(raw, base)).toMatchObject({
    outcome: "answered",
    capture: { observedLogin: null, citationsComplete: true },
  });
  expect(
    completeCollection(raw, {
      ...base,
      model: "Other",
      route: { ...base.route, model: "Other" },
    }).answer,
  ).toBeNull();
  expect(
    completeCollection(raw, {
      ...input,
      route: { ...input.route, id: "google-overview" },
    }).answer,
  ).toBeNull();
  for (const mismatch of [
    { type: "organic" },
    { check_url: check_url.replace("&udm=50", "") },
    { items: [{ type: "organic", url: source.url }] },
    { spell: { keyword: "relativity" } },
  ]) {
    expect(
      completeCollection(
        receipt(input, path, { ...response, ...mismatch }),
        input,
      ),
    ).toMatchObject({ outcome: "failed", answer: null, costMicros: 4000 });
  }
});

test("ChatGPT search candidates remain separate from cited sources and fan-out queries", () => {
  const input = request("app");
  const path = "v3/ai_optimization/chat_gpt/llm_scraper/live/advanced";
  const query = "theory of relativity";
  const result = {
    model: "web",
    markdown: "Answer.",
    fan_out_queries: [query],
    search_results: [{ url: "https://example.org/candidate" }],
    sources: [{ url: "https://example.org/cited" }],
  };
  const { answer, capture } = completeCollection(
    receipt(input, path, result),
    input,
  );
  expect(capture).toMatchObject({
    searchRan: true,
    queriesCaptured: true,
    observedLogin: null,
    observedMarket: null,
  });
  const evidence = extractSources(answer!, capture);
  expect(evidence.queries).toEqual([query]);
  expect(evidence.sources.map((item) => [item.role, item.path])).toEqual([
    ["returned", "/candidate"],
    ["cited", "/cited"],
  ]);
  expect(
    completeCollection(
      receipt(input, path, { ...result, location_code: 2356 }),
      input,
    ),
  ).toMatchObject({ outcome: "failed", answer: null });
});

test("a Google search failure is separate from a confirmed absent Overview", () => {
  const input = request("google-overview");
  const raw = JSON.stringify({
    status_code: 20000,
    cost: 0,
    tasks_count: 1,
    tasks_error: 1,
    tasks: [
      {
        id: crypto.randomUUID(),
        path: ["v3", "serp", "google", "organic", "live", "advanced"],
        data: { tag: input.attemptId },
        status_code: 40101,
        cost: 0,
        result_count: 0,
        result: null,
      },
    ],
  });
  expect(completeCollection(raw, input)).toMatchObject({
    outcome: "failed",
    error: "DATAFORSEO_40101",
    costMicros: 0,
    answer: null,
    capture: null,
  });
});
