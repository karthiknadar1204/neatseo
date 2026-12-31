import { z } from "zod/mini";
import {
  dataForSeoTaskId,
  keywordCountry,
  keywordOperation,
  type KeywordCountry,
  type KeywordMetric,
  type KeywordResponse,
  type KeywordInput,
  type DomainStrength,
} from "./keyword-provider";
import { resourceId } from "./workspaces";

const market = {
  country: keywordCountry,
  language: z.string().check(z.minLength(2), z.maxLength(8)),
};
const terms = z
  .array(z.string().check(z.maxLength(512)))
  .check(z.maxLength(1000));
export const keywordMarket = z.strictObject(market);
export const keywordRequest = z.strictObject({
  ...market,
  operation: keywordOperation,
  requireDifficulty: z.optional(z.literal(true)),
  keywords: terms,
  limit: z.int().check(z.minimum(1), z.maximum(1000)),
  depth: z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(100)]),
  fresh: z.boolean(),
});
export type KeywordRequest = z.infer<typeof keywordRequest>;
export const keywordQuote = z.strictObject({
  id: resourceId,
  planId: z.optional(resourceId),
  receiptIds: z.array(resourceId),
  request: keywordRequest,
  expiresAt: z.string(),
  costMicros: z.int(),
  cached: z.boolean(),
  count: z.int(),
  signature: z.string(),
});
export type KeywordQuote = z.infer<typeof keywordQuote>;
export const keywordTrack = z.strictObject({
  ...market,
  keywords: terms,
  tracked: z.boolean(),
});
export const keywordSchedule = z.strictObject({
  cadence: z.optional(z.enum(["weekly", "daily"])),
  ...market,
  enabled: z.boolean(),
  competitors: z
    .array(z.string().check(z.maxLength(253)))
    .check(z.maxLength(20)),
});
export const keywordResolve = z.strictObject({
  id: resourceId,
  providerId: z.nullable(z.string().check(z.regex(dataForSeoTaskId))),
});
export const keywordSuggest = z.strictObject({
  seed: z.string().check(z.minLength(1), z.maxLength(80)),
  language: market.language,
  modifiers: z.array(z.string().check(z.maxLength(48))).check(z.maxLength(8)),
});
export type KeywordHistory = {
  checkedAt: string;
  position: number | null;
  url: string | null;
  depth: number;
  competitors: {
    domain: string;
    position: number | null;
    url: string | null;
  }[];
  aiOverview: boolean | null;
  aiReferences: NonNullable<KeywordResponse["aiReferences"]>;
};
export function rankMovement<
  T extends Pick<KeywordHistory, "checkedAt" | "position">,
>(history: readonly T[], cutoff: number) {
  const checks = history.filter((item) => Date.parse(item.checkedAt) >= cutoff);
  const prior = history
    .filter((item) => Date.parse(item.checkedAt) <= cutoff)
    .at(-1);
  const first = checks[0];
  const current = checks.at(-1);
  function movement(baseline: T | undefined) {
    return current?.position != null && baseline?.position != null
      ? baseline.position - current.position
      : null;
  }
  return {
    checks,
    prior,
    first,
    current,
    cutoffChange: movement(prior),
    windowChange: movement(first),
  };
}
export type ReportedKeyword = {
  source: "agent" | "publication";
  recordedAt: string;
  volume?: number;
  kd?: number;
  cpc?: number;
  intent?: string;
};
export type TrackedKeyword = {
  reported?: ReportedKeyword;
  id: string;
  keyword: string;
  createdAt: string;
  position: number | null;
  checkedAt: string | null;
  url: string | null;
  change7: number | null;
  change30: number | null;
  pending: boolean;
  history: KeywordHistory[];
};
export type KeywordReceipt = {
  id: string;
  input: KeywordInput;
  createdAt: string;
  postedAt: string | null;
  status:
    | "queued"
    | "running"
    | "pending"
    | "uncertain"
    | "complete"
    | "failed"
    | "expired"
    | "closed";
  response: KeywordResponse | null;
  reason: string | null;
  source: "manual" | "research" | "daily" | "sweep" | "confirm" | "refresh";
};
export type KeywordDashboard = {
  country: KeywordCountry;
  language: string;
  domain: string | null;
  canManage: boolean;
  readiness:
    "ready" | "unverified" | "connection" | "balance" | "unavailable" | "site";
  balance: number | null;
  balanceCheckedAt: string | null;
  schedule: {
    enabled: boolean;
    paused: boolean;
    competitors: string[];
    cadence?: "weekly" | "daily";
  };
  queries: string[];
  tracked: TrackedKeyword[];
  metrics: KeywordMetric[];
  strength: (DomainStrength & { checkedAt: string })[];
  firstReferringAt: string | null;
  receipts: KeywordReceipt[];
  projectCostMicros: number;
  costMicros: number;
};

