import { test, expect } from "bun:test";
import {
  modelTask,
  type ArticlePlan,
  type ArticleDraft,
  type EditorialIssue,
} from "@repo/contracts";
import {
  reviewableClaims,
  claimEvidence,
  claimQuestions,
  resolveClaim,
  citationEdit,
} from "../src/editorial-judge-claims";
import {
  acceptedRepairs,
  repairTargets,
  applyRepair,
  removeUnresolved,
} from "../src/editorial-judge-repair";
import { sectionBlocks, syncFaq } from "../src/editorial-judge-sections";
import {
  guidelineIssues,
  introducedTerms,
  specifiedTerms,
} from "../src/article-guidelines";
import { repairMode } from "../src/editorial-workflow";
import { rubricTask, rubricResult } from "../src/editorial-judge";

const title = "Storage capacity for a team";
const plan: ArticlePlan = {
  title,
  slug: "team-storage",
  description: "Estimate storage per user.",
  archetype: "reference",
  mode: "new",
  targetUrl: null,
  introduction: "Estimate storage",
  reader: "IT leads",
  intent: ["Capacity"],
  gain: { type: "worked_example", backedBy: ["f1"], where: "Calculate" },
  angle: "Shared access",
  sections: [],
  faq: [],
  layout: { faq: false, summary: false, table: false },
  targetWords: 1000,
  reviews: [],
};
const site = {
  url: "https://storage.org/",
  name: "Storage",
  about: "Shared storage",
  tone: "",
  ownerFacts: [],
  queries: [],
  alreadyRanks: null,
  rivals: ["storage.net"],
  pages: [
    {
      n: 1,
      url: "https://storage.org/pricing",
      why: "Offers",
      title: "Plan costs",
      snippet: "Current limits",
      says: ["$39 each month buys 120 GB."],
    },
  ],
};
const evidence = {
  site,
  facts: [
    {
      id: "f1",
      url: "https://docs.org/capacity",
      date: null,
      claim: "The guide specifies 120 GB.",
      quote: "Each group receives 120 GB.",
      kind: "spec",
      support: 1,
    },
  ],
  coverage: [],
  sources: [],
};
const input = {
  market: { language: "en", country: "US" } as const,
  keyword: "storage capacity",
  intent: "comparison",
  latinSlugs: true,
};
const claim =
  "Each group receives 120 GB ([wrong.org](https://wrong.org/sizes)).";
const draft: ArticleDraft = {
  markdown: [
    "# " + title,
    "Choose the size.",
    "## Calculate",
    claim,
    "## Check",
    "Keep this intact.",
  ].join("\n\n"),
  faqHeading: null,
  faq: [],
  citations: [],
  cover: null,
  figures: [],
  warnings: [],
};
const ctx = { plan, draft, input, evidence, round: 0 };

test("a project can exclude its own phrases without matching code, links or unrelated words", () => {
  const avoidTerms = specifiedTerms(
    "Evita rápido y sin coste. N'utilisez pas «prêt à porter».",
    ["rápido", "sin coste", "SIN COSTE", "prêt à porter", "unrelated"],
  );
  const brief = { ...plan, avoidTerms };
  expect(avoidTerms).toHaveLength(3);
  expect(
    introducedTerms("", "RÁPIDO. Sin **coste**. Prêt à porter!", brief),
  ).toEqual(avoidTerms);
  expect(
    introducedTerms(
      "",
      "Rápidos [guide](https://site.test/rápido) `sin coste`\n~~~\nprêt à porter\n~~~",
      brief,
    ),
  ).toEqual([]);
  expect(introducedTerms("Rápido", "Rápido, rápido", brief)).toEqual([
    "rápido",
  ]);
  expect(introducedTerms("", "sin coste", plan)).toEqual([]);
});

test("repairs keep existing sections out of the introduction and neighboring sections", () => {
  const article = {
    ...ctx,
    plan: {
      ...plan,
      sections: [
        { heading: "Check", outcome: "Verify", format: "list", factIds: [] },
      ],
    },
  };
  const targets = repairTargets(article, [
    { code: "word_count", severity: "block", message: "Expand" },
  ]);
  const response = [
    "@@section_0",
    "Choose the size.",
    "### Extra heading",
    "Unplanned content.",
    "@@section_1",
    "### CHECK",
    "Duplicate checklist.",
    "@@section_2",
    "### Access",
    "Check the user count.",
  ].join("\n");
  const result = applyRepair(article, targets, response);
  expect(result.draft.markdown).toEqual(
    draft.markdown.replace(
      "Keep this intact.",
      "### Access\nCheck the user count.",
    ),
  );
});

test("length repairs leave checklists alone and factual fixes keep the requested list shape", () => {
  const brief = {
    ...plan,
    sections: [
      {
        heading: "Check",
        outcome: "Verify the account",
        format: "list",
        compactItems: 2,
        factIds: ["f1"],
      },
    ],
  };
  const original = "1. Count users.\n2. Measure usage.";
  const article = {
    ...ctx,
    plan: brief,
    draft: {
      ...draft,
      markdown: draft.markdown.replace("Keep this intact.", original),
    },
  };
  const length = repairTargets(article, [
    { code: "word_count", severity: "block", message: "Expand the article." },
  ]);
  expect(length.map((t) => t.id)).toEqual(["section_0", "section_1"]);
  expect(
    guidelineIssues(
      brief,
      article.draft.markdown.replace("## Check", "## Elsewhere"),
    ),
  ).toContainEqual(
    expect.objectContaining({ code: "heading_hierarchy", severity: "block" }),
  );
  const invalid = original + "\n\nUnnecessary repetition.";
  const issues = guidelineIssues(
    brief,
    article.draft.markdown.replace(original, invalid),
  );
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({
    sectionId: "section_2",
    severity: "block",
  });
  const targets = repairTargets(article, issues);
  for (const candidate of [
    invalid,
    "1. Check limits.",
    original + "\n3. Check access.",
  ]) {
    expect(
      applyRepair(article, targets, "@@section_2\n" + candidate).draft,
    ).toEqual(article.draft);
  }
  const corrected = "- Check accounts.\n- Measure monthly usage.";
  const patch = applyRepair(article, targets, "@@section_2\n" + corrected);
  expect(patch.draft.markdown).toContain(corrected);
  expect(guidelineIssues(brief, patch.draft.markdown)).toEqual([]);
});

test("explicit wording violations identify every affected repair target", () => {
  const article = {
    ...ctx,
    plan: {
      ...plan,
      title: "Capacity today",
      description: "Today",
      avoidTerms: ["today"],
    },
    draft: {
      ...draft,
      markdown:
        "# Capacity today\n\nStart today.\n\n## Check\n\nReview **today**.\n\n## Check\n\nFinish today.",
    },
  };
  const issues = guidelineIssues(article.plan, article.draft.markdown);
  expect(repairTargets(article, issues).map((t) => t.id)).toEqual([
    "title",
    "description",
    "section_0",
    "section_1",
    "section_2",
  ]);
  expect(issues.every((i) => i.severity === "block")).toBeTrue();
});

