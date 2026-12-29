import { z } from "zod/mini";
import { item } from "./text";
import { questionKind } from "./library";
import type { Metrics, ReportRecord, Trend } from "./reports";
import { resourceId } from "./workspaces";
import type { SourceReport } from "./source-report";

export const visibilityQuery = z.strictObject({
  days: z.optional(z.enum(["7", "30", "90"])),
  market: z.optional(item(120)),
  target: z.optional(item(120)),
  track: z.optional(z.enum(["monitoring", "experiment"])),
  kind: z.optional(questionKind),
  sources: z.optional(z.enum(["selected", "apps", "dataforseo"])),
});
export type VisibilityQuery = z.infer<typeof visibilityQuery>;
export const visibilityDecision = z.strictObject({
  query: visibilityQuery,
  id: resourceId,
  action: z.enum(["queue", "dismiss"]),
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
export type VisibilityGap = {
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
