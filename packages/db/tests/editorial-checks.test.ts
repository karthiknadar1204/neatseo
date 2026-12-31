import {
  citationPlan,
  focusedEdit,
  originalMarkdown,
} from "../src/article-citation";
import { citationReview, citationResult } from "../src/editorial-citation";
import { newHistory } from "../src/editorial-service";
import { starterTemplate, type JudgmentAnswers } from "@repo/contracts";
import { pageReviewCriteria, passedPageReview } from "@repo/contracts";
import { pageReviewTask, pageReviewResult } from "../src/editorial-page";
import {
  styleTask,
  styleResult,
  passedTemplateReview,
} from "../src/editorial-template";
import { expect, test } from "bun:test";
import {
  modelTask,
  type ArticlePlan,
  type EvidenceSheet,
} from "@repo/contracts";
import { pageSource, siteContext } from "../src/article-evidence-sources";
import { articleWordCount } from "../src/article-preview";
import { minimumArticleWords } from "../src/article-guidelines";
import { articleRequest, formatArticle } from "../src/article-writer-text";
import {
  editorialChecks,
  editorialSignature,
  editorialScore,
  editorialWeights,
  synchronizeArticle,
} from "../src/editorial-checks";
import {
  editorialNumbers,
  editorialUnits,
  proseLines,
  verifyNumbers,
  numberSupported,
} from "../src/editorial-check-numbers";
import type { EditorialContext } from "../src/editorial-context";
import { hasMissingSection, sectionRepair } from "../src/editorial-sections";
import {
  canonicalLinks,
  citationVariants,
  repeatedPageTitles,
  trimPageReferences,
} from "../src/editorial-check-links";
import {
  applyRepair,
  removeInterruptedClaim,
  removeUnresolved,
  repairTargets,
  patchTargets,
  rewriteTask,
} from "../src/editorial-judge-repair";
import { inventory, url } from "./inventory-fixture";

test("editorial scoring counts each check once at its highest severity", () => {
  const warning = {
    code: "keyword_h2",
    severity: "warning",
    message: "Missing topic",
  } as const;
  const block = { ...warning, severity: "block" } as const;
  const clear = editorialWeights([]);
  expect(clear).toMatchObject({ checks: 0, lost: 0, score: 100 });
  const repeated = editorialWeights([
    warning,
    { ...warning, message: "Another section" },
  ]);
  expect(repeated).toMatchObject({ checks: 1, lost: 1, total: clear.total });
  const issues = [warning, block, { ...warning, code: "new_observation" }];
  const result = editorialWeights(issues);
  expect(result).toEqual(editorialWeights([...issues].reverse()));
  expect(result).toMatchObject({ checks: 2, lost: 4, total: clear.total + 3 });
  expect(editorialScore(issues)).toBe(Math.round(100 * (1 - 4 / result.total)));
});

const keyword = "lesson length";
const title = "Lesson length for adults studying after work";
const introduction =
  "Choose a lesson length that fits your schedule and concentration after work.";
const practice =
  "Listen to the pronunciation of a single phrase before trying it at conversational speed. Record yourself and compare your consonant sounds to the example from your teacher.";
const sourceText =
  "Learners can practice speaking by repeating a short expression from the lesson and comparing their own recording against a sample spoken slowly by a teacher.";
function context(): EditorialContext {
  const input: EditorialContext["input"] = {
    runId: "language",
    keyword,
    intent: "informational",
    profile: {
      name: "School",
      domain: new URL(url).hostname,
      url,
      about: "Speaking classes.",
      details: "",
      categories: [],
      tags: [],
      market: "US",
      language: "en",
      blockedTopics: [],
    },
    history: {
      pages: [],
      topics: [],
      approved: [],
      tracked: [],
      rejected: [],
      search: [],
    },
    pages: inventory().pages,
    market: { country: "US", language: "en" },
    now: "2026-12-01T00:00:00Z",
    requireSources: true,
    minFacts: 1,
    target: null,
    instructions: "",
    style: "",
    tone: "",
    ownerFacts: [],
    internalLinks: true,
    colors: [],
    prior: [],
    crossSite: [],
    disabledBlocks: [],
    disabledArchetypes: [],
    latinSlugs: false,
    cachedSheet: null,
  };
  const sources = ["school", "college"].map((host, i) =>
    pageSource(
      {
        url: "https://" + host + ".edu/costs",
        title: host,
        publishedAt: null,
        text: i ? "Evening classes" : sourceText,
        wordCount: 25,
        headings: [],
      },
      "en",
      i + 1,
    ),
  );
  const evidence: EvidenceSheet = {
    keyword,
    intent: input.intent,
    grounding: "serp",
    sources,
    facts: sources.map((s, i) => ({
      id: "f" + (i + 1),
      url: s.url,
      claim: "Tuition",
      quote: i ? "Evening class costs 40 USD" : "Day class costs $20.",
      support: 1,
      kind: "price",
      date: null,
    })),
    site: siteContext(input),
    coverage: [],
    medianWords: 900,
    peopleAlsoAsk: [],
    relatedSearches: [],
    organic: [],
    unread: [],
    retrievedAt: input.now,
  };
  const plan: ArticlePlan = {
    mode: "new",
    targetUrl: null,
    archetype: "tutorial",
    angle: "Study after work",
    intent: [],
    title,
    slug: "lesson-length",
    reader: "Adults",
    description:
      "Compare what you can learn during brief evening lessons, then build a practice schedule around work, commuting and childcare.",
    introduction,
    gain: { type: "example", backedBy: ["f1"], where: "Class length" },
    targetWords: 900,
    sections: ["Class length", "Lesson schedule", "Study practice"].map(
      (heading) => ({
        heading,
        outcome: "Plan lessons",
        format: "text",
        factIds: ["f1"],
      }),
    ),
    faq: [],
    layout: { summary: false, table: false, faq: false },
    reviews: [],
  };
  const article = [
    introduction,
    "The day class costs $20 [f1].",
    ...plan.sections.map(
      (s) => "## " + s.heading + "\n\n" + (practice + "\n\n").repeat(9),
    ),
  ].join("\n\n");
  const draft = {
    ...formatArticle(article, input, evidence, plan),
    cover: null,
    figures: [],
  };
  return {
    draft,
    plan,
    evidence,
    input,
    corpus: [],
    key: "first",
    cacheKey: "profile",
    round: 0,
  };
}
test("a draft missing external citations reaches repair but cannot pass until the evidence is linked", () => {
  const ctx = context();
  const prose = "## Class length\n\n" + practice;
  const draft = formatArticle(prose, ctx.input, ctx.evidence, ctx.plan);
  expect(draft.warnings).toContain(
    "The draft needs a supported external citation before approval.",
  );
  ctx.draft = { ...ctx.draft, ...draft };
  expect(codes(ctx)).toContain("sources_present");
  ctx.draft.markdown +=
    "\n\nThe day class costs $20 [school](https://school.edu/costs).";
  expect(codes(ctx)).not.toContain("sources_present");
});

function codes(ctx: EditorialContext) {
  return editorialChecks(ctx)
    .issues.filter((i) => i.severity === "block")
    .map((i) => i.code);
}
test("the actual writer's submission passes structure, numeric and link preflight", () => {
  const ctx = context();
  expect(codes(ctx)).toEqual([]);
  const checked = editorialChecks(ctx);
  expect(
    checked.issues.some(
      (i) => i.code === "keyword_h2" && i.severity === "warning",
    ),
  ).toBe(true);
  expect(editorialScore([])).toBe(100);
  expect(editorialScore([...checked.issues, ...checked.issues])).toBe(
    checked.score,
  );
  ctx.draft.markdown = ctx.draft.markdown.replace(
    introduction,
    practice.repeat(5) + " " + introduction,
  );
  expect(codes(ctx)).toContain("keyword_intro");
  ctx.draft.markdown = ctx.draft.markdown.replace(
    practice,
    (" " + keyword).repeat(25),
  );
  expect(codes(ctx)).toContain("keyword_stuffing");
});
test("preview, review and expansion share the same count of readable words", () => {
  const ctx = context();
  const page = ctx.evidence.facts[0]!.url;
  const examples = [
    "# " + title,
    introduction,
    "## Class length",
    "Read [your schedule](" + page + "). [school.edu](" + page + ")",
    "## Lesson schedule",
    "Compare both options. [" + page + "](" + page + ")",
    "`skip these words` " + page,
    "~~~\ncode sample\n~~~",
  ];
  ctx.draft.markdown = examples.join("\n\n");
  const result = editorialChecks(ctx);
  const count = articleWordCount(proseLines(result.draft.markdown).lines, "en");
  expect(count).toBe(
    [
      title,
      introduction,
      "Class length",
      "Read your schedule",
      "Lesson schedule",
      "Compare both options",
    ]
      .join(" ")
      .split(" ").length,
  );
  const short = result.issues.find((i) => i.code === "word_count")!;
  expect(short.message).toContain(count + " words");
  const targets = patchTargets(ctx, [short]);
  expect(targets.map((t) => t.id)).toEqual(["section_1", "section_2"]);
  expect(targets.map((t) => t.appendWords)).toEqual(
    Array(2).fill(Math.ceil((minimumArticleWords - count) / 2)),
  );
});