test("the brief is judged independently of general style and late repairs stay bounded", () => {
  expect(rubricTask(ctx).questions.house_rules).toBeUndefined();
  const article = {
    ...ctx,
    input: {
      ...input,
      instructions: "In Check, provide a short list of two actions.",
    },
  };
  const { house_rules } = rubricTask(article).questions;
  const result = rubricResult(
    article,
    { house_rules: house_rules! },
    {
      house_rules: {
        type: "choice",
        choice: "section_2",
        confidence: 0.95,
        probabilities: { section_2: 0.95, none: 0.05 },
      },
    },
  );
  const blockers = result.issues.filter((i) => i.severity === "block");
  expect(repairTargets(article, blockers).map((t) => t.id)).toEqual([
    "section_2",
  ]);
  for (const code of ["source_overlap", "style_overlap", "site_voice"]) {
    const issues = [{ ...blockers[0]!, code }];
    expect(repairMode(2, false, issues)).toBe("patch");
    expect(repairMode(3, false, issues)).toBe("fallback");
  }
  expect(
    repairMode(2, false, [{ ...blockers[0]!, code: "unsupported_claim" }]),
  ).toBe("fallback");
  expect(repairMode(2, true, blockers)).toBe("numeric");
  const short = [{ ...blockers[0]!, code: "word_count" }];
  expect(repairMode(3, false, short)).toBe("patch");
  expect(repairMode(4, false, short)).toBe("fallback");
  const mixed = [
    ...short,
    { ...blockers[0]!, code: "keyword_intro" },
    { ...blockers[0]!, code: "contradiction" },
  ];
  expect(repairMode(2, false, mixed)).toBe("patch");
  expect(repairMode(4, false, mixed)).toBe("fallback");
});
const issue: EditorialIssue = {
  code: "unsupported_number",
  severity: "block",
  passage: claim,
  message: "Incorrect number.",
};

test("ranks cited figures first, skips fenced and inline code, and reports claims outside the limit", () => {
  const body = [
    ...Array.from({ length: 65 }, (_, i) => `Size is ${i + 100} GB.`),
    "~~~",
    "Example 999 GB.",
    "~~~",
    "Use `999` here.",
    claim,
  ].join("\n");
  const { units, overflow } = reviewableClaims(body, "en");
  expect(units[0]!.raw).toEqual(claim);
  expect(units.length).toEqual(60);
  expect(overflow).toEqual(6);
});

test("selects potential prose claims in any language after cited and numeric claims", () => {
  const reports = [
    "A survey found that most commuters prefer flexible tickets.",
    "The policy requires every client to submit a receipt.",
    "According to the study, native plants grow faster.",
    "The pottery guild recommends kiln ventilation.",
    "Research shows that students prefer morning lessons.",
    "Data shows shorter delays after route changes.",
    "The backup service reports a loss of archived files.",
  ];
  const numeric = "A class has 24 seats.";
  const markdown = [
    "## The survey found that more students prefer afternoon lessons",
    ...reports,
    reports[0],
    "Read the instructions before starting.",
    "A short report.",
    "Use `survey` as the field name.",
    "~~~",
    "The program requires a running database.",
    "~~~",
    numeric,
    claim,
  ].join("\n");
  const { units } = reviewableClaims(markdown, "en-GB");
  expect(units.slice(0, 2 + reports.length).map((u) => u.raw)).toEqual([
    claim,
    numeric,
    ...reports,
  ]);
  for (const u of units)
    expect(markdown.slice(u.start, u.start + u.raw.length)).toBe(u.raw);
  for (const [language, sentence] of [
    ["fr", "Le règlement exige une carte de bibliothèque."],
    ["ja", "申請書が必要です。"],
    ["zh", "此计划需提前申请"],
    ["es", "Según el estudio, los precios bajaron."],
  ] as const) {
    expect(reviewableClaims(sentence, language).units[0]?.text).toBe(sentence);
  }
});

test("spaced source labels stay with the claim they support without becoming part of the claim", () => {
  const a = "https://www.example.org/pricing";
  const b = "https://college.edu/teams";
  const markdown =
    "  Use the group plan. [" +
    a +
    "](" +
    a +
    ")   Check team access. [college.edu](" +
    b +
    ")";
  const { units } = reviewableClaims(markdown, "en");
  expect(units.map((u) => [u.text, u.links])).toEqual([
    ["Use the group plan.", [a]],
    ["Check team access.", [b]],
  ]);
  for (const unit of units)
    expect(markdown.slice(unit.start, unit.start + unit.raw.length)).toBe(
      unit.raw,
    );
  expect(citationEdit(units[0]!, "reasoning", undefined, true, null)).toBe(
    "Use the group plan.",
  );
});

test("retains header, list context and precise offsets for evidence selection", () => {
  const md = [
    "| Service | Cost |",
    "| --- | --- |",
    "| Team | $39 |",
    "",
    "Plans ([storage.org](https://storage.org/pricing)):",
    "",
    "- Team storage",
    "- Shared access",
  ].join("\n");
  const { units } = reviewableClaims(md, "en");
  expect(
    units.some((u) => u.text.includes("Service") && u.text.includes("$39")),
  ).toBe(true);
  expect(
    units.some(
      (u) => u.text.includes("Plans") && u.text.includes("Shared access"),
    ),
  ).toBe(true);
  for (const u of units)
    expect(md.slice(u.start, u.start + u.raw.length)).toEqual(u.raw);
});

test("retrieves the relevant alternative source and repairs only the attribution", () => {
  const unit = reviewableClaims(draft.markdown, "en").units[0]!;
  const options = claimEvidence(unit, evidence, "en");
  const best = options.find((x) => x.id === "f1")!;
  expect(best.quote).toEqual(evidence.facts[0]!.quote);
  expect(citationEdit(unit, "supported", best, true, null)).toEqual(
    "Each group receives 120 GB ([docs.org](https://docs.org/capacity)).",
  );
  expect(citationEdit(unit, "supported", best, true, best.url)).toEqual(claim);
  expect(citationEdit(unit, "reasoning", undefined, true, null)).toEqual(
    "Each group receives 120 GB.",
  );
});

test("citation removal cleans grouped markers and preserves navigation and code", () => {
  const first = "[docs.org](https://docs.org/capacity)";
  const second = "[rates.org](https://rates.org/plans)";
  const details = "[details](https://example.org/details)";
  const edit = (raw: string, verdict: "reasoning" | "contradicted") =>
    citationEdit(
      reviewableClaims(raw, "en").units[0]!,
      verdict,
      undefined,
      true,
      null,
    );
  expect(edit(`7. Save the file (${first}; ${second}).`, "reasoning")).toBe(
    "7. Save the file.",
  );
  expect(
    edit(`Keep the original ( ${first}, ${second} )!`, "contradicted"),
  ).toBe("Keep the original!");
  expect(
    edit(`Read the notes (${first}; ${details}; ${second}).`, "reasoning"),
  ).toBe(`Read the notes (${details}).`);
  expect(edit(`Keep \`(; )\` intact (${first}; ${second}).`, "reasoning")).toBe(
    "Keep `(; )` intact.",
  );
});

