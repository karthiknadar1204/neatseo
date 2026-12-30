import { z } from "zod/mini";
import type { JudgmentAnswers } from "./model-judgments";
import type { ArticleDetail } from "./articles";
import type { CrawlPage } from "./crawl";
import { safeUrl } from "./receipt-values";
import {
  articleBlocks,
  articleTypes,
  setupMarkets,
  websiteIdentity,
} from "./setup";
import { item } from "./text";
import { resourceId } from "./workspaces";

export const pageFormats = [
  "guide",
  "comparison",
  "audience",
  "landing",
] as const;
export type PageFormat = (typeof pageFormats)[number];
export function selectedFormat(result: JudgmentAnswers[string] | undefined) {
  return result?.type === "choice"
    ? pageFormats.find((value) => value === result.choice)
    : undefined;
}

export function availableArchetypes(
  format: PageFormat | undefined,
  disabled: readonly string[] | undefined,
) {
  return articleTypes.filter((type) => {
    if (disabled?.includes(type)) return false;
    if (format === "comparison" || format === "audience")
      return type === format;
    if (format === "landing")
      return type === "reference" || type === "tutorial";
    return type !== "audience" && (!format || type !== "comparison");
  });
}
export function formatDisabled(
  format: PageFormat | "auto",
  disabled: readonly string[] | undefined,
) {
  return (
    format !== "auto" &&
    (!!disabled?.includes(format) ||
      !availableArchetypes(format, disabled).length)
  );
}

export const templateLanguages = [
  ...new Set(setupMarkets.flatMap((market) => market.languages)),
];

export function templateLanguage(language: string) {
  const code = language.split(/[-_]/)[0]?.toLowerCase();
  return code && templateLanguages.includes(code) ? code : undefined;
}
export const templateBlocks = [...articleBlocks, "cta"] as const;
export type TemplateBlock = (typeof templateBlocks)[number];

export const templateLimits = {
  topic: 300,
  purpose: 1000,
  voice: 2000,
  reader: 1000,
  sample: 2000,
  cta: 500,
  evidence: 2000,
  examples: 10,
  requiredLinks: 10,
  forbiddenPhrases: 80,
  phrase: 160,
  heading: 300,
  minSections: 3,
  maxSections: 9,
} as const;

const line = (max: number) => item(max).check(z.regex(/^[^\r\n]+$/));
const distinct = (values: string[]) =>
  new Set(values.map((value) => value.toLowerCase().replace(/\s+/gu, " ")))
    .size === values.length;
const headings = z
  .array(line(templateLimits.heading))
  .check(
    z.minLength(templateLimits.minSections),
    z.maxLength(templateLimits.maxSections),
    z.refine(distinct),
  );
const blocks = z
  .array(z.enum(templateBlocks))
  .check(z.maxLength(templateBlocks.length));
const urls = (max: number) =>
  z.array(item(2048).check(z.refine(safeUrl))).check(
    z.maxLength(max),
    z.refine((values) => new Set(values).size === values.length),
  );
const version = z.int().check(z.nonnegative());

export const pageTemplate = z
  .strictObject({
    format: z.enum(pageFormats),
    language: item(3).check(
      z.toLowerCase(),
      z.refine((code) => templateLanguages.includes(code)),
    ),
    purpose: item(templateLimits.purpose),
    depth: z.optional(item(templateLimits.purpose)),
    archetype: z.optional(z.enum(articleTypes)),
    reader: item(templateLimits.reader),
    voice: item(templateLimits.voice),
    sample: item(templateLimits.sample),
    sections: headings,
    requiredBlocks: blocks,
    optionalBlocks: blocks,
    prohibitedBlocks: blocks,
    forbiddenPhrases: z
      .array(line(templateLimits.phrase))
      .check(z.maxLength(templateLimits.forbiddenPhrases), z.refine(distinct)),
    requiredLinks: urls(templateLimits.requiredLinks),
    examples: urls(templateLimits.examples),
    evidence: item(templateLimits.evidence),
    cta: line(templateLimits.cta),
    version,
    approvedAt: z.nullable(z.iso.datetime()),
    locked: z.boolean(),
  })
  .check(
    z.refine((t) => {
      if (
        t.archetype &&
        !availableArchetypes(t.format, []).includes(t.archetype)
      )
        return false;
      const all = [
        ...t.requiredBlocks,
        ...t.optionalBlocks,
        ...t.prohibitedBlocks,
      ];
      return all.length === templateBlocks.length && distinct(all);
    }),
  );

export type PageTemplate = z.infer<typeof pageTemplate>;
export type PinnedTemplate = PageTemplate & {
  conflicts: string[];
  name?: string;
  choice?: "explicit" | "default";
};
export type TemplateLibrary = {
  entries: { name: string; versions: PageTemplate[] }[];
  defaults: Record<string, { name: string; version: number }>;
};

