import {
  classifyQuestion,
  duplicateKey,
  nonblank,
  normalizeWebsite,
  object,
  questionKey,
  rivalInput,
  sourceDomain,
  visibilityQuestion,
  type LibraryContext,
  type Question,
  type RivalInput,
  type VisibilityQuestion,
} from "@repo/contracts";
import { matchesBlockedTopic, similar, terms } from "./research-choices-math";
import { WorkspaceError } from "./tenant";

export type DiscoverySource = { label: string; text: string; url: string };

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function proposedRivals(input: unknown, catalog: LibraryContext) {
  const known = [...catalog.products, ...catalog.competitors];
  const names = new Set(
    [
      catalog.company,
      ...(catalog.brandNames?.aliases ?? []),
      ...known.flatMap((r) => [r.name, ...r.aliases]),
    ].map(questionKey),
  );
  const hosts = new Set(
    [
      catalog.hostname,
      ...(catalog.subdomains ?? []),
      ...catalog.competitors.flatMap((r) => r.domains),
    ].map(sourceDomain),
  );
  for (const host of hosts) names.add(questionKey(host));
  const candidates: RivalInput[] = [];
  for (const row of list(input)) {
    if (
      candidates.length >= 5 ||
      candidates.length + catalog.competitors.length >= 100
    )
      break;
    if (!object(row) || !nonblank(row.name)) continue;
    const key = questionKey(row.name);
    if (!key || names.has(key)) continue;
    const domain =
      nonblank(row.domain) && normalizeWebsite(row.domain)?.hostname;
    const host = domain ? sourceDomain(domain) : null;
    if (host && [...hosts].some((d) => host === d || host.endsWith("." + d)))
      continue;
    const aliases = new Map<string, string>();
    for (const item of list(row.aliases)) {
      if (!nonblank(item) || item.length > 120) continue;
      const alias = questionKey(item);
      if (alias && alias !== key && !names.has(alias))
        aliases.set(alias, item.trim());
    }
    const parsed = rivalInput.safeParse({
      name: row.name,
      aliases: [...aliases.values()].slice(0, 20),
      exclusions: [],
      domains: host ? [host] : [],
      confirmed: false,
      evidence: "AI suggestion based on the website and buyer needs",
    });
    if (!parsed.success) continue;
    names.add(key);
    for (const alias of parsed.data.aliases) names.add(questionKey(alias));
    if (host) hosts.add(host);
    candidates.push(parsed.data);
  }
  return candidates;
}

export function discoveryOutput(
  result: unknown,
  catalog: LibraryContext,
  sources: DiscoverySource[],
  existing: Pick<Question, "text" | "market" | "language">[],
  blocked: string[],
  purpose: "initial" | "refresh",
) {
  if (
    !object(result) ||
    !Array.isArray(result.topics) ||
    (result.topics.length &&
      !result.topics.some(
        (topic) =>
          object(topic) &&
          nonblank(topic.name) &&
          Array.isArray(topic.prompts) &&
          topic.prompts.some(nonblank) &&
          typeof topic.source === "number" &&
          sources[topic.source],
      ))
  )
    throw new WorkspaceError(409, "DISCOVERY_INVALID_OUTPUT");
  const candidates = proposedRivals(result.competitors, catalog);
  const identity = {
    ...catalog,
    brandNames: {
      aliases: [
        ...(catalog.brandNames?.aliases ?? []),
        ...candidates.flatMap((r) => [r.name, ...r.aliases, ...r.domains]),
      ],
      exclusions: catalog.brandNames?.exclusions ?? [],
    },
  };
  const used = new Set(existing.map(duplicateKey));
  const seenTopics = catalog.topics.map((t) => terms(t.name));
  const suggestions: VisibilityQuestion[] = [];
  const { language, market } = catalog;
  const defaultProduct =
    catalog.products[0]?.name ?? catalog.company.slice(0, 120);
  for (const topic of result.topics.slice(0, 4)) {
    if (
      !object(topic) ||
      !nonblank(topic.name) ||
      matchesBlockedTopic(topic.name, blocked)
    )
      continue;
    const words = terms(topic.name);
    if (
      !words.size ||
      (purpose === "refresh" && seenTopics.some((t) => similar(t, words)))
    )
      continue;
    const source = typeof topic.source === "number" && sources[topic.source];
    if (!source || !Array.isArray(topic.prompts)) continue;
    const product =
      catalog.products.find((p) => p.name === topic.product)?.name ??
      defaultProduct;
    const target = typeof topic.target === "number" && sources[topic.target];
    for (const text of topic.prompts.slice(0, 6)) {
      if (
        !nonblank(text) ||
        matchesBlockedTopic(text, blocked) ||
        classifyQuestion(text, identity) !== "discovery"
      )
        continue;
      const question = visibilityQuestion.safeParse({
        text,
        market,
        language,
        product,
        buyer: topic.buyer,
        topic: topic.name,
        intent: topic.intent,
        journey: topic.journey,
        source: "onboarding",
        evidence: (source.label + " · " + (source.url || source.text)).slice(
          0,
          1000,
        ),
        targetUrl: target ? target.url : "",
      });
      if (!question.success) continue;
      const key = duplicateKey(question.data);
      if (used.has(key)) continue;
      used.add(key);
      suggestions.push(question.data);
    }
  }
  if (purpose === "initial" && !suggestions.length)
    throw new WorkspaceError(409, "DISCOVERY_INVALID_OUTPUT");
  return { candidates, suggestions };
}