test("checks independent comparison cells with their product, column, original offsets and own citation", () => {
  const a = "([docs.org](https://docs.org/capacity))";
  const b = "([storage.org](https://storage.org/pricing))";
  const markdown = [
    "## Plans",
    "",
    "Plan | Monthly price | Space | Backups",
    ":--- | ---: | --- | ---",
    "Team \\| Pro | $39 " + b + " | 120 GB " + b + " | Local " + a,
    "Archive | $39 " + b + " | 120 GB " + a + " | Local " + a,
  ].join("\n");
  const { units } = reviewableClaims(markdown, "en");
  expect(units).toHaveLength(6);
  for (const unit of units) {
    expect(markdown.slice(unit.start, unit.start + unit.raw.length)).toBe(
      unit.raw,
    );
    expect(unit.section).toBe("Plans");
    const passages = claimEvidence(unit, evidence, "en");
    const task = claimQuestions(passages, unit);
    expect(modelTask.parse(task)).toEqual(task);
    expect(task.state).toMatchObject({
      tableContext: expect.stringContaining("$39"),
    });
    expect(unit.links).toEqual([passages[0]!.url]);
  }
  const price = units.find(
    (u) => u.text.includes("Team") && u.cell?.column === "Monthly price",
  )!;
  expect(price.figures).toEqual(["$39"]);
  expect(price.text).toContain("Pro");
  expect(price.text).not.toContain("120 GB");
  expect(price.links).toEqual([site.pages[0]!.url]);
  const passages = claimEvidence(price, evidence, "en");
  const task = claimQuestions(passages, price);
  expect(task.questions.offer).toBeDefined();
  expect(task.state).toMatchObject({
    tableContext: expect.stringContaining("120 GB"),
  });
  const mismatch = resolveClaim(price, passages, [
    { support: selected("p0"), offer: { type: "noul", noul: 0.9 } },
  ]);
  expect(mismatch.issues[0]).toMatchObject({
    passage: price.raw,
    code: "own_offer",
    severity: "block",
  });
  expect(
    removeUnresolved({ ...draft, markdown }, mismatch.issues, "en").draft
      .markdown,
  ).toBe(markdown);
});

test("only the failing cell changes and the next review preserves the other figures", () => {
  const marker = "([docs.org](https://docs.org/capacity))";
  const bad = "Permanent backups " + marker;
  const row =
    "| Archive | 120 GB " +
    marker +
    " | " +
    bad +
    " | Team access " +
    marker +
    " |";
  const markdown = [
    "| Plan | Capacity | Backups | Sharing |",
    "|---|---|---|---|",
    row,
  ].join("\n");
  const units = reviewableClaims(markdown, "en").units;
  const unsupported = units.find((u) => u.raw === bad)!;
  const result = resolveClaim(
    unsupported,
    claimEvidence(unsupported, evidence, "en"),
    [{ support: selected("none") }],
  );
  expect(result.issues[0]?.passage).toBe(bad);
  expect(result.issues[0]?.message).toContain("Archive");
  expect(result.issues[0]?.message).toContain("Backups");
  const repaired = removeUnresolved(
    { ...draft, markdown },
    result.issues,
    "en",
  );
  expect(repaired.draft.markdown).toBe(markdown.replace(bad, "—"));
  expect(repaired.fixes).toHaveLength(1);
  const rescored = reviewableClaims(repaired.draft.markdown, "en");
  expect(rescored.units.map((u) => u.raw)).toEqual([
    "120 GB " + marker,
    "Team access " + marker,
  ]);
  const single = markdown
    .replaceAll(" " + marker, "")
    .replace("120 GB", "120 GB " + marker);
  expect(reviewableClaims(single, "en").units[0]?.raw).toBe(
    single.split("\n").at(-1)!,
  );
});

test("blocks mismatched offer combinations even when individual numbers are present", () => {
  const unit = reviewableClaims("The $39 plan comes with 220 GB.", "en")
    .units[0]!;
  const evidenceRows = claimEvidence(unit, evidence, "en");
  expect(evidenceRows[0]?.quote).toContain("$39");
  const result = resolveClaim(unit, evidenceRows, [
    {
      support: {
        type: "choice",
        choice: "p0",
        confidence: 0.99,
        probabilities: { p0: 0.99 },
      },
      offer: { type: "noul", noul: 0.7 },
    },
  ]);
  expect(result.issues[0]).toMatchObject({
    code: "own_offer",
    severity: "block",
    passage: unit.raw,
  });
});
test("missing repair targets stay distinct from completed, ambiguous or unsafe replacements", () => {
  const targets = repairTargets(ctx, [{ ...issue, code: "word_count" }]);
  const accepted = acceptedRepairs(
    "@@section_0\nNew start.\n@@section_1\n<script>\n@@section_2\nOne.\n@@section_2\nTwo.",
    targets,
  );
  expect([...accepted.keys()]).toEqual(["section_0"]);
  expect(acceptedRepairs("A replacement.", targets).size).toBe(0);
  expect(
    acceptedRepairs("A replacement.", [targets[1]!]).get("section_1"),
  ).toBe("A replacement.");
  expect(
    acceptedRepairs("@@section_0\nNot requested.", [targets[1]!]).size,
  ).toBe(0);
});

