import { z } from "zod/mini";
import { item } from "./text";
import { resourceId } from "./workspaces";
import type { BusinessPriority } from "./setup";
import type { PageFormat } from "./page-templates";

const policy = z.enum(["default", "v2"]);
export const researchRun = z
  .strictObject({
    id: resourceId,
    policy,
    shadow: z.boolean(),
    ignoreDead: z.boolean(),
  })
  .check(z.refine((v) => v.shadow || !v.ignoreDead));
export const researchResume = z.strictObject({
  confirmed: z.literal(true),
  finishedAt: z.iso.datetime(),
});
export const researchSchedule = z.strictObject({
  enabled: z.boolean(),
  blockedTopics: z.optional(z.array(item(120)).check(z.maxLength(50))),
  articlesPerWeek: z.int().check(z.minimum(1), z.maximum(7)),
  policy,
});
export type ResearchRequest = z.infer<typeof researchRun>;
export type ResearchSchedule = z.infer<typeof researchSchedule>;
export type ResearchCandidate = {
  format?: PageFormat;
  priority?: BusinessPriority;
  target?: string;
  reviewRequired?: boolean;
  keyword: string;
  source: "search" | "discovery";
  status:
    "approved" | "pending" | "rejected" | "deferred" | "skipped" | "unresolved";
  reason: string;
  volume: number | null;
  difficulty: number | null;
  impressions: number | null;
  days: number | null;
  position: number | null;
  fit: number | null;
  evergreen: number | null;
  competitor: number | null;
  intent: string | null;
  cluster: string | null;
  shortlist: number | null;
  worth: number | null;
  rank: number | null;
  competition: {
    results: { title: string | null; url: string | null }[];
    aiOverview: boolean;
    forums: number;
    outdated: number;
  } | null;
};
export function difficultyCoverage(
  candidates: Pick<
    ResearchCandidate,
    "keyword" | "source" | "volume" | "difficulty"
  >[],
) {
  const measured = new Set<string>();
  const scored = new Set<string>();
  for (const row of candidates) {
    if (row.source !== "discovery" || row.volume === null) continue;
    const keyword = row.keyword.trim().toLowerCase().replace(/\s+/gu, " ");
    measured.add(keyword);
    if (row.difficulty !== null) scored.add(keyword);
  }
  return { measured: measured.size, scored: scored.size };
}

export type ResearchReceipt = {
  preview?: string;
  startedAt?: string;
  key: string;
  id: string;
  status: string;
  cached: boolean;
  costMicros: number | null;
  provider: string;
};
export type ResearchReport = ResearchRequest & {
  site?: string;
  canResume?: boolean;
  visibility?: import("./ai-visibility").VisibilityInsight[];
  status: "queued" | "running" | "completed" | "failed" | "skipped";
  step: string | null;
  scheduled: boolean;
  createdAt: string;
  finishedAt: string | null;
  reason: string | null;
  country: string;
  language: string;
  searchDays: number;
  searchRoom: number;
  discovery?: {
    proposed: number;
    measured: number;
    seeds: number;
    wider: number;
    difficultyAsked: number;
    difficultyRecovered: number;
    judged: number;
    thin: boolean;
    stopped: string | null;
  };
  measured: number;
  passed: number;
  shortlist: string[];
  deadSeeds: string[];
  receipts: ResearchReceipt[];
  candidates: ResearchCandidate[];
};
export type ResearchDashboard = {
  canManage: boolean;
  readiness: {
    blockers: string[];
    comparisonBlockers: string[];
    country: string;
    language: string;
    pages: number;
    tracked: number;
    rejected: number;
    measured: number;
    approved: number;
    target: number;
    inventory: number;
    backlog: number;
    searchDays: number;
    backoffUntil: string | null;
  };
  schedule: ResearchSchedule & { nextAt: string | null };
  runs: (ResearchReport & {
    queue: { approved: number; pending: number } | null;
  })[];
};
