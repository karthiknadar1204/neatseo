import { z } from "zod/mini";
import { resourceId } from "./workspaces";

const text = z.nullable(z.string());
const when = z.iso.datetime();
const optionalTime = z.nullable(when);
const count = z.int().check(z.nonnegative());
const measure = z.nullable(z.number());
const traffic = { clicks: count, impressions: count };
const activity = z.object({
  id: resourceId,
  type: z.string(),
  section: z.enum(["research", "trends"]),
  status: z.string(),
  detail: text,
  createdAt: when,
  finishedAt: optionalTime,
  costMicros: count,
});
const article = z.object({
  id: z.nullable(resourceId),
  title: z.string(),
  keyword: text,
  status: z.string(),
  stage: text,
  review: text,
  build: text,
  publication: text,
  live: text,
  mode: text,
  taskId: text,
  taskStep: text,
  taskExpiresAt: optionalTime,
  sitemap: text,
  indexing: text,
  reason: text,
  pr: text,
  page: text,
  publishedAt: optionalTime,
  indexedAt: optionalTime,
  updatedAt: optionalTime,
  clicks: measure,
  impressions: measure,
  costMicros: count,
});
const production = z.object({ published: count, inFlight: count });
export const contentReport = z.object({
  generatedAt: when,
  site: text,
  enabled: z.boolean(),
  refill: z.boolean(),
  quota: count,
  started: count,
  thisWeek: production,
  thisMonth: production,
  nextArticleAt: optionalTime,
  setup: z.object({
    search: z.boolean(),
    github: z.boolean(),
    inventory: text,
  }),
  pace: text,
  paused: text,
  approved: count,
  pending: count,
  next: z.array(z.string()),
  verified: count,
  lastVerifiedAt: optionalTime,
  lastResearchAt: optionalTime,
  pendingReview: count,
  costMicros: count,
  activity: z.array(activity),
  articles: z.array(article),
  truncated: z.boolean(),
  warnings: z.array(
    z.object({
      kind: z.string(),
      articleId: z.nullable(resourceId),
      title: z.string(),
      detail: z.string(),
    }),
  ),
  actions: z.array(z.string()),
  search: z.nullable(
    z.object({
      ...traffic,
      from: z.iso.date(),
      through: z.iso.date(),
      days: count,
      trend: z.nullable(z.object({ clicks: measure, impressions: measure })),
      daily: z.array(z.object({ date: z.iso.date(), ...traffic })),
      queries: z.array(
        z.object({
          query: z.string(),
          ...traffic,
          position: measure,
          positionImpressions: z.optional(count),
        }),
      ),
    }),
  ),
  rankings: z.array(
    z.object({
      aiOverview: z.optional(z.nullable(z.enum(["absent", "cited", "missed"]))),
      keyword: z.string(),
      country: z.string(),
      language: z.string(),
      checkedAt: optionalTime,
      position: measure,
      previous: measure,
      url: text,
      volume: measure,
      difficulty: measure,
      history: z.array(
        z.object({ checkedAt: when, position: measure, url: text }),
      ),
      movement: z.enum(["entered", "left", "up", "down", "steady", "unknown"]),
    }),
  ),
});
export type ContentReport = z.infer<typeof contentReport>;