test("repairing an introduction and expanding the body preserves prior citations and rejects unrelated links", () => {
  const ctx = context();
  const original = "Check the prerequisites.";
  const claim = "Review the [schedule](https://school.edu/costs).";
  ctx.draft.markdown = [
    "# " + title,
    original,
    "## Class length",
    claim,
    "## Study practice",
    "1. Ask for feedback.\n2. Try again.",
  ].join("\n\n");
  const issues = editorialChecks(ctx).issues.filter((i) =>
    ["word_count", "keyword_intro"].includes(i.code),
  );
  const targets = patchTargets(ctx, issues);
  expect(targets.map((t) => t.id)).toEqual(["section_0", "section_1"]);
  expect(targets[0]?.appendWords).toBeUndefined();
  const extra =
    "Imagine you arrive after a long shift. Consider how much attention you can give to the first exercise.";
  const repaired = applyRepair(
    ctx,
    targets,
    "@@section_0\n" + introduction + "\n@@section_1\n" + extra,
  );
  expect(repaired.draft.markdown).toEqual(
    ctx.draft.markdown
      .replace(original, introduction)
      .replace(claim, claim + "\n\n" + extra),
  );
  expect(codes({ ...ctx, draft: repaired.draft })).not.toContain(
    "keyword_intro",
  );
  expect(codes({ ...ctx, draft: repaired.draft })).toContain("word_count");
  for (const bad of [
    claim + "\n\n" + extra,
    "See [here](https://example.net/)",
    "### Extra heading\n" + extra,
  ])
    expect(
      applyRepair(ctx, targets, "@@section_1\n" + bad).draft.markdown,
    ).toBe(ctx.draft.markdown);
});

test("repair citations replace evidence identifiers with the corresponding host", () => {
  const ctx = context();
  const fact = ctx.evidence.facts[0]!;
  const marker = "[" + fact.id + "](" + fact.url + ")";
  const text = "Read [course costs](" + fact.url + ").";
  ctx.draft.markdown +=
    "\n\nStudy " + marker + ". " + text + " `" + marker + "`";
  const synced = synchronizeArticle(ctx);
  expect(synced.markdown).toEqual(
    ctx.draft.markdown.replace(marker, "[school.edu](" + fact.url + ")"),
  );
  expect(synchronizeArticle({ ...ctx, draft: synced })).toEqual(synced);
});

test("repaired URL labels use the verified citation host before repeat, figure and FAQ checks", () => {
  const ctx = context();
  const source = "https://www.school.edu/lesson-length/7521?view=notes";
  ctx.evidence.sources[0]!.url = source;
  ctx.evidence.facts[0]!.url = source;
  const raw = "[" + source + "](" + source + ")";
  const compact = "[school.edu](" + source + ")";
  const question = "How can I plan a day class?";
  const answer =
    "The day class costs $20 and includes a group session " + raw + ".";
  ctx.draft.faqHeading = "Questions";
  ctx.draft.faq = [{ question, answer }];
  ctx.draft.markdown = [
    ctx.draft.markdown.replace("[school.edu](https://school.edu/costs)", raw),
    ("Class schedule " + raw + ". ").repeat(28),
    "## Questions",
    "**" + question + "**",
    answer,
  ].join("\n\n");
  const expected = ctx.draft.markdown.replaceAll(raw, compact);
  const synced = synchronizeArticle(ctx);
  expect(synced.markdown).toBe(expected);
  expect(synced.faq[0]?.answer).toBe(answer.replace(raw, compact));
  expect(synced.citations.find((c) => c.section === question)).toMatchObject({
    url: source,
    factIds: ["f1"],
  });
  expect(synchronizeArticle({ ...ctx, draft: synced })).toEqual(synced);
  const checked = editorialChecks(ctx);
  expect(checked.draft.markdown).toBe(expected);
  expect(checked.draft.faq).toEqual(synced.faq);
  expect(
    checked.issues.filter((i) =>
      ["unsupported_number", "invalid_link", "keyword_stuffing"].includes(
        i.code,
      ),
    ),
  ).toEqual([]);
});

test("adjacent equivalent source markers collapse without changing destinations or authored anchors", () => {
  const ctx = context();
  const source = ctx.evidence.sources[0]!.url;
  const link = (label: string) => "[" + label + "](" + source + ")";
  const marker = link("school.edu");
  const raw = link(source);
  const descriptive = link("Compare tuition");
  const other = "https://school.edu/schedule";
  ctx.evidence.sources[1]!.url = other;
  const second = "[school.edu](" + other + ")";
  const first = marker + " " + raw + "\t" + link("WWW.SCHOOL.edu") + link("f1");
  const retained = [
    descriptive + " " + descriptive,
    marker + " " + second,
    marker + ". Another claim. " + marker,
    marker + " `" + first + "` " + marker,
    "\\" + raw + " !" + raw,
    "## " + first,
    "~~~\n" + first + "\n~~~",
  ].join("\n\n");
  ctx.draft.markdown = "First claim. " + first + ".\n\n" + retained;
  const result = synchronizeArticle(ctx);
  expect(result.markdown).toEqual(
    "First claim. " + marker + ".\n\n" + retained,
  );
  expect(synchronizeArticle({ ...ctx, draft: result })).toEqual(result);
});

test("internal raw URL labels are compacted only for known sites and preserve the full destination", () => {
  const ctx = context();
  const page = url + "guides/terms";
  ctx.evidence.site.pages.push({
    n: 10,
    url: page,
    title: "Terms",
    snippet: "Notes",
    why: "Terms",
    says: [],
  });
  const raw = "[" + page + "](" + page + ")";
  const descriptive = "[terms](" + page + ")";
  const compact =
    "[" + new URL(page).hostname.replace(/^www\./, "") + "](" + page + ")";
  const external = "[https://unverified.edu](https://unverified.edu)";
  ctx.draft.markdown = [raw, compact, descriptive, external, external].join(
    " ",
  );
  const result = synchronizeArticle(ctx);
  expect(result.markdown).toBe(
    [compact, descriptive, external, external].join(" "),
  );
  expect(synchronizeArticle({ ...ctx, draft: result })).toEqual(result);
});

test("literal citation cleanup leaves prose labels, headings, examples and unverified links alone", () => {
  const ctx = context();
  const source = ctx.evidence.sources[0]!.url;
  const other = source + "?different";
  const raw = "[" + source + "](" + source + ")";
  const authored = [
    "## " + raw,
    "[See tuition](" + source + ")",
    "[" + other + "](" + source + ")",
    "[" + other + "](" + other + ")",
    "`" + raw + "`",
    "~~~",
    raw,
    "~~~",
    "[javascript:alert](javascript:alert)",
  ].join("\n");
  ctx.draft.markdown = authored;
  expect(synchronizeArticle(ctx).markdown).toBe(authored);
  expect(codes(ctx)).toContain("invalid_link");
});

test("a repaired URL label can be reattributed to the sole supporting source", () => {
  const ctx = context();
  const url = ctx.evidence.sources[0]!.url;
  ctx.draft.markdown = ctx.draft.markdown
    .replace("day class costs $20", "evening class costs $40")
    .replace("[school.edu]", "[" + url + "]");
  const checked = editorialChecks(ctx);
  expect(checked.draft.markdown).toContain(
    "[college.edu](https://college.edu/costs)",
  );
  expect(checked.issues.some((i) => i.code === "unsupported_number")).toBe(
    false,
  );
});

