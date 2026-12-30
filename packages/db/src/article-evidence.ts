import {
  safeUrl,
  evidencePassages,
  type EvidenceRejection,
} from "@repo/contracts";
import type {
  EvidenceFact,
  EvidencePage,
  EvidenceSheet,
  EvidenceSite,
  EvidenceSource,
  EvidenceUnread,
} from "@repo/contracts";
import {
  ArticlePark,
  articleSteps,
  ArticleModelError,
  type ArticleInput,
  type ArticleRuntime,
} from "./article-runtime";
import { day } from "./keyword-rules";
import {
  belongsTo,
  competitorCoverage,
  eligibleHost,
  pageKey,
  pageSource,
  sourceFingerprint,
  prioritizeSubmitted,
  rankSources,
  siteContext,
  unavailableLinks,
} from "./article-evidence-sources";
import {
  consolidate,
  extractPage,
  reviewPassages,
  productQuotes,
  rivalHosts,
  type Passage,
} from "./article-evidence-facts";

export function evidenceMinimum(
  input: Pick<ArticleInput, "requireSources" | "minFacts">,
) {
  return input.requireSources
    ? { sources: 2, facts: input.minFacts }
    : { sources: 1, facts: 4 };
}
export function sourcesNeeded(
  facts: EvidenceFact[],
  minimum: ReturnType<typeof evidenceMinimum>,
) {
  const distinct = new Set(evidencePassages(facts).map((f) => pageKey(f.url)))
    .size;
  return Math.max(
    facts.length < minimum.facts ? 1 : 0,
    minimum.sources - distinct,
  );
}
export function sufficient(
  facts: EvidenceFact[],
  minimum: ReturnType<typeof evidenceMinimum>,
) {
  return sourcesNeeded(facts, minimum) === 0;
}

type ReuseInput = Pick<
  ArticleInput,
  | "keyword"
  | "market"
  | "intent"
  | "profile"
  | "now"
  | "cachedSheet"
  | "requireSources"
  | "minFacts"
>;
export function reusableEvidence(
  input: ReuseInput,
  site: EvidenceSite,
): EvidenceSheet | null {
  const sheet = input.cachedSheet;
  if (
    !sheet ||
    sheet.keyword.toLowerCase().trim() !== input.keyword.toLowerCase().trim() ||
    sheet.sources.length < 2 ||
    sheet.unread.some((row) => row.reason === "extraction-failed")
  )
    return null;
  const age = Date.parse(input.now) - Date.parse(sheet.retrievedAt);
  if (!(age >= 0 && age < 45 * day)) return null;
  const retained = new Map<string, EvidenceSource>();
  for (const source of sheet.sources) {
    const parsed = URL.parse(source.url);
    if (
      !parsed ||
      !safeUrl(source.url) ||
      !eligibleHost(
        parsed.hostname,
        parsed.pathname,
        input.profile.domain,
        input.intent,
      )
    )
      continue;
    const key = pageKey(source.url);
    if (!retained.has(key))
      retained.set(key, { ...source, n: retained.size + 1 });
  }
  const facts = sheet.facts.flatMap((fact) => {
    if (!safeUrl(fact.url)) return [];
    const source = retained.get(pageKey(fact.url));
    if (!source) return [];
    const corroboration = fact.corroboration?.flatMap((p) => {
      const other = safeUrl(p.url) && retained.get(pageKey(p.url));
      return other && other !== source ? [{ ...p, url: other.url }] : [];
    });
    return [
      { ...fact, url: source.url, ...(corroboration && { corroboration }) },
    ];
  });
  if (!sufficient(facts, evidenceMinimum(input))) return null;
  const used = new Set(evidencePassages(facts).map((f) => f.url));
  const sources = [...retained.values()]
    .filter((s) => used.has(s.url))
    .map((s, i) => ({ ...s, n: i + 1 }));
  return {
    ...sheet,
    rejected: sheet.rejected?.filter(
      ({ url }) =>
        !belongsTo(URL.parse(url)?.hostname ?? "", input.profile.domain),
    ),
    keyword: input.keyword,
    intent: input.intent,
    site,
    sources,
    facts,
    unread: [],
    ...competitorCoverage(sources, input.keyword, input.market.language),
  };
}

async function confirmedEvidence(
  input: ReuseInput,
  site: EvidenceSite,
  runtime: ArticleRuntime,
) {
  const sheet = reusableEvidence(input, site);
  if (
    !sheet ||
    sheet.sources.length < 2 ||
    sheet.sources.some((source) => !source.fingerprint)
  )
    return null;
  const confirmed = await articleSteps(
    sheet.sources.map(async (source) => {
      const read = await runtime.read(
        "evidence-revalidate-" + source.n,
        source.url,
        input.market.language,
      );
      return read.ok && sourceFingerprint(read.page) === source.fingerprint;
    }),
  );
  return confirmed.every(Boolean)
    ? { ...sheet, revalidatedAt: input.now }
    : null;
}

