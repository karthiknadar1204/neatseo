import {
  normalizeKeywords,
  normalizeWebsite,
  object,
  records,
  type TrendTopic,
  type TrendTake,
  type DiscoveryEvidence,
} from "@repo/contracts";
import { cooldown } from "./discovery-service";
import { matchesBlockedTopic } from "./research-choices-math";
import { day, type Market } from "./keyword-rules";
import type { Signal } from "./discovery-jobs";
import type { DiscoveryState, DiscoveryWork } from "./discovery-state";
import type { KeywordProvider } from "./keyword-store";
export class Stop extends Error {}
type Page = { title: string; url: string };
type Context = Market & {
  company: string;
  site: string;
  short: string;
  long: string;
  categories: string[];
  tagline?: string;
  description: string;
  tags: string[];
  keywords: string[];
  existing: string[];
  blocked: string[];
  today: string;
  canRank: boolean;
  pages: { title: string | null; url: string }[];
  updates: string[];
};
type Tools = {
  ask: (
    key: string,
    instructions: string,
    data: unknown,
    search: boolean,
  ) => Promise<{ body: unknown; sources: string[] }>;
  signals: (target: string) => Promise<Signal[]>;
  note: (message: string) => void;
  rank: (keyword: string) => Promise<Page[] | null>;
  suggest: KeywordProvider["suggestKeywords"];
};
const clean = (value: unknown, length: number) =>
  typeof value === "string" ? value.trim().slice(0, length) : "";