test("localized digits, suffixes, units, currency and versions retain their meaning", () => {
  expect(
    editorialNumbers("٢٠٠٬٠٠٠. €١.٥k. २ million. 18% v2.1.3 1999", "en"),
  ).toEqual(["200000", "€1500", "2000000", "18%", "2.1.3"]);
  expect(numberSupported("$29", "29 pages")).toBe(false);
  expect(numberSupported("$29", "USD 29.00 for admission")).toBe(true);
  expect(numberSupported("5%", "5 per cent")).toBe(true);
  expect(numberSupported("2000000000", "٢ million")).toBe(false);
  expect(numberSupported("150", "1500 applications")).toBe(false);
  expect(editorialNumbers("料金は3円です", "ja")).toEqual(["¥3"]);
  expect(editorialNumbers("`250` H264 2026-11-16 &#123; [f99]", "en")).toEqual(
    [],
  );
});
test("number preflight fixes a uniquely misattributed source while preserving adjacent sentences", () => {
  const ctx = context();
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "day class costs $20",
    "evening class costs $40",
  );
  const fixed = editorialChecks(ctx);
  expect(fixed.fixes[0]).toContain("college.edu");
  expect(fixed.draft.citations.some((c) => c.factIds.includes("f2"))).toBe(
    true,
  );
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "evening class costs $40",
    "day class costs $450",
  );
  const issue = editorialChecks(ctx).issues.find(
    (i) => i.code === "unsupported_number",
  );
  expect(issue?.passage).toContain("$450");
  expect(issue?.factIds).toEqual([]);
  const text =
    "## Intro\n\nThis is an example. This costs $27.\n\n| One | $8 |\n\n~~~\n$300\n~~~";
  const units = editorialUnits(text, "en");
  expect(units.map((u) => u.raw)).toEqual([
    "## Intro",
    "This is an example.",
    "This costs $27.",
    "| One | $8 |",
  ]);
  expect(
    units.every((u) => text.slice(u.start, u.start + u.raw.length) === u.raw),
  ).toBe(true);
});
test("claim checks preserve complete cited links and subsequent sentence offsets", () => {
  const claim =
    "Read [the guide](https://example.org/search?topic=math&lang=en).";
  const next = "Check the schedule.";
  const input = "  " + claim + "  " + next;
  const units = editorialUnits(input, "en");
  expect(units.map((u) => u.raw)).toEqual([claim, next]);
  for (const { raw, start } of units)
    expect(input.slice(start, start + raw.length)).toBe(raw);
});

test("citations attached to punctuation stay with the preceding claim", () => {
  const site = "[site](https://example.com/a?query=1)";
  const study = "[study](https://example.org/b?key=2#results)";
  const claims = [
    "One fact." + site,
    "Another fact.",
    "New findings!" + site + study,
    "Read " + study + " for details.",
    "[The study](https://example.org/b?key=2) gives an estimate.",
  ];
  const input = "\n  " + claims.join(" ");
  const units = editorialUnits(input, "en");
  expect(units.map((u) => u.raw)).toEqual(claims);
  expect(units.map((u) => u.start)).toEqual(
    claims.map((s) => input.indexOf(s)),
  );
});

test("table numbers are verified against their own cell and a wrong marker is fixed in place", () => {
  const ctx = context();
  const school = "([school.edu](https://school.edu/costs))";
  const college = "([college.edu](https://college.edu/costs))";
  const markdown = [
    "| Class | Day | Evening |",
    "|---|---|---|",
    "| Course | $20 " + college + " | $40 " + school + " |",
    "| Other | $20 " + school + " | $450 " + college + " |",
  ].join("\n");
  ctx.draft.markdown = markdown;
  const issues: Parameters<typeof verifyNumbers>[1] = [];
  const fixes: string[] = [];
  const fixed = verifyNumbers(ctx, issues, fixes);
  expect(fixed).toEqual(
    markdown
      .replace("$20 " + college, "$20 " + school)
      .replace("$40 " + school, "$40 " + college),
  );
  expect(fixes).toHaveLength(2);
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({
    code: "unsupported_number",
    severity: "block",
    passage: "$450 " + college,
  });
  expect(issues[0]?.message).toContain("Evening");
  expect(issues[0]?.message).toContain("Other");
  ctx.draft = removeUnresolved(
    { ...ctx.draft, markdown: fixed },
    issues,
    "en",
  ).draft;
  expect(ctx.draft.markdown).toEqual(fixed.split("\n").slice(0, 3).join("\n"));
  const remaining: Parameters<typeof verifyNumbers>[1] = [];
  expect(verifyNumbers(ctx, remaining, [])).toBe(ctx.draft.markdown);
  expect(remaining).toEqual([]);
});
test("copying a style example blocks its section even when the example is absent from factual sources", () => {
  const ctx = context();
  ctx.input.writing = {
    skills: [],
    examples: [
      { url: url + "practice", title: "Pronunciation", text: practice },
    ],
  };
  expect(
    editorialChecks(ctx).issues.find((i) => i.code === "style_overlap"),
  ).toMatchObject({
    severity: "block",
    passage: "## Class length",
  });
  ctx.draft.markdown = ctx.draft.markdown.replaceAll(
    practice,
    "Try a single vowel first. Compare the recording to your tutor's example.",
  );
  expect(codes(ctx)).not.toContain("style_overlap");
});
test("quoted passages are exempt from source overlap, unattributed copies point to their actual section", () => {
  const ctx = context();
  ctx.draft.markdown = ctx.draft.markdown.replace(practice, `“${sourceText}”`);
  expect(codes(ctx)).not.toContain("source_overlap");
  ctx.draft.markdown = ctx.draft.markdown.replace(
    `“${sourceText}”`,
    sourceText,
  );
  expect(
    editorialChecks(ctx).issues.find((i) => i.code === "source_overlap")
      ?.passage,
  ).toBe("## Class length");
});
test("source overlap blocks above 8% or at 25 consecutive words", () => {
  const ctx = context();
  const match = (copied: number, total: number) => {
    ctx.draft.markdown =
      sourceText.split(" ").slice(0, copied).join(" ") +
      " unrelated".repeat(total - copied);
    return editorialChecks(ctx).issues.find((i) => i.code === "source_overlap");
  };
  expect(match(15, 107)).toBeUndefined();
  expect(match(15, 106)?.message).toContain("8.08%");
  expect(match(24, 232)).toBeUndefined();
  expect(match(25, 232)?.message).toContain(
    "8.00% of eight-word phrases with a longest run of 25 words",
  );
});

test("a matching run spanning headings identifies every affected section and the words in it", () => {
  const ctx = context();
  ctx.draft.markdown = [
    "# Evening lessons",
    "Keep this introduction.",
    "## Learners",
    "Can practice speaking by",
    "## Repeating",
    "a [short expression](https://school.edu/costs) from",
    "## The lesson",
    "and **comparing** their",
    "## Own recording",
    "against a sample",
    "## Spoken slowly",
    "by a teacher.",
  ].join("\n\n");
  const matches = editorialChecks(ctx).issues.filter(
    (i) => i.code === "source_overlap",
  );
  const targets = repairTargets(ctx, matches);
  expect(targets.map((t) => t.id)).toEqual([
    "section_1",
    "section_2",
    "section_3",
    "section_4",
    "section_5",
  ]);
  expect(targets[1]?.issues[0]?.message).toContain(
    "repeating a short expression from",
  );
  expect(targets[1]?.issues[0]?.message).not.toContain("https://");
  expect(targets[2]?.issues[0]?.message).toContain(
    "the lesson and comparing their",
  );
  expect(targets[3]?.issues[0]?.message).toContain(
    "own recording against a sample",
  );
  const replacement = targets
    .map((t) => "@@" + t.id + "\nOne original sentence here.")
    .join("\n");
  const { draft } = applyRepair(ctx, targets, replacement);
  expect(draft.markdown).toContain("Keep this introduction.");
  expect(codes({ ...ctx, draft })).not.toContain("source_overlap");
});

test("copying in the title and a repeated heading targets only the matching blocks", () => {
  const ctx = context();
  ctx.plan.title = sourceText.split(" ").slice(0, 10).join(" ");
  ctx.draft.markdown = [
    "# " + ctx.plan.title,
    "Choose a class after work.",
    "## Practice",
    "Start with one vowel.",
    "~~~",
    "## Practice",
    sourceText,
    "~~~",
    "## Practice",
    sourceText,
  ].join("\n\n");
  const matches = editorialChecks(ctx).issues.filter(
    (i) => i.code === "source_overlap",
  );
  const targets = repairTargets(ctx, matches);
  expect(targets.map((t) => t.id)).toEqual(["title", "section_2"]);
  const repaired = applyRepair(
    ctx,
    targets,
    "@@title\nA new title\n@@section_2\nRecord one vowel at a time.",
  );
  expect(repaired.draft.markdown).toContain("Start with one vowel.");
  expect(repaired.draft.markdown).toStartWith("# A new title\n");
  expect(codes({ ...ctx, ...repaired })).not.toContain("source_overlap");
});