type ReadState = {
  next: number;
  waits: number;
  held: Map<number, { attempt: number; issue: EvidenceUnread }>;
  seen: Set<string>;
  unread: EvidenceUnread[];
};
export function redirectAction({
  held,
  waits,
}: Pick<ReadState, "held" | "waits">) {
  if (!held.size) return null;
  const ready = [...held]
    .filter(([, row]) => row.attempt < waits)
    .slice(0, 4)
    .map(([index]) => index);
  if (ready.length) return { urls: ready };
  return waits < 3 ? { wait: waits + 1 } : null;
}
export function retrySubmittedSource(
  issue: EvidenceUnread,
  sources: { url: string }[],
) {
  return (
    (issue.reason === "timeout" || issue.reason === "network") &&
    sources.some(
      (source) => URL.parse(source.url)?.href.split("#", 1)[0] === issue.url,
    )
  );
}
async function readRound(
  input: ArticleInput,
  runtime: ArticleRuntime,
  urls: string[],
  state: ReadState,
  want: number,
  needed: number,
) {
  const pages: EvidencePage[] = [];
  const { held } = state;
  const read = async (indexes: number[], attempt: number) => {
    const results = await articleSteps(
      indexes.map(async (i) => {
        const key = "evidence-page-" + i + "-" + attempt;
        const url = urls[i]!;
        const { language } = input.market;
        const result = await runtime.read(key, url, language);
        if (
          result.ok ||
          !retrySubmittedSource(result.unread, input.submission?.sources ?? [])
        )
          return result;
        return runtime.read(key + "-retry", url, language);
      }),
    );
    for (const [j, result] of results.entries()) {
      const i = indexes[j]!;
      held.delete(i);
      if (!result.ok) {
        const issue = result.unread;
        if (issue.reason === "redirect" && /google redirector/i.test(issue.why))
          held.set(i, { attempt, issue });
        else state.unread.push(issue);
        continue;
      }
      const page = result.page;
      const parsed = URL.parse(page.url);
      if (
        !parsed ||
        !safeUrl(page.url) ||
        !eligibleHost(
          parsed.hostname,
          parsed.pathname,
          input.profile.domain,
          input.intent,
        )
      ) {
        state.unread.push({
          url: urls[i]!,
          reason: "redirect",
          why: "Resolved to an ineligible source.",
        });
        continue;
      }
      const key = pageKey(page.url);
      if (state.seen.has(key)) {
        state.unread.push({
          url: urls[i]!,
          reason: "redirect",
          why: "Duplicate of a page already read.",
        });
        continue;
      }
      state.seen.add(key);
      pages.push(page);
    }
  };
  while (state.next < urls.length && pages.length < want) {
    const count = Math.min(
      4,
      urls.length - state.next,
      want - pages.length + 1,
    );
    const indexes = Array.from({ length: count }, () => state.next++);
    await read(indexes, 0);
  }
  while (pages.length < needed) {
    const action = redirectAction(state);
    if (!action) break;
    if (action.urls) await read(action.urls, state.waits);
    else {
      state.waits = action.wait;
      await runtime.wait("evidence-redirect-" + state.waits, 300_000);
    }
  }
  return pages;
}

export function checkEvidence(
  facts: EvidenceFact[],
  minimum: ReturnType<typeof evidenceMinimum>,
  read: number,
  unread: EvidenceUnread[],
) {
  if (sufficient(facts, minimum)) return;
  const failures = unread.filter((item) => item.reason === "extraction-failed");
  if (failures.length)
    throw new ArticleModelError(
      "Source analysis failed on " +
        failures.length +
        " page(s). Retry before ruling out this topic.",
    );
  const unreadable = read < minimum.sources;
  const count = new Set(evidencePassages(facts).map((f) => pageKey(f.url)))
    .size;
  const reasons =
    [...new Set(unread.map((u) => u.reason))].join(", ") ||
    "no eligible results";
  const message = unreadable
    ? "Read " +
      read +
      " of " +
      minimum.sources +
      " required external pages (" +
      reasons +
      ")."
    : "Found " +
      facts.length +
      " independently reviewed facts from " +
      count +
      " supporting page(s). This article needs " +
      minimum.facts +
      " facts from " +
      minimum.sources +
      " external page(s).";
  throw new ArticlePark(message, { unread, unreadable });
}