const identity = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const keyOf = (input: unknown) => {
  if (typeof input !== "string" || !normalizeWebsite(input)) return "";
  const url = new URL(input.includes("://") ? input : "https://" + input);
  for (const k of [...url.searchParams.keys()])
    if (/^(utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid)$/i.test(k))
      url.searchParams.delete(k);
  url.searchParams.sort();
  const path = url.pathname.replace(/%[a-f0-9]{2}/gi, (part) => {
    const ch = String.fromCharCode(parseInt(part.slice(1), 16));
    return /^[A-Za-z0-9_.~-]$/.test(ch) ? ch : part.toUpperCase();
  });
  return (
    url.hostname.replace(/^www\./, "") + path.replace(/\/$/, "") + url.search
  );
};
function array(body: unknown, key: string) {
  if (!object(body) || !Array.isArray(body[key]))
    throw new Stop(
      "No structured " +
        key +
        " returned. Retry with a supported research model.",
    );
  return records(body[key]);
}
async function scan(state: DiscoveryState, context: Context, tools: Tools) {
  const excluded = [
    ...state.topics.map((t) => t.title),
    ...context.existing,
    ...context.pages.map((p) => p.title ?? ""),
  ];
  const seen = new Set(excluded.map(identity));
  const seeds = normalizeKeywords([
    ...context.categories,
    ...context.tags,
    ...context.keywords,
  ]);
  const rising: Signal[] = [];
  if (context.canRank && seeds.length) {
    const { body } = await tools.ask(
      "Choose trend seed",
      "Identify the main non-branded product category buyers search for. Return {query:string} in the market language using two to five words.",
      context,
      false,
    );
    const seed =
      normalizeKeywords([object(body) ? clean(body.query, 80) : ""])[0] ??
      seeds[0]!;
    rising.push(...(await tools.signals(seed)));
    if (!rising.length)
      tools.note("No rising queries returned. Checking recent public sources.");
  }
  const fresh: TrendTopic[] = [];
  const cutoff = Date.now() - 30 * day;
  for (const source of [
    "Launches and release notes",
    "Public discussions and videos",
  ]) {
    const { body, sources } = await tools.ask(
      source,
      `Search the public web for ${source} relevant to this market in the past month. For discussions use Reddit, Hacker News or YouTube search titles, dates, scores and snippets only. Find emerging subjects that changed recently. Skip evergreen ideas, subjects already covered and topics outside this product's audience. Use rising searches if corroborated. In the project language return up to three items as {"topics":[{"title":"short subject, no headline","whyNow":"specific event, demand and relevance","evidence":[{"url":"exact URL returned by search","title":"source title","date":"YYYY-MM-DD","signal":"specific event or public metric"}],"seed":{"url":"only if evidence contains a genuinely viral thread or video","stats":"observed views or votes including date"}}]}. Omit seed if uncertain. Empty is valid. Do not invent any numbers.`,
      {
        context,
        rising,
        excluded: [...excluded, ...fresh.map((t) => t.title)],
      },
      true,
    );
    const urls = new Map(
      sources.filter((s) => keyOf(s)).map((s) => [keyOf(s), s]),
    );
    for (const row of array(body, "topics")) {
      const title = clean(row.title, 150),
        whyNow = clean(row.whyNow, 700);
      if (
        !title ||
        !whyNow ||
        seen.has(identity(title)) ||
        matchesBlockedTopic(title, context.blocked)
      )
        continue;
      const evidence: DiscoveryEvidence[] = [];
      for (const e of records(row.evidence).slice(0, 5)) {
        const url = urls.get(keyOf(e.url)),
          date = clean(e.date, 10),
          signal = clean(e.signal, 400);
        if (
          !url ||
          !signal ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !(Date.parse(date) >= cutoff && date <= context.today)
        )
          continue;
        evidence.push({
          url,
          date,
          title: clean(e.title, 220) || new URL(url).hostname,
          signal,
        });
      }
      if (!evidence.length) continue;
      for (const s of rising)
        if (
          identity(s.title) &&
          identity(title + " " + whyNow).includes(identity(s.title))
        )
          evidence.push({
            title: s.title,
            url: s.url,
            date: context.today,
            signal: s.signal,
          });
      const seed = object(row.seed) ? row.seed : null;
      const proof = evidence.find((e) => keyOf(e.url) === keyOf(seed?.url));
      const stats = clean(seed?.stats, 240);
      seen.add(identity(title));
      fresh.push({
        id: crypto.randomUUID(),
        title,
        whyNow,
        evidence,
        seed:
          proof &&
          /(?:^|\.)(?:youtube\.com|youtu\.be|reddit\.com|news\.ycombinator\.com|tiktok\.com|instagram\.com|x\.com)$/.test(
            new URL(proof.url).hostname,
          ) &&
          /\d[.,\d]*[km]?\s*(?:votes|upvotes|views|points|likes|comments|shares)/i.test(
            stats,
          ) &&
          /\d/.test(proof.signal)
            ? { url: proof.url, stats }
            : null,
        status: "new",
        createdAt: new Date().toISOString(),
        takes: [],
        notes: [],
        expandAfter: null,
      });
      if (fresh.length === 5) break;
    }
    if (fresh.length === 5) break;
  }
  const now = new Date();
  state.topics.unshift(...fresh);
  state.lastScan = now.toISOString();
  state.scanAfter = cooldown(now);
  tools.note(
    fresh.length
      ? `${fresh.length} new subjects with dated search evidence.`
      : "No new subjects with verified source URLs and recent dates.",
  );
}
async function expand(
  state: DiscoveryState,
  topic: TrendTopic,
  context: Context,
  tools: Tools,
) {
  const existing = new Set(
    [
      ...context.existing,
      ...state.topics.flatMap((t) => t.takes.map((a) => a.keyword)),
      ...context.pages.map((p) => p.title ?? ""),
    ].map(identity),
  );
  const { body } = await tools.ask(
    "Draft search angles",
    `In the project language propose 3–5 distinct search intents about this selected subject. Consider comparisons, tutorials and analysis. Address a genuine audience need. Return new guides. Only propose updating an eligible page if the updates list contains its exact address. To request an update add updateIndex, the one-based integer position in updates. Omit updateIndex for a new guide. When updates is empty all proposals must be new guides. Return {"takes":[{"keyword":"realistic query","title":"specific headline","angle":"distinct value to the reader","links":["related URL from pages"],"seed":false}]}. Set seed true only to engage directly with the linked original.`,
    { topic, context },
    false,
  );
  const choices = [];
  for (const t of array(body, "takes").slice(0, 5)) {
    const keyword = normalizeKeywords([clean(t.keyword, 180)])[0],
      title = clean(t.title, 180),
      angle = clean(t.angle, 700),
      target =
        typeof t.updateIndex === "number"
          ? (context.updates[t.updateIndex - 1] ?? null)
          : null;
    if (
      !keyword ||
      !title ||
      !angle ||
      existing.has(identity(keyword)) ||
      matchesBlockedTopic(keyword, context.blocked) ||
      (typeof t.updateIndex === "number" && t.updateIndex !== 0 && !target)
    ) {
      topic.notes.push(
        (keyword || "Angle") + " · Duplicate, excluded or ineligible update.",
      );
      continue;
    }
    existing.add(identity(keyword));
    const links = context.pages
      .filter((p) => Array.isArray(t.links) && t.links.includes(p.url))
      .map((p) => p.url)
      .slice(0, 6);
    const autocomplete = await tools
      .suggest(keyword, [], context.language)
      .catch(() => []);
    const results = context.canRank ? await tools.rank(keyword) : null;
    choices.push({
      keyword,
      title,
      angle,
      target,
      links,
      seed: !!topic.seed && t.seed === true,
      autocomplete,
      results,
    });
  }
  if (choices.length) {
    const decision = await tools.ask(
      "Validate demand and competition",
      `Evaluate every supplied keyword against audience fit, distinct intent, evidence of demand and the actual first page. A fresh launch can justify demand without volume or autocomplete. Reject duplicates and subjects already served well by authoritative guides. Thin vendor posts, dated pages, social discussions or a gap can be beatable. Never infer ranking or reject solely from a missing check. Return {"decisions":[{"keyword":"exact candidate","keep":true,"demand":"specific support or rejection reason","ranking":"explain competition from the supplied results"}]} in the project language.`,
      { choices, topic, context },
      false,
    );
    const rows = array(decision.body, "decisions");
    for (const { autocomplete, results, ...candidate } of choices) {
      const row = rows.find((r) => r.keyword === candidate.keyword);
      const demand = clean(row?.demand, 550);
      const ranking = results?.length
        ? clean(row?.ranking, 550)
        : context.canRank
          ? "Page one unavailable. Competition unchecked."
          : "No SERP check (GSC-only project).";
      if (row?.keep !== true || !demand || !ranking) {
        topic.notes.push(
          candidate.keyword + " · " + (demand || "Not validated."),
        );
        continue;
      }
      const take: TrendTake = {
        ...candidate,
        id: crypto.randomUUID(),
        status: "pending",
        ideaId: null,
        results: results ?? [],
        demand:
          demand +
          (autocomplete.length
            ? " · Autocomplete: " + autocomplete.slice(0, 3).join(", ")
            : ""),
        ranking,
        createdAt: new Date().toISOString(),
      };
      topic.takes.push(take);
    }
  }
  topic.status = "expanded";
  tools.note(
    `${choices.length} checked · ${topic.takes.length} awaiting review.`,
  );
  if (!topic.takes.length) topic.notes.push("No viable angles found.");
}
export async function discover(
  state: DiscoveryState,
  command: DiscoveryWork,
  context: Context,
  tools: Tools,
) {
  if (command.action === "scan") return scan(state, context, tools);
  const topic = state.topics.find((t) => t.id === command.id);
  if (!topic || topic.status !== "expanding")
    throw new Stop("The selected subject is unavailable.");
  return expand(state, topic, context, tools);
}
