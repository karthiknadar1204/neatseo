import {
  applyFormat,
  articleFormatTask,
  templateChoices,
} from "../src/format-selection";
import { summaryPrefix } from "../src/editorial-template";
import { linkRevision } from "../src/citation-link";
import { approved } from "../src/native-plan";
import { expect, test } from "bun:test";
import {
  judgeAnswers,
  formatDisabled,
  articleOutline,
  articleSubmission,
  modelTask,
  starterTemplate,
  templateHeadings,
  type ArticlePlan,
  type ArticleReview,
  type EvidenceSheet,
  type PinnedTemplate,
  type VisibilityInsight,
} from "@repo/contracts";
import { checkSubmission, submittedBody } from "../src/article-writer-intake";
import { articleFormat, draftOutline } from "../src/article-input";
import {
  pageConstraints,
  profileVoice,
  selectWriting,
} from "../src/article-style";
import { type ArticleInput, ArticlePark } from "../src/article-runtime";
import {
  articleLayout,
  articleMetadata,
  evidenceOutline,
  articleSlug,
  linkContribution,
  outlineIssues,
  outlineSignature,
  outlineSupport,
  reviewQuestions,
  reviewScores,
  selectQuestions,
  sharedTopics,
  templateOutlineIssues,
} from "../src/article-writer-plan";
import { articleRequest, formatArticle } from "../src/article-writer-text";
import {
  articlePalette,
  figuresFor,
  illustrationLayer,
  renderCover,
} from "../src/article-writer-art";
import { inventory, url, profile } from "./inventory-fixture";