test("an overlapping FAQ answer can be rewritten without removing the question", () => {
  const ctx = context();
  const question = "How can I practice?";
  ctx.draft.faqHeading = "Help";
  ctx.draft.faq = [{ question, answer: sourceText }];
  ctx.draft.markdown =
    "# " + title + "\n\n## Help\n\n**" + question + "**\n\n" + sourceText;
  const issues = editorialChecks(ctx).issues.filter(
    (i) => i.code === "source_overlap",
  );
  expect(removeUnresolved(ctx.draft, issues, "en").draft.faq).toEqual(
    ctx.draft.faq,
  );
  const targets = repairTargets(ctx, issues);
  const answer =
    "Record one vowel, then compare the sound with your teacher's example.";
  const { draft } = applyRepair(
    ctx,
    targets,
    "@@section_1\n**" + question + "**\n\n" + answer,
  );
  expect(draft.faq).toEqual([{ question, answer }]);
  expect(codes({ ...ctx, draft })).not.toContain("source_overlap");
});

test("a repair preserves house rules, section requirements and unrelated safe changes", () => {
  const ctx = context();
  ctx.input.instructions = "Avoid the phrase easy wins.";
  ctx.plan.avoidTerms = ["easy wins"];
  const { task, targets } = rewriteTask(ctx, "Shorten the article.");
  expect(task.state).toMatchObject({
    avoidTerms: ctx.plan.avoidTerms,
    writing: { houseRules: ctx.input.instructions },
    targets: expect.arrayContaining([
      expect.objectContaining({
        heading: "Class length",
        format: "text",
        outcome: "Plan lessons",
      }),
    ]),
  });
  const repaired = applyRepair(
    ctx,
    targets,
    [
      "@@title",
      "Easy wins for adults",
      "@@description",
      "Easy wins in language classes",
      "@@section_1",
      "Easy **wins** for evening students.",
      "@@section_2",
      "Check your timetable before enrolling.",
    ].join("\n"),
  );
  expect(repaired.plan).toEqual(ctx.plan);
  expect(repaired.draft.markdown).not.toContain("Easy **wins**");
  expect(repaired.draft.markdown).toContain(
    "Check your timetable before enrolling.",
  );
});

test("local reuse is identified by title and cross-project reports never expose another title or excerpt", () => {
  const ctx = context();
  const other = {
    title: "Private article",
    markdown: ctx.draft.markdown,
    keyword,
    slug: "other",
  };
  ctx.corpus = Array.from({ length: 19 }, (_, index) => ({
    title: "Article " + index,
    keyword: "unrelated",
    slug: "article-" + index,
    markdown: "A distinct subject.",
  }));
  ctx.corpus.push(other);
  const here = editorialChecks(ctx);
  expect(
    here.issues.find((i) => i.code === "opening_overlap")?.message,
  ).toContain(other.title);
  ctx.corpus.unshift({
    title: "Newest",
    keyword: "separate",
    slug: "newest",
    markdown: "Another topic.",
  });
  expect(codes(ctx)).not.toContain("opening_overlap");
  ctx.corpus = [];
  const signature = editorialSignature(
    { ...ctx.plan, title: other.title },
    ctx.draft,
    keyword,
  );
  expect(JSON.stringify(signature)).not.toContain("lesson");
  ctx.input.crossSite = [signature];
  const away = editorialChecks(ctx);
  expect(away.issues.map((i) => i.code)).toEqual(
    expect.arrayContaining([
      "opening_overlap",
      "heading_overlap",
      "phrase_overlap",
    ]),
  );
  expect(JSON.stringify(away.issues)).not.toContain(other.title);
  expect(JSON.stringify(away.issues)).not.toContain(introduction.slice(0, 36));
});
test("shared phrases require at least half the corpus and four distinct runs", () => {
  const ctx = context();
  const phrases = [
    "turn left near that entrance",
    "select another short example before",
    "add further examples as needed",
    "use plain words where possible",
  ];
  ctx.draft.markdown += "\n\n" + phrases.join(" here ");
  ctx.corpus = Array.from({ length: 8 }, (_, i) => ({
    keyword,
    title: "Study " + i,
    slug: String(i),
    markdown: i < 4 ? phrases.join(" there ") : "Unrelated text",
  }));
  expect(codes(ctx)).toContain("phrase_overlap");
  ctx.draft.markdown = ctx.draft.markdown.replace(phrases[3]!, "");
  expect(codes(ctx)).not.toContain("phrase_overlap");
});
test("page titles appended as repeated citations target only the affected sections", () => {
  const ctx = context();
  const page = {
    n: 1,
    url: url + "guides/speaking",
    title: "Speaking exercises",
    snippet: "Examples",
    why: "Related",
    says: [],
  };
  const reference = "[" + page.title + "](" + page.url + ")";
  ctx.evidence.site.pages = [page];
  ctx.draft.markdown +=
    "\n\nRepeat the phrase " +
    reference +
    ".\n\n```\nTry this " +
    reference +
    ".\n```";
  expect(codes(ctx)).not.toContain("internal_link");
  ctx.draft.markdown = ctx.draft.markdown.replace(
    introduction,
    introduction + " Check your schedule " + reference + ".",
  );
  const found = editorialChecks(ctx).issues.filter(
    (i) => i.code === "internal_link",
  );
  const refs = repeatedPageTitles(ctx, ctx.draft.markdown).get(page.url)!;
  const cleaned = trimPageReferences(ctx.draft.markdown, refs);
  expect(cleaned).toContain("Check your schedule (" + reference + ").");
  expect(cleaned).toContain("Repeat the phrase.");
  expect(cleaned).toContain("Try this " + reference + ".");
  expect(repeatedPageTitles(ctx, cleaned).size).toBe(0);
  expect(trimPageReferences(ctx.draft.markdown, [])).toBe(ctx.draft.markdown);
  expect(repairTargets(ctx, found).map((t) => t.id)).toEqual([
    "section_0",
    "section_3",
  ]);
  ctx.draft.markdown = ctx.draft.markdown.replace(
    reference,
    "[at your own pace](" + page.url + ")",
  );
  expect(codes(ctx)).not.toContain("internal_link");
});

test("missing related links receive a fallback only after repair and the best available anchor is linked once", () => {
  const ctx = context();
  const page = {
    n: 1,
    url: url + "guides/speaking",
    title: "Consonant sounds",
    snippet: "Spoken exercises",
    why: "Related",
    says: [],
  };
  ctx.evidence.site.pages = [page];
  const linked = editorialChecks(ctx);
  expect(linked.draft.markdown.split("](" + page.url + ")").length).toBe(2);
  expect(linked.draft.markdown).toContain("[consonant sounds]");
  expect(synchronizeArticle({ ...ctx, draft: linked.draft })).toEqual(
    linked.draft,
  );
  page.title = "Speech exercises";
  expect(codes(ctx)).toContain("internal_link");
  ctx.round = 2;
  expect(editorialChecks(ctx).draft.markdown).toContain(
    "[Speech exercises](" + page.url + ")",
  );
  page.url = url + "blog";
  expect(codes(ctx)).not.toContain("internal_link");
});
test("an exact article title outranks the same heading on a listing, including after an explicit citation", () => {
  const ctx = context();
  const listing = {
    ...ctx.input.pages[0]!,
    title: "Practice library",
    url: url + "library/lessons",
    headings: ["Consonant sounds", "single phrase"],
  };
  const article = {
    ...listing,
    title: "  CONSONANT   Sounds ",
    url: url + "lessons/consonants",
    headings: [],
  };
  for (const pages of [
    [listing, article],
    [article, listing],
  ]) {
    ctx.input.pages = pages;
    const first = editorialChecks(ctx).draft;
    expect(first.markdown).toContain("[consonant sounds](" + article.url + ")");
    expect(first.markdown).toContain("[single phrase](" + listing.url + ")");
    expect(editorialChecks({ ...ctx, draft: first }).draft).toEqual(first);
  }
  ctx.input.pages = [{ ...listing, headings: ["Consonant sounds"] }, article];
  const citation = "[Exercises](" + article.url + ")";
  ctx.draft.markdown += "\n\n" + citation;
  const linked = editorialChecks(ctx).draft;
  expect(linked.markdown).toContain(citation);
  expect(linked.markdown).not.toContain(listing.url);
  expect(linked.markdown.split(article.url)).toHaveLength(2);
});

test("matching a page title preserves whitespace and never spans inline code or an existing link", () => {
  const ctx = context();
  const page = {
    ...ctx.input.pages[0]!,
    title: "Lesson plans",
    url: url + "classes/plans",
    headings: [],
  };
  ctx.input.pages = [page];
  const untouched = "Lesson `A` plans. Lesson [sample](" + url + ") plans.";
  ctx.draft.markdown += "\n\n" + untouched + " LeSsOn   Plans.";
  const linked = editorialChecks(ctx).draft;
  expect(linked.markdown).toContain(untouched);
  expect(linked.markdown).toContain("[LeSsOn   Plans](" + page.url + ")");
});

