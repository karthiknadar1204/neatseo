import { and, desc, eq } from "drizzle-orm";
import {
  duplicateKey,
  keywordLocations,
  normalizeWebsite,
  ownsSourcePage,
  sourceDomain,
  visibilityQuestion,
  type LibraryContext,
  type ModelRoute,
  type VisibilityQuestion,
} from "@repo/contracts";
import { contextRoute } from "./context-public";
import { contextLocale, permittedContext } from "./context-selection";
import { matchesBlockedTopic } from "./research-choices-math";
import { type Site } from "./inventory";
import { inventories } from "./inventory-schema";
import { defaultMarket } from "./keyword-rules";
import { marketFor, querySeeds, inMarket } from "./keyword-store";
import { keywordTasks } from "./keyword-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { preferences } from "./setup-rules";
import { siteReads } from "./site-schema";
import type { Tx } from "./tenant";

export function targetAllowed(catalog: LibraryContext, url: string) {
  const hosts = [catalog.hostname, ...(catalog.subdomains ?? [])];
  return (
    !url ||
    (!!normalizeWebsite(url) &&
      ownsSourcePage(
        url,
        new Set(hosts.map(sourceDomain)),
        catalog.exclusions ?? [],
      ))
  );
}

export async function visibilitySite(tx: Tx, scope: ProviderScope, site: Site) {
  const [scan] = await tx
    .select({ profile: inventories.profile })
    .from(inventories)
    .where(
      and(
        matches(scope, inventories),
        eq(inventories.url, site.url),
        eq(inventories.exclusions, site.exclusions),
      ),
    );
  const [read] = await tx
    .select({ data: siteReads.data })
    .from(siteReads)
    .where(matches(scope, siteReads))
    .orderBy(desc(siteReads.readAt))
    .limit(1);
  const profile = scan?.profile;
  const pref = preferences(site, read?.data ?? null, profile ?? null);
  const market =
    site.market ||
    keywordLocations[defaultMarket(pref.country, pref.language).country].label;
  return {
    profile,
    publicRead:
      read?.data.status === "ready" &&
      normalizeWebsite(read.data.originalUrl)?.href ===
        normalizeWebsite(site.url)?.href
        ? read.data
        : null,
    site: {
      ...site,
      company: pref.company,
      language: site.language || pref.language,
      market,
    },
  };
}

export async function visibilitySignals(
  tx: Tx,
  scope: ProviderScope,
  catalog: LibraryContext,
  routes: ModelRoute[],
) {
  const locale = defaultMarket(catalog.market, catalog.language);
  const stored = await marketFor(tx, scope, locale);
  const blocked = stored?.research?.blockedTopics ?? [];
  const queries = await querySeeds(tx, scope, blocked);
  const facts = (await permittedContext(tx, scope, new Date(), routes)).filter(
    contextLocale(locale).eligible,
  );
  const [scan] = await tx
    .select({ snapshot: inventories.snapshot })
    .from(inventories)
    .where(
      and(
        matches(scope, inventories),
        eq(inventories.url, catalog.url),
        eq(inventories.exclusions, catalog.exclusions ?? []),
      ),
    );
  const pages =
    scan?.snapshot?.source === "repo"
      ? []
      : (scan?.snapshot?.pages.filter(
          (p) => p.exact && targetAllowed(catalog, p.url),
        ) ?? []);
  const keywords = await tx
    .select({ data: keywordTasks.response })
    .from(keywordTasks)
    .where(
      and(
        inMarket(scope, locale, sourceDomain(catalog.hostname)),
        eq(keywordTasks.status, "complete"),
      ),
    )
    .orderBy(desc(keywordTasks.settledAt))
    .limit(5);
  const terms = [
    ...new Set([
      ...(stored?.tracked ?? []).map((t) => t.keyword),
      ...keywords.flatMap((k) => k.data?.metrics?.map((m) => m.keyword) ?? []),
    ]),
  ].filter((term) => !matchesBlockedTopic(term, blocked));
  return {
    blocked,
    facts,
    queries,
    terms,
    pages,
    repository: scan?.snapshot?.source === "repo",
  };
}

