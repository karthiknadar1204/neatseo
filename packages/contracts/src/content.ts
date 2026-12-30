import { z } from "zod/mini";
import { item } from "./text";
import { resourceId } from "./workspaces";
import {
  pageFormats,
  writingDirection,
  type PageFormat,
} from "./page-templates";
import { businessPriority, type BusinessPriority } from "./setup";

const weekdays = z.array(z.int().check(z.minimum(0), z.maximum(6))).check(
  z.maxLength(6),
  z.refine((days) => new Set(days).size === days.length),
);
export const contentKeyword = item(120).check(z.minLength(3));
export const contentCommand = z.union([
  z.strictObject({
    action: z.literal("priority"),
    priority: z.nullable(businessPriority),
  }),
  z.strictObject({
    action: z.literal("suggest"),
    format: z.optional(z.enum(pageFormats)),
    id: resourceId,
    keyword: contentKeyword,
  }),
  z.strictObject({
    action: z.enum([
      "approve",
      "park",
      "dismiss",
      "restore",
      "front",
      "retry",
      "release",
    ]),
    id: resourceId,
  }),
  z.strictObject({
    action: z.literal("order"),
    ids: z.array(resourceId).check(
      z.minLength(1),
      z.maxLength(500),
      z.refine((ids) => new Set(ids).size === ids.length),
    ),
  }),
  z.strictObject({ action: z.enum(["pause", "resume", "check"]) }),
  z.strictObject({
    action: z.literal("check"),
    ideaId: resourceId,
    format: z.optional(z.enum(pageFormats)),
    direction: z.optional(writingDirection),
  }),
  z.strictObject({
    action: z.literal("write-now"),
    ideaId: resourceId,
    format: z.optional(z.enum(pageFormats)),
    direction: z.strictObject({
      ...writingDirection.shape,
      draftOnly: z.literal(true),
    }),
  }),
  z.strictObject({
    action: z.literal("settings"),
    enabled: z.boolean(),
    improvements: z.optional(z.boolean()),
    refill: z.boolean(),
    articlesPerWeek: z.int().check(z.minimum(1), z.maximum(7)),
    quietDays: weekdays,
  }),
]);
export const dashboardContentCommand = z.union([
  contentCommand,
  z.strictObject({
    action: z.literal("write-now"),
    ideaId: resourceId,
    format: z.optional(z.enum(pageFormats)),
  }),
]);
export type ContentCommand = z.infer<typeof dashboardContentCommand>;
export type ContentSuggestion = {
  title: string;
  rationale: string | null;
  volume: number | null;
  difficulty: number | null;
};
export const contentStatus = z.enum([
  "checking",
  "failed",
  "approved",
  "pending",
  "scheduled",
  "parked",
  "rejected",
  "review",
  "published",
]);
export type ContentStatus = z.infer<typeof contentStatus>;
export const queueImprovement = z.strictObject({
  id: resourceId,
  fingerprint: item(128).check(z.minLength(16)),
});
export type ContentCycle = {
  warnings: string[];
  stage:
    | "paused"
    | "off"
    | "blocked"
    | "research"
    | "queue"
    | "writing"
    | "review"
    | "implementation"
    | "publication"
    | "verification"
    | "monitoring";
  reason: string;
  articleId: string | null;
  pendingReview: number;
  verified: number;
  latestVerifiedAt: string | null;
  lastResearchAt: string | null;
  activeResearch: boolean;
  costMicros: number;
  improvements: boolean;
};
export type ContentItem = {
  priorityReason?: string | null;
  format?: PageFormat;
  destination?: string | null;
  needsDecision?: boolean;
  visibilityChecks?: string[];
  selectionReason?: string | null;
  improvement?: import("./improvements").Improvement | null;
  id: string;
  title: string;
  keyword: string;
  source: "owner" | "agent" | "search" | "discovery";
  status: ContentStatus;
  reason: string | null;
  rationale: string | null;
  volume: number | null;
  difficulty: number | null;
  score: number;
  fit: number | null;
  intent: string | null;
  cluster: string | null;
  position: number | null;
  rank: number | null;
  runId: string | null;
  createdAt: string;
  expectedAt: string | null;
  startedAt: string | null;
  blocked: string | null;
};
export type IndexingSample = {
  days: number;
  reason: string;
  pages: {
    page: string;
    publishedAt: string;
    indexedAt: string | null;
    inspection: Pick<
      import("./publication").LivePublication["indexing"],
      "status" | "checkedAt"
    > | null;
  }[];
};
export type ContentDashboard = {
  disabledTypes?: string[];
  priority?: BusinessPriority | null;
  canManage: boolean;
  items: ContentItem[];
  nextId: string | null;
  counts: {
    approved: number;
    monthlySearches: number;
    measured: number;
    available: number;
    pending: number;
    target: number;
    total: number;
    backlog: number;
  };
  schedule: {
    cycle: ContentCycle;
    canWriteNow: boolean;
    asOf: string;
    startsThisWeek: string[];
    spacingDays?: number;
    startHold?: string | null;
    indexingSample?: IndexingSample | null;
    domainRating: number | null;
    replenishment: {
      state:
        | "off"
        | "paused"
        | "blocked"
        | "running"
        | "backoff"
        | "scheduled"
        | "due";
      reason: string;
      nextAt: string | null;
    };
    enabled: boolean;
    refill: boolean;
    articlesPerWeek: number;
    quietDays: number[];
    timeZone: string;
    paused: boolean;
    pauseReason: string | null;
    pausedAt: string | null;
    resumedAt: string | null;
    nextCheck: string | null;
    researchAt: string | null;
    stage: string;
    quota: number;
    usedThisWeek: number;
    usageNote?: string | null;
    reason: string | null;
    nextAt: string | null;
    open: string[];
    blockers: string[];
    busy: boolean;
  };
  activity: { at: string; text: string; ideaId: string | null }[];
};