test("patches only blocking sections and rejects unsafe replacements", () => {
  expect(
    repairTargets(ctx, [
      { ...issue, code: "heading_hierarchy", passage: "Missing section" },
    ]),
  ).toEqual([]);
  const targets = repairTargets(ctx, [
    issue,
    { ...issue, severity: "warning", passage: "Check" },
  ]);
  expect(targets.map((t) => t.id)).toEqual(["section_1"]);
  const output = "@@section_1\nUse the group's total.";
  expect(applyRepair(ctx, targets, output).draft.markdown).toEqual(
    draft.markdown.replace(claim, "Use the group's total."),
  );
  expect(
    applyRepair(ctx, targets, output + "\n@@section_2\nAnother change.").draft
      .markdown,
  ).toEqual(draft.markdown.replace(claim, "Use the group's total."));
  for (const malformed of [
    output + "\n<script>",
    output + "\n## Extra heading",
    output + "\n[link](javascript:alert)",
    output + "\n[link](javascript:alert(1))",
    output + "\n[link]: javascript:alert(1)",
    output + "\n![media](https://storage.org/image)",
    output + "\n@@section_1\nConflicting replacement.",
  ])
    expect(applyRepair(ctx, targets, malformed).draft.markdown).toEqual(
      draft.markdown,
    );
  expect(repairTargets(ctx, [{ ...issue, code: "word_count" }])).toHaveLength(
    3,
  );
});
test("keeps valid partial repairs and accepts out-of-order sections with their own headings", () => {
  const targets = repairTargets(ctx, [
    { ...issue, code: "source_overlap", passage: "## Check" },
    { ...issue, code: "source_overlap", passage: "## Calculate" },
    issue,
  ]);
  expect(targets.map((t) => t.id)).toEqual(["section_1", "section_2"]);
  const check = "Count files shared by multiple teams once.";
  const calculate = "Add the totals for each team.";
  const partial = draft.markdown.replace("Keep this intact.", check);
  const both = partial.replace(claim, calculate);
  const second = "@@section_2\n" + check;
  const first = "@@section_1\n## Calculate\n\n" + calculate;
  expect(applyRepair(ctx, targets, second).draft.markdown).toBe(partial);
  for (const output of [
    second + "\n" + first,
    "@@section_2\nCheck\n\n" +
      check +
      "\n@@section_1\nCalculate\n\n" +
      calculate,
    first + "\r\n" + second,
    "=== SECTION: Check ===\n" +
      check +
      "\n=== SECTION: Calculate ===\n" +
      calculate,
    JSON.stringify({ sections: { Check: check, Calculate: calculate } }),
  ])
    expect(applyRepair(ctx, targets, output).draft.markdown).toBe(both);
  for (const invalid of [
    first + "\n<script>",
    first + "\n@@section_1\nOther.",
    "@@section_1\n## Check\nWrong section.",
    "@@section_1\nCalculate",
    "@@section_1\n{unsafe}",
    "@@section_1\n",
  ])
    expect(
      applyRepair(ctx, targets, invalid + "\n" + second).draft.markdown,
    ).toBe(partial);
});
test("an intro repair preserves the original H1 and cannot replace a different section", () => {
  const targets = repairTargets(ctx, [
    { ...issue, passage: undefined, code: "answer_first" },
  ]);
  const opening = "Start by adding the file sizes.";
  for (const name of ["(intro)", "intro"]) {
    const output =
      "=== SECTION: " +
      name +
      " ===\n# New title\n\n" +
      opening +
      "\n=== SECTION: Calculate ===\nIgnore this.";
    expect(applyRepair(ctx, targets, output).draft.markdown).toBe(
      draft.markdown.replace("Choose the size.", opening),
    );
  }
});
test("an introduction repair retains a required summary exactly once without changing the answer", () => {
  const opening = "Start by adding the file sizes.";
  const article = {
    ...ctx,
    plan: { ...plan, layout: { ...plan.layout, summary: true } },
    draft: {
      ...draft,
      markdown: draft.markdown.replace(
        "Choose the size.",
        "> **TL;DR:** Choose the size.",
      ),
    },
  };
  const targets = repairTargets(article, [
    { ...issue, passage: undefined, code: "answer_first" },
  ]);
  for (const prefix of ["", "TL;DR: ", "> **TL;DR:** "]) {
    const result = applyRepair(
      article,
      targets,
      "@@section_0\n" + prefix + opening,
    );
    expect(result.draft.markdown).toBe(
      article.draft.markdown.replace("Choose the size.", opening),
    );
  }
});
test("preserves literal examples and validates metadata separately", () => {
  const targets = repairTargets(ctx, [
    { ...issue, code: "keyword_title" },
    { ...issue, code: "metadata" },
    issue,
    { ...issue, passage: "## Check" },
  ]);
  const body = "Use this example.\n\n  ~~~\n@@section_2\n## Example\n  ~~~~";
  const output = [
    "@@title\nCalculate storage capacity",
    "@@description\nUnexpected\nsecond line",
    "@@section_1\n" + body,
  ].join("\n");
  const result = applyRepair(ctx, targets, output);
  expect(result.plan.description).toBe(plan.description);
  expect(result.plan.title).toBe("Calculate storage capacity");
  expect(result.draft.markdown).toBe(
    draft.markdown.replace(title, result.plan.title).replace(claim, body),
  );
  expect(sectionBlocks(result.draft.markdown)).toHaveLength(3);
});
test("a layout patch moves only the exact comparison table into the opening", () => {
  const table = "| Group | Space |\n| :--- | ---: |\n| Team | 120 GB |";
  const rest = [
    "## Check",
    table + "\n| Office | 240 GB |",
    table.replace("120 GB", "240 GB"),
    "~~~markdown\n" + table + "\n~~~",
    "```\n" + table + "\n```",
    "Keep this intact.",
  ];
  const before = ["# " + title, "Choose the size.", "## Calculate", claim];
  const after = ["Count shared files once.", ...rest];
  const original = [...before, table, ...after].join("\n\n");
  const article = {
    ...ctx,
    draft: { ...draft, markdown: original },
    plan: { ...plan, layout: { ...plan.layout, table: true } },
  };
  const layout = {
    ...issue,
    code: "layout_table",
    passage: "Choose the size.",
    message: "Place the planned comparison table before the first H2.",
  };
  const targets = repairTargets(article, [layout]);
  const output = "@@section_0\nChoose the size.\n\n" + table;
  const result = applyRepair(article, targets, output);
  expect(result.draft.markdown).toEqual(
    [before[0], before[1], table, ...before.slice(2), ...after].join("\n\n"),
  );
  const unrelated = repairTargets(article, [
    { ...layout, code: "keyword_intro" },
  ]);
  expect(applyRepair(article, unrelated, output).draft.markdown).toEqual(
    original.replace("Choose the size.", "Choose the size.\n\n" + table),
  );
});
test("moving a final table preserves simultaneous section edits and their headings", () => {
  const table = "Group | Space\n--- | ---\nTeam | 120 GB";
  const article = {
    ...ctx,
    draft: { ...draft, markdown: draft.markdown + "\n\n" + table },
    plan: { ...plan, layout: { ...plan.layout, table: true } },
  };
  const targets = repairTargets(article, [
    { ...issue, code: "layout_table", passage: "Choose the size." },
    { ...issue, passage: "Keep this intact." },
  ]);
  const output = [
    "@@section_0\nChoose the size.",
    table,
    "@@section_2\nCount shared files once.",
    table,
  ].join("\n\n");
  expect(applyRepair(article, targets, output).draft.markdown).toEqual(
    draft.markdown
      .replace("Choose the size.", "Choose the size.\n\n" + table)
      .replace("Keep this intact.", "Count shared files once."),
  );
});
test("fallback confines deletions to affected passages and dependent rows, preserving code examples", () => {
  const wrong = "The $39 plan includes these sizes:";
  const untouched = "~~~\n" + wrong + "\n~~~\n";
  const body =
    untouched + wrong + "\n\n- 90 GB\n- 20 GB\n\nKeep this guidance.";
  const result = removeUnresolved(
    { ...draft, markdown: body },
    [{ ...issue, passage: wrong, code: "own_offer" }],
    "en",
  );
  expect(result.draft.markdown).toEqual(untouched + "\nKeep this guidance.");
  const row = "| Premium | $39 |";
  const table = "| Plan | Price |\n| --- | --- |\n";
  expect(
    removeUnresolved(
      { ...draft, markdown: table + row + "\n| Free | Included |" },
      [{ ...issue, passage: row }],
      "en",
    ).draft.markdown,
  ).toEqual(table + "| Free | Included |");
});
test("one failed FAQ is removed from the manuscript and structured data together", () => {
  const faq = [
    { question: "What size?", answer: claim },
    { question: "What else?", answer: "Look at retention." },
  ];
  const markdown =
    draft.markdown +
    "\n\n## Help\n\n" +
    faq.map((i) => "**" + i.question + "**\n\n" + i.answer).join("\n\n");
  const populated = syncFaq({ ...draft, faqHeading: "Help", faq }, markdown);
  expect(populated.faq).toEqual(faq);
  const result = removeUnresolved(populated, [issue], "en");
  expect(result.draft.faq).toEqual(faq.slice(1));
  expect(result.draft.markdown).not.toContain("What size?");
  expect(result.draft.markdown).toContain("Look at retention.");
  const rejected = removeUnresolved(
    populated,
    [{ ...issue, passage: populated.faqHeading!, code: "repetition" }],
    "en",
  );
  expect(rejected.draft.markdown).toBe(draft.markdown.trimEnd());
  expect(rejected.draft.faq).toEqual([]);
  expect(rejected.draft.faqHeading).toBeNull();
});

