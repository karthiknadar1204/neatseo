import type {
  ContextClaim,
  ContextDetail,
  ContextFactState,
  ModelRoute,
} from "@repo/contracts";
import { claimValue, contextRelation } from "./context-analysis-claims";
import type { FactRow } from "./context-schema";
import { contextDigest } from "./context-store";
import { WorkspaceError } from "./tenant";

const normalize = (s: string | null | undefined) =>
  s?.normalize("NFC").trim().toLowerCase().replace(/\s+/gu, " ");
const dimensions = [
  "market",
  "product",
  "plan",
  "audience",
  "language",
] as const;

export function claimKey(c: ContextClaim) {
  return contextDigest([
    "claim",
    ...[
      c.subject,
      c.property,
      claimValue(c),
      c.units,
      c.period,
      ...dimensions.map((k) => c[k]),
    ].map(normalize),
    c.negated,
    c.stage,
    c.effectiveFrom,
    c.effectiveUntil,
    c.replaces,
    c.uncertain,
  ]);
}
export function discussionKey(claim: ContextClaim) {
  return contextDigest(["discussion", claimKey(claim)]);
}
function propertyWords(value: string) {
  return normalize(value)!.replace(/[ _-]+/gu, " ");
}
export function propertyBase(claim: ContextClaim) {
  const label = propertyWords(claim.property);
  const suffix = claim.units && " " + propertyWords(claim.units);
  return suffix && label.endsWith(suffix)
    ? label.slice(0, -suffix.length)
    : label;
}
export function propertyVariants(claim: ContextClaim) {
  if (!claim.units) return [claimKey(claim)];
  const stem = propertyBase(claim);
  const unit = propertyWords(claim.units);
  const alternatives = new Set([claim.property]);
  for (const separator of [" ", "_", "-"]) {
    alternatives.add(stem.replaceAll(" ", separator));
    alternatives.add((stem + " " + unit).replaceAll(" ", separator));
  }
  return [...alternatives].map((property) => claimKey({ ...claim, property }));
}
export function singleClaimKey(claim: ContextClaim, text: string) {
  return contextDigest([
    text.normalize("NFC").trim().replace(/\s+/gu, " "),
    claim.quote.normalize("NFC").trim().replace(/\s+/gu, " "),
    claimKey({ ...claim, property: propertyBase(claim) }),
  ]);
}
export function claimDetail(c: ContextClaim): ContextDetail {
  return {
    proposal: c.quote,
    market: c.market ?? undefined,
    product: c.product ?? undefined,
    plan: c.plan ?? undefined,
    audience: c.audience ?? undefined,
    language: c.language ?? undefined,
    effectiveFrom: c.effectiveFrom ?? undefined,
    effectiveUntil: c.effectiveUntil ?? undefined,
    uncertain: c.uncertain,
  };
}

export function sameRoute(a?: ModelRoute, b?: ModelRoute) {
  return !!a && !!b && a.supplier === b.supplier && a.model === b.model;
}
export function separated(a: ContextDetail, b: ContextDetail) {
  return (
    dimensions.some(
      (k) =>
        k !== "language" && a[k] && b[k] && normalize(a[k]) !== normalize(b[k]),
    ) ||
    !!(
      a.effectiveUntil &&
      b.effectiveFrom &&
      Date.parse(a.effectiveUntil) <= Date.parse(b.effectiveFrom)
    ) ||
    !!(
      b.effectiveUntil &&
      a.effectiveFrom &&
      Date.parse(b.effectiveUntil) <= Date.parse(a.effectiveFrom)
    )
  );
}
export function validStatus(row: FactRow, at: Date): ContextFactState {
  if (row.status !== "approved" && row.status !== "scheduled")
    return row.status;
  const { effectiveFrom, effectiveUntil } = row.detail ?? {};
  if (effectiveUntil && Date.parse(effectiveUntil) <= at.getTime())
    return "superseded";
  if (effectiveFrom && Date.parse(effectiveFrom) > at.getTime())
    return "scheduled";
  return "approved";
}

type Relation = {
  relationship: NonNullable<ContextDetail["relationship"]>;
  relatedId?: string;
  uncertain?: boolean;
};
export function comparisons(
  rows: FactRow[],
  claims: Map<string, ContextClaim>,
  at: Date,
) {
  const related = new Map<string, Relation>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const selected = rows
    .filter(
      (r) =>
        !r.retiredAt &&
        r.proofs.length &&
        !["withdrawn", "rejected", "feedback", "superseded"].includes(
          validStatus(r, at),
        ),
    )
    .sort((a, b) => a.key.localeCompare(b.key));
  const priority = {
    new: 0,
    unrelated: 0,
    duplicate: 1,
    complementary: 2,
    updated: 4,
    conflicting: 5,
  };
  function set(
    a: FactRow,
    b: FactRow,
    relationship: Relation["relationship"],
    uncertain = false,
  ) {
    if (
      b.detail?.discussion &&
      !["approved", "scheduled"].includes(b.status) &&
      (!a.detail?.discussion || ["approved", "scheduled"].includes(a.status))
    )
      return;
    const current = related.get(a.key);
    if (
      !current ||
      (current.uncertain ? 3 : priority[current.relationship]) <
        (uncertain ? 3 : priority[relationship])
    )
      related.set(a.key, { relationship, relatedId: b.id, uncertain });
  }
  const subjects = new Map<string, FactRow[]>();
  for (const a of selected) {
    const target = a.detail?.relatedId && byId.get(a.detail.relatedId);
    if (target && !target.retiredAt && a.detail?.relationship === "updated")
      set(a, target, "updated");
    const one = claims.get(a.key);
    if (!one) continue;
    const subject = normalize(one.subject)!;
    const prior = subjects.get(subject) ?? [];
    for (const b of prior) {
      const two = claims.get(b.key)!;
      const relation = separated(a.detail ?? {}, b.detail ?? {})
        ? "complementary"
        : contextRelation(one, two);
      if (relation === "unrelated" || relation === "duplicate") continue;
      if (relation === "ambiguous" || relation === "unclassified") {
        if (!a.decidedAt || relation === "unclassified")
          set(a, b, "complementary", true);
        if (!b.decidedAt || relation === "unclassified")
          set(b, a, "complementary", true);
        continue;
      }
      if (relation === "updated") {
        if ((one.effectiveFrom ?? "") > (two.effectiveFrom ?? ""))
          set(a, b, relation);
        else set(b, a, relation);
      } else {
        set(a, b, relation);
        set(b, a, relation);
      }
    }
    prior.push(a);
    subjects.set(subject, prior);
  }
  return related;
}
export function rejectChange(): never {
  throw new WorkspaceError(409, "CONTEXT_CHANGED");
}
export function invalid(): never {
  throw new WorkspaceError(400, "INVALID_INPUT");
}
export function reviewTimes(d: ContextDetail, now: Date) {
  const from = d.effectiveFrom && Date.parse(d.effectiveFrom);
  const until = d.effectiveUntil && Date.parse(d.effectiveUntil);
  if (d.timeZone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: d.timeZone }).format(now);
    } catch {
      invalid();
    }
  }
  if ((d.effectiveFrom || d.effectiveUntil) && !d.timeZone) invalid();
  if (
    (d.effectiveFrom && !d.effectiveFrom.includes("T")) ||
    (d.effectiveUntil && !d.effectiveUntil.includes("T"))
  )
    invalid();
  if (until && (until <= now.getTime() || (from && from >= until))) invalid();
  if (d.decision === "schedule" && (!from || from <= now.getTime())) invalid();
  return from && from > now.getTime() ? "scheduled" : "approved";
}
