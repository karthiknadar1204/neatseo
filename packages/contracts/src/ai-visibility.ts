import { z } from "zod/mini";
import { item } from "./text";
import { questionKind } from "./library";
import type { Metrics, ReportRecord, Trend } from "./reports";
import { resourceId } from "./workspaces";
import type { SourceReport } from "./source-report";
import type { CitationDiagnosis } from "./citation-diagnosis";
import type { CitationResults, CitationRelease } from "./citation-results";

export const visibilityQuery = z.strictObject({
  days: z.optional(z.enum(["7", "30", "90"])),
  market: z.optional(item(120)),
  target: z.optional(item(120)),
  track: z.optional(z.enum(["monitoring", "experiment"])),
  kind: z.optional(questionKind),
  sources: z.optional(z.enum(["selected", "apps", "dataforseo"])),
});
export type VisibilityQuery = z.infer<typeof visibilityQuery>;
export type VisibilityInsight = {
  answers?: import("./citation-results").CitationAnswer[];
  id: string;
  question: string;
  signals: ("citation" | "wrong-page")[];
  assistant: string;
  checks: string[];
  observedAt: string;
  omission?: string;
};
export const visibilityDecision = z.strictObject({
  query: visibilityQuery,
  id: resourceId,
  action: z.enum(["queue", "dismiss", "monitor", "analyze"]),
  version: resourceId,
});
export type VisibilityDecision = z.infer<typeof visibilityDecision>;
export type VisibilitySample = Pick<
  ReportRecord,
  | "checkId"
  | "question"
  | "createdAt"
  | "promptId"
  | "revision"
  | "kind"
  | "track"
  | "target"
  | "assistant"
  | "channel"
  | "market"
  | "language"
  | "outcome"
  | "excluded"
  | "answered"
  | "mentions"
  | "citations"
  | "owned"
  | "exact"
  | "targetUrl"
  | "analysisRevision"
  | "search"
  | "company"
  | "recommended"
  | "model"
  | "supplier"
  | "repeat"
  | "topicId"
> & {
  topic: string;
  run: string;
  ambiguous: number;
  competitors: { name: string; occurrences: number }[];
  pages: { url: string; domain: string; owner: string | null }[];
};
export type CitationBrief = {
  id: string;
  version: string;
  question: string;
  checks: string[];
  diagnosis: CitationDiagnosis;
};
export type VisibilityGap = {
  version: string;
  signals: ("mention" | "citation" | "wrong-page")[];
  competitors: string[];
  samples: VisibilitySample[];
  diagnosis?: CitationDiagnosis;
  results?: CitationResults;
  release?: CitationRelease & { commit: string | null };
  articleId?: string;
  ideaId?: string;
  pullRequestUrl?: string;
  publishing?: "manual" | "request" | "merge";
  stage:
    | "waiting"
    | "analyzing"
    | "review"
    | "monitoring"
    | "dismissed"
    | "approved"
    | "published"
    | "stale";
  blocked: string | null;
  eligibleAt: string | null;
  estimate: string | null;
  id: string;
  question: string;
  action: "New article" | "Page update" | "Internal link" | "No action";
  reason: string;
  url: string | null;
  checks: string[];
  status: string | null;
};
export type VisibilityData = {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  timeZone: string;
  options: Pick<
    VisibilitySample,
    | "target"
    | "market"
    | "kind"
    | "track"
    | "channel"
    | "assistant"
    | "search"
    | "supplier"
  >[];
  selected: Required<Omit<VisibilityQuery, "days" | "sources">> | null;
  channels: {
    target: string;
    attempted: number;
    observed: number;
    usable: number;
    named: number;
    captured: number;
    owned: number;
    pending: number;
  }[];
  samples: VisibilitySample[];
  sourceSamples?: VisibilitySample[];
  gapSamples?: VisibilitySample[];
  sourceReport?: SourceReport;
  metrics: Metrics;
  trend: Trend;
  topics: { name: string; id: string; score: Metrics["topicScore"] }[];
  gaps: VisibilityGap[];
};