test("numeric fallback drops a complete failed row once and clears an empty table without changing adjacent content", () => {
  const marker = "([docs.org](https://docs.org/capacity))";
  const capacity = "490 GB " + marker;
  const cost = "$95 " + marker;
  const bad = "| Team | " + capacity + " | " + cost + " |";
  const other = "| Shared | 120 GB " + marker + " | $39 " + marker + " |";
  const table = "| Product | Storage | Price |\n| --- | --- | --- |\n";
  const before = "Keep these lines.\n\n~~~\n" + table + bad + "\n~~~";
  const after = "Continue here.\n\n" + table + other;
  const issues = [capacity, cost].map((passage) => ({ ...issue, passage }));
  const fallback = (rows: string) =>
    removeUnresolved(
      { ...draft, markdown: [before, table + rows, after].join("\n\n") },
      issues,
      "en",
    );
  const partial = fallback(bad + "\n" + other);
  expect(partial.draft.markdown).toBe(
    [before, table + other, after].join("\n\n"),
  );
  expect(partial.fixes).toHaveLength(1);
  expect(partial.fixes[0]).toContain("row");
  expect(fallback(bad).draft.markdown).toBe([before, after].join("\n\n"));
  const only = "| Premium | $39 |";
  expect(
    removeUnresolved(
      { ...draft, markdown: "| Name | Cost |\n| --- | --- |\n" + only },
      [{ ...issue, passage: only }],
      "en",
    ).draft.markdown,
  ).toBe("");
});

test("ambiguous locations, alternate sources and unresolved offer judgments remain blocking", () => {
  const marker = "([docs.org](https://docs.org/capacity))";
  const amount = "$95 " + marker;
  const row = "Team | 120 GB " + marker + " | " + amount;
  const table = "Product | Storage | Price\n---|---|---\n" + row;
  const unresolved = { ...issue, passage: amount };
  for (const candidate of [
    { ...unresolved, code: "own_offer" },
    { ...unresolved, code: "unsupported_claim" },
    { ...unresolved, factIds: ["f14"] },
  ]) {
    const result = removeUnresolved(
      { ...draft, markdown: table },
      [candidate],
      "en",
    );
    expect(result.draft.markdown).toBe(table);
    expect(result.fixes).toHaveLength(0);
  }
  const repeated = table + "\n" + row.replace("Team", "Individual");
  expect(
    removeUnresolved({ ...draft, markdown: repeated }, [unresolved], "en").draft
      .markdown,
  ).toBe(repeated);
});
test("required rubric identifies material rival promotion and records missing coverage", () => {
  const task = modelTask.parse(rubricTask(ctx));
  expect(task.kind).toBe("judge");
  if (task.kind !== "judge") return;
  expect(task.questions.originality).toBeUndefined();
  expect(task.questions.section_1).toBeDefined();
  expect(task.questions.neutral_1).toBeDefined();
  const questions = {
    neutral_1: task.questions.neutral_1!,
    answer_first: task.questions.answer_first!,
  };
  const answers = {
    neutral_1: { type: "noul" as const, noul: 0.8 },
    answer_first: {
      type: "score" as const,
      score: 1.19,
      confidence: 0.8,
      probabilities: { "1": 1 },
    },
  };
  const first = rubricResult(ctx, questions, answers);
  expect(first.issues.map((i) => i.code)).toEqual([
    "rival",
    "answer_first",
    "coverage_gap",
  ]);
  expect(first.issues[0]?.severity).toEqual("block");
  expect(
    rubricResult({ ...ctx, round: 2 }, questions, answers).issues[0]?.severity,
  ).toEqual("warning");
  expect(() => rubricResult(ctx, questions, {})).toThrow();
  expect(sectionBlocks(draft.markdown + "\n~~~\n## Hidden\n~~~")).toHaveLength(
    3,
  );
});
test("the judge checks project rules and examples separately from factual evidence and targets the affected passage", () => {
  const article = {
    ...ctx,
    input: {
      ...input,
      instructions: "Explain capacity limits in plain language.",
      writing: {
        namedAuthor: true,
        skills: [
          { path: "writing/SKILL.md", text: "Address the reader directly." },
        ],
        examples: [
          {
            title: "Retention",
            url: "https://storage.org/retention",
            text: "I start with the oldest backup. Allow 960 GB.",
          },
        ],
      },
    },
  };
  const task = modelTask.parse(rubricTask(article));
  if (task.kind !== "judge") throw new Error("Expected a rubric");
  expect(task.state).toMatchObject({
    writing: {
      houseRules: article.input.instructions,
      byline: "person",
      skills: article.input.writing.skills,
      examples: article.input.writing.examples,
    },
    passages: evidence.facts.map(({ id, url, quote }) => ({ id, url, quote })),
  });
  expect(task.questions.site_voice?.type).toBe("choice");
  expect(task.questions.style_overlap?.type).toBe("choice");
  const questions = {
    site_voice: task.questions.site_voice!,
    style_overlap: task.questions.style_overlap!,
  };
  const answers = {
    site_voice: {
      type: "choice" as const,
      choice: "section_2",
      confidence: 0.92,
      probabilities: { section_2: 0.92, none: 0.08 },
    },
    style_overlap: {
      type: "choice" as const,
      choice: "section_0",
      confidence: 0.55,
      probabilities: { section_0: 0.55, none: 0.45 },
    },
  };
  const { issues } = rubricResult(article, questions, answers);
  const targets = repairTargets(article, issues);
  expect(targets.map((t) => t.id)).toEqual(["section_2"]);
  expect(targets[0]?.issues[0]).toMatchObject({
    code: "site_voice",
    severity: "block",
    passage: "Check",
  });
  const revised = applyRepair(
    article,
    targets,
    "@@section_2\nCheck your retention period.",
  );
  expect(revised.draft.markdown).toBe(
    draft.markdown.replace("Keep this intact.", "Check your retention period."),
  );
  const collision = rubricResult(article, questions, {
    ...answers,
    style_overlap: {
      ...answers.style_overlap,
      confidence: 0.95,
      probabilities: { section_0: 0.95, none: 0.05 },
    },
  });
  expect(repairTargets(article, collision.issues).map((t) => t.id)).toEqual([
    "section_0",
    "section_2",
  ]);
  expect(rubricTask(ctx).questions.style_overlap).toBeUndefined();
});

test("voice repairs retain FAQ questions and synchronize edited answers", () => {
  const faq = [{ question: "What size?", answer: "Start small." }];
  const markdown =
    draft.markdown + "\n\n## Help\n\n**What size?**\n\nStart small.";
  const article = {
    ...ctx,
    draft: { ...draft, faqHeading: "Help", faq, markdown },
  };
  const issues = [{ ...issue, code: "site_voice", passage: "Help" }];
  expect(removeUnresolved(article.draft, issues, "en").draft.faq).toEqual(faq);
  const targets = repairTargets(article, issues);
  const result = applyRepair(
    article,
    targets,
    "@@section_3\n**What size?**\n\nCheck your current usage.",
  );
  expect(result.draft.faq).toEqual([
    { question: "What size?", answer: "Check your current usage." },
  ]);
  expect(result.draft.markdown).toContain("Check your current usage.");
  expect(
    applyRepair(article, targets, "@@section_3\nNo questions.").draft,
  ).toEqual(article.draft);
});