export async function suggestVisibilityQuestions(
  tx: Tx,
  scope: ProviderScope,
  catalog: LibraryContext,
  profile: Awaited<ReturnType<typeof visibilitySite>>["profile"],
) {
  const { company, market, language } = catalog;
  const route = await contextRoute(tx, scope);
  const { blocked, facts, queries, terms, pages } = await visibilitySignals(
    tx,
    scope,
    catalog,
    route ? [route] : [],
  );
  const first = (items: (string | undefined)[]) =>
    items.find((i) => i?.trim() && i.length <= 120);
  const buyer =
    first([catalog.buyers[0]?.name, profile?.audience]) ??
    "Potential customers";
  const product =
    first([catalog.products[0]?.name, company]) ??
    catalog.hostname.slice(0, 120);
  const category = first([
    profile?.categories[0],
    catalog.topics[0]?.name,
    terms[0],
    queries[0],
    profile?.tags[0],
  ]);
  const result = new Map<string, VisibilityQuestion>();
  function add(
    text: string,
    topic: string,
    intent: string,
    evidence: string,
    targetUrl: string,
    overrides: Partial<VisibilityQuestion>,
  ) {
    if (matchesBlockedTopic(text, blocked)) return;
    const parsed = visibilityQuestion.safeParse({
      text,
      topic,
      product,
      buyer,
      source: "template",
      journey: "consideration",
      intent,
      evidence,
      targetUrl: targetAllowed(catalog, targetUrl) ? targetUrl : "",
      market,
      language,
      ...overrides,
    });
    if (!parsed.success) return;
    const key = duplicateKey(parsed.data);
    if (!result.has(key)) result.set(key, parsed.data);
  }
  const english = new Intl.Locale(language).language === "en";
  const phrase = (text: string) => text.replace(/[.!?…]+$/u, "").trim();
  if (english && category) {
    add(
      `What are the best options for ${phrase(category)}?`,
      category,
      "Find options",
      (profile?.categories[0]
        ? "Website category"
        : catalog.topics[0]?.name
          ? "Saved topic"
          : terms.includes(category)
            ? "Keyword research"
            : queries.includes(category)
              ? "Search Console"
              : "Website tag") +
        " · " +
        category,
      "",
      { journey: "awareness" },
    );
  }
  for (const query of queries.slice(0, 3)) {
    add(
      english && !query.endsWith("?")
        ? `What are my options for ${phrase(query)}?`
        : query,
      query,
      "Explore options",
      "Search Console · " + query,
      "",
      { journey: "awareness" },
    );
  }
  for (const term of terms.slice(0, 3)) {
    add(
      english
        ? `What should I look for when choosing a solution for ${phrase(term)}?`
        : term,
      term,
      "Evaluate solutions",
      "Keyword research · " + term,
      "",
      {},
    );
  }
  const questions = pages.flatMap((page) => {
    if (page.purpose === "home") return [];
    const headings = [page.h1, ...page.headings, page.title];
    const question = headings.find((text) => text?.trim().endsWith("?"));
    if (!question) return [];
    const topic = first([
      page.h1 ?? undefined,
      page.title ?? undefined,
      ...page.headings,
    ]);
    return topic ? [{ page, question, topic }] : [];
  });
  for (const { page, question, topic } of questions.slice(0, 4)) {
    add(question, topic, "Learn how", "Website · " + page.url, page.url, {
      journey: "awareness",
    });
  }
  if (english) {
    for (const problem of profile?.problems.slice(0, 3) ?? []) {
      add(
        problem.endsWith("?")
          ? problem
          : `What are some ways to solve this problem? ${problem}`,
        category ?? problem,
        "Solve a problem",
        "Website audience needs · " + problem,
        "",
        { journey: "awareness" },
      );
    }
    for (const fact of facts.slice(0, 5)) {
      const publicLabel = (value: string | undefined) =>
        value && fact.text.includes(value) ? value : undefined;
      const audience = first([publicLabel(fact.audience), buyer])!;
      const offering = first([publicLabel(fact.product), product])!;
      const focus = first([
        publicLabel(fact.plan),
        publicLabel(fact.product),
        category,
        offering,
      ])!;
      add(
        `What should ${audience} consider when evaluating ${phrase(focus)}?`,
        focus,
        "Evaluate audience fit",
        "Approved public context · " + fact.text.slice(0, 900),
        "",
        { buyer: audience, product: offering },
      );
    }
    for (const offering of (profile?.offerings ?? []).slice(0, 2)) {
      add(
        `Which alternatives should I compare for ${phrase(offering)}?`,
        category ?? offering,
        "Compare options",
        "Website offering · " + offering,
        "",
        {},
      );
    }
    const focus = category ?? product;
    const rival = catalog.competitors.find((r) => r.confirmed);
    add(
      rival
        ? `How do ${company} and ${rival.name} compare${category ? " for " + category : ""}?`
        : `What are the alternatives to ${company}?`,
      focus,
      "Compare alternatives",
      rival
        ? "Confirmed competitor · " + rival.name
        : "Website · " + catalog.hostname,
      "",
      { journey: "decision" },
    );
    add(
      category
        ? `How does ${company} help with ${phrase(category)}?`
        : `Who is ${company} best suited for?`,
      focus,
      "Evaluate the brand",
      "Website · " + catalog.hostname,
      catalog.url,
      { journey: "decision" },
    );
  }
  return [...result.values()];
}