const templateName = item(80).check(
  z.regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u),
  z.refine((value) => ![...pageFormats, "auto"].includes(value.toLowerCase())),
);
export const namedTemplateCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("save"),
    name: templateName,
    template: pageTemplate,
  }),
  z.strictObject({
    action: z.literal("approve"),
    name: templateName,
    language: pageTemplate.shape.language,
    version,
  }),
  z.strictObject({
    action: z.literal("default"),
    name: z.nullable(templateName),
    language: pageTemplate.shape.language,
    version,
    previous: z.nullable(z.strictObject({ name: templateName, version })),
  }),
]);
export type NamedTemplateCommand = z.infer<typeof namedTemplateCommand>;

export const articleStop = z.enum(["outline","draft","review","preview","pr","live"]);
export const writingDirection = z.strictObject({
  brief: z.optional(z.strictObject({id:resourceId, version:z.iso.datetime()})),
  stopAfter:z.optional(articleStop),
  automatic: z.optional(z.boolean()),
  formatVersion: z.optional(version),
  name: z.optional(templateName),
  version: z.optional(version),
  language: z.optional(pageTemplate.shape.language),
  audience: z.optional(line(500)),
  mode: z.optional(z.enum(["immediate", "batch", "agent"])),
  outlineOnly: z.optional(z.boolean()),
  draftOnly: z.optional(z.boolean()),
});
export type WritingDirection = z.infer<typeof writingDirection>;
export type PageTemplateEntry = {
  template: PageTemplate;
  articles: number;
  conflicts: string[];
};
export type PageTemplates = {
  templates: PageTemplateEntry[];
  variants: PageTemplateEntry[];
  library?: TemplateLibrary;
  language: string;
  disabledBlocks: string[];
  disabledTypes?: string[];
  canEdit: boolean;
  examples: {
    url: string;
    title: string;
    language: string;
    reason: string;
    excerpt?: string;
  }[];
};

export const pageTemplateCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("approve"),
    template: pageTemplate.check(
      z.refine((template) => !templateLanguageIssue(template)),
    ),
  }),
  z.strictObject({
    action: z.literal("lock"),
    articleId: resourceId,
    revision: z.int().check(z.positive()),
    version,
  }),
]);
export type PageTemplateCommand = z.infer<typeof pageTemplateCommand>;

export const pageTemplatePreview = z.strictObject({
  topic: item(templateLimits.topic),
  audience: z.optional(line(500)),
  intent: z.optional(line(500)),
  target: z.optional(item(2048).check(z.refine(safeUrl))),
  language: pageTemplate.shape.language,
  request: resourceId,
});
export type PageTemplatePreview = z.infer<typeof pageTemplatePreview>;

const segments = new Intl.Segmenter("und", { granularity: "word" });

export function guidelineTokens(text: string) {
  return [...segments.segment(text.normalize("NFKC").toLowerCase())]
    .filter((word) => word.isWordLike)
    .map((word) => word.segment)
    .join(" ");
}

export function templateConflicts(
  template: PageTemplate,
  disabledBlocks: string[],
) {
  const conflicts = template.requiredBlocks
    .filter((block) => disabledBlocks.includes(block))
    .map((block) => `Site settings disable the required ${block} block.`);
  if (!template.forbiddenPhrases.length) return conflicts;
  const required = [...template.sections];
  if (template.requiredBlocks.includes("cta")) required.push(template.cta);
  const lines = required.map((text) => " " + guidelineTokens(text) + " ");
  for (const phrase of template.forbiddenPhrases) {
    const terms = guidelineTokens(phrase);
    if (terms && lines.some((line) => line.includes(" " + terms + " ")))
      conflicts.push(
        `Required text contains the forbidden phrase “${phrase}”.`,
      );
  }
  return conflicts;
}

export function templateExample(
  page: CrawlPage,
  site: string,
  language: string,
) {
  if (
    !page.exact ||
    !safeUrl(page.url) ||
    !page.text.trim() ||
    page.purpose === "home" ||
    page.language?.split(/[-_]/)[0]?.toLowerCase() !==
      language.split(/[-_]/)[0]?.toLowerCase()
  )
    return false;
  const target = websiteIdentity(page.url);
  const home = websiteIdentity(site);
  return !!target && !!home && target.startsWith(home + "/");
}

export function proseLines(markdown: string) {
  let fence = "";
  const lines = markdown.split("\n").map((line) => {
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!delimiter) return fence ? "" : line;
    if (!fence) fence = delimiter[1]!;
    else if (delimiter[1]!.startsWith(fence) && !delimiter[2]!.trim())
      fence = "";
    return "";
  });
  return { lines, unclosed: !!fence };
}