test("restoring a removed localized FAQ rebuilds its heading and answers from the saved Markdown", () => {
  const faq = [
    { question: "¿Cuál es el límite?", answer: "Depende del plan." },
  ];
  const saved =
    draft.markdown +
    "\n\n## Preguntas frecuentes\n\n**¿Cuál es el límite?**\n\nDepende del plan.";
  const restored = syncFaq({ ...draft, faq }, saved);
  expect(restored.faqHeading).toBe("Preguntas frecuentes");
  expect(restored.faq).toEqual(faq);
  const edited = syncFaq(
    { ...restored, faq: [] },
    saved.replace("Depende del plan.", "Consulte su plan."),
  );
  expect(edited.faq[0]?.answer).toBe("Consulte su plan.");
  const deleted = syncFaq(restored, draft.markdown);
  expect(deleted.faq).toEqual([]);
  expect(deleted.faqHeading).toBeNull();
  const other = syncFaq(
    { ...draft, faq },
    draft.markdown + "\n\n**Another subsection**\n\nBody.",
  );
  expect(other.faq).toEqual([]);
});
const selected = (choice: string) => ({
  type: "choice" as const,
  choice,
  confidence: 0.97,
  probabilities: { [choice]: 0.97, other: 0.03 },
});
test("verifies an uncited policy against its source and targets unsupported wording without deleting advice", () => {
  const policy = "The library requires a card to borrow equipment.";
  const unsupported = "The library requires a deposit to borrow equipment.";
  const advice = "If the branch requires a card, bring it along.";
  const markdown = [
    "# Borrowing",
    "## Before you visit",
    policy,
    advice,
    "## Loans",
    unsupported,
  ].join("\n\n");
  const article = { ...draft, markdown };
  const sheet = {
    ...evidence,
    facts: [
      {
        ...evidence.facts[0]!,
        url: "https://library.example/loans",
        claim: policy,
        quote: policy,
      },
    ],
  };
  const [covered, conditional, disputed] = reviewableClaims(
    markdown,
    "en",
  ).units;
  const passages = claimEvidence(covered!, sheet, "en");
  expect(passages[0]?.quote).toBe(policy);
  const task = modelTask.parse(claimQuestions(passages, covered!));
  expect(task.state).toMatchObject({
    claim: policy,
    section: "Before you visit",
  });
  const supported = resolveClaim(covered!, passages, [
    { support: selected("p0") },
  ]);
  expect(supported.claim).toMatchObject({
    verdict: "supported",
    factIds: ["f1"],
    quote: policy,
  });
  expect(
    citationEdit(covered!, supported.claim.verdict, supported.best, true, null),
  ).toBe(policy);
  const reasoning = resolveClaim(conditional!, passages, [
    {
      support: selected("none"),
      reasoning: { type: "noul", noul: 0.92 },
    },
  ]);
  expect(reasoning.claim.verdict).toBe("reasoning");
  const rejected = resolveClaim(disputed!, passages, [
    { support: selected("none") },
  ]);
  expect(rejected.issues[0]).toMatchObject({
    code: "unsupported_claim",
    severity: "block",
    passage: unsupported,
  });
  const weak = resolveClaim(disputed!, passages, [
    { support: { ...selected("p0"), confidence: 0.35 } },
  ]);
  expect(weak.issues[0]?.severity).toBe("block");
  expect(weak.claim.factIds).toEqual([]);
  expect(weak.claim.quote).toBeUndefined();
  const issues = [...reasoning.issues, ...rejected.issues];
  const editing = { ...ctx, draft: article };
  const targets = repairTargets(editing, issues);
  expect(targets.map((t) => t.heading)).toEqual(["Loans"]);
  const corrected = applyRepair(
    editing,
    targets,
    "@@section_2\nCheck the loan terms first.",
  );
  expect(corrected.draft.markdown).toBe(
    markdown.replace(unsupported, "Check the loan terms first."),
  );
  expect(
    reviewableClaims(corrected.draft.markdown, "en").units.map((u) => u.raw),
  ).toEqual([policy, advice, "Check the loan terms first."]);
});

test("conflict evidence resolves to the precise passage and source in a second question page", () => {
  const unit = reviewableClaims(
    "Each group is promised 290 GB ([docs.org](https://docs.org/capacity)).",
    "en",
  ).units[0]!;
  const facts = Array.from({ length: 32 }, (_, index) => ({
    id: "f" + (index + 1),
    url: "https://docs.org/capacity",
    quote:
      index === 31
        ? "The maximum capacity per group is 120 GB."
        : "Section " + index + " concerns membership.",
    own: false,
  }));
  const task = modelTask.parse(claimQuestions(facts.slice(0, 31), unit));
  if (task.kind !== "judge") throw new Error("Claim task must be a judgment");
  expect(task.questions.support?.type).toBe("choice");
  expect(task.questions.conflict?.type).toBe("choice");
  const result = resolveClaim(unit, facts, [
    {
      support: selected("none"),
      conflict: selected("none"),
      contradiction: { type: "noul", noul: 0.02 },
    },
    {
      support: selected("none"),
      conflict: selected("p0"),
      contradiction: { type: "noul", noul: 0.96 },
    },
  ]);
  expect(result.claim).toMatchObject({
    verdict: "contradicted",
    confidence: 0.96,
    factIds: ["f32"],
    quote: facts[31]!.quote,
  });
  expect(result.claim.reason).toContain(facts[31]!.quote);
  expect(result.issues[0]).toMatchObject({
    code: "contradiction",
    severity: "block",
    passage: unit.raw,
    factIds: ["f32"],
  });
});
test("the conflicting owner quote controls over a competing supporting offer", () => {
  const unit = reviewableClaims(
    "The $39 plan includes 220 GB ([storage.org](https://storage.org/pricing)).",
    "en",
  ).units[0]!;
  const competitor = {
    id: "f3",
    url: "https://storage.net/pricing",
    quote: "220 GB for $39.",
    own: false,
  };
  const owner = {
    id: "S1",
    url: "https://storage.org/pricing",
    quote: "$39 per month includes 120 GB.",
    own: true,
  };
  const proof = [competitor, owner];
  const conflicting = resolveClaim(unit, proof, [
    {
      support: selected("p0"),
      conflict: selected("p1"),
      offer: { type: "noul", noul: 0.94 },
    },
  ]);
  expect(conflicting.claim.factIds).toEqual(["S1"]);
  expect(conflicting.claim.quote).toBe(owner.quote);
  expect(conflicting.claim.reason).toContain(owner.quote);
  expect(conflicting.claim.reason).not.toContain(competitor.quote);
  expect(conflicting.issues[0]).toMatchObject({
    code: "own_offer",
    factIds: ["S1"],
  });
  const unavailable = resolveClaim(unit, proof, [
    {
      support: selected("none"),
      conflict: selected("p0"),
      offer: { type: "noul", noul: 0.94 },
    },
  ]);
  expect(unavailable.claim.factIds).toEqual([]);
  expect(unavailable.claim.quote).toBeUndefined();
  expect(unavailable.claim.reason).not.toContain(competitor.quote);
});
test("a repaired compound sentence can cite two separate claims without changing the introduction", () => {
  const item = { ...issue, code: "unsupported_claim" };
  const targets = repairTargets(ctx, [item]);
  const replacement =
    "Groups receive 120 GB ([docs.org](https://docs.org/capacity)). A single plan costs $39 ([storage.org](https://storage.org/pricing)).";
  const { draft: edited } = applyRepair(
    ctx,
    targets,
    "@@section_1\n" + replacement,
  );
  expect(edited.markdown).toEqual(
    draft.markdown.replace(claim, () => replacement),
  );
  const reviewed = reviewableClaims(edited.markdown, "en");
  expect(
    reviewed.units
      .filter((unit) => unit.links.length)
      .map((unit) => unit.links),
  ).toEqual([["https://docs.org/capacity"], ["https://storage.org/pricing"]]);
});

