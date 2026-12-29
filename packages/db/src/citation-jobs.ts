import { and, eq, isNull, sql } from "drizzle-orm";
import type { CurrentUser, EvidenceRead } from "@repo/contracts";
import { visibilityObservations } from "./ai-visibility";
import { analysisVersions as versions } from "./analysis-schema";
import { citationPairs } from "./citation-pairs";
import {
  conflict,
  pairVersion,
  sameSources,
  readReviews,
  reviewFor,
  saveReview,
  type Review,
} from "./citation-store";
import { diagnoseCitation } from "./citation-diagnosis";
import { readCitationEvidence } from "./citation-evidence";
import { executionPlan } from "./automation";
import { inventoryService, verifiedSite, type Site } from "./inventory";
import type { Database } from "./index";
import { researchAuthorization } from "./research-input";
import { requestId } from "./research-provider";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

type Owner = ProviderScope & { actorId: string };
type ReadPage = (url: string, language: string) => Promise<EvidenceRead>;
export async function citationProjects(
  { db }: Database,
  projectId: string | null,
) {
  return (
    await db.execute<Owner>(
      sql`select * from neatseo.citation_due(${projectId})`,
    )
  ).rows;
}
export async function recentReviews(tx: Tx, scope: ProviderScope, site: Site) {
  const { all, samples } = await visibilityObservations(
    tx,
    scope,
    site.timeZone || "UTC",
    { days: "90" },
  );
  return citationPairs(all, samples).map((pair) =>
    reviewFor(scope, site.url, pair),
  );
}
export async function analysisGrant(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  owner: string,
  automatic: boolean,
  vault: string | undefined,
) {
  if (!vault || site.content?.pause) return null;
  if (automatic) {
    const config = site.content;
    if (!config?.enabled || config.site !== site.url || config.owner !== owner)
      return null;
    if (
      config.authorization !==
      (await researchAuthorization(tx, scope, vault)).authorization
    )
      return null;
  }
  try {
    const plans = await Promise.all([
      executionPlan(tx, scope, "extractor"),
      executionPlan(tx, scope, "judge"),
    ]);
    return plans.every(Boolean)
      ? requestId(owner, JSON.stringify(plans))
      : null;
  } catch (e) {
    if (e instanceof WorkspaceError) return null;
    throw e;
  }
}
export function queueAnalysis(
  record: Review,
  authorization: string,
  automatic: boolean,
): Review {
  return {
    ...record,
    stage: "analyzing",
    automatic,
    authorization,
    due: new Date().toISOString(),
    attempts: 0,
    reason: "Comparing the cited sources with your website.",
    blocked: null,
  };
}
function actorFor(owner: Owner): CurrentUser {
  return { id: owner.actorId, name: "", email: "" };
}
function access(database: Database, owner: Owner) {
  return spendingAccess(
    database,
    actorFor(owner),
    owner.workspaceId,
    owner.projectId,
  );
}
export async function prepareCitations(
  database: Database,
  owner: Owner,
  vault: string | undefined,
) {
  const scope = { workspaceId: owner.workspaceId, projectId: owner.projectId };
  return access(database, owner)("spend.write", async (tx) => {
    const site = await verifiedSite(tx, scope);
    if (!site) return [];
    const saved = await readReviews(tx, scope, site.url);
    const now = Date.now();
    const due = saved.filter(
      (r) => r.stage === "analyzing" && r.due && Date.parse(r.due) <= now,
    );
    const fresh = await tx
      .update(versions)
      .set({ citationReview: { stage: "scanned" } })
      .where(
        and(
          matches(scope, versions),
          eq(versions.status, "ready"),
          isNull(versions.citationReview),
          sql`${versions.createdAt} > now() - interval '90 days'`,
          sql`not exists (
              select 1 from answers origin
              join checks start on start.id=origin.check_id
              join checks c on c.comparison_id=start.comparison_id
                and (c.workspace_id,c.project_id)=(start.workspace_id,start.project_id)
              left join answers a on a.check_id=c.id
              left join analysis_versions v on v.answer_id=a.id
              where origin.id=${versions.answerId} and c.input->>'purpose'='measurement'
              and (c.finished_at is null or v.status='queued')
            )`,
        ),
      )
      .returning({ answer: versions.answerId });
    if (fresh.length) {
      const ids = new Set(fresh.map((r) => r.answer));
      const candidates = (await recentReviews(tx, scope, site)).filter((r) =>
        r.baseline.observations.some((a) => a.answerId && ids.has(a.answerId)),
      );
      const grant = candidates.some((r) => r.stage === "waiting")
        ? await analysisGrant(tx, scope, site, owner.actorId, true, vault)
        : null;
      for (const item of candidates) {
        const prior = saved.find((r) => r.id === item.id);
        if (
          prior &&
          (pairVersion(prior) === item.version || prior.stage === "dismissed")
        )
          continue;
        if (
          prior?.ideaId &&
          (!prior.release ||
            prior.release.rolledBack ||
            now - Date.parse(prior.release.at) < 45 * 86400000)
        )
          continue;
        if (
          prior?.stage === "monitoring" &&
          sameSources(prior, item) &&
          (!prior.diagnosis || !grant)
        )
          continue;
        if (prior) item.previous = prior.version;
        const row =
          grant && item.stage === "waiting"
            ? queueAnalysis(item, grant, true)
            : item;
        await saveReview(tx, scope, row);
        if (row.stage === "analyzing") due.push(row);
      }
    }
    return due.map((r) => r.version);
  });
}