export type OverviewSite = Pick<
  import("./setup").SetupState,
  | "verified"
  | "inspection"
  | "inventory"
  | "github"
  | "launch"
  | "active"
  | "providers"
  | "google"
> & {
  research:
    | (Pick<
        import("./research").ResearchReport,
        "status" | "reason" | "step" | "createdAt"
      > & { nextAt: string | null })
    | null;
};

export type OverviewSeo = {
  verified: boolean;
  connectedAt: string | null;
  link: Pick<
    import("./google").GoogleLink,
    "status" | "error" | "lastSyncedAt"
  > | null;
  daily: (import("./search-intelligence").SearchDay & {
    provisional?: boolean;
  })[];
  releases: {
    id: string;
    title: string;
    publishedAt: string;
    indexedAt: string | null;
  }[];
};

export const overviewPeriods = [7, 30, 91, 365, "all"] as const;
export type OverviewPeriod = (typeof overviewPeriods)[number];
export const defaultOverviewPeriod = 30 satisfies OverviewPeriod;
export type OverviewPost = {
  id: string | null;
  title: string;
  page: string;
  clicks: number;
  impressions: number;
};

export type OverviewEvent = {
  id: string;
  at: string;
  title: string;
  detail: string;
  status: "success" | "attention" | "pending" | "info";
  target:
    | "article"
    | "research"
    | "queue"
    | "website"
    | "connections"
    | "github"
    | "google"
    | "analytics";
  articleId: string | null;
  tab?: "activity" | "draft" | "review" | "preview" | "performance";
  action: string;
  retryAt: string | null;
};

export type ContentOverview = {
  activity: OverviewEvent[];
  posts: Partial<Record<OverviewPeriod, OverviewPost[]>>;
  site: OverviewSite | null;
  seo: OverviewSeo | null;
};

export type TopicEvidence = {
  country: string;
  language: string;
  researchedAt: string | null;
  opportunity: Pick<
    import("./research").ResearchCandidate,
    | "impressions"
    | "days"
    | "position"
    | "evergreen"
    | "shortlist"
    | "worth"
    | "competition"
  > | null;
  pages: number;
  related: { title: string; url: string }[];
  planAngle: string | null;
  readerNeed: string | null;
  trend:
    | (Pick<
        import("./discovery").TrendTake,
        "angle" | "demand" | "ranking" | "results"
      > & {
        whyNow: string;
        evidence: import("./discovery").DiscoveryEvidence[];
      })
    | null;
};

export function demandScore(row: {
  volume: number | null;
  difficulty: number | null;
}) {
  const kd = Math.min(100, Math.max(0, row.difficulty ?? 50));
  return Math.max(0, row.volume ?? 0) / (1 + kd / 20);
}