test("only owner statements and matching monetary offers need a plan check", () => {
  for (const [text, check] of [
    ["The [directory](https://docs.org/capacity) lists 120 files.", false],
    ["Third party storage costs $79.", false],
    ["The copied offer mentions a 39% discount.", false],
    ["Shared disk costs 39 USD.", true],
    ["The [team plan](https://storage.org/pricing) includes 120 GB.", true],
  ] as const) {
    const unit = reviewableClaims(text, "en").units[0]!;
    const passages = claimEvidence(unit, evidence, "en");
    expect(Boolean(claimQuestions(passages, unit).questions.offer)).toBe(check);
    const result = resolveClaim(unit, passages, [
      {
        support: selected("p0"),
        offer: { type: "noul", noul: 0.98 },
      },
    ]);
    expect(result.issues.some((i) => i.code === "own_offer")).toBe(check);
  }
  const unit = reviewableClaims(
    "The [team plan](https://storage.org/pricing) costs $39.",
    "en",
  ).units[0]!;
  const pages = [{ ...site.pages[0]!, says: [], title: "$39 plan" }];
  expect(
    claimQuestions(
      claimEvidence(unit, { ...evidence, site: { ...site, pages } }, "en"),
      unit,
    ).questions.offer,
  ).toBeUndefined();
});

test("independent quotes from one cited page retain both fact IDs and require both live passages", () => {
  const unit = reviewableClaims(
    "The directory lists “shared drives” and “individual backups” ([docs.org](https://docs.org/capacity)).",
    "en",
  ).units[0]!;
  const facts = [
    "Choose shared drives here.",
    "Store individual backups here.",
  ].map((quote, i) => ({ ...evidence.facts[0]!, id: "f" + (i + 1), quote }));
  const rows = claimEvidence(unit, { ...evidence, facts }, "en");
  const task = claimQuestions(rows, unit);
  expect(modelTask.parse(task)).toEqual(task);
  const result = resolveClaim(unit, rows, [{ support: selected("p0") }]);
  expect(result.claim.factIds).toEqual(["f1", "f2"]);
  expect(result.claim.verdict).toBe("supported");
  expect(result.claim.quote).toContain("shared drives");
  expect(result.claim.quote).toContain("individual backups");
  const rejected = resolveClaim(unit, rows, [
    { support: selected("none"), contradiction: { type: "noul", noul: 0.97 } },
  ]);
  expect(rejected.issues[0]?.severity).toBe("block");
  const other = { ...facts[1]!, url: "https://different.org/" };
  const separate = claimEvidence(
    unit,
    { ...evidence, facts: [facts[0]!, other] },
    "en",
  );
  expect(
    resolveClaim(unit, separate, [{ support: selected("p0") }]).claim.factIds,
  ).toHaveLength(1);
});

test("a matching figure guides repairs without validating an unsupported combination", () => {
  const unit = reviewableClaims(
    "Every group receives 120 GB with unlimited imports ([docs.org](https://docs.org/capacity)).",
    "en",
  ).units[0]!;
  const result = resolveClaim(unit, claimEvidence(unit, evidence, "en"), [
    { support: selected("none") },
  ]);
  expect(result.claim.factIds).toEqual([]);
  expect(result.issues[0]).toMatchObject({
    code: "unsupported_claim",
    severity: "block",
    message: expect.stringContaining("f1"),
  });
  const other = { ...unit, links: ["https://other.org/imports"] };
  const unrelated = resolveClaim(other, claimEvidence(other, evidence, "en"), [
    { support: selected("none") },
  ]);
  expect(unrelated.issues[0]?.message).not.toContain("f1");
});

test("a confident judgment cannot combine figures across passages from the same source", () => {
  const unit = reviewableClaims(
    "A group gets 120 GB and 15 imports ([docs.org](https://docs.org/capacity)).",
    "en",
  ).units[0]!;
  const item = evidence.facts[0]!;
  const facts = [
    item,
    { ...item, id: "f2", quote: "Each group receives 15 imports." },
    { ...item, id: "f3", quote: "The group includes 120 GB and 15 imports." },
  ];
  const passages = claimEvidence(unit, { ...evidence, facts }, "en");
  const judge = (id: string) =>
    resolveClaim(unit, passages, [
      { support: selected("p" + passages.findIndex((p) => p.id === id)) },
    ]);
  for (const id of ["f1", "f2"]) {
    expect(judge(id).issues[0]).toMatchObject({
      code: "unsupported_claim",
      severity: "block",
    });
  }
  expect(judge("f3").claim).toMatchObject({
    verdict: "supported",
    factIds: ["f3"],
  });
});

test("weak attribution warns only when the cited passage actually states the figure", () => {
  const weak = [{ support: { ...selected("p0"), confidence: 0.35 } }];
  for (const [amount, level] of [
    [120, "warning"],
    [255, "block"],
  ] as const) {
    const unit = reviewableClaims(
      "The group gets " +
        amount +
        " GB ([docs.org](https://docs.org/capacity)).",
      "en",
    ).units[0]!;
    const passages = claimEvidence(unit, evidence, "en").filter((p) => !p.own);
    expect(resolveClaim(unit, passages, weak).issues[0]?.severity).toBe(level);
  }
});

test("numbered claims lose only an unsupported item and its continuation, while figures stay blocked", () => {
  const link = "[docs.org](https://docs.org/2025/spec)";
  const first = "1. Choose the size.";
  const rejected = "2. The supplier guarantees unlimited storage. " + link;
  const next = "3. This plan includes 500 GB. " + link;
  const body = [
    first,
    rejected,
    "   This applies to every order.",
    next,
    "",
    "Keep the receipt.",
  ];
  const result = removeUnresolved(
    { ...draft, markdown: body.join("\n") },
    [rejected, next].map((passage) => ({
      ...issue,
      code: "unsupported_claim",
      passage,
    })),
    "en",
  );
  expect(result.draft.markdown).toBe(
    [first, next, "", "Keep the receipt."].join("\n"),
  );
  expect(result.fixes).toHaveLength(1);
});

test("fallback removes only unique unsupported figures in prose after a complete negative review", () => {
  const first = "The starter package costs €42 and includes 15 units.";
  const second = "It supports 48 kHz output.";
  const keep = "Compare the published terms.";
  const issues = [first, second].map((passage): EditorialIssue => ({
    ...issue,
    passage,
    code: "unsupported_claim",
    confidence: 0,
    factIds: [],
  }));
  const prose = [keep, first, second].join(" ");
  const result = removeUnresolved({ ...draft, markdown: prose }, issues, "en");
  expect(result.draft.markdown.trim()).toBe(keep);
  expect(result.fixes).toHaveLength(2);
  for (const markdown of [
    first + " " + first,
    "## " + first,
    "> " + first,
    "~~~\n" + first + "\n~~~",
  ]) {
    expect(
      removeUnresolved({ ...draft, markdown }, issues, "en").draft.markdown,
    ).toBe(markdown);
  }
  for (const change of [
    { factIds: ["f2"] },
    { confidence: 0.45 },
    { factIds: undefined },
    { code: "contradiction" },
  ]) {
    const guarded = { ...issues[0]!, ...change };
    expect(
      removeUnresolved({ ...draft, markdown: prose }, [guarded], "en").draft
        .markdown,
    ).toBe(prose);
  }
});