test("39 · unavailable website pages never return as automatic links on a subsequent revision", () => {
  const ctx = context();
  const page = {
    n: 1,
    url: url + "guides/pronunciation",
    title: "Consonant sounds",
    snippet: "Exercises",
    why: "Related",
    says: [],
  };
  ctx.evidence.site.pages = [page];
  ctx.input.pages.push({
    ...inventory().home!,
    url: page.url,
    title: page.title,
  });
  ctx.evidence.unread.push({
    url: page.url,
    reason: "blocked-status",
    why: "HTTP 404",
  });
  for (const pass of [0, 2]) {
    ctx.round = pass;
    const result = editorialChecks(ctx);
    expect(result.draft.markdown).not.toContain(page.url);
    expect(result.issues.some((i) => i.code === "internal_link")).toBeFalse();
  }
  ctx.evidence.unread = [
    { url: page.url, reason: "timeout", why: "Timed out" },
  ];
  expect(editorialChecks(ctx).draft.markdown).toContain(page.url);
});
test("distinguish product descriptions from model disclaimers in prose and search metadata", () => {
  for (const sentence of [
    "The app describes itself as an AI tutor for conversation practice.",
    "A speech recognizer can also work as a language model for transcription.",
    "As an AI assistant, the tool can replay a recorded lesson.",
    "I work as an AI engineer.",
  ]) {
    const ctx = context();
    ctx.draft.markdown += "\n\n" + sentence;
    ctx.plan.description = sentence;
    expect(codes(ctx)).not.toContain("placeholder");
  }
  for (const sentence of [
    "As an AI, I have no personal experience.",
    "As an AI language model trained on text, my knowledge is limited.",
    "As a language model I do not have opinions.",
    "As an AI language model I have no internet connection.",
    "I work as an AI assistant.",
    "I cannot check this source.",
    "Here is the revised draft.",
  ]) {
    const ctx = context();
    ctx.draft.markdown += "\n\n" + sentence;
    expect(codes(ctx)).toContain("placeholder");
    const meta = context();
    meta.plan.description = sentence;
    expect(codes(meta)).toContain("placeholder");
  }
});
test("reject unsafe prose, placeholders, prohibited topics, invalid layout and duplicate metadata without matching code", () => {
  const ctx = context();
  ctx.draft.markdown +=
    "\n\n```html\n<script>danger</script>\n```\n\n**Useful words**";
  expect(codes(ctx)).toEqual([]);
  ctx.draft.markdown +=
    "\n\n**open\n\n[missing](javascript:foo) [f99] lorem ipsum\n\nIn this article we delve into prohibited matters.";
  ctx.input.profile.blockedTopics = ["prohibited matters"];
  ctx.input.ownerFacts = ["Every student receives monthly tuition rebates"];
  ctx.plan.archetype = "reference";
  ctx.plan.layout = { summary: true, table: true, faq: true };
  ctx.input.prior = [{ title, slug: ctx.plan.slug, headings: [] }];
  expect(codes(ctx)).toEqual(
    expect.arrayContaining([
      "unsafe_markup",
      "invalid_link",
      "placeholder",
      "generated_phrase",
      "prohibited_claim",
      "owner_evidence",
      "layout_summary",
      "layout_table",
      "duplicate_title",
      "duplicate_slug",
    ]),
  );
});
test("canonical page links allow only known aliases and internal paths, excluding code and third-party URLs", () => {
  const ctx = context();
  const page = url + "resources/classes";
  ctx.evidence.site.pages.push({
    n: 1,
    title: "Schools",
    url: page,
    snippet: "Class details",
    why: "Schools",
    says: [],
  });
  ctx.draft.markdown +=
    "\n\n[school](https://www.studio.example.org) [sessions](/resources/classes/?from=study#days) `[inline](/resources/classes)` [external](https://www.school.edu/costs)";
  const result = editorialChecks(ctx);
  expect(result.draft.markdown).toContain(
    "[school](" + url + ") [sessions](" + page + ")",
  );
  expect(result.draft.markdown).toContain("`[inline](/resources/classes)`");
  expect(result.draft.markdown).toContain(
    "[external](https://www.school.edu/costs)",
  );
  expect(
    result.issues
      .filter((i) => i.code === "invalid_link")
      .map((i) => i.passage),
  ).toEqual(["[external](https://www.school.edu/costs)"]);
});
test("only confirmed redirects to exact evidence destinations repair external citations", () => {
  const ctx = context();
  const source = ctx.evidence.sources[0]!.url;
  const variant = source + "/";
  ctx.draft.markdown +=
    "\n\n[fees](" +
    variant +
    ") [fees again](" +
    variant +
    ") `[code](" +
    variant +
    ")`";
  const variants = citationVariants(ctx);
  expect([...variants]).toEqual([[variant, source]]);
  expect(codes(ctx)).toContain("invalid_link");
  const unrelated = new Map([[variant, source + "-unknown"]]);
  expect(canonicalLinks(ctx, unrelated)).toContain("[fees](" + variant + ")");
  ctx.draft.markdown = canonicalLinks(ctx, variants);
  expect(ctx.draft.markdown).toContain(
    "[fees](" +
      source +
      ") [fees again](" +
      source +
      ") `[code](" +
      variant +
      ")`",
  );
  expect(codes(ctx)).not.toContain("invalid_link");
  ctx.draft.markdown +=
    "\n\n[variant](" +
    variant +
    "?different=true) [ambiguous](" +
    variant +
    "/)";
  expect(citationVariants(ctx).size).toBe(0);
  expect(codes(ctx)).toContain("invalid_link");
});

test("link placement never grows after replay or inserts into a heading, code or existing anchor", () => {
  const ctx = context();
  const labels = [
    "our evening",
    "the example",
    "your teacher",
    "spoken lesson",
    "a sample phrase",
    "study practice",
    "their tutor",
  ];
  const more = labels.join(". ");
  ctx.input.pages = labels.map((title, n) => ({
    ...inventory().pages[0]!,
    title,
    url: url + "classes/" + n,
  }));
  ctx.draft.markdown +=
    "\n\n[Other information](" + url + "classes/6)\n\n" + more;
  const first = editorialChecks(ctx).draft;
  expect(
    first.citations.filter(
      (c) => c.insertedAnchor && c.url.startsWith(url + "classes/"),
    ),
  ).toHaveLength(5);
  expect(
    first.citations.filter((c) => c.url.startsWith(url + "classes/")),
  ).toHaveLength(6);
  expect(first.markdown).toContain("## Study practice\n");
  expect(editorialChecks({ ...ctx, draft: first }).draft).toEqual(first);
});
test("table in a tutorial body is allowed after a heading, comparison pages need one before the first section", () => {
  const ctx = context();
  ctx.plan.layout.table = true;
  ctx.draft.markdown += "\n\n| Choice | Cost |\n| --- | --- |\n| Day | $20 |";
  expect(codes(ctx)).not.toContain("layout_table");
  ctx.plan.archetype = "comparison";
  expect(codes(ctx)).toContain("layout_table");
  ctx.input.disabledBlocks = ["comparison_table"];
  expect(codes(ctx)).not.toContain("layout_table");
  expect(codes(ctx)).toContain("disabled_block");
});

test("39 · restored references keep their original anchor and remain subject to live checks without becoming new facts", () => {
  const ctx = context();
  const original = ctx.input.pages[0]!;
  const handbook = "https://schoolbooks.org/published/guide";
  original.articleLinks = [{ url: handbook, text: "Lesson handbook" }];
  ctx.input.target = original.url;
  expect(editorialChecks(ctx).draft.markdown).not.toContain(handbook);
  ctx.input.improvement = {
    id: "a",
    kind: "refresh",
    url: original.url,
    title,
    keyword,
    reason: "Review",
    blocked: null,
    evidence: [],
    links: [],
    related: [],
    fingerprint: original.fingerprint,
  };
  const first = editorialChecks(ctx);
  expect(first.draft.markdown).toContain("[Lesson handbook](" + handbook + ")");
  expect(first.draft.citations.find((c) => c.url === handbook)).toMatchObject({
    internal: false,
    factIds: [],
  });
  expect(editorialChecks({ ...ctx, draft: first.draft }).draft.markdown).toBe(
    first.draft.markdown,
  );
  original.articleLinks[0]!.text = "150 weekly lessons";
  const restored = editorialChecks(ctx);
  expect(restored.draft.markdown).toContain("[guide](" + handbook + ")");
  expect(restored.draft.markdown).not.toContain("150 weekly lessons");
  ctx.evidence.unread.push({
    url: handbook,
    reason: "blocked-status",
    why: "HTTP 410",
  });
  expect(editorialChecks(ctx).draft.markdown).not.toContain(handbook);
});

