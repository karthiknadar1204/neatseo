import { and, eq, sql } from "drizzle-orm";
import type { CitationBaseline, VisibilityGap } from "@repo/contracts";
import { analysisVersions as versions } from "./analysis-schema";
import { matches, type ProviderScope } from "./provider-targets";
import type { CitationEvidence } from "./citation-evidence";
import type { CitationPair } from "./citation-pairs";
import { requestId } from "./research-provider";
import { required, type Tx, WorkspaceError } from "./tenant";

export type Review = VisibilityGap & {
  baseline: CitationBaseline;
  site: string;
  due?: string;
  automatic?: boolean;
  authorization?: string;
  evidence?: CitationEvidence;
  attempts?: number;
  checkedAt?: string;
  previous?: string;
  pairVersion?: string;
  refreshed?: boolean;
};
export const pairVersion = (r: Review) => r.pairVersion ?? r.version;
export type StoredReview = { stage: "scanned" } | Review;
export const conflict = (): never => {
  throw new WorkspaceError(409, "STALE_REVISION");
};

export function reviewFor(
  scope: ProviderScope,
  site: string,
  pair: CitationPair,
): Review {
  const { rows, signals, competitors, baseline } = pair;
  const { question, targetUrl } = required(rows[0]);
  const id = requestId(scope.projectId, pair.key);
  const version = requestId(
    id,
    JSON.stringify(
      baseline.observations.map((a) => [a.checkId, a.analysisRevision]),
    ),
  );
  const checks = rows.map((r) => r.checkId);
  const mentionOnly = signals.length === 1 && signals.includes("mention");
  const reasons = [];
  if (signals.includes("mention"))
    reasons.push(
      "Two checks mentioned a competitor without naming your brand.",
    );
  if (signals.includes("citation"))
    reasons.push("Two checks cited a competitor without linking to your site.");
  if (signals.includes("wrong-page"))
    reasons.push("Both checks cited your site but missed the intended page.");
  if (competitors.length) reasons.push(competitors.join(", ") + ".");
  if (mentionOnly)
    reasons.push(
      "Wait for two comparable checks with matching citations before proposing an edit.",
    );
  return {
    site,
    id,
    version,
    baseline,
    question,
    checks,
    samples: rows,
    signals,
    competitors,
    stage: mentionOnly ? "monitoring" : "waiting",
    action: "No action",
    status: null,
    url: targetUrl,
    reason: reasons.join(" "),
    estimate: null,
    blocked: null,
    eligibleAt: null,
  };
}

export async function readReviews(tx: Tx, scope: ProviderScope, site: string) {
  const rows = await tx
    .select({ data: versions.citationReview })
    .from(versions)
    .where(
      and(
        matches(scope, versions),
        sql`${versions.citationReview}->>'site'=${site}`,
      ),
    )
    .orderBy(
      sql`${versions.citationReview}#>>'{samples,0,createdAt}' desc,${versions.createdAt} desc,${versions.revision} desc`,
    );
  return rows.flatMap(({ data }) =>
    data && data.stage !== "scanned" ? [data] : [],
  );
}

export function reviewKey(scope: ProviderScope, review: Review) {
  const first = required(review.baseline.observations[0]);
  return and(
    matches(scope, versions),
    eq(versions.answerId, required(first.answerId)),
    eq(versions.revision, required(first.analysisRevision)),
  );
}

export async function saveReview(tx: Tx, scope: ProviderScope, review: Review) {
  const saved = await tx
    .update(versions)
    .set({ citationReview: review })
    .where(reviewKey(scope, review))
    .returning({ id: versions.id });
  if (saved.length !== 1) conflict();
}

export function publicGap(record: Review): VisibilityGap {
  const {
    site: _site,
    baseline: _baseline,
    evidence: _evidence,
    automatic: _automatic,
    authorization: _authorization,
    due: _due,
    attempts: _attempts,
    checkedAt: _checkedAt,
    previous: _previous,
    pairVersion: _pairVersion,
    refreshed: _refreshed,
    ...gap
  } = record;
  return gap;
}

export function combineReviews(stored: Review[], fresh: Review[]) {
  const visible = new Map<string, Review>();
  for (const item of stored) {
    if (!visible.has(item.id)) visible.set(item.id, item);
  }
  for (const item of fresh) {
    const previous = visible.get(item.id);
    if (
      !previous ||
      (!previous.ideaId &&
        previous.stage !== "dismissed" &&
        pairVersion(previous) !== item.version &&
        !(previous.stage === "monitoring" && sameSources(previous, item)))
    )
      visible.set(item.id, item);
  }
  return [...visible.values()];
}

export function sameSources(a: Review, b: Review) {
  const signature = (r: Review) =>
    JSON.stringify([
      r.signals,
      r.competitors,
      [...new Set(r.samples.flatMap((s) => s.pages.map((p) => p.url)))].sort(),
    ]);
  return signature(a) === signature(b);
}
