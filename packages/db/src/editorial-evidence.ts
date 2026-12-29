import {
  evidencePassages,
  safeUrl,
  type EditorialIssue,
  type EvidenceFact,
  type EvidencePage,
  type EvidenceRejection,
  type EvidenceSheet,
} from "@repo/contracts";
import {
  consolidate,
  extractPage,
  reviewPassages,
  type Passage,
} from "./article-evidence-facts";
import {
  eligibleHost,
  pageKey,
  pageSource,
  rankSources,
  words,
} from "./article-evidence-sources";
import {
  ArticleModelError,
  ArticleUncertain,
  articleSteps,
  type ArticleRuntime,
} from "./article-runtime";
import { overlap } from "./content-order";
import type { EditorialContext } from "./editorial-context";
import { sourceContains, sourceReadKey } from "./editorial-live";
import { articleSearchTerm } from "./keyword-rules";

export function disputedClaims(issues: EditorialIssue[]) {
  return issues.filter(
    (i) =>
      i.severity === "block" &&
      i.passage &&
      (i.code === "unsupported_claim" || i.code === "contradiction"),
  );
}

export function researchQuestion(
  sheet: Pick<EvidenceSheet, "facts" | "keyword" | "sources">,
  issues: EditorialIssue[],
  language: string,
) {
  const sources = new Set(sheet.sources.map((s) => s.url));
  const topic = new Set(words(sheet.keyword, language));
  const disputed = new Set(
    disputedClaims(issues).flatMap((i) => words(i.passage!, language)),
  );
  const publicTerms = new Set(
    evidencePassages(sheet.facts)
      .filter((f) => sources.has(f.url))
      .flatMap((f) => words(f.quote, language))
      .filter(
        (w) => disputed.has(w) && !topic.has(w) && /^\p{L}{4,}$/u.test(w),
      ),
  );
  return articleSearchTerm(
    [sheet.keyword, ...[...publicTerms].slice(0, 4)].join(" "),
  );
}

export function supplement(
  sheet: EvidenceSheet,
  pages: EvidencePage[],
  passages: Passage[],
  issues: EditorialIssue[],
  language: string,
): EvidenceSheet {
  const prior = evidencePassages(sheet.facts);
  let last = Math.max(
    0,
    ...prior.map((f) => Number(f.id.match(/^f(\d+)$/)?.[1] ?? 0)),
  );
  const score = (f: Passage) =>
    Math.max(
      0,
      ...issues.map((i) => overlap(i.passage ?? "", f.quote, language)),
    );
  const additions = consolidate(passages, language)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 12);
  const facts = sheet.facts.slice();
  const sources = sheet.sources.slice();
  let n = Math.max(0, ...sources.map((s) => s.n));
  for (const page of pages) {
    if (!evidencePassages(additions).some((f) => f.url === page.url)) continue;
    sources.push(pageSource(page, language, ++n));
  }
  for (const { corroboration, ...fact } of additions) {
    const next: EvidenceFact = { ...fact, id: "f" + ++last };
    if (corroboration)
      next.corroboration = corroboration.map((f) => ({
        ...f,
        id: "f" + ++last,
      }));
    facts.push(next);
  }
  return { ...sheet, facts, sources };
}

export async function disputeSources(
  ctx: EditorialContext,
  issues: EditorialIssue[],
  runtime: ArticleRuntime,
) {
  const { input, evidence } = ctx;
  const { language } = input.market;
  const key = ctx.cacheKey + "-recovery";
  const keyword = researchQuestion(evidence, issues, language);
  if (!keyword) return [];
  const result = await runtime
    .search(key + "-serp", keyword)
    .catch((error: unknown) => {
      if (
        error instanceof ArticleUncertain ||
        error instanceof ArticleModelError
      )
        return null;
      throw error;
    });
  const { urls } = rankSources(
    [
      ...(result?.results ?? []),
      ...evidence.organic.map((row) => ({
        ...row,
        position: row.position + (result?.results?.length ?? 0),
        publishedAt: null,
      })),
    ],
    input.profile.domain,
    input.intent,
  );
  const seen = new Set(evidence.sources.map((s) => pageKey(s.url)));
  return urls
    .filter((url) => safeUrl(url) && !seen.has(pageKey(url)))
    .slice(0, 4);
}

export async function researchDisputes(
  ctx: EditorialContext,
  issues: EditorialIssue[],
  candidates: string[],
  runtime: ArticleRuntime,
) {
  const { input, evidence } = ctx;
  const { language } = input.market;
  const key = ctx.cacheKey + "-recovery";
  const keyword = researchQuestion(evidence, issues, language);
  const seen = new Set(evidence.sources.map((s) => pageKey(s.url)));
  const reads = await articleSteps(
    candidates.map((url) =>
      runtime.read(sourceReadKey(ctx.cacheKey, url), url, language),
    ),
  );
  const pages: EvidencePage[] = [];
  const unread = evidence.unread.slice();
  const rejected: EvidenceRejection[] = [];
  for (const read of reads) {
    if (!read.ok) {
      unread.push(read.unread);
      continue;
    }
    const { page } = read;
    const url = safeUrl(page.url) && URL.parse(page.url);
    if (
      !url ||
      seen.has(pageKey(page.url)) ||
      !eligibleHost(
        url.hostname,
        url.pathname,
        input.profile.domain,
        input.intent,
      )
    )
      continue;
    seen.add(pageKey(page.url));
    pages.push(page);
    if (pages.length === 2) break;
  }
  const focus = { ...input, keyword };
  const previous = evidencePassages(evidence.facts);
  const found = await articleSteps(
    pages.map(async (page, index) => {
      const request = key + "-" + index;
      const facts = await extractPage(
        request,
        page,
        focus,
        runtime,
        false,
        rejected,
      );
      return reviewPassages(
        request,
        page,
        focus,
        runtime,
        facts,
        previous,
        rejected,
      );
    }),
  );
  return supplement(
    {
      ...evidence,
      unread,
      rejected: [...(evidence.rejected ?? []), ...rejected],
    },
    pages,
    found.flat(),
    issues,
    language,
  );
}

export async function currentPassages(
  ctx: EditorialContext,
  runtime: ArticleRuntime,
) {
  const { evidence, input } = ctx;
  const pages = await articleSteps(
    evidence.sources.map(async ({ url }) => {
      const read = await runtime.read(
        sourceReadKey(ctx.cacheKey, url),
        url,
        input.market.language,
      );
      return [
        url,
        read.ok &&
        safeUrl(read.page.url) &&
        pageKey(read.page.url) === pageKey(url)
          ? sourceContains(read.page.text)
          : null,
      ] as const;
    }),
  );
  const sources = new Map(pages);
  return evidencePassages(evidence.facts).filter((fact) =>
    sources.get(fact.url)?.(fact),
  );
}