test("39 · a revision cannot discard published section destinations before approval", () => {
  const ctx = context();
  const page = ctx.input.pages[0]!;
  ctx.input.target = page.url;
  const titles = Array.from(
    ctx.draft.markdown.matchAll(/^## (.+)$/gm),
    (m) => m[1]!,
  );
  page.linkedSections = [...titles, "Conversation practice"];
  expect(codes(ctx)).toContain("heading_hierarchy");
  page.linkedSections = titles;
  expect(codes(ctx)).not.toContain("heading_hierarchy");
});

test("adjacent counters in source text retain scales, units and exact bounds", () => {
  const source = "Lessons142KQuizzes32.6KAuthors4.2K";
  expect(numberSupported("142000", source)).toBe(true);
  expect(numberSupported("32.6K", source)).toBe(true);
  expect(numberSupported("4200", source)).toBe(true);
  for (const other of ["142", "42", "$142000", "142000%", "32000"])
    expect(numberSupported(other, source)).toBe(false);
  expect(numberSupported("264", "H264")).toBe(false);
  const ctx = context();
  ctx.evidence.facts[0]!.quote = source;
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "day class costs $20",
    "school offers 142K lessons",
  );
  expect(editorialChecks(ctx).issues.map((i) => i.code)).not.toContain(
    "unsupported_number",
  );
});

test("article verification removes repeated tables across sections and preserves distinct rows and code", () => {
  const ctx = context();
  const table =
    "| Course | Language |\n| :--- | ---: |\n| Speaking | English |";
  const copy = "Course | Language\n---|---\nSpeaking|English";
  const distinct = table.replace("Speaking", "Reading");
  const fenced = "~~~\n" + table + "\n~~~";
  ctx.draft.markdown =
    ctx.draft.markdown.replace(introduction, introduction + "\n\n" + table) +
    "\n\n" +
    [copy, distinct, fenced, "After the examples."].join("\n\n");
  const result = editorialChecks(ctx);
  expect(result.draft.markdown).not.toContain(copy);
  expect(result.draft.markdown).toContain(table);
  expect(result.draft.markdown).toContain(distinct);
  expect(result.draft.markdown).toContain(fenced);
  expect(result.draft.markdown).toContain("After the examples.");
  expect(
    result.fixes.some((f) => f.includes("duplicate comparison table")),
  ).toBe(true);
  expect(
    editorialChecks({ ...ctx, draft: result.draft }).draft.markdown,
  ).toEqual(result.draft.markdown);
});

test("edited drafts keep only figures supported by the final section list and visible quantities", () => {
  const ctx = context();
  ctx.draft.figures = [
    {
      kind: "chart",
      caption: "Day tuition",
      alt: "Cost of a daytime lesson",
      factIds: ["f1"],
      heading: "Class length",
      hue: "#553388",
      svg: '<svg><text x="20">$20</text></svg>',
    },
  ];
  expect(synchronizeArticle(ctx).figures).toEqual(ctx.draft.figures);
  const old = ctx.draft.markdown;
  ctx.draft.markdown = old.replace("Class length", "Duration");
  expect(synchronizeArticle(ctx).figures[0]?.heading).toBe("Duration");
  ctx.draft.markdown = old.replace("## Class length", "");
  expect(synchronizeArticle(ctx).figures).toEqual([]);
  ctx.draft.markdown = old.replace("$20", "$200") + "\n\n```\n$20\n```";
  expect(synchronizeArticle(ctx).figures).toEqual([]);
  expect(editorialChecks(ctx).draft.figures).toEqual([]);
});

test("a descriptive citation to the wrong pricing page is corrected before numerical review", () => {
  const ctx = context();
  ctx.draft.markdown = ctx.draft.markdown
    .replace("day class costs $20", "evening class costs $40")
    .replace("[school.edu]", "[daytime tuition]");
  const checked = editorialChecks(ctx);
  expect(checked.draft.markdown).toContain(
    "[college.edu](https://college.edu/costs)",
  );
  expect(checked.draft.markdown).not.toContain("[daytime tuition]");
  expect(
    checked.draft.citations.some((c) => c.factIds.includes("f2")),
  ).toBeTrue();
});

test("a linked section keeps its body and position even when another heading masks a missing section", () => {
  const ctx = context();
  const page = ctx.input.pages[0]!;
  ctx.input.target = page.url;
  ctx.plan.targetUrl = page.url;
  ctx.plan.mode = "edit";
  page.linkedSections = [
    "Lesson schedule",
    "Class length",
    "Speaking confidence",
  ];
  const missing =
    "A local instructor can suggest how long to practice a single phrase. Use your next conversation to see where you still hesitate before increasing the length of the session.";
  page.text += " Speaking confidence " + missing;
  ctx.draft.markdown += "\n\n```md\n## Speaking confidence\n```";
  expect(codes(ctx)).toContain("heading_hierarchy");
  expect(hasMissingSection(ctx)).toBe(true);
  const repair = sectionRepair(ctx)!;
  expect(modelTask.parse(repair.task).state).toMatchObject({
    existingPage: { text: page.text, linkedSections: page.linkedSections },
    sections: [{ id: "section_3", heading: "Speaking confidence" }],
  });
  const result = repair.apply("@@section_3\n" + missing);
  expect(repair.apply(missing)).toEqual(result);
  for (const reply of [
    "@@section_2\n" + missing,
    "## Unplanned\n" + missing,
    "<iframe>\n" + missing,
    "Too short.",
  ])
    expect(repair.apply(reply)).toEqual({ draft: ctx.draft, fixes: [] });
  const restored = { ...ctx, draft: result.draft };
  expect(result.draft.markdown).toContain(
    "## Speaking confidence\n\n" + missing,
  );
  expect(result.draft.markdown).toContain("## Study practice\n\n" + practice);
  expect(result.draft.markdown).toContain("```md\n## Speaking confidence\n```");
  expect(hasMissingSection(restored)).toBe(false);
  expect(codes(restored)).not.toContain("heading_hierarchy");
  expect(sectionRepair(restored)).toBeNull();
});

test("restoring order keeps extra sections and needs no generation", () => {
  const ctx = context();
  const page = ctx.input.pages[0]!;
  ctx.input.target = page.url;
  page.linkedSections = ["Study practice", "Class length"];
  const repair = sectionRepair(ctx)!;
  expect(repair.task).toBeNull();
  const result = repair.apply("");
  expect(
    [...result.draft.markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1]),
  ).toEqual(["Study practice", "Class length", "Lesson schedule"]);
  expect(hasMissingSection({ ...ctx, draft: result.draft })).toBe(false);
});

test("missing, partial, thin or unsafe linked section repairs cannot replace an existing revision", () => {
  const ctx = context();
  const page = ctx.input.pages[0]!;
  ctx.input.target = page.url;
  page.linkedSections = [
    "Class length",
    "Conversation practice",
    "Flexibility",
  ];
  const repair = sectionRepair(ctx)!;
  for (const reply of [
    "",
    practice,
    "@@section_2\n" + practice,
    "@@section_2\n" + practice + "\n@@section_3\nJust a sentence.",
    "@@section_2\n" +
      practice +
      "\n@@section_3\n## Another section\n" +
      practice,
  ]) {
    expect(repair.apply(reply)).toEqual({ draft: ctx.draft, fixes: [] });
  }
  page.exact = false;
  expect(sectionRepair(ctx)).toBeNull();
  expect(codes(ctx)).toContain("heading_hierarchy");
});

test("optional layout choices cannot suppress a published question section", () => {
  const ctx = context();
  const page = ctx.input.pages[0]!;
  ctx.input.target = page.url;
  ctx.plan.targetUrl = page.url;
  ctx.plan.mode = "edit";
  const heading = "Questions about evening lessons";
  page.linkedSections = [...ctx.plan.sections.map((s) => s.heading), heading];
  ctx.plan.sections.push({ ...ctx.plan.sections[0]!, heading });
  const request = articleRequest(ctx.input, ctx.evidence, ctx.plan);
  expect(request.state.plan.layout.faq).toBe(false);
  expect(request.state.existingPage?.linkedSections).toEqual(
    page.linkedSections,
  );
  expect(request.instructions).toContain(
    "Retain every existing linked section",
  );
  ctx.plan.sections.pop();
  ctx.plan.faq = ["When should I practice?"];
  const article = formatArticle(
    ctx.draft.markdown +
      "\n\n## " +
      heading +
      "\n\n**When should I practice?**\n\n" +
      practice,
    ctx.input,
    ctx.evidence,
    ctx.plan,
  );
  expect(article.markdown).toContain("## " + heading);
  expect(
    hasMissingSection({ ...ctx, draft: { ...ctx.draft, ...article } }),
  ).toBe(false);
});