test("exhausted repairs remove a specific unverified cited statement without relabelling it as advice", () => {
  const rejected =
    "Shared storage guarantees unlimited retention ([docs.org](https://docs.org/capacity)).";
  const unsupported =
    "Each team gets 300 GB ([docs.org](https://docs.org/capacity)).";
  const original = "Review your terms. " + rejected + " " + unsupported;
  const issues = [rejected, unsupported].map((passage) => ({
    ...issue,
    passage,
    code: "unsupported_claim",
  }));
  const result = removeUnresolved(
    { ...draft, markdown: original },
    issues,
    "en",
  );
  expect(result.draft.markdown).toBe("Review your terms. " + unsupported);
  expect(result.fixes).toHaveLength(1);
  expect(
    removeUnresolved(
      { ...draft, markdown: original },
      [{ ...issues[0]!, code: "contradiction" }],
      "en",
    ).draft.markdown,
  ).toBe(original);
});

test("descriptive citations retain sentence text and attribute the verified source while internal navigation remains intact", () => {
  const raw = "The [group account](https://docs.org/profiles) includes 120 GB.";
  const unit = reviewableClaims(raw, "en").units[0]!;
  const best = claimEvidence(unit, evidence, "en").find((p) => p.id === "f1")!;
  const sources = new Set(unit.links);
  expect(citationEdit(unit, "supported", best, true, null, sources)).toBe(
    "The group account ([docs.org](https://docs.org/capacity)) includes 120 GB.",
  );
  expect(citationEdit(unit, "supported", best, true, null, new Set())).toBe(
    raw,
  );
  expect(citationEdit(unit, "reasoning", undefined, true, null, sources)).toBe(
    "The group account includes 120 GB.",
  );
  const marked = reviewableClaims(
    claim.replace("[wrong.org]", "[profile settings]"),
    "en",
  ).units[0]!;
  expect(
    citationEdit(marked, "supported", best, true, null, new Set(marked.links)),
  ).toBe("Each group receives 120 GB ([docs.org](https://docs.org/capacity)).");
});

test("single-source table rows carry all column conditions into the judge, even without outer pipes", () => {
  const row =
    "[Team](https://docs.org/capacity) | 120 GB | Use for a group below the limit";
  const markdown = [
    "## Plans",
    "Product | Capacity | Decision",
    "--- | --- | ---",
    row,
    "",
    "Product | Monthly transfer | Decision",
    "--- | --- | ---",
    row,
  ].join("\n");
  const claims = reviewableClaims(markdown, "en").units;
  expect(claims).toHaveLength(2);
  for (const [i, unit] of claims.entries()) {
    expect(unit.raw).toBe(row);
    expect(unit.text).toContain(i ? "Monthly transfer" : "Capacity");
    const passages = claimEvidence(unit, evidence, "en");
    const task = claimQuestions(passages, unit);
    expect(modelTask.parse(task)).toEqual(task);
    expect(task.state).toMatchObject({
      columns: ["Product", i ? "Monthly transfer" : "Capacity", "Decision"],
    });
    expect(passages[0]?.id).toBe("f1");
  }
});

test("a cited number cannot save a rejected comparison, and fallback preserves other rows and ambiguous cells", () => {
  const source = "[Team](https://docs.org/capacity)";
  const bad = "| " + source + " | 120 GB | Unlimited imports when shared |";
  const other = "| " + source + " | 120 GB | Check the group limit |";
  const heading = "| Product | Capacity | Decision |\n| --- | --- | --- |\n";
  const markdown = heading + bad + "\n" + other;
  const unit = reviewableClaims(markdown, "en").units[0]!;
  const rejected = resolveClaim(unit, claimEvidence(unit, evidence, "en"), [
    { support: selected("none") },
  ]);
  expect(rejected.issues[0]).toMatchObject({
    code: "unsupported_claim",
    severity: "block",
    passage: bad,
  });
  const fallback = (text: string) =>
    removeUnresolved({ ...draft, markdown: text }, rejected.issues, "en");
  expect(fallback(markdown).draft.markdown).toBe(heading + other);
  expect(fallback(heading + bad).draft.markdown).toBe("");
  expect(fallback(markdown + "\n" + bad).draft.markdown).toBe(
    markdown + "\n" + bad,
  );
  const fixed = resolveClaim(unit, claimEvidence(unit, evidence, "en"), [
    { support: selected("none"), contradiction: { type: "noul", noul: 1 } },
  ]);
  expect(fixed.issues[0]?.code).toBe("contradiction");
  expect(
    removeUnresolved({ ...draft, markdown }, fixed.issues, "en").draft.markdown,
  ).toBe(markdown);
});

test("conditional advice cannot excuse a cited feature with no supporting passage in a table", () => {
  const row =
    "| [Team](https://docs.org/capacity) | Unlimited imports | Use if you need frequent updates |";
  const markdown = "| Plan | Features | Advice |\n| --- | --- | --- |\n" + row;
  const unit = reviewableClaims(markdown, "en").units[0]!;
  const result = resolveClaim(unit, claimEvidence(unit, evidence, "en"), [
    { support: selected("none"), reasoning: { type: "noul", noul: 0.98 } },
  ]);
  expect(result.issues[0]).toMatchObject({
    code: "unsupported_claim",
    severity: "block",
    passage: row,
  });
});

test("exhausted recovery removes uniquely located unsupported prose without cutting headings, numbered steps or ambiguous statements", () => {
  const keep = "Check the current documentation.";
  const unsupported = "Every workspace has unlimited seats.";
  const contradicted = "All plans support account sharing.";
  const repeated = "An administrator approves each request.";
  const list = "1. Set up the account.";
  const original = [
    keep,
    unsupported,
    contradicted,
    repeated,
    repeated,
    list,
  ].join("\n");
  const blocked = [unsupported, contradicted, repeated, list].map(
    (passage, i) => ({
      ...issue,
      code: i === 1 ? "contradiction" : "unsupported_claim",
      passage,
    }),
  );
  const result = removeUnresolved(
    { ...draft, markdown: original },
    blocked,
    "en",
  );
  expect(result.draft.markdown).toBe(
    [keep, repeated, repeated, list].join("\n"),
  );
  expect(result.fixes).toHaveLength(2);
});

test("A review cannot clear a section that lost evidence without a positive replacement judgment", () => {
  const article = { ...ctx, missingSections: ["Calculate"] };
  const review = rubricTask(article);
  expect(modelTask.safeParse(review).success).toBeTrue();
  const questions = { current_support: review.questions.current_support! };
  expect(() => rubricResult(article, questions, {})).toThrow();
  const check = (noul: number) =>
    rubricResult(article, questions, {
      current_support: { type: "noul", noul },
    }).issues.filter((i) => i.code === "current_support");
  expect(check(0.5)[0]).toMatchObject({
    severity: "block",
    passage: "Calculate",
  });
  expect(check(1)).toBeEmpty();
});