function citationHost(reference: KeywordHistory["aiReferences"][number]) {
  const host = reference.url
    ? URL.parse(reference.url)?.hostname
    : reference.domain;
  return host
    ?.toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

export function searchCitations(
  domain: string,
  rows: { keyword: string; history: KeywordHistory[] }[],
  timeZone?: string,
) {
  const calendar = timeZone && new Intl.DateTimeFormat("sv-SE", { timeZone });
  const host = domain
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const rivals = new Map<string, number>();
  const timeline = new Map<
    string,
    { checks: number; shown: number; cited: number }
  >();
  const terms = rows.flatMap(({ keyword, history }) => {
    const observations = history
      .filter((c) => c.aiOverview != null)
      .map((check) => {
        const date = calendar
          ? calendar.format(new Date(check.checkedAt))
          : check.checkedAt.slice(0, 10);
        const bucket = timeline.get(date) ?? { checks: 0, shown: 0, cited: 0 };
        const domains = new Set(
          check.aiOverview
            ? check.aiReferences
                .map(citationHost)
                .filter((s): s is string => !!s)
            : [],
        );
        const cited =
          !!host &&
          [...domains].some((h) => h === host || h.endsWith("." + host));
        bucket.checks++;
        if (check.aiOverview) bucket.shown++;
        if (cited) bucket.cited++;
        timeline.set(date, bucket);
        return {
          at: check.checkedAt,
          shown: !!check.aiOverview,
          cited,
          domains: [...domains],
        };
      })
      .sort((a, b) => a.at.localeCompare(b.at));
    const last = observations.at(-1);
    if (!last) return [];
    if (last.shown && !last.cited)
      for (const d of last.domains) rivals.set(d, (rivals.get(d) ?? 0) + 1);
    return [{ keyword, ...last }];
  });
  const shown = terms.filter((t) => t.shown).length;
  const cited = terms.filter((t) => t.cited).length;
  return {
    checked: terms.length,
    shown,
    cited,
    rate: shown ? cited / shown : null,
    gaps: terms.filter((t) => t.shown && !t.cited),
    competingDomains: [...rivals]
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)),
    days: [...timeline]
      .map(([date, totals]) => ({ date, ...totals }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export const citationMarkets = z.array(
  z.object({
    ...market,
    domain: z.string(),
    summary: z.object({
      checked: z.int(),
      shown: z.int(),
      cited: z.int(),
      rate: z.nullable(z.number()),
      gaps: z.array(
        z.object({
          keyword: z.string(),
          at: z.string(),
          shown: z.boolean(),
          cited: z.boolean(),
          domains: z.array(z.string()),
        }),
      ),
      competingDomains: z.array(
        z.object({ domain: z.string(), count: z.int() }),
      ),
      days: z.array(
        z.object({
          date: z.string(),
          checks: z.int(),
          shown: z.int(),
          cited: z.int(),
        }),
      ),
    }),
  }),
);