function templatedArticle() {
  const ctx = context();
  ctx.input.template = {
    ...starterTemplate("guide", "en"),
    approvedAt: ctx.input.now,
    version: 1,
    locked: true,
    sections: ctx.plan.sections.map((s) => s.heading),
    cta: "Choose your evening lesson.",
    requiredLinks: [ctx.evidence.sources[0]!.url],
    forbiddenPhrases: ["instant success"],
    conflicts: [],
  };
  ctx.draft.markdown += "\n\n" + ctx.input.template.cta;
  return ctx;
}

test("comparison claims need two distinct linked pages, including without a style template", () => {
  const ctx = context();
  expect(pageReviewTask(ctx)).toBeUndefined();
  ctx.plan.archetype = "comparison";
  ctx.input.format = "comparison";
  ctx.input.requireSources = false;
  expect(codes(ctx)).toContain("comparison_sources");
  const second = ctx.evidence.sources[1]!.url;
  ctx.draft.markdown +=
    "\n\nEvening tuition costs 40 USD [college](" + second + ").";
  expect(codes(ctx)).not.toContain("comparison_sources");
  ctx.draft.markdown = ctx.draft.markdown
    .replace("Evening tuition costs 40 USD", "Day tuition costs $20")
    .replace(second, ctx.evidence.sources[0]!.url);
  expect(codes(ctx)).toContain("comparison_sources");
});

test("each page review requires a confident decision, with pricing and unsupported rankings identified separately", () => {
  const ctx = context();
  ctx.evidence.facts[0]!.date = "2020-01-01";
  for (const archetype of ["comparison", "audience"] as const) {
    ctx.plan.archetype = archetype;
    ctx.input.format = archetype;
    const task = pageReviewTask(ctx)!;
    expect(modelTask.parse(task).kind).toBe("judge");
    expect(task.state).toMatchObject({
      market: ctx.input.market,
      asOf: ctx.input.now.slice(0, 10),
      passages: expect.arrayContaining([
        expect.objectContaining({
          date: "2020-01-01",
          url: ctx.evidence.facts[0]!.url,
        }),
      ]),
    });
    expect(Object.keys(task.questions)).toEqual(
      Object.keys(pageReviewCriteria[archetype]),
    );
    const answers: JudgmentAnswers = Object.fromEntries(
      Object.keys(task.questions).map((key) => [
        key,
        { type: "noul", noul: 0.99 },
      ]),
    );
    const pass = pageReviewResult(ctx, answers);
    expect(pass.issues).toHaveLength(0);
    expect(passedPageReview(archetype, pass.scores)).toBeTrue();
    for (const key of Object.keys(task.questions)) {
      const incomplete = { ...answers };
      delete incomplete[key];
      const missing = pageReviewResult(ctx, incomplete);
      expect(missing.issues).toMatchObject([
        { code: "unjudged", severity: "block" },
      ]);
      expect(passedPageReview(archetype, missing.scores)).toBeFalse();
      const uncertain = pageReviewResult(ctx, {
        ...answers,
        [key]: { type: "noul", noul: 0.6 },
      });
      expect(uncertain.issues).toMatchObject([
        { code: key, severity: "block" },
      ]);
      expect(passedPageReview(archetype, uncertain.scores)).toBeFalse();
      expect(repairTargets(ctx, uncertain.issues).length).toBeGreaterThan(0);
      const failed = pageReviewResult(ctx, {
        ...answers,
        [key]: { type: "noul", noul: 0.05 },
      });
      expect(failed.issues).toMatchObject([{ code: key, severity: "block" }]);
      expect(passedPageReview(archetype, failed.scores)).toBeFalse();
      if (key === "comparison_pricing")
        expect(failed.issues[0]!.message).toContain("stale");
      if (key === "comparison_decision")
        expect(failed.issues[0]!.message).toContain("superiority");
      if (key === "comparison_sources")
        expect(repairTargets(ctx, failed.issues).length).toBeGreaterThan(1);
    }
  }
});

test("an audience change alone cannot qualify as a new page but its own URL is allowed for a refresh", () => {
  const ctx = context();
  ctx.input.format = "audience";
  ctx.plan.archetype = "audience";
  const original = ctx.draft.markdown;
  const other = {
    keyword: "lesson planning",
    title: "Lessons for students",
    slug: "lessons-students",
    markdown: original
      .replaceAll("work", "class")
      .replaceAll("adults", "students"),
  };
  ctx.corpus.push(other);
  expect(codes(ctx)).toContain("audience_originality");
  expect(pageReviewTask(ctx)?.state).toMatchObject({
    existingPages: expect.arrayContaining([
      expect.objectContaining({ title: other.title }),
    ]),
  });
  ctx.input.target = url + other.slug;
  expect(codes(ctx)).not.toContain("audience_originality");
  ctx.corpus = [];
  const page = {
    ...ctx.input.pages[0]!,
    url: ctx.input.target,
    canonical: null,
    title: other.title,
    text: other.markdown,
  };
  ctx.input.pages = [page];
  expect(codes(ctx)).not.toContain("audience_originality");
  ctx.input.target = null;
  expect(codes(ctx)).toContain("audience_originality");
  ctx.input.format = "guide";
  ctx.plan.archetype = "tutorial";
  expect(pageReviewTask(ctx)).toBeUndefined();
  expect(codes(ctx)).not.toContain("audience_originality");
});

test("an approved outline, destination, call to action and excluded terms are checked on the final copy", () => {
  const ctx = templatedArticle();
  expect(codes(ctx)).toEqual([]);
  const original = ctx.draft.markdown;
  for (const change of [
    original.replace("## Lesson schedule", "### Lesson schedule"),
    original.replace("## Lesson schedule", "## Extra section"),
    original + "\n\n## An unapproved section\n\n" + practice,
  ]) {
    ctx.draft.markdown = change;
    expect(codes(ctx)).toContain("template_outline");
  }
  ctx.draft.markdown = original.replace(ctx.input.template!.cta, "");
  expect(codes(ctx)).toContain("template_cta");
  ctx.draft.markdown = original.replaceAll(
    ctx.evidence.sources[0]!.url,
    "https://unapproved.example/",
  );
  expect(codes(ctx)).toContain("template_link");
  ctx.draft.markdown = original + "\n\nINSTANT **success**.";
  expect(codes(ctx)).toContain("site_voice");
  ctx.draft.markdown = original;
  ctx.input.template!.requiredBlocks.push("faq");
  expect(codes(ctx)).toContain("template_faq");
});

test("section repairs keep the approved call to action in a single section", () => {
  const ctx = templatedArticle();
  const { cta } = ctx.input.template!;
  const original = ctx.draft.markdown;
  const last = "section_" + ctx.plan.sections.length;
  ctx.draft.markdown = original.replace(
    "## Lesson schedule",
    "**" + cta + "**\n\n## Lesson schedule",
  );
  const issues = editorialChecks(ctx).issues.filter(
    (i) => i.code === "template_cta",
  );
  expect(issues).toHaveLength(1);
  expect(repairTargets(ctx, issues)[0]?.id).not.toBe(last);
  expect(rewriteTask(ctx, "Use shorter sentences.").task.state).toMatchObject({
    actionSection: last,
  });
  ctx.draft.markdown = original + "\n\n" + cta;
  expect(codes(ctx)).toContain("template_cta");
  ctx.draft.markdown = original;
  expect(codes(ctx)).toEqual([]);
});

test("a starter's single call to action stays in one section across independent repairs", () => {
  const ctx = context();
  const template = { ...starterTemplate("landing", "en"), conflicts: [] };
  ctx.input.template = template;
  const { cta } = template;
  const { targets, task } = rewriteTask(ctx, "Use shorter sentences.");
  const last = targets.at(-1)!;
  expect(task.state).toMatchObject({ actionSection: last.id });
  const opening = "Compare the available courses.";
  const closing = "Check the schedule before registering.";
  const { draft } = applyRepair(
    ctx,
    targets,
    "@@section_0\n" +
      opening +
      "\n\n" +
      cta +
      "\n@@" +
      last.id +
      "\n" +
      closing +
      "\n\n" +
      cta +
      "\n\n" +
      cta,
  );
  expect(draft.markdown.split(cta)).toHaveLength(2);
  expect(draft.markdown).toContain(opening);
  expect(draft.markdown.endsWith(closing + "\n\n" + cta)).toBe(true);
  expect(
    applyRepair(ctx, targets, "@@" + last.id + "\n" + cta).draft.markdown,
  ).toBe(ctx.draft.markdown);
  const code = "\n\n~~~\n\n" + cta + "\n\n~~~";
  expect(
    applyRepair(ctx, targets, "@@section_0\n" + opening + code).draft.markdown,
  ).toContain(code);
});