export function templateHeadings(markdown: string, faqHeading: string | null) {
  const sections = proseLines(markdown.replace(/\r\n?/g, "\n")).lines.flatMap(
    (line) => {
      const heading = line.match(/^##[ \t]+(.+)/)?.[1]?.trim();
      return heading ? [heading] : [];
    },
  );
  if (faqHeading && sections.at(-1) === faqHeading) sections.pop();
  return sections;
}

export function canLockTemplate(
  article: Pick<
    ArticleDetail,
    | "status"
    | "superseded"
    | "format"
    | "template"
    | "review"
    | "currentTemplateVersion"
    | "editorial"
    | "draft"
  >,
) {
  const { editorial, draft, template } = article;
  return (
    article.status === "completed" &&
    !article.superseded &&
    !template?.name &&
    !template?.locked &&
    (article.currentTemplateVersion === undefined ||
      article.currentTemplateVersion === (template?.version ?? 0)) &&
    !!(article.format || template) &&
    article.review === "approved" &&
    editorial?.state === "approved" &&
    !!draft &&
    headings.safeParse(templateHeadings(draft.markdown, draft.faqHeading))
      .success
  );
}

const starters = {
  guide: {
    purpose: "Help the reader complete one task and check the result.",
    reader: "A first-time user who wants a reproducible procedure.",
    voice:
      "Address the reader directly. Use numbered actions and explain how to recognize a mistake.",
    sections: ["What you need", "Steps to follow", "Check the result"],
    sample:
      "Before you move the whole folder, copy one file. Open the copy on a second device and compare it with the original. If both files match, you can repeat the same steps for the rest.",
    requiredBlocks: ["cta"],
    prohibitedBlocks: [],
    evidence:
      "Verify the prerequisites and steps against primary documentation. Include an observable result.",
    cta: "Try the steps once and check the result before repeating them.",
  },
  comparison: {
    purpose: "Help the reader choose between alternatives on comparable terms.",
    reader: "A buyer deciding which option meets a specific need.",
    voice:
      "Use parallel descriptions. Explain trade-offs and disclose relevant relationships before recommending an option.",
    sections: [
      "What matters for this decision",
      "How the options compare",
      "When to choose each option",
    ],
    sample:
      "Compare the cost for the same team size and billing period. A lower monthly fee can still cost more if a feature you need is sold separately. Check which features each plan includes before adding up the totals.",
    requiredBlocks: ["comparison_table", "cta"],
    prohibitedBlocks: [],
    evidence:
      "Cite a primary source for each option and compare the same dates, plans, units and markets. Identify gaps in the evidence.",
    cta: "Compare both options against your most important requirement.",
  },
  audience: {
    purpose:
      "Show how a specific audience can complete a task under its own constraints.",
    reader: "A practitioner looking for proof that a method fits their work.",
    voice:
      "Name the role and task. Use the reader’s own terminology and concrete examples from the work.",
    sections: [
      "The task and its constraints",
      "A practical workflow",
      "Evidence from similar work",
    ],
    sample:
      "If you manage a rotating support team, start each shift with the requests that still need a reply. Record who owns each request and when the customer expects an update. The next shift can then pick up the work without repeating the investigation.",
    requiredBlocks: ["cta"],
    prohibitedBlocks: ["comparison_table"],
    evidence:
      "Use an approved example from the audience’s work. Explain which results depend on the setting.",
    cta: "Try the workflow on one task you handle regularly.",
  },
  landing: {
    purpose:
      "Explain one offer, show evidence of its value and give a clear next action.",
    reader:
      "A prospective customer checking whether the offer fits their needs.",
    voice:
      "Use short, direct sentences. State what the customer receives and what happens after the next action.",
    sections: ["What you get", "How it works", "Results and limitations"],
    sample:
      "Planning a workshop for a small team? Check the agenda against the skills your team needs. Before you reserve a place, review the schedule and the materials each participant will need.",
    requiredBlocks: ["cta"],
    prohibitedBlocks: ["tldr", "comparison_table"],
    evidence:
      "Confirm the offer, terms, availability and destination with approved product information. Support outcome claims with verifiable evidence.",
    cta: "Review the details and choose your next step.",
  },
} satisfies Record<
  PageFormat,
  Pick<
    PageTemplate,
    | "purpose"
    | "reader"
    | "voice"
    | "sections"
    | "sample"
    | "requiredBlocks"
    | "prohibitedBlocks"
    | "evidence"
    | "cta"
  >
>;

export function templateCopy(template: PageTemplate) {
  const { language, sections, sample, cta } = template;
  if (language === "en") return { sections, sample, cta };
  const defaults = starters[template.format];
  return {
    sections: sections.filter(
      (heading) => !defaults.sections.includes(heading.trim()),
    ),
    sample: pageFormats.some(
      (format) => starters[format].sample === sample.trim(),
    )
      ? undefined
      : sample,
    cta: cta.trim() === defaults.cta ? undefined : cta,
  };
}

export function templateLanguageIssue(template: PageTemplate) {
  const { sections, cta } = templateCopy(template);
  if (sections.length !== template.sections.length)
    return "Replace the English starter headings in Structure before approval.";
  if (template.requiredBlocks.includes("cta") && !cta)
    return "Write the required call to action in the template language before approval.";
}

export function starterTemplate(
  format: PageFormat,
  language: string,
): PageTemplate {
  const defaults = starters[format];
  const assigned = new Set<TemplateBlock>([
    ...defaults.requiredBlocks,
    ...defaults.prohibitedBlocks,
  ]);
  return pageTemplate.parse({
    ...defaults,
    format,
    language: templateLanguage(language),
    version: 0,
    approvedAt: null,
    locked: false,
    optionalBlocks: templateBlocks.filter((block) => !assigned.has(block)),
    forbiddenPhrases: [],
    examples: [],
    requiredLinks: [],
  });
}
