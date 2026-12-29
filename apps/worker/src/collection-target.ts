import { collectionEligible } from "@repo/contracts";
import { count } from "./answer-evidence";
import { responseTarget } from "./llm-responses";
import { markets } from "./collection-evidence";
import type { RequestSpec } from "./openai";

export function collectionPlan(input: RequestSpec) {
  if (input.route.channel === "api") return responseTarget(input);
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
