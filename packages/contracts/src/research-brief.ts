import { z } from "zod/mini";
import { item } from "./text";
import { keywordMarket } from "./keywords";
import { keywordLanguage } from "./keyword-provider";
import { resourceId } from "./workspaces";

const url = item(2048).check(
  z.refine((text) => {
    const parsed = URL.parse(text);
    return (
      !!parsed &&
      ["http:", "https:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port
    );
  }),
);
const scope = {
  projectId: resourceId,
  site: url,
  ...keywordMarket.shape,
};
const phrases = z.array(item(200)).check(z.maxLength(20));
const text = z.optional(item(1000));
const period = { from: z.optional(z.iso.date()), to: z.optional(z.iso.date()) };
const device = z.enum(["desktop", "mobile", "all"]);
const source = z.enum([
  "search-console",
  "inventory",
  "dataforseo",
  "openseo",
  "import",
  "public",
  "analytics",
  "context",
  "visibility",
]);
const stop = z.enum([
  "plan",
  "evidence",
  "brief",
  "outline",
  "draft",
  "review",
  "preview",
  "pr",
  "live",
]);
const count = (max: number) => z.int().check(z.minimum(1), z.maximum(max));
const nonnegative = z.number().check(z.minimum(0));
const control = {
  audience: text,
  template: z.optional(item(120)),
  target: z.optional(url),
  goal: text,
  sections: z.optional(phrases),
  examples: z.optional(phrases),
  exclusions: z.optional(phrases),
  voice: text,
  constraints: text,
  stopAfter: stop,
};
export const investigationPlan = z
  .strictObject({
    kind: z.literal("neatseo.plan.v1"),
    ...scope,
    ...period,
    ...control,
    topic: item(200),
    device,
    sources: z.array(source).check(z.minLength(1), z.maxLength(9)),
    savedOnly: z.boolean(),
    seeds: phrases,
    competitors: z.optional(phrases),
    questions: z.optional(phrases),
    locality: z.optional(item(160)),
    siteSection: z.optional(item(1024)),
    freshSince: z.optional(z.iso.datetime({ offset: true })),
    limit: count(100),
    depth: count(100),
    queryLimit: count(20),
    pageLimit: count(100),
    costMicros: z.optional(z.int().check(z.minimum(0))),
    credits: z.optional(nonnegative),
    authority: z.enum(["recommend", "choose", "eligible", "policy"]),
  })
  .check(
    z.refine((p) => !!keywordLanguage(p.country, p.language)),
    z.refine((p) => !p.from || !p.to || p.from <= p.to),
    z.refine(
      (p) => !p.target || new URL(p.site).origin === new URL(p.target).origin,
    ),
    z.refine((p) => !p.savedOnly || (!p.costMicros && !p.credits)),
    z.refine((p) => new Set(p.sources).size === p.sources.length),
  );
export type InvestigationPlan = z.infer<typeof investigationPlan>;

const observation = z.iso.datetime({ offset: true });
export const researchFinding = z.strictObject({
  query: item(200),
  status: z.enum([
    "observed",
    "estimated",
    "reported",
    "inferred",
    "unknown",
    "missing",
    "failed",
    "excluded",
    "deferred",
  ]),
  observedAt: observation,
  source,
  reference: item(200),
  url: z.optional(url),
  position: z.optional(z.nullable(nonnegative)),
  volume: z.optional(z.nullable(nonnegative)),
  difficulty: z.optional(z.nullable(nonnegative.check(z.maximum(100)))),
  impressions: z.optional(z.nullable(nonnegative)),
  clicks: z.optional(z.nullable(nonnegative)),
  intent: z.optional(item(200)),
  cluster: z.optional(item(200)),
  detail: text,
  section: text,
});
export type ResearchFinding = z.infer<typeof researchFinding>;
export const investigationImport = z
  .strictObject({
    kind: z.literal("neatseo.import.v1"),
    ...scope,
    ...period,
    device,
    locality: z.optional(item(160)),
    source,
    reportId: item(200),
    usage: z.enum(["research", "public"]),
    observedAt: observation,
    requested: z.array(item(200)).check(z.maxLength(200)),
    findings: z.array(researchFinding).check(z.minLength(1), z.maxLength(200)),
    credits: z.optional(nonnegative),
    costMicros: z.optional(z.int().check(z.minimum(0))),
  })
  .check(
    z.refine((p) => !!keywordLanguage(p.country, p.language)),
    z.refine((p) => !p.from || !p.to || p.from <= p.to),
    z.refine((p) =>
      p.findings.every(
        (f) =>
          f.source === p.source &&
          f.source !== "context" &&
          Date.parse(f.observedAt) <= Date.parse(p.observedAt),
      ),
    ),
  );
export type InvestigationImport = z.infer<typeof investigationImport>;

export const briefDirection = z.strictObject({
  title: z.optional(item(300)),
  audience: text,
  goal: text,
  template: z.optional(item(120)),
  target: z.optional(url),
  sections: z.optional(phrases),
  examples: z.optional(phrases),
  constraints: text,
  voice: text,
  gap: text,
  contribution: text,
  productFit: text,
  internalLinks: z.optional(z.array(url).check(z.maxLength(20))),
  baseline: text,
  nextAction: text,
  owner: text,
  followUp: text,
  openQuestions: z.optional(phrases),
  checks: z.optional(z.record(item(80), item(500))),
  recommendation: z.optional(
    z.enum([
      "create",
      "improve",
      "consolidate",
      "repair",
      "gather",
      "observe",
      "unchanged",
    ]),
  ),
});
export const directedBrief = z
  .strictObject({
    kind: z.literal("neatseo.brief.v1"),
    ...scope,
    ...control,
    ...briefDirection.shape,
    topic: item(200),
    keyword: item(200),
    title: item(300),
    runId: resourceId,
    competitors: z.optional(phrases),
    evidence: z.array(researchFinding).check(z.minLength(1), z.maxLength(15)),
  })
  .check(
    z.refine((p) => !!keywordLanguage(p.country, p.language)),
    z.refine(
      (p) => !p.target || new URL(p.site).origin === new URL(p.target).origin,
    ),
    z.refine((p) =>
      p.evidence.every(
        (f) =>
          f.query.toLowerCase() === p.keyword.toLowerCase() &&
          !["excluded", "failed", "missing", "unknown", "deferred"].includes(
            f.status,
          ) &&
          f.source !== "context",
      ),
    ),
    z.refine(
      (p) =>
        !p.internalLinks?.some(
          (link) => new URL(link).origin !== new URL(p.site).origin,
        ),
    ),
  );
export type DirectedBrief = z.infer<typeof directedBrief>;

export function matchesInvestigation(
  plan: InvestigationPlan,
  report: InvestigationImport,
) {
  return (
    report.projectId === plan.projectId &&
    report.site === plan.site &&
    report.country === plan.country &&
    report.language === plan.language &&
    report.device === plan.device &&
    report.locality === plan.locality &&
    plan.sources.includes(report.source) &&
    (!plan.from || report.from === plan.from) &&
    (!plan.to || report.to === plan.to)
  );
}

export const investigationRun = z
  .strictObject({
    kind: z.literal("neatseo.run.v1"),
    plan: investigationPlan,
    planId: resourceId,
    usage: z.enum(["research", "public"]),
    reportIds: z.array(resourceId).check(z.maxLength(10)),
    receipts: z.array(resourceId).check(z.maxLength(5)),
    findings: z.array(researchFinding),
    warnings: z.array(item(2048)),
    coverage: z.record(z.string(), z.unknown()),
    excluded: z.array(
      z.strictObject({ query: z.string(), reason: z.string() }),
    ),
    summary: z.record(z.string(), z.unknown()),
  })
  .check(
    z.refine(
      ({ plan, findings }) =>
        plan.stopAfter !== "plan" &&
        findings.every(
          (row) =>
            plan.sources.includes(row.source) &&
            row.source !== "context" &&
            (!plan.freshSince ||
              Date.parse(row.observedAt) >= Date.parse(plan.freshSince)),
        ),
    ),
  );
