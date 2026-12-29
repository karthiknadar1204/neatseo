import {
  collectionEligible,
  responseProvider,
  type Capture,
  type Citation,
} from "@repo/contracts";
import {
  bodyLinks,
  count,
  matched,
  nonblank,
  object,
  records,
  safeUrl,
  type ObjectFields,
} from "./answer-evidence";
import {
  markets,
  observationTime,
  searchEvidence,
} from "./collection-evidence";
import type { Completion, RequestSpec } from "./openai";

export function responseTarget(input: RequestSpec) {
  const { route, question, outputTokens } = input;
  const country = markets.get(input.market)?.country;
  const provider = responseProvider(route.id);
  if (
    !provider ||
    !country ||
    input.language !== "en" ||
    input.funding !== "customer" ||
    input.purpose !== "measurement" ||
    route.channel !== "api" ||
    route.supplier !== "dataforseo" ||
    route.login !== "api-key" ||
    !route.search ||
    !input.search ||
    !nonblank(input.model) ||
    route.model !== input.model ||
    !count(input.price.observation) ||
    !input.price.observation ||
    !count(outputTokens) ||
    outputTokens < 1 ||
    outputTokens > 4096 ||
    !collectionEligible(route.id, question)
  )
    return null;
  return {
    path: "ai_optimization/" + provider + "/llm_responses",
    body: {
      model_name: input.model,
      user_prompt: question,
      web_search_country_iso_code: country,
      max_output_tokens: outputTokens,
      tag: input.attemptId,
      ...(provider === "claude" && {
        web_search: true,
        force_web_search: true,
      }),
    },
  };
}

function message(sections: ObjectFields[], numbered: boolean) {
  let text = "";
  const citations: Citation[] = [];
  let complete: boolean | null = null;
  function cite(note: unknown, start: number, end: number) {
    if (!object(note) || !safeUrl(note.url)) {
      complete = false;
      return;
    }
    citations.push({
      url: note.url,
      title: nonblank(note.title) ? note.title : "",
      start,
      end,
    });
    complete ??= true;
  }
  for (const section of sections) {
    if (section.type !== "text" || typeof section.text !== "string")
      return null;
    const start = text.length;
    text += section.text;
    const notes = section.annotations ?? [];
    if (!Array.isArray(notes)) {
      complete = false;
      continue;
    }
    if (!numbered) {
      for (const note of notes) cite(note, start, text.length);
      continue;
    }
    const markers = /(`+)[\s\S]*?\1|(?<![!\\])\[(\d+)\](?!\()/g;
    for (const marker of section.text.matchAll(markers)) {
      if (!marker[2]) continue;
      const offset = start + marker.index;
      cite(notes[Number(marker[2]) - 1], offset, offset + marker[0].length);
    }
  }
  return nonblank(text) ? { text, citations, complete } : null;
}

export function responseObservation(
  result: ObjectFields,
  input: RequestSpec,
  costMicros: number,
  request: unknown,
  expected: NonNullable<ReturnType<typeof responseTarget>>["body"],
): Completion {
  const base = {
    costMicros,
    answer: null,
    proposals: null,
    capture: null,
    error: null,
  };
  function failed(error: string): Completion {
    return { ...base, outcome: "failed", error };
  }
  if (
    !object(request) ||
    !Object.entries(expected).every(([key, value]) => request[key] === value)
  )
    return failed("INVALID_RESULT");
  if (result.model_name !== input.model) return failed("UNEXPECTED_MODEL");
  const items = records(result.items ?? []);
  const final = items.filter((item) => item.type === "message").at(-1);
  const sections = records(final?.sections ?? []);
  const searches = searchEvidence(result, false);
  const capture: Capture = {
    observedLogin: "api-key",
    observedMarket: null,
    searchRan:
      typeof result.web_search === "boolean" ? result.web_search : null,
    queriesCaptured: searches.some((s) => s.queries !== null) ? true : null,
    citationsComplete: null,
    domains: [],
  };
  if (
    nonblank(result.refusal) ||
    [...items, ...sections].some((item) => item.type === "refusal")
  )
    return { ...base, outcome: "refused", capture };
  if (!capture.searchRan) return failed("SEARCH_NOT_PERFORMED");
  if (!count(result.input_tokens) || !count(result.output_tokens))
    return failed("MISSING_USAGE");
  if (result.output_tokens >= input.outputTokens) return failed("OUTPUT_LIMIT");
  const answer = message(
    sections,
    responseProvider(input.route.id) === "perplexity",
  );
  if (!answer) return failed("INCOMPLETE_ANSWER");
  const { text, citations, complete } = answer;
  return {
    ...base,
    outcome: "answered",
    capture: { ...capture, citationsComplete: complete },
    answer: {
      text,
      observedAt: observationTime(result),
      observedModel: input.model,
      region: null,
      inputTokens: result.input_tokens,
      outputTokens: result.output_tokens,
      cachedTokens: null,
      searchCalls: null,
      searches,
      citations,
      bodyLinks: bodyLinks(text),
      entities: matched(text, input.entities),
    },
  };
}