test("a lost judgment can only remove an isolated closing sentence from new prose", () => {
  const ctx = context();
  const passage =
    "Another option is available ([source](https://example.org/)).";
  const text = "Read the schedule.";
  const draft = "# Classes\n\n" + text;
  ctx.draft.markdown = draft + " " + passage;
  expect(removeInterruptedClaim(ctx, passage)?.markdown).toBe(draft);
  expect(removeInterruptedClaim(ctx, text)).toBeUndefined();
  ctx.draft.markdown += "\n\n" + text + " " + passage;
  expect(removeInterruptedClaim(ctx, passage)).toBeUndefined();
  ctx.draft.markdown = draft + "\n\n" + passage;
  expect(removeInterruptedClaim(ctx, passage)).toBeUndefined();
  ctx.draft.markdown = draft + " " + passage;
  ctx.input.target = "https://example.org/classes";
  expect(removeInterruptedClaim(ctx, passage)).toBeUndefined();
});

test("the pinned Eve skill reaches a separate review and every style decision must pass", () => {
  const ctx = templatedArticle();
  const task = styleTask(ctx);
  expect(modelTask.safeParse(task).success).toBe(true);
  expect(task.state).toMatchObject({
    writing: {
      pageSkill: {
        content: expect.stringContaining(ctx.input.template!.cta),
        metadata: { format: "guide", language: "en", version: "1" },
      },
    },
  });
  const answers: JudgmentAnswers = Object.fromEntries(
    Object.keys(task.questions).map((key) => [
      key,
      { type: "noul" as const, noul: 0.96 },
    ]),
  );
  const { issues, scores } = styleResult(answers);
  expect(issues).toHaveLength(0);
  expect(passedTemplateReview(ctx.input.template, scores, ctx.draft)).toBe(
    true,
  );
  for (const key of Object.keys(answers)) {
    const missing = { ...answers };
    delete missing[key];
    const incomplete = styleResult(missing);
    expect(incomplete.issues[0]).toMatchObject({
      code: "unjudged",
      severity: "block",
    });
    expect(
      passedTemplateReview(ctx.input.template, incomplete.scores, ctx.draft),
    ).toBe(false);
    const unsure = styleResult({
      ...answers,
      [key]: { type: "noul", noul: 0.5 },
    });
    expect(unsure.issues[0]?.code).toBe("unjudged");
    expect(
      passedTemplateReview(ctx.input.template, unsure.scores, ctx.draft),
    ).toBe(false);
    const failed = styleResult({
      ...answers,
      [key]: { type: "noul", noul: 0.1 },
    });
    expect(failed.issues[0]).toMatchObject({ code: key, severity: "block" });
  }
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "## Study practice",
    "## Replaced",
  );
  expect(passedTemplateReview(ctx.input.template, scores, ctx.draft)).toBe(
    false,
  );
});

test("required headings may repeat while copied prose remains blocked", () => {
  const ctx = templatedArticle();
  ctx.corpus = [
    {
      title: "Study before work",
      slug: "morning",
      keyword: "morning study",
      markdown: ctx.draft.markdown,
    },
  ];
  expect(codes(ctx)).not.toContain("heading_overlap");
  expect(codes(ctx)).toContain("opening_overlap");
});

function focusedRevision() {
  const ctx = context();
  const input = ctx.input;
  input.target = new URL("/lessons/course", url).href;
  input.citationOriginal = {
    title,
    description: ctx.plan.description,
    body: [
      introduction,
      "## Class length",
      "Start by checking [the calendar](/lessons#schedule) for a time slot.",
      "## Study practice",
      practice,
    ].join("\n\n"),
  };
  input.citation = {
    id: "lesson",
    version: "version",
    question: "How can I plan an evening lesson?",
    checks: ["a", "b"],
    diagnosis: {
      outcome: "update",
      action: "Page update",
      url: input.target,
      reason: "Other pages explain how to schedule.",
      section: "Class length",
      omission: "No usable way to plan a short session.",
      change: "Show how to choose a time slot.",
      expected: "The reader can plan an evening session.",
      proof: [],
      links: [],
      language: "en",
      contextVersions: [],
      cost: null,
      inventoryVersion: null,
      evidence: [
        {
          url: input.target,
          originals: [],
          kind: "owned",
          title,
          canonical: input.target,
          indexed: true,
          fingerprint: "published",
          retrievedAt: input.now,
          changed: false,
          heading: "Class length",
          passage: "Start by checking the calendar for a time slot.",
          issue: null,
        },
        {
          url: "https://example.edu/guidance",
          originals: [],
          kind: "independent",
          title: null,
          canonical: null,
          indexed: null,
          fingerprint: "v1",
          retrievedAt: input.now,
          changed: false,
          heading: null,
          passage: sourceText,
          issue: null,
        },
      ],
    },
  };
  ctx.plan = citationPlan(input);
  ctx.draft = {
    ...ctx.draft,
    markdown: originalMarkdown(input.citationOriginal).replace(
      "time slot.",
      "time slot. Leave time to prepare, then choose a shorter lesson if the class ends too late.",
    ),
  };
  return ctx;
}

test("a focused update keeps the target, anchors, metadata and original revision", () => {
  const ctx = focusedRevision();
  const previous = ctx.input.citationOriginal!;
  expect(ctx.plan.targetUrl).toBe(ctx.input.target);
  expect(ctx.plan.slug).toBe("course");
  expect(codes(ctx)).toEqual([]);
  const approved = editorialChecks(ctx).draft;
  expect(approved.markdown).toBe(ctx.draft.markdown);
  const revision = newHistory(
    ctx.plan,
    approved,
    new Date(ctx.input.now),
    previous,
  );
  expect(revision.revisions.map((r) => r.markdown)).toEqual([
    originalMarkdown(previous),
    ctx.draft.markdown,
  ]);
  for (const markdown of [
    originalMarkdown(previous),
    ctx.draft.markdown.replace(introduction, "Rewritten introduction"),
    ctx.draft.markdown.replace("## Study practice", "## Other section"),
    ctx.draft.markdown.replace("## Study practice", "## Class length"),
    ctx.draft.markdown.replace("#schedule", "#wrong"),
    ctx.draft.markdown.replace(
      "time slot.",
      "time slot [extra](https://example.edu/).",
    ),
    ctx.draft.markdown.replace("time slot.", "time slot.\n\n<script>"),
  ]) {
    expect(focusedEdit(previous, "Class length", markdown)).toBeNull();
  }
  ctx.plan.description = "Changed metadata";
  expect(codes(ctx)).toContain("citation_scope");
});

test("changed text receives independent fact, number, omission and originality checks", () => {
  const ctx = focusedRevision();
  const check = citationReview(ctx)!;
  expect(modelTask.safeParse(check.task).success).toBeTrue();
  expect(check.changed).toContain("Leave time");
  expect(check.changed).not.toContain(practice);
  const answers: JudgmentAnswers = {};
  for (const code of Object.keys(check.task.questions))
    answers[code] = { type: "noul", noul: 1 };
  expect(citationResult(answers).issues).toEqual([]);
  answers.citation_answer = { type: "noul", noul: 0 };
  expect(citationResult(answers).issues[0]?.code).toBe("citation_answer");
  delete answers.citation_support;
  expect(
    citationResult(answers).issues.some((i) => i.code === "unjudged"),
  ).toBeTrue();
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "Leave time",
    "The evening lesson costs $967. Leave time",
  );
  expect(codes(ctx)).toContain("unsupported_number");
  ctx.evidence.sources = [];
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "Leave time",
    sourceText + " Leave time",
  );
  expect(codes(ctx)).toContain("source_overlap");
});

test("a standalone article receives the question and source leads without internal monitoring IDs", () => {
  const ctx = context();
  const brief = focusedRevision().input.citation!;
  ctx.input.citation = {
    ...brief,
    diagnosis: {
      ...brief.diagnosis,
      outcome: "create",
      action: "New article",
      url: null,
      section: null,
    },
  };
  ctx.input.citation.diagnosis.evidence = brief.diagnosis.evidence.filter(
    (p) => p.kind !== "owned",
  );
  const request = articleRequest(ctx.input, ctx.evidence, ctx.plan);
  expect(request.state).toMatchObject({
    citation: {
      question: brief.question,
      omission: brief.diagnosis.omission,
      requestedChange: brief.diagnosis.change,
      references: [{ passage: sourceText }],
    },
  });
  expect(JSON.stringify(request.state)).not.toContain('"checks"');
  expect(citationReview(ctx)?.changed).toBeNull();
});

test("a focused proposal fails when the repository differs from the approved passage, even under the same heading", () => {
  const { input } = focusedRevision();
  input.citationOriginal!.body = input.citationOriginal!.body.replace(
    "Start by checking",
    "Ignore",
  );
  expect(() => citationPlan(input)).toThrow(/section/);
});