export async function runCitationStep(
  database: Database,
  owner: Owner,
  vault: string | undefined,
  version: string,
  step: "read" | "compare",
  read: ReadPage,
) {
  const { workspaceId, projectId } = owner;
  const scope = { workspaceId, projectId };
  const actor = actorFor(owner);
  const run = access(database, owner);
  const current = async (tx: Tx) => {
    const site = required(await verifiedSite(tx, scope));
    const rows = await readReviews(tx, scope, site.url);
    const review = rows.find(
      (r) => r.version === version && r.stage === "analyzing",
    );
    if (!review) return null;
    return {
      review,
      site,
      prior: rows.find((p) => p.version === review.previous),
    };
  };
  const guard = async (tx: Tx) => {
    const data = await current(tx);
    if (
      !data ||
      !data.review.authorization ||
      data.review.authorization !==
        (await analysisGrant(
          tx,
          scope,
          data.site,
          actor.id,
          !!data.review.automatic,
          vault,
        ))
    )
      throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    if (
      !(await recentReviews(tx, scope, data.site)).some(
        (r) => r.version === pairVersion(data.review),
      )
    )
      conflict();
  };
  const data = await run("spend.read", current);
  if (!data) return false;
  const { review, prior } = data;
  try {
    await run("spend.read", guard);
    if (step === "read") {
      if (review.evidence) return true;
      const evidence = await readCitationEvidence(
        database,
        actor,
        scope,
        review,
        review.samples,
        read,
        prior?.diagnosis ?? review.diagnosis,
      );
      await run("spend.write", async (tx) => {
        await guard(tx);
        const fresh = required(await current(tx)).review;
        if (!fresh.evidence)
          await saveReview(tx, scope, { ...fresh, evidence });
      });
      return true;
    }
    const evidence = review.evidence;
    const earlier = prior?.diagnosis;
    if (!evidence) return false;
    if (
      earlier &&
      prior &&
      (prior.release || prior.stage === "monitoring") &&
      sameSources(prior, review) &&
      evidence.inventoryVersion === earlier.inventoryVersion &&
      evidence.sources.length === earlier.evidence.length &&
      evidence.sources.every(({ page }) =>
        earlier.evidence.some(
          (p) =>
            p.url === page.url &&
            p.fingerprint === page.fingerprint &&
            p.indexed === page.indexed &&
            p.issue === page.issue,
        ),
      ) &&
      !evidence.facts.length &&
      !earlier.contextVersions.length
    ) {
      await run("spend.write", async (tx) => {
        await guard(tx);
        await saveReview(tx, scope, {
          ...review,
          stage: "monitoring",
          action: "No action",
          reason:
            "The cited pages and your answer are unchanged. No further edit is needed.",
          evidence: undefined,
          due: undefined,
          diagnosis: {
            ...earlier,
            outcome: "monitor",
            action: "No action",
            cost: 0,
            change: null,
            links: [],
            evidence: evidence.sources.map((s) => s.page),
          },
        });
      });
      return true;
    }
    const diagnosis = await diagnoseCitation(
      database,
      actor,
      scope,
      vault,
      evidence,
      version,
      guard,
    );
    const refresh = diagnosis.outcome === "inventory" && !review.refreshed;
    if (refresh) await inventoryService(database, actor, scope).start(true);
    await run("spend.write", async (tx) => {
      await guard(tx);
      const { action, url, reason } = diagnosis;
      const repeated =
        prior?.release &&
        prior.diagnosis &&
        sameSources(prior, review) &&
        !diagnosis.evidence.some((p) => p.changed) &&
        JSON.stringify(prior.diagnosis.contextVersions) ===
          JSON.stringify(diagnosis.contextVersions);
      const sources = diagnosis.evidence.map((p) => [
        p.url,
        p.fingerprint,
        p.heading,
        p.passage,
      ]);
      const next = requestId(
        pairVersion(review),
        JSON.stringify([
          sources,
          diagnosis.contextVersions,
          diagnosis.inventoryVersion,
          diagnosis.outcome,
          diagnosis.url,
          diagnosis.section,
          diagnosis.links,
          diagnosis.change,
        ]),
      );
      await saveReview(tx, scope, {
        ...review,
        pairVersion: pairVersion(review),
        version: next,
        refreshed: refresh || review.refreshed,
        action: repeated ? "No action" : action,
        url,
        diagnosis,
        reason: repeated
          ? "No new evidence for another edit. Continue monitoring."
          : reason,
        stage: refresh
          ? "analyzing"
          : repeated || diagnosis.outcome === "monitor"
            ? "monitoring"
            : "review",
        due: refresh ? new Date(Date.now() + 60000).toISOString() : undefined,
        evidence: undefined,
        checkedAt: new Date().toISOString(),
      });
    });
    return true;
  } catch (e) {
    const code = e instanceof WorkspaceError ? e.code : "";
    const retry =
      ["DISCOVERY_RUNNING", "REQUEST_CONFLICT", ""].includes(code) &&
      (review.attempts ?? 0) < 3;
    await run("spend.write", async (tx) => {
      const data = await current(tx);
      if (!data) return;
      const fresh = data.review;
      const reason =
        code === "STALE_REVISION"
          ? "The answers or business facts changed. Compare the latest evidence."
          : code === "DISCOVERY_UNCERTAIN"
            ? "Check the provider receipt before attempting another analysis."
            : code === "CONNECTION_UNAVAILABLE"
              ? "Analysis paused. Check automation and model access."
              : "The comparison could not be verified. Review the sources and model connection.";
      await saveReview(tx, scope, {
        ...fresh,
        stage: retry ? "analyzing" : "stale",
        reason,
        blocked: code === "DISCOVERY_UNCERTAIN" ? reason : null,
        due: retry ? new Date(Date.now() + 60000).toISOString() : undefined,
        evidence: retry ? fresh.evidence : undefined,
        attempts: (fresh.attempts ?? 0) + 1,
      });
    });
    if (!code && retry) throw e;
    return false;
  }
}
