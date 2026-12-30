import {
  pageFormats,
  writingDirection,
  type PageFormat,
  type PinnedTemplate,
} from "./page-templates";
import type { CrawlPage } from "./crawl";
import type { InventorySnapshot } from "./inventory";
import type { ArticleListStats } from "./article-performance";
import { setupRepository, setupRepositoryOption } from "./setup-github";
import {
  publicationCommand,
  type LivePublication,
  type Publication,
} from "./publication";
import type { NativePreview } from "./native";
import {
  editorialCommand,
  type EditorialState,
  type EditorialHistory,
} from "./editorial";
import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { bounded, item } from "./text";
import type { EvidenceSheet, EvidenceUnread } from "./article-evidence";
import type { ArticlePlan, ArticleDraft } from "./article-writer";
import type { ModelTask } from "./model-judgments";

const color = z.string().check(z.regex(/^#[a-f\d]{6}$/i));
export const pictureAccount = z.strictObject({
  account: item(32).check(z.regex(/^[a-f\d]{32}$/i)),
  token: item(512).check(z.regex(/^[A-Za-z0-9._-]+$/)),
});

export const writerSettings = z.strictObject({
  coverBrief: z.optional(bounded(3000)),
  coverPalette: z.optional(
    z.strictObject({
      base: color,
      ink: color,
      accent: color,
      deep: color,
      neutral: color,
      paper: color,
    }),
  ),
  figureBrief: z.optional(bounded(4000)),
  maxFigures: z.optional(z.int().check(z.minimum(1), z.maximum(4))),
  requireSources: z.boolean(),
  internalLinks: z.boolean(),
  latinSlugs: z.boolean(),
  mode: z.enum(["immediate", "batch", "agent"]),
  delegate: z
    .array(
      z.enum(["researcher", "planner", "writer", "illustrator", "patcher"]),
    )
    .check(z.maxLength(5)),
});
export type WriterSettings = z.infer<typeof writerSettings>;
export const maxScheduledMerges = 2;
const publishingCommand = z.strictObject({
  action: z.literal("publishing"),
  repositoryId: setupRepository.shape.repositoryId,
  installationId: setupRepository.shape.installationId,
  branch: setupRepository.shape.branch,
  mode: z.enum(["manual", "request", "merge"]),
  mergeIdeaIds: z.optional(
    z.array(resourceId).check(z.minLength(1), z.maxLength(maxScheduledMerges)),
  ),
});
export type PublishingSettings = Omit<
  z.infer<typeof publishingCommand>,
  "action"
> & {
  fullName: string;
};
export const githubArticleCommand = z.union([
  publishingCommand,
  publicationCommand,
  z.strictObject({
    action: z.literal("implement"),
    previewOnly: z.optional(z.boolean()),
    id: resourceId,
    updatedAt: z.iso.datetime(),
  }),
]);
export const writingCommand = z.union([
  z.strictObject({ action: z.literal("settings"), settings: writerSettings }),
  z.strictObject({
    action: z.literal("start"),
    format: z.optional(z.enum(pageFormats)),
    ideaId: resourceId,
    direction: z.optional(writingDirection),
    target: z.nullable(item(2048)),
  }),
  z.strictObject({ action: z.enum(["resume", "cancel"]), id: resourceId }),
]);
export const articleCommand = z.union([
  z.strictObject({
    action: z.literal("approve-outline"),
    id: resourceId,
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    action: z.literal("generate-draft"),
    id: resourceId,
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    action: z.literal("settings"),
    settings: writerSettings,
    cloudflare: z.optional(z.nullable(pictureAccount)),
    notifyRepository: z.optional(z.nullable(setupRepositoryOption)),
  }),
  githubArticleCommand,
  editorialCommand,
  writingCommand,
]);
export const writerAnswer = z.strictObject({
  id: resourceId,
  text: item(150000),
});
export type ArticleCommand = z.infer<typeof articleCommand>;
export type PublicationAction = Extract<
  ArticleCommand,
  { build: string }
>["action"];
export function publicationLocked(
  status: Publication["status"] | null | undefined,
) {
  return !!status && !["closed", "rolled-back", "empty"].includes(status);
}
export type WriterAnswer = z.infer<typeof writerAnswer>;
export type WriterTask = {
  id: string;
  role: string;
  step: string;
  task: ModelTask;
  expiresAt: string;
  error: string | null;
};
export type ArticleStatus =
  | "queued"
  | "running"
  | "waiting"
  | "paused"
  | "failed"
  | "uncertain"
  | "parked"
  | "cancelled"
  | "completed";
export type ArticleSummary = {
  workflow?: import("./article-state").ArticleWorkflow;
  reviewPreview?: { words: number; svg: string | null; readyAt: string } | null;
  stats?: ArticleListStats | null;
  nativeStatus?: NativePreview["status"] | null;
  nativeReason?: string | null;
  nativeNextAt?: string | null;
  publicationReason?: string | null;
  publicationNextAt?: string | null;
  autoMerge?: boolean | null;
  deployment?: LivePublication["deployment"] | null;
  liveNextAt?: string | null;
  liveReason?: string | null;
  liveStatus?: LivePublication["status"] | null;
  publicationStatus?: Publication["status"] | null;
  id: string;
  ideaId: string;
  keyword: string;
  title: string | null;
  target: string | null;
  status: ArticleStatus;
  stage: "research" | "plan" | "write" | "verify";
  superseded?: boolean;
  review?: EditorialState | null;
  revision?: number | null;
  score?: number | null;
  step: string;
  reason: string | null;
  mode: WriterSettings["mode"];
  createdAt: string;
  updatedAt: string;
  nextAt: string | null;
  facts: number;
  sources: number;
  costMicros: number;
  taskId: string | null;
};
export function activityMessage(reason: string | null | undefined) {
  if (!reason) return null;
  if (
    /\b(?:database connection|postgres(?:ql)?|ECONNRESET|ETIMEDOUT|ECONNREFUSED|SQLSTATE|failed query)\b/i.test(
      reason,
    )
  )
    return "The connection was interrupted. The last saved step is still available.";
  if (/^(?:[A-Z][A-Z_0-9]+|HTTP \d{3})$/.test(reason))
    return "This step was interrupted. Check the activity details before retrying.";
  return reason;
}

export type ArticleDetail = ArticleSummary & {
  destinationProposal?: string | null;
  format?: PageFormat;
  template?: PinnedTemplate | null;
  currentTemplateVersion?: number;
  pinnedBrief?:
    | (import("./research-brief").DirectedBrief & {
        id: string;
        version: string;
      })
    | null;
  evidencePolicy?: {
    minimum: { sources: number; facts: number };
    strict: boolean;
    sufficient: boolean | null;
  };
  outlineReview?: {
    approvedAt: string | null;
    history: ArticlePlan[];
    releasedAt?: string;
  } | null;
  draftOnly?: boolean;
  canRecover?: boolean;
  writing?: {
    skills?: { path: string; text: string }[];
    examples?: { url: string; title: string; text: string; reason?: string }[];
    siteCopy?: string;
    repositorySha?: string;
    houseRules?: string;
    voice?: string;
  } | null;
  timeZone: string;
  focus?: {
    visibility?: import("./ai-visibility").VisibilityInsight[];
    intent: string | null;
    topic: string | null;
    rationale: string | null;
    country: string;
    language: string;
  };
  reviewWeights?: {
    total: number;
    lost: number;
    checks: number;
    score: number;
  } | null;
  improvement?: import("./improvements").Improvement | null;
  live?: LivePublication | null;
  implementation?: NativePreview | null;
  publication?: (Publication & { monitoring: boolean }) | null;
  publicationActions?: PublicationAction[];
  preview?: {
    url: string;
    excerpt: string;
    author: { name: string; url?: string };
    words: number;
    minutes: number;
    published: string;
    modified: string;
    schema: Record<string, unknown>;
  } | null;
  editorial?: EditorialHistory | null;
  evidence: EvidenceSheet | null;
  plan: ArticlePlan | null;
  draft: ArticleDraft | null;
  unread: EvidenceUnread[];
  receipts: {
    startedAt?: string;
    preview?: string;
    step: string;
    provider: string;
    id: string;
    costMicros: number | null;
    status: string;
  }[];
};
export type ArticleInventory = Pick<
  InventorySnapshot,
  "at" | "source" | "truncated"
> & {
  pages: {
    url: string;
    title: string;
    kind: CrawlPage["purpose"];
    published: string | null;
    exact: boolean;
  }[];
};

export type ArticleDashboard = {
  strictMinimumFacts?: number;
  inventory?: ArticleInventory | null;
  manualPublishing?: boolean;
  review?: boolean | null;
  pictureCovers?: boolean;
  writerDispatch?: boolean;
  publishing: PublishingSettings | null;
  settings: WriterSettings;
  articles: ArticleSummary[];
  pages: { title: string; url: string }[];
  editable: boolean;
};