async function searchEvidence(
  input: ArticleInput,
  runtime: ArticleRuntime,
  site: EvidenceSite,
): Promise<EvidenceSheet> {
  const {
    keyword,
    intent,
    profile,
    market: { language },
  } = input;
  const search = await runtime.search("evidence-serp", keyword);
  if (search.status !== "complete" || !search.results)
    throw new Error(
      "Search results are unavailable. Check the search provider.",
    );
  const { organic, urls: ranked } = rankSources(
    search.results,
    profile.domain,
    intent,
  );
  const trend = input.selection?.trend;
  const preferred = [
    ...(input.citation?.diagnosis.evidence.filter(
      (p) => p.kind !== "owned" && p.passage && !p.issue,
    ) ?? []),
    ...(trend?.seed ? [trend.seed] : []),
    ...(input.submission?.sources ?? []),
    ...(input.selection?.brief?.evidence.flatMap((row) =>
      row.url ? [{ url: row.url }] : [],
    ) ?? []),
    ...(trend?.evidence ?? []),
  ];
  const urls = preferred.length
    ? prioritizeSubmitted(preferred, ranked, profile.domain, intent)
    : ranked;
  const minimum = evidenceMinimum(input);
  const state: ReadState = {
    next: 0,
    waits: 0,
    held: new Map(),
    seen: new Set(),
    unread: [],
  };
  const pages: EvidencePage[] = [],
    found: Passage[] = [],
    rejected: EvidenceRejection[] = [];
  let facts: EvidenceFact[] = [];
  for (
    let round = 0;
    round < 4 && (state.next < urls.length || redirectAction(state));
    round++
  ) {
    const batch = await readRound(
      input,
      runtime,
      urls,
      state,
      round === 0 ? 4 : 2,
      sourcesNeeded(facts, minimum),
    );
    const results = await articleSteps(
      batch.map(async (page, index) => {
        const key = "evidence-" + round + "-" + index;
        try {
          const excluded: EvidenceRejection[] = [];
          const extracted = await extractPage(
            key,
            page,
            input,
            runtime,
            false,
            excluded,
          );
          const passages = await reviewPassages(
            key,
            page,
            input,
            runtime,
            extracted,
            found,
            excluded,
          );
          return { page, passages, excluded };
        } catch (error) {
          if (!(error instanceof ArticleModelError)) throw error;
          return {
            unread: {
              url: page.url,
              reason: "extraction-failed" as const,
              why: error.message.slice(0, 300),
            },
          };
        }
      }),
    );
    for (const result of results) {
      if (result.unread) state.unread.push(result.unread);
      else {
        rejected.push(...result.excluded);
        pages.push(result.page);
        found.push(...result.passages);
      }
    }
    facts = consolidate(found, language);
    if (sufficient(facts, minimum)) break;
  }
  state.unread.push(...[...state.held.values()].map((row) => row.issue));
  checkEvidence(facts, minimum, pages.length, state.unread);
  const used = new Set(evidencePassages(facts).map((f) => f.url));
  const sources = pages
    .filter((page) => used.has(page.url))
    .map((page, i) => pageSource(page, language, i + 1));
  return {
    keyword,
    intent,
    site,
    facts,
    sources,
    organic,
    rejected,
    unread: state.unread,
    retrievedAt: input.now,
    grounding: "serp",
    peopleAlsoAsk: search.peopleAlsoAsk ?? [],
    relatedSearches: search.relatedSearches ?? [],
    ...competitorCoverage(sources, keyword, language),
  };
}

export async function collectEvidence(
  input: ArticleInput,
  runtime: ArticleRuntime,
): Promise<EvidenceSheet> {
  const site = siteContext(input);
  if (site.alreadyRanks && !input.target)
    throw new ArticlePark(
      "This site already ranks at position " +
        site.alreadyRanks.position +
        " for this query. Refresh the ranking page.",
    );
  const sheet =
    (await confirmedEvidence(input, site, runtime)) ??
    (await searchEvidence(input, runtime, site));
  const links = site.pages.slice(0, 2);
  const excluded = links.map((): EvidenceRejection[] => []);
  const issues = await articleSteps(
    links.map(async (link, i): Promise<EvidenceUnread | undefined> => {
      const key = "evidence-site-" + link.n;
      const read = await runtime.read(key, link.url, input.market.language);
      if (!read.ok) return read.unread;
      if (!belongsTo(new URL(read.page.url).hostname, input.profile.domain))
        return {
          url: link.url,
          reason: "redirect",
          why: "Customer page redirected off-site.",
        };
      try {
        const facts = await extractPage(
          key,
          read.page,
          input,
          runtime,
          true,
          excluded[i],
        );
        const offers = await reviewPassages(
          key,
          read.page,
          input,
          runtime,
          facts,
          [],
          excluded[i],
        );
        link.says = productQuotes(read.page, offers);
      } catch (error) {
        if (!(error instanceof ArticleModelError)) throw error;
        return {
          url: link.url,
          reason: "extraction-failed",
          why: error.message.slice(0, 300),
        };
      }
    }),
  );
  for (const issue of issues) if (issue) sheet.unread.push(issue);
  (sheet.rejected ??= []).push(...excluded.flat());
  const unavailable = unavailableLinks(sheet);
  site.pages = site.pages.filter((page) => !unavailable(page.url));
  site.rivals = await rivalHosts(sheet, runtime);
  return sheet;
}