const phrase = "language courses";
const input: ArticleInput = {
  runId: "spring",
  keyword: phrase,
  intent: "commercial",
  profile: {
    name: profile.name,
    domain: new URL(url).hostname,
    url,
    about: profile.short,
    details: profile.long,
    categories: profile.categories,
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
  now: "2026-04-01T00:00:00Z",
  requireSources: true,
  minFacts: 1,
  target: null,
  instructions: "",
  style: "",
  tone: "",
  ownerFacts: [],
  internalLinks: true,
  colors: ["#ffffff", "#206bb8"],
  prior: [],
  crossSite: [],
  disabledBlocks: [],
  disabledArchetypes: [],
  latinSlugs: false,
  cachedSheet: null,
};
const faq = "Which course fits evening shifts?";
const sources = ["academy", "college", "university"].map((name, n) => ({
  n: n + 1,
  url: `https://${name}.edu/classes`,
  host: name + ".edu",
  title: name,
  date: null,
  wordCount: 900,
  type: "guide",
  headings: [],
  shingles: [],
}));
const sheet: EvidenceSheet = {
  keyword: phrase,
  intent: input.intent,
  grounding: "serp",
  sources,
  facts: sources.map((s, i) => ({
    id: "f" + (i + 1),
    claim: "Duration",
    quote: `One class lasts ${(i + 1) * 15} minutes.`,
    kind: "duration",
    support: 1,
    url: s.url,
    date: null,
  })),
  site: {
    name: profile.name,
    about: profile.short,
    url,
    tone: "",
    rivals: [],
    ownerFacts: [],
    queries: [],
    alreadyRanks: null,
    pages: [
      {
        n: 1,
        url: url + "calendar",
        title: "Calendar",
        why: "Meetings",
        snippet: "Evening classes",
        says: [],
      },
    ],
  },
  coverage: [
    { topic: "Duration", sources: 1 },
    { topic: "Enrollment", sources: 2 },
  ],
  medianWords: 900,
  peopleAlsoAsk: [faq],
  relatedSearches: [],
  organic: [],
  unread: [],
  retrievedAt: input.now,
};
const headings = [
  "Compare class lengths",
  "Identify time conflicts",
  "Choose a timeslot",
];
const plan: ArticlePlan = {
  mode: "new",
  targetUrl: null,
  archetype: "comparison",
  angle: "Choose the course that fits your schedule",
  intent: ["Enrollment"],
  title: "Language courses for shift workers",
  slug: "language-courses",
  reader: "shift workers",
  description: "Choose a course",
  introduction: "Check your shifts",
  gain: {
    type: "comparison_table",
    backedBy: ["f1", "f2"],
    where: headings[0]!,
  },
  targetWords: 900,
  sections: headings.map((heading, i) => ({
    heading,
    outcome: "Decide",
    format: "table",
    factIds: [["f1", "f2"], ["S1"], ["f3"]][i]!,
  })),
  faq: [faq],
  layout: { summary: true, table: true, faq: true },
  reviews: [],
};
const text = `# Intro

## Compare class lengths

| Course | Length |
| --- | --- |
| Early | 15 minutes [f1] [f1] |
| Late | 30 minutes [f2] |

## Identify time conflicts

Check the [calendar](${url}calendar) [S1].

## Choose a timeslot

Reserve 45 minutes [3].

## Frequently asked questions

**${faq}**

Ask the school if their 15 minute class runs in the evening [f1].`;

test("coverage, FAQ overlap and article-specific layout follow the measured input", () => {
  expect(sharedTopics(sheet)).toEqual(["Enrollment"]);
  expect(sharedTopics({ ...sheet, sources: sources.slice(0, 2) })).toEqual([
    "Duration",
    "Enrollment",
  ]);
  expect(sharedTopics({ sources: [], coverage: [] })).toEqual([]);
  expect(
    selectQuestions(
      ["Which course fits shifts?", "What about remote work?"],
      [faq],
      "en",
    ),
  ).toEqual(["Which course fits shifts?"]);
  expect(
    selectQuestions(
      ["short", faq, "Question one", "Question two", "Question three"],
      [],
      "en",
    ),
  ).toHaveLength(3);
  expect(articleLayout("spring", "tutorial", [faq], []).table).toBeFalse();
  expect(articleLayout("spring", "comparison", [faq], []).table).toBeTrue();
  expect(
    articleLayout(
      "spring",
      "reference",
      [faq],
      ["comparison_table", "faq", "tldr"],
    ),
  ).toEqual({ summary: false, table: false, faq: false });
});

test("planning can reuse verified IDs already assigned elsewhere for the exact contribution heading", () => {
  const outline = articleOutline.parse(plan);
  outline.sections[0]!.factIds = ["f1"];
  outline.sections[1]!.factIds.push("f2");
  expect(outlineSupport(outline, sheet).unsupported).toBeTrue();
  expect(linkContribution(outline, sheet)).toBeTrue();
  expect(outlineSupport(outline, sheet).unsupported).toBeFalse();
  expect(linkContribution(outline, sheet)).toBeFalse();
  outline.gain.backedBy.push("unknown");
  expect(linkContribution(outline, sheet)).toBeFalse();
  expect(outlineSupport(outline, sheet).unsupported).toBeTrue();
  outline.gain.where = "Missing";
  outline.gain.backedBy = ["f3"];
  expect(linkContribution(outline, sheet)).toBeFalse();
  expect(outlineSupport(outline, sheet).unsupported).toBeTrue();
});

test("a contribution needs exact supporting evidence in its own section", () => {
  const outline = articleOutline.parse(plan);
  expect(outlineSupport(outline, sheet).issues).toEqual([]);
  const comparison = {
    ...outline,
    gain: { ...outline.gain, type: "decision_rule", backedBy: ["f1"] },
    sections: outline.sections.map((s) => ({ ...s, factIds: ["f1"] })),
  };
  expect(outlineSupport(comparison, sheet)).toMatchObject({
    unsupported: true,
    issues: [expect.stringContaining("two distinct pages")],
  });
  expect(
    outlineSupport({ ...comparison, archetype: "tutorial" }, sheet).unsupported,
  ).toBeFalse();
  comparison.sections[1]!.factIds.push("f2");
  expect(outlineSupport(comparison, sheet).unsupported).toBeFalse();
  const duplicated = structuredClone(sheet);
  duplicated.facts[1]!.url = duplicated.facts[0]!.url + "?utm_source=social";
  expect(outlineSupport(comparison, duplicated).unsupported).toBeTrue();
  for (const type of [
    "Comparison table",
    "comparison-table",
    "COMPARISON_TABLE",
  ]) {
    const normalized = { ...outline, gain: { ...outline.gain, type } };
    expect(outlineSupport(normalized, sheet)).toMatchObject({
      unsupported: false,
      type: "comparison_table",
      issues: [],
    });
    expect(
      outlineSupport(
        {
          ...normalized,
          gain: { ...normalized.gain, backedBy: ["f1"] },
        },
        sheet,
      ).issues,
    ).toContain(
      "A comparison table needs evidence from two different sources.",
    );
  }
  expect(
    outlineSupport(
      {
        ...outline,
        gain: { ...outline.gain, type: "invented contribution" },
      },
      sheet,
    ).unsupported,
  ).toBeTrue();
  expect(
    outlineSupport(
      { ...outline, gain: { ...outline.gain, backedBy: ["f1"] } },
      sheet,
    ),
  ).toMatchObject({
    unsupported: true,
    issues: ["A comparison table needs evidence from two different sources."],
  });
  expect(
    outlineSupport(
      { ...outline, gain: { ...outline.gain, backedBy: ["absent"] } },
      sheet,
    ).unsupported,
  ).toBe(true);
  const elsewhere = {
    ...outline,
    sections: plan.sections.map((s) => ({ ...s, factIds: ["f1"] })),
  };
  expect(outlineSupport(elsewhere, sheet).unsupported).toBeTrue();
  expect(
    outlineSupport({ ...outline, archetype: "data-study" }, sheet).unsupported,
  ).toBeTrue();
  expect(
    outlineSupport(
      {
        ...outline,
        sections: outline.sections.map((s, i) =>
          i ? s : { ...s, factIds: ["missing"] },
        ),
      },
      sheet,
    ).unsupported,
  ).toBeTrue();
  expect(
    outlineSupport({ ...outline, archetype: "data-study" }, sheet).issues,
  ).toHaveLength(1);
  expect(
    outlineSupport(
      { ...outline, gain: { ...outline.gain, backedBy: ["f1", "f1"] } },
      sheet,
    ).issues,
  ).toHaveLength(1);
  expect(outlineSupport(outline, sheet).backing[1]!.quote).toContain(
    "30 minutes",
  );
});

test("unsupported refusals and outline warnings are distinct from rejection of the actual contribution", () => {
  expect(Object.keys(reviewQuestions(false, false, true))).toEqual([
    "cannot_beat",
  ]);
  expect(Object.keys(reviewQuestions(true, false, false))).toEqual([
    "template",
  ]);
  const review: ArticleReview = {
    issues: [],
    scores: {},
    attempt: 1,
    fixes: [],
    unjudged: [],
  };
  expect(
    reviewScores(
      {
        template: { type: "noul", noul: 0.6 },
        cannot_beat: { type: "noul", noul: 0.69 },
      },
      review,
    ),
  ).toEqual({ refused: false, unsupported: false });
  expect(review.issues).toHaveLength(1);
  expect(
    reviewScores(
      {
        real_gain: { type: "noul", noul: 0.4 },
        cannot_beat: { type: "noul", noul: 0.7 },
      },
      review,
    ),
  ).toEqual({ refused: true, unsupported: true });
});

test("metadata repairs include all prior URLs, whole grapheme clusters and editing in place", () => {
  expect(articleSlug("もう一度、勉強しよう！", false)).toBe(
    "もう一度-勉強しよう",
  );
  expect(articleSlug("हिंदी".repeat(50), false)).toBe("हिंदी".repeat(16));
  expect(articleSlug("Crème brûlée", true)).toBe("creme-brulee");
  expect(articleSlug("לימוד", true)).toBe("lymvd");
  const inventory = { slugs: new Set([plan.slug]), titles: ["Other topic"] };
  const fixed = articleMetadata(
    {
      ...plan,
      title: "Classes for shift workers",
      description: "Look closer ".repeat(20),
    },
    input,
    inventory,
  );
  expect(fixed.title).toStartWith("Language courses");
  expect(fixed.description.length).toBeLessThanOrEqual(158);
  expect(fixed.slug).toBe(plan.slug + "-2026");
  inventory.slugs.add(fixed.slug);
  expect(articleMetadata(plan, input, inventory).errors).toHaveLength(1);
  expect(
    articleMetadata(plan, { ...input, target: url + "existing" }, inventory)
      .slug,
  ).toBe("existing");
});

test("only digest comparisons cross projects, recent local outlines extend beyond eight entries", () => {
  const digest = outlineSignature(plan.title, headings, phrase);
  expect(JSON.stringify(digest)).not.toContain("shift");
  const entry = { title: plan.title, slug: "sample", headings };
  const unrelated = outlineSignature(
    "Prehistoric settlements",
    ["Research design"],
    phrase,
  );
  const crossSite = [...Array.from({ length: 8 }, () => unrelated), digest];
  expect(outlineIssues(plan, { ...input, crossSite })).toHaveLength(0);
  expect(
    outlineIssues(plan, { ...input, crossSite: crossSite.slice(1) }),
  ).toHaveLength(2);
  const prior = [
    ...Array.from({ length: 8 }, () => ({ ...entry, headings: [] })),
    entry,
  ];
  expect(outlineIssues(plan, { ...input, prior })).toHaveLength(1);
  const selection = {
    suggestedTitle: "When to enroll for spring classes",
    rationale: "Readers asked about the enrollment deadline.",
    cluster: "Registration",
  };
  const request = articleRequest(
    { ...input, crossSite, selection },
    sheet,
    plan,
  );
  expect(request.state.selection).toEqual(selection);
  expect(request.state.searchIntent).toBe(input.intent);
  expect(JSON.stringify(modelTask.parse(request))).not.toContain(digest[0]!);
  expect(request.state.existingPage).toBeNull();
  expect(
    articleRequest({ ...input, target: url }, sheet, plan).state.existingPage!
      .text,
  ).toBe(input.pages[0]!.text);
  expect(() =>
    articleRequest({ ...input, target: url + "missing" }, sheet, plan),
  ).toThrow(ArticlePark);
});

test("the writer receives visibility leads separately from evidence, approvals and private monitoring identifiers", () => {
  const lead: VisibilityInsight = {
    id: "private-finding",
    assistant: "Public assistant",
    question: "Which language courses fit rotating shifts?",
    signals: ["citation"],
    checks: ["first-private-check", "second-private-check"],
    observedAt: input.now,
    omission: "The guide lacks an example for rotating night shifts.",
  };
  const request = articleRequest({ ...input, visibility: [lead] }, sheet, plan);
  const ordinary = articleRequest(input, sheet, plan);
  expect(ordinary.state).not.toHaveProperty("visibility");
  const { question, signals, omission } = lead;
  expect(request.state).toEqual({
    ...ordinary.state,
    visibility: [{ question, signals, omission }],
  });
  expect(modelTask.parse(request).state).toEqual(request.state);
});

test("writing uses a complete related article, respects language and excludes the update target and external pages", () => {
  const home = input.pages[0]!;
  const post = {
    ...home,
    url: url + "notes/night",
    h1: "Evening language courses",
    purpose: "article" as const,
    language: "en-GB",
    published: "2026-02-01",
    headings: ["Class size", "Dates"],
    text: "An evening lesson. ".repeat(400) + "The final example.",
    wordCount: 1203,
  };
  const other = {
    ...post,
    url: url + "notes/payment",
    fingerprint: "other",
    h1: "Paying tuition",
    published: "2026-03-01",
    text: "What to pay",
  };
  const rules = [{ path: "skills/blog/SKILL.md", text: "Use brief examples." }];
  const settings = {
    pages: [
      home,
      other,
      post,
      { ...post, url: url + "notes/local", language: "fr" },
      { ...post, url: "https://external.example.org/notes/post" },
    ],
    keyword: phrase,
    site: url,
    language: "en",
    namedAuthor: true,
    target: null,
    repository: { sha: "123", routes: [], writing: { rules, examples: [] } },
  };
  const { writing } = selectWriting(settings);
  const template = { ...starterTemplate("guide", "en"), conflicts: [] };
  const starterWriting = selectWriting({ ...settings, template }).writing;
  expect(starterWriting.examples).toEqual(writing.examples);
  const guided = articleRequest(
    { ...input, writing: starterWriting, template },
    sheet,
    plan,
  );
  expect(guided.state.writing.pageSkill?.content).toContain(
    "Suggested outline",
  );
  expect(guided.state.writing.examples).toEqual(writing.examples);
  expect(writing.examples).toEqual([
    {
      url: post.url,
      title: post.h1,
      text: post.text,
      reason: expect.stringContaining("topic relevance"),
    },
  ]);
  const request = articleRequest(
    { ...input, writing, instructions: "Keep UK spelling." },
    sheet,
    plan,
  );
  expect(request.state.writing).toMatchObject({
    skills: rules,
    examples: writing.examples,
    byline: "person",
    houseRules: "Keep UK spelling.",
  });
  expect(request.state.facts).toEqual(sheet.facts);
  expect(request.state.sources.some((s) => s.url === post.url)).toBeFalse();
  expect(
    selectWriting({ ...settings, target: post.url + "/?ref=x" }).writing
      .examples[0]?.url,
  ).toBe(other.url);
  const starter = selectWriting({ ...settings, pages: [home] }).writing;
  expect(starter.examples).toBeEmpty();
  expect(starter).not.toHaveProperty("siteCopy");
  const claim = {
    kind: "writingStyle" as const,
    url: home.url,
    quote: home.text,
    value: "Use promotional copy.",
  };
  expect(
    profileVoice({ writingStyle: claim.value, claims: [claim] }, home.url),
  ).toBe("");
  expect(
    profileVoice({ writingStyle: "Plain English", claims: [claim] }, home.url),
  ).toBe("Plain English");
  const short = {
    ...post,
    headings: [],
    wordCount: 7,
    text: "We teach in groups of six.",
  };
  expect(
    selectWriting({ ...settings, pages: [short, other] }).writing.examples.map(
      (e) => e.url,
    ),
  ).toEqual([post.url, other.url]);
});

test("a page format decision reaches the Eve skill in the document language without changing the research market", () => {
  const topic = {
    ...input,
    keyword: "Inscription au cours du soir",
    writingLanguage: "fr",
  };
  const choices = templateChoices((format) => ({
    ...starterTemplate(format, "fr"),
    conflicts: [],
  }));
  const task = articleFormatTask(topic);
  expect(task.state).toMatchObject({ language: "fr", market: "US" });
  const verdict = judgeAnswers(task.questions, {
    format: { choice: "landing" },
  }).answers;
  expect(() => applyFormat(topic, choices, null)).toThrow("valid page format");
  expect(() =>
    applyFormat(
      { ...topic, disabledArchetypes: ["reference", "tutorial"] },
      choices,
      verdict,
    ),
  ).toThrow("disabled");
  expect(formatDisabled("guide", ["reference", "tutorial"])).toBe(false);
  const assigned = applyFormat(topic, choices, verdict);
  expect(assigned.market).toEqual(input.market);
  expect(assigned.disabledBlocks).toContain("tldr");
  const draft = articleRequest(assigned, sheet, {
    ...plan,
    archetype: "reference",
  });
  expect(draft.state.language).toBe("fr");
  expect(draft.state.writing.pageSkill?.content).toContain("Latin script");
  expect(draft.state.writing.pageSkill?.metadata).toMatchObject({
    format: "landing",
    language: "fr",
  });
  expect(draft.instructions).toContain("landing page");
  expect(draft.state.writing.pageSkill?.content).not.toContain(
    starterTemplate("landing", "en").cta,
  );
  expect(summaryPrefix("> **संक्षेप में:** उदाहरण")).toBe("> **संक्षेप में:**");
  expect(summaryPrefix("A sentence with **emphasis**")).toBeUndefined();
});

test("approved templates select matching examples and keep their structure and calls to action across runs", () => {
  const home = input.pages[0]!;
  const pages = ["guide", "comparison", "other", "fr"].map((name) => ({
    ...home,
    url: url + name,
    purpose: "article" as const,
    language: name === "fr" ? "fr" : "en-GB",
    text: "Approved article " + name,
    fingerprint: name,
    headings,
  }));
  const styles = (["guide", "comparison"] as const).map((format, i) => {
    const template: PinnedTemplate = {
      ...starterTemplate(format, "en"),
      approvedAt: input.now,
      version: 2,
      locked: true,
      conflicts: [],
      examples: [pages[i]!.url, pages[3]!.url, home.url],
    };
    const settings = {
      pages: [home, ...pages],
      site: url,
      language: input.market.language,
      template,
      keyword: phrase,
      namedAuthor: false,
      target: null,
    };
    const { writing } = selectWriting(settings);
    expect(writing.examples.map((e) => e.url)).toEqual([pages[i]!.url]);
    expect(writing.examples[0]?.reason).toContain(format);
    expect(
      selectWriting({ ...settings, target: pages[i]!.url }).writing.examples,
    ).toBeEmpty();
    const archetype = format === "comparison" ? "comparison" : "tutorial";
    const layout = articleLayout("spring", archetype, [faq], [], template);
    for (const id of ["summer", "autumn", "winter"]) {
      expect(articleLayout(id, archetype, [faq], [], template)).toEqual(layout);
    }
    expect(layout.table).toBe(format === "comparison");
    const brief = { ...input, writing, template, format };
    const selected: ArticlePlan = {
      ...plan,
      archetype,
      layout,
      gain: { ...plan.gain, where: template.sections[0]! },
      sections: plan.sections.map((section, index) => ({
        ...section,
        heading: template.sections[index]!,
      })),
    };
    const request = articleRequest(brief, sheet, selected);
    expect(modelTask.safeParse(request).success).toBeTrue();
    expect(request.state.facts).toEqual(sheet.facts);
    const skill = request.state.writing.pageSkill!;
    expect(skill.metadata).toMatchObject({ format, version: "2" });
    expect(skill.content).toContain(template.cta);
    for (const heading of template.sections)
      expect(skill.content).toContain(heading);
    const body = headings.reduce(
      (markdown, heading, index) =>
        markdown.replace("## " + heading, "## " + template.sections[index]),
      text.replace("## Frequently", template.cta + "\n\n## Frequently"),
    );
    const draft = formatArticle(body, brief, sheet, selected);
    expect(draft.markdown).toContain(template.cta);
    expect(draft.markdown).not.toContain("[**Studio**]");
    const actual = templateHeadings(draft.markdown, draft.faqHeading);
    expect(actual).toEqual(template.sections);
    expect(templateOutlineIssues(actual, template)).toBeEmpty();
    expect(
      templateOutlineIssues([...template.sections].reverse(), template),
    ).not.toBeEmpty();
    expect(
      templateOutlineIssues([...template.sections, "Extra"], template),
    ).not.toBeEmpty();
    return skill.content;
  });
  expect(styles[0]).not.toBe(styles[1]);
});

test("published anchors and mandatory exclusions take precedence without changing the approved template", () => {
  const original: PinnedTemplate = {
    ...starterTemplate("guide", "en"),
    version: 1,
    approvedAt: input.now,
    conflicts: [],
    sections: headings,
    requiredLinks: [url + "calendar", sources[0]!.url],
    requiredBlocks: ["faq", "tldr", "cta"],
    optionalBlocks: ["cover", "visuals"],
    prohibitedBlocks: ["comparison_table"],
  };
  const linkedSections = ["Published instructions", headings[1]!];
  const resolved = pageConstraints(original, { linkedSections }, false, url)!;
  expect(resolved.sections).toEqual([
    ...linkedSections,
    headings[0]!,
    headings[2]!,
  ]);
  expect(resolved.requiredLinks).toEqual([sources[0]!.url]);
  expect(resolved.conflicts).toHaveLength(2);
  expect(original.sections).toEqual(headings);
  expect(original.conflicts).toBeEmpty();
  expect(
    articleLayout("spring", "comparison", [faq], ["faq"], resolved),
  ).toEqual({
    summary: true,
    table: false,
    faq: false,
  });
  expect(templateOutlineIssues(headings, resolved)).not.toBeEmpty();
  const prior = [{ title: plan.title, headings, slug: plan.slug }];
  expect(
    outlineIssues(plan, { ...input, prior, template: original }),
  ).toBeEmpty();
});

test("body and FAQ link citations belong to the right section with no duplicate links or stale markers", () => {
  const result = formatArticle(text, input, sheet, plan);
  expect(result.faq).toHaveLength(1);
  expect(result.faq[0]!.answer).toContain(sources[0]!.url);
  expect(result.markdown).toContain(result.faq[0]!.answer);
  expect(result.markdown).not.toMatch(/\[[Sf]?\d+\]/);
  expect(result.markdown.split(sources[0]!.url)).toHaveLength(3);
  expect(result.markdown.split(url + "calendar")).toHaveLength(2);
  expect(result.citations.map((c) => [c.section, c.factIds])).toContainEqual([
    headings[1]!,
    ["S1"],
  ]);
  expect(result.citations.map((c) => [c.section, c.factIds])).toContainEqual([
    faq,
    ["f1"],
  ]);
  expect(result.markdown).toContain("[**Studio**]");
  expect(result.warnings).toEqual([]);
});

test("links follow the project preference and real inventory, editorial text cannot inject HTML or arbitrary URLs", () => {
  const raw = text.replace(
    "Reserve",
    `<b>Reserve</b> [other](${url}absent) [offsite](https://unknown.example/) [unsafe](javascript:run()) [home](${url}) [f999]`,
  );
  const result = formatArticle(raw, input, sheet, plan);
  expect(result.markdown).not.toMatch(
    /<b>|unknown\.example|absent|javascript:|\[f999\]|\[\*\*Studio/,
  );
  expect(result.markdown).toContain("[home](" + url + ")");
  const disabled = formatArticle(
    text,
    { ...input, internalLinks: false },
    sheet,
    plan,
  );
  expect(disabled.markdown).not.toContain(url);
  expect(
    formatArticle(text, { ...input, disabledBlocks: ["cta"] }, sheet, plan)
      .markdown,
  ).not.toContain("[**Studio**]");
  expect(() => formatArticle("Unstructured", input, sheet, plan)).toThrow(
    ArticlePark,
  );
});

const palette = articlePalette(input.runId, input.colors, []);
test("covers rotate recent colors, remove active content and use a reproducible fallback after illustration failure", () => {
  expect(palette.base).toBe("#ffffff");
  const next = articlePalette(input.runId, [], []);
  expect(articlePalette(input.runId, [], [next.accent]).accent).not.toBe(
    next.accent,
  );
  expect(
    illustrationLayer(
      '<svg><path d="M 0 0" onclick="abc()" style="filter:url(x)" fill="url(x)"/></svg>',
    ),
  ).toBe('<path d="M 0 0"/>');
  const cover = renderCover(
    "<svg><script>alert(1)</script></svg>",
    "A & B <test>",
    palette,
  );
  expect(cover).toEqual(renderCover("", "A & B <test>", palette));
  expect(cover.kind).toBe("fallback");
  expect(cover.svg).toContain("A &amp; B &lt;test&gt;");
  expect(
    renderCover(
      '<svg><rect width="200" height="300"/></svg>',
      plan.title,
      palette,
    ).kind,
  ).toBe("cover");
});

test("chart values must survive in cited quotes and the final article, and removed sections lose their figure", () => {
  const draft = formatArticle(text, input, sheet, plan);
  const bar = {
    section: 1,
    kind: "chart",
    alt: "Time needed for both courses",
    caption: "Length in minutes",
    factIds: ["f1", "f2"],
    bars: [
      { label: "Early", value: "15" },
      { label: "Late", value: "30" },
    ],
  };
  const diagram = {
    section: 2,
    kind: "diagram",
    alt: "Calendar and evening availability",
    caption: "Choose a date",
    factIds: ["S1"],
    svg: '<svg viewBox="0 0 1200 600"><path d="M0 0L80 80"/><text x="2">Evening</text></svg>',
  };
  const figures = JSON.stringify({ figures: [bar, diagram] });
  expect(
    figuresFor(figures, draft, plan, sheet, palette).map((f) => f.heading),
  ).toEqual(headings.slice(0, 2));
  expect(
    figuresFor(figures.replace("15", "55"), draft, plan, sheet, palette),
  ).toHaveLength(1);
  expect(
    figuresFor(
      figures,
      { ...draft, markdown: draft.markdown.replaceAll("15", "2015") },
      plan,
      sheet,
      palette,
    ),
  ).toHaveLength(1);
  expect(
    figuresFor(
      figures,
      {
        ...draft,
        markdown: draft.markdown.replace("## Identify time conflicts", ""),
      },
      plan,
      sheet,
      palette,
    ),
  ).toHaveLength(1);
  expect(
    figuresFor(figures.replace("Evening", "51%"), draft, plan, sheet, palette),
  ).toHaveLength(1);
});

test("the newest published shape supplies the opening and headings, segmented using its own topic", () => {
  const prior = draftOutline(
    "# Older\n\nA shared opening on a different topic.\n\n## Compare music lessons\n## Evaluate music lessons\n## Start music lessons",
  );
  expect(prior.opening).toBe("A shared opening on a different topic.");
  const evidence = {
    ...input,
    prior: [
      { ...prior, title: "Music", keyword: "music lessons", slug: "music" },
    ],
  };
  const candidate = {
    ...plan,
    sections: plan.sections.map((s, i) => ({
      ...s,
      heading: ["Compare", "Evaluate", "Start"][i] + " " + phrase,
    })),
  };
  expect(outlineIssues(candidate, evidence)).toHaveLength(1);
  expect(articleRequest(input, sheet, plan).state.priceMonth).toBe(
    "April 2026",
  );
});

test("whole-article preflight reports structure, source, FAQ and safety corrections before provider work", () => {
  const body =
    "Evaluate the lesson length. Account for transit and personal commitments. ";
  const article = articleSubmission.parse({
    format: "comparison",
    title: plan.title,
    slug: plan.slug,
    primary_keyword: phrase,
    markdown: [
      "# " + plan.title,
      "Choose language courses around your commitments.",
      ...headings.map(
        (heading, i) =>
          "## " + heading + "\n\n" + body.repeat(32) + "[" + (i + 1) + "]",
      ),
    ].join("\n\n"),
    faq: [
      {
        question: faq,
        answer: "Choose the one that fits before you begin your evening shift.",
      },
    ],
    sources: sources.map((s) => ({ url: s.url })),
  });
  const site = {
    language: "en",
    domain: input.profile.domain,
    intent: input.intent,
    internalLinks: true,
    requireSources: true,
    latinSlugs: false,
    slugs: [],
    titles: [],
    pages: [],
    disabledBlocks: [],
  };
  expect(checkSubmission(article, site)).toEqual([]);
  const format = articleFormat({
    selected: article.format,
  });
  expect(format).toBe("comparison");
  if (!format) throw new Error("Missing page format");
  expect(articleFormat({})).toBeUndefined();
  expect(
    articleFormat({ known: { format: "landing", archetype: "reference" } }),
  ).toBe("landing");
  const template: PinnedTemplate = {
    ...starterTemplate(format, "en"),
    conflicts: [],
    version: 1,
    approvedAt: input.now,
    forbiddenPhrases: ["transit and personal commitments"],
  };
  expect(
    checkSubmission(article, { ...site, template }).map((issue) => issue.id),
  ).toEqual(["template-outline", "template-phrases"]);
  expect(
    checkSubmission(article, {
      ...site,
      template: { ...template, sections: headings, forbiddenPhrases: [] },
    }),
  ).toEqual([]);
  const invalid = checkSubmission(
    {
      ...article,
      markdown:
        "# Temp\n\n<script>test</script>\n\n[missing](https://invalid.test/)",
      faq: [{ question: "Missing", answer: "yes" }],
    },
    { ...site, slugs: [article.slug], titles: [article.title] },
  );
  expect(invalid.map((i) => i.id)).toEqual(
    expect.arrayContaining([
      "single-h1",
      "sections",
      "word-count-band",
      "sources-linked",
      "links-well-formed",
      "faq-quality",
      "mdx-safe",
      "slug-not-colliding",
      "title-not-near-duplicate",
    ]),
  );
  expect(() =>
    submittedBody(article, { ...sheet, sources: sources.slice(1) }),
  ).toThrow(ArticlePark);
  const reordered = {
    ...sheet,
    sources: sources.map((s, i) => ({ ...s, n: 3 - i })),
  };
  const bodyWithFaq = submittedBody(article, reordered);
  expect(bodyWithFaq.indexOf("[3]")).toBeLessThan(bodyWithFaq.indexOf("[1]"));
  const result = formatArticle(bodyWithFaq, input, reordered, plan);
  expect(result.faq[0]?.question).toBe(faq);
  expect(result.citations[0]?.url).toBe(sources[0]!.url);
});

test("Keep summary blockquotes and cite an internal page inline once while tracking later sections", () => {
  const raw = text.replace(
    "Reserve",
    "> **TL;DR:** Use the [calendar](" + url + "calendar) [S1].\n\nReserve",
  );
  const draft = formatArticle(raw, input, sheet, plan);
  expect(draft.markdown).toContain("> **TL;DR:**");
  expect(draft.markdown.split(url + "calendar")).toHaveLength(2);
  expect(
    draft.citations.filter((c) => c.url === url + "calendar").length,
  ).toBeGreaterThan(1);
});

test("Adjacent supporting references remain separately readable", () => {
  const result = formatArticle(
    text.replace("Reserve", "Compare both [f1][f2]. Reserve"),
    input,
    sheet,
    plan,
  );
  expect(result.markdown).toContain(
    "([academy.edu](https://academy.edu/classes)) ([college.edu](https://college.edu/classes))",
  );
});

test("a custom cover palette constrains generated colors while keeping supplied colors and removing interactive markup", () => {
  const palette = {
    base: "#f4f8fd",
    ink: "#182f42",
    accent: "#276880",
    deep: "#1e4f6f",
    paper: "#fffefe",
    neutral: "#a0a1a3",
  };
  const cover = renderCover(
    '<svg><rect fill="#f00" stroke="black" onclick="alert()" width="10" height="10"/><circle fill="white" stroke="#1e4f6f" r="2"/></svg>',
    "Current colors",
    palette,
  );
  expect(cover.svg).toContain('fill="' + palette.accent + '"');
  expect(cover.svg).toContain('stroke="' + palette.ink + '"');
  expect(cover.svg).toContain('fill="' + palette.paper + '"');
  expect(cover.svg).toContain('stroke="' + palette.deep + '"');
  expect(cover.svg).not.toContain("onclick");
  expect(cover.svg).not.toContain("#f00");
});

test("covers support accessible metadata and multiline drawing commands without retaining supplied attributes", () => {
  const original =
    '<svg aria-labelledby="subject"><title id="subject">Study notes on a desk</title><desc lang="en">A stack of notes</desc><path d="M10 11\nL20 22" onclick="x()"/></svg>';
  const cover = renderCover(original, "Lecture", palette);
  expect(cover.kind).toBe("cover");
  expect(cover.alt).toBe("Study notes on a desk");
  expect(cover.svg).toContain('d="M10 11 L20 22"');
  expect(cover.svg).not.toContain("subject");
  expect(cover.svg).not.toContain("onclick");
  expect(
    renderCover(
      original.replace("A stack of notes", "<script>bad()</script>"),
      "Lecture",
      palette,
    ).kind,
  ).toBe("fallback");
});

test("a citation link creates only a reviewable passage diff, pinned to an available source and an existing destination", () => {
  const from = url + "blog/levels",
    to = url + "blog/courses";
  const anchor = "evening classes",
    text = "Look at evening classes for options after work.";
  const links = [{ from, to, anchor }];
  const pages = [from, to].map((url, i) => ({
    ...input.pages[0]!,
    url,
    canonical: url,
    purpose: "article" as const,
    title: i ? "Courses" : "Levels",
    h1: i ? "Courses" : "Levels",
    text: i ? "Course guide" : text,
  }));
  const suggestion: ArticleInput = {
    ...input,
    pages,
    target: to,
    improvement: {
      id: crypto.randomUUID(),
      linkOnly: true,
      kind: "link",
      url: to,
      title: "Courses",
      keyword: phrase,
      reason: "Guide readers to course options.",
      blocked: null,
      evidence: [],
      links,
      related: [{ url: from, title: "Levels", keyword: "levels" }],
      fingerprint: crypto.randomUUID(),
    },
    citation: {
      id: crypto.randomUUID(),
      version: crypto.randomUUID(),
      question: "When are courses offered?",
      checks: [],
      diagnosis: {
        outcome: "link",
        action: "Internal link",
        url: to,
        reason: "An unlinked related guide.",
        section: "Options",
        omission: "No link",
        change: "Link the related page",
        expected: "Enable navigation",
        proof: [],
        evidence: [],
        links,
        language: "en",
        inventoryVersion: null,
        contextVersions: [],
        cost: null,
      },
    },
  };
  const now = new Date(input.now);
  const result = linkRevision(suggestion, now);
  expect(result.evidence.grounding).toBe("inventory");
  expect(result.evidence.sources.map((s) => s.url)).toEqual([from, to]);
  expect(result.plan.targetUrl).toBe(to);
  expect(result.plan.slug).toBe("courses");
  expect(result.draft.markdown).toBe(
    text.replace(anchor, "[" + anchor + "](" + to + ")"),
  );
  expect(result.editorial.revisions.map((r) => r.markdown)).toEqual([
    text,
    result.draft.markdown,
  ]);
  expect(approved({ ...result, input: suggestion })).toBeNull();
  expect(
    approved({
      ...result,
      input: suggestion,
      editorial: {
        ...result.editorial,
        state: "approved",
        decisions: [{ revision: 2, action: "approve", at: input.now }],
      },
    }),
  ).toBe(2);
  for (const changed of [
    { ...suggestion, internalLinks: false },
    { ...suggestion, target: from },
    {
      ...suggestion,
      improvement: {
        ...suggestion.improvement!,
        links: [{ from, to, anchor: "other" }],
      },
    },
    { ...suggestion, pages: [pages[1]!] },
    { ...suggestion, pages: [{ ...pages[0]!, text: "Changed" }, pages[1]!] },
    { ...suggestion, pages: [{ ...pages[0]!, text: text + text }, pages[1]!] },
    { ...suggestion, pages: [{ ...pages[0]!, links: [to] }, pages[1]!] },
  ])
    expect(() => linkRevision(changed, now)).toThrow(ArticlePark);
});

test("an unconfirmed first outline can use only the pinned template and relevant verified facts", () => {
  const template = { ...starterTemplate("landing", "en"), conflicts: [] };
  const selected = { ...input, template };
  const evidence = {
    ...sheet,
    facts: sheet.facts.map((f) => ({ ...f, claim: phrase + " · " + f.quote })),
  };
  const outline = evidenceOutline(selected, evidence, "tutorial")!;
  expect(outline.sections.map((s) => s.heading)).toEqual(template.sections);
  expect(outline.reader).toBe(template.reader);
  expect(outlineSupport(outline, evidence).issues).toEqual([]);
  const facts = outline.sections.flatMap((s) => s.factIds);
  expect(new Set(facts).size).toBe(facts.length);
  expect(evidenceOutline(selected, sheet, "tutorial")).toBeNull();
  expect(
    evidenceOutline(
      { ...selected, template: { ...template, language: "it" } },
      evidence,
      "tutorial",
    ),
  ).toBeNull();
  expect(
    evidenceOutline({ ...selected, target: url }, evidence, "tutorial"),
  ).toBeNull();
  expect(
    evidenceOutline(
      { ...selected, instructions: "Respect the house style" },
      evidence,
      "tutorial",
    ),
  ).toBeNull();
  expect(evidenceOutline(input, evidence, "tutorial")).toBeNull();
});
