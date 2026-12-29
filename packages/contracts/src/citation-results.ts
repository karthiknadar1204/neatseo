import type { comparisonSettings } from "./comparison";
import { canonicalPage } from "./sources";
import { sourceDomain } from "./source-report";
export { matchedInterval } from "./comparison";
import type { QuoteInput } from "./providers";
import type { ReportRecord } from "./reports";

export type CitationAnswer = Pick<
  ReportRecord,
  "observationId" | "checkId" | "answerId" | "analysisRevision" | "createdAt"
> & { run: string };

export type CitationBaseline = Pick<
  ReportRecord,
  | "promptId"
  | "revision"
  | "target"
  | "targetUrl"
  | "market"
  | "language"
  | "question"
  | "assistant"
  | "search"
  | "supplier"
  | "model"
  | "login"
  | "channel"
> & {
  runs: string[];
  settings: ReturnType<typeof comparisonSettings>;
  observations: CitationAnswer[];
  frozen?: CitationPeriod;
};

export type CitationRelease = {
  url: string;
  at: string;
  created: boolean;
  rolledBack: boolean;
  changedUrls?: string[];
  previousCommit?: string;
  revision?: number;
  rollback?: { at: string; commit: string | null };
};

export type CitationObservation = CitationAnswer & {
  eligible: boolean;
  reason: string | null;
  site: boolean;
  page: boolean;
};

export type CitationPeriod = {
  from: string;
  to: string;
  answers: CitationObservation[];
  eligible: number;
  site: number;
  page: number | null;
  siteRate: number | null;
  pageRate: number | null;
  weeks: number;
  exclusions: Record<string, number>;
};

export type CitationChange = {
  changePoints: number | null;
  matchedQuestions: number;
  interval: [number, number] | null;
  status:
    | "pending"
    | "insufficient"
    | "improved"
    | "declined"
    | "no_clear_change"
    | "invalid";
};

export type CitationResults = {
  before: CitationPeriod | null;
  after: CitationPeriod | null;
  site: CitationChange;
  page: CitationChange;
  firstCitationAt: string | null;
  overlapping: boolean;
  reasons: string[];
  nextCheckAt: string | null;
  repeat: QuoteInput | null;
  hold: string | null;
};

export function citationPageKey(value: string) {
  const raw = canonicalPage(value.includes("://") ? value : "https://" + value);
  if (!raw) return null;
  const url = new URL(raw);
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  return sourceDomain(url.host) + path + url.search + url.hash;
}
