import { z } from "zod/mini";
import { articleTypes } from "./setup";
import { item, bounded } from "./text";

export type ArticleReview = {
  attempt: number;
  issues: string[];
  fixes: string[];
  scores: Record<string, number>;
  unjudged: string[];
};

export type ArticleArchetype = (typeof articleArchetypes)[number];

export type ArticlePlan = {
  avoidTerms?: string[];
  mode: "new" | "edit";
  targetUrl: string | null;
  archetype: ArticleArchetype;
  angle: string;
  reader: string;
  intent: string[];
  gain: { type: string; backedBy: string[]; where: string };
  title: string;
  slug: string;
  description: string;
  introduction: string;
  sections: {
    heading: string;
    outcome: string;
    compactItems?: number;
    format: string;
    factIds: string[];
  }[];
  faq: string[];
  targetWords: number;
  glanceTable?: string;
  layout: { summary: boolean; table: boolean; faq: boolean };
  reviews: ArticleReview[];
};

export type ArticleVisual = {
  kind: "cover" | "fallback" | "diagram" | "chart";
  heading: string | null;
  alt: string;
  caption: string;
  svg: string;
  factIds: string[];
  hue: string;
};

export type ArticleDraft = {
  markdown: string;
  faq: { question: string; answer: string }[];
  faqHeading: string | null;
  citations: {
    insertedAnchor?: string;
    section: string;
    url: string;
    title: string;
    factIds: string[];
    internal: boolean;
  }[];
  cover: ArticleVisual | null;
  figures: ArticleVisual[];
  warnings: string[];
};

export const articleArchetypes = articleTypes;
export const evidenceIds = z.array(item(32)).check(z.maxLength(100));
const heading = item(300).check(z.regex(/^[^\r\n]+$/));
export const articleOutline = z.object({
  avoidTerms: z.optional(z.array(item(160)).check(z.maxLength(80))),
  angle: item(1400),
  reader: item(1000),
  intent: z.array(item(600)).check(z.minLength(1), z.maxLength(40)),
  archetype: z.enum(articleArchetypes),
  gain: z.object({ type: item(80), backedBy: evidenceIds, where: heading }),
  title: heading,
  slug: z.optional(bounded(500)),
  description: item(900),
  introduction: item(2000),
  sections: z
    .array(
      z.object({
        heading,
        outcome: item(1600),
        compactItems: z.optional(z.int().check(z.positive())),
        format: item(500),
        factIds: evidenceIds,
      }),
    )
    .check(z.minLength(3), z.maxLength(9)),
  faq: z.optional(z.array(heading)),
  targetWords: z.optional(z.number()),
  glanceTable: z.optional(bounded(600)),
});
export type ArticleOutline = z.infer<typeof articleOutline>;

const pictureStart =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="576" viewBox="0 0 1024 576"><image width="1024" height="576" href="data:image/';
const pictureEnd = '"/></svg>';
export function pictureSvg(base64: string) {
  if (
    base64.length < 1336 ||
    base64.length > 950000 ||
    base64.length % 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  )
    return null;
  const type = base64.startsWith("/9j/")
    ? "jpeg"
    : base64.startsWith("iVBORw0KGgo")
      ? "png"
      : /^UklGR.{6}XRUJQ/.test(base64)
        ? "webp"
        : null;
  return type ? pictureStart + type + ";base64," + base64 + pictureEnd : null;
}

export function isPictureSvg(svg: string) {
  if (!svg.startsWith(pictureStart) || !svg.endsWith(pictureEnd)) return false;
  const payload = svg.slice(svg.indexOf(";base64,") + 8, -pictureEnd.length);
  return pictureSvg(payload) === svg;
}

export const outlineChange = z.union([
  z.strictObject({
    action: z.literal("edit-outline"),
    sections: articleOutline.shape.sections,
  }),
  z.strictObject({ action: z.literal("approve-outline") }),
  z.strictObject({
    action: z.literal("generate"),
    mode: z.optional(z.enum(["immediate", "batch", "agent"])),
  }),
]);
export type OutlineChange = z.infer<typeof outlineChange>;
