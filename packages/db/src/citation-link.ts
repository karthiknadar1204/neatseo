import { isDeepStrictEqual } from "node:util";
import { posix } from "node:path";
import type { ArticleDraft, ArticlePlan, EvidenceSheet } from "@repo/contracts";
import { ArticlePark, type ArticleInput } from "./article-runtime";
import { belongsTo, pageKey, siteContext } from "./article-evidence-sources";
import { recordSupport } from "./context-dependencies";
import { editorialScore } from "./editorial-checks";
import { snapshot } from "./editorial-service";

function inventoryPage(input: ArticleInput, url: string) {
  const key = pageKey(url);
  const [page, duplicate] = input.pages.filter((p) => pageKey(p.url) === key);
  const address = URL.parse(url);
  if (
    !page ||
    duplicate ||
    !address ||
    !belongsTo(address.hostname, input.profile.domain) ||
    address.hash ||
    address.search ||
    (page.canonical && pageKey(page.canonical) !== key)
  )
    throw new ArticlePark(
      "Refresh the site inventory to confirm both pages before adding this link.",
    );
  return page;
}

export function linkRevision(input: ArticleInput, now: Date) {
  const { improvement, citation, target } = input;
  const diagnosis = citation?.diagnosis;
  const link = diagnosis?.links[0];
  if (
    !input.internalLinks ||
    !citation ||
    !diagnosis ||
    diagnosis.outcome !== "link" ||
    !target ||
    diagnosis.url !== target ||
    !improvement?.linkOnly ||
    improvement.kind !== "link" ||
    improvement.blocked ||
    improvement.url !== target ||
    !link ||
    link.to !== target ||
    diagnosis.links.length !== 1 ||
    !isDeepStrictEqual(improvement.links, diagnosis.links) ||
    !improvement.related.some((r) => r.url === link.from) ||
    !link.anchor.trim() ||
    link.anchor.length > 200 ||
    /[\p{Cc}<>{}[\]\x60\\]/u.test(link.anchor)
  )
    throw new ArticlePark(
      "Review the approved link, source and destination before continuing.",
    );
  const source = inventoryPage(input, link.from);
  const destination = inventoryPage(input, target);
  const title = destination.h1 || destination.title;
  const slug = posix.basename(new URL(target).pathname).replace(/\.html?$/, "");
  if (
    !title ||
    !slug ||
    source === destination ||
    source.links.some((url) => pageKey(url) === pageKey(target))
  )
    throw new ArticlePark(
      "This page already links to the target or the target has changed. Check the proposal again.",
    );
  const body = source.text.replace(/\s+/g, " ");
  const anchor = link.anchor.replace(/\s+/g, " ").trim();
  const start = body.indexOf(anchor);
  if (start < 0 || body.indexOf(anchor, start + anchor.length) !== -1)
    throw new ArticlePark(
      "The selected text must occur once in the source article. Refresh the proposal.",
    );
  const left = body.slice(Math.max(0, start - 160), start);
  const right = body.slice(start + anchor.length, start + anchor.length + 160);
  const section = source.h1 || source.title || source.url;
  const plan: ArticlePlan = {
    mode: "edit",
    targetUrl: target,
    title,
    slug,
    description: destination.description ?? "",
    archetype: "reference",
    angle: diagnosis.reason,
    reader: citation.question,
    intent: [input.intent],
    gain: { type: "Internal link", backedBy: [], where: source.url },
    introduction: diagnosis.omission ?? diagnosis.reason,
    sections: [
      {
        heading: section,
        outcome: improvement.reason,
        format: "Internal link",
        factIds: [],
      },
    ],
    faq: [],
    targetWords: 0,
    layout: { summary: false, table: false, faq: false },
    reviews: [],
  };
  const draft: ArticleDraft = {
    markdown: left + "[" + anchor + "](" + target + ")" + right,
    faq: [],
    faqHeading: null,
    citations: [
      {
        section,
        url: target,
        title,
        internal: true,
        factIds: [],
        insertedAnchor: anchor,
      },
    ],
    cover: null,
    figures: [],
    warnings: [],
  };
  const evidence: EvidenceSheet = {
    keyword: input.keyword,
    intent: input.intent,
    grounding: "inventory",
    site: siteContext(input),
    sources: [source, destination].map((p, i) => ({
      n: i + 1,
      url: p.url,
      title: p.title,
      host: new URL(p.url).hostname,
      date: p.modified ?? p.published,
      wordCount: p.wordCount,
      type: p.purpose,
      headings: p.headings,
      shingles: [],
      fingerprint: p.fingerprint,
    })),
    organic: [],
    coverage: [],
    facts: [],
    medianWords: 0,
    unread: [],
    peopleAlsoAsk: [],
    relatedSearches: [],
    retrievedAt: input.now,
  };
  const previous = snapshot(
    plan,
    { ...draft, markdown: left + anchor + right, citations: [] },
    "writer",
    1,
    now,
  );
  const current = snapshot(plan, draft, "repair", 2, now);
  current.report = {
    at: now.toISOString(),
    score: editorialScore([]),
    scores: {},
    issues: [],
    claims: [],
    fixes: [
      "Link existing text on " +
        source.url +
        " to " +
        target +
        ". No new claims.",
    ],
  };
  recordSupport(current, input, input.ownerFacts);
  return {
    plan,
    draft,
    evidence,
    stage: "verify" as const,
    status: "completed" as const,
    step: "Internal link ready for review",
    reason: null,
    editorial: {
      state: "ready" as const,
      revisions: [previous, current],
      decisions: [],
    },
  };
}
