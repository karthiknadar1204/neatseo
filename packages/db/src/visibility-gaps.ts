import {
  canonicalPage,
  type CitationBrief,
  type CurrentUser,
  type ReportRecord,
  type VisibilityDecision,
  type VisibilityGap,
  type VisibilitySample,
} from "@repo/contracts";
import { and, desc, inArray, sql } from "drizzle-orm";
import { articleRuns } from "./article-schema";
import { citationPairs } from "./citation-pairs";
import { citationResults } from "./citation-results";
import { analysisGrant, queueAnalysis, recentReviews } from "./citation-jobs";
import {
  combineReviews,
  conflict,
  publicGap,
  pairVersion,
  readReviews,
  reviewFor,
  saveReview,
  type Review,
} from "./citation-store";
import {
  citationDependencies,
  currentCitationFacts,
} from "./citation-evidence";
import { contentIdeas } from "./content-schema";
import { readIdeas } from "./content-store";
import { note, saveContent } from "./content-service";
import { contentState } from "./content-view";
import { existingPageUpdate } from "./improvements";
import { articleSearchTerm } from "./keyword-rules";
import { consent } from "./publication-policy";
import { matches, type ProviderScope } from "./provider-targets";
import { requestId } from "./research-provider";
import { researchSite } from "./research-site";
import { matchesBlockedTopic, similar, terms } from "./research-choices-math";
import { required, WorkspaceError, type Tx } from "./tenant";

function brief(row: Review): CitationBrief {
  const { id, version, question, checks } = row;
  return { id, version, question, checks, diagnosis: required(row.diagnosis) };
}
const keyword = (r: Review) =>
  articleSearchTerm(r.question.replace(/[?!.]+$/u, ""));
function sameChange(a: Review, b: Review) {
  const left = a.diagnosis,
    right = b.diagnosis;
  return (
    left &&
    right &&
    left.outcome === right.outcome &&
    left.url === right.url &&
    left.section === right.section &&
    JSON.stringify(left.links) === JSON.stringify(right.links) &&
    (left.omission === right.omission ||
      similar(terms(a.question), terms(b.question)))
  );
}
async function planFor(tx: Tx, scope: ProviderScope, row: Review) {
  const d = required(row.diagnosis);
  if (d.outcome === "create") return { plan: undefined, blocked: null };
  const plan =
    d.url && ["update", "link"].includes(d.outcome)
      ? await existingPageUpdate(
          tx,
          scope,
          new Date(),
          row.version,
          keyword(row),
          d.url,
          brief(row),
        )
      : undefined;
  return {
    plan,
    blocked: plan
      ? plan.blocked
      : "The approved URL, editable section or link is unavailable. Check the site scan and editing permissions.",
  };
}

export async function visibilityGaps(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  vault: string | undefined,
  current?: ReportRecord[],
  samples?: Map<string, VisibilitySample>,
): Promise<VisibilityGap[]> {
  const { site, stored } = await researchSite(tx, scope);
  if (!site) return [];
  const saved = await readReviews(tx, scope, site.url);
  const fresh =
    current && samples
      ? citationPairs(current, samples).map((p) =>
          reviewFor(scope, site.url, p),
        )
      : await recentReviews(tx, scope, site);
  const relevant = current
    ? saved.filter((s) =>
        current.some(
          (r) =>
            r.market === s.baseline.market &&
            r.track === "monitoring" &&
            r.kind === s.samples[0]?.kind,
        ),
      )
    : saved;
  const rows = combineReviews(relevant, fresh);
  for (const prior of relevant) {
    if (!prior.release || rows.some((r) => r.version === prior.version))
      continue;
    rows.push({ ...prior, id: requestId(prior.id, prior.version) });
  }
  if (!rows.length) return [];
  const ids = rows.flatMap((r) => (r.ideaId ? [r.ideaId] : []));
  const runs = ids.length
    ? await tx
        .select({
          id: articleRuns.id,
          ideaId: articleRuns.ideaId,
          pr: sql<
            string | null
          >`${articleRuns.context}#>>'{publication,view,url}'`,
        })
        .from(articleRuns)
        .where(
          and(matches(scope, articleRuns), inArray(articleRuns.ideaId, ids)),
        )
        .orderBy(desc(articleRuns.createdAt))
    : [];
  const ideas = await readIdeas(tx, scope, site.url);
  const schedule = rows.some(
    (r) =>
      (r.stage === "review" && r.action !== "No action") ||
      r.stage === "approved",
  )
    ? await contentState(tx, scope, actorId, vault, new Date(), null)
    : null;
  const policy = consent(site);
  const price = await tx.execute<{ estimate: string | null }>(sql`
    select round(avg(value)/1000000,4)::text as estimate from (
    select (select sum((r->>'costMicros')::numeric) from jsonb_each(memo) m,
    jsonb_array_elements(m.value->'receipts') r) as value from article_runs
    where workspace_id=${scope.workspaceId} and project_id=${scope.projectId} and status='completed'
    and input#>>'{profile,url}'=${site.url} order by created_at desc limit 10) costs where value>0`);
  const average = price.rows[0]?.estimate;
  const result: VisibilityGap[] = [];
  for (const record of rows) {
    const gap = publicGap(record);
    const run = runs.find((r) => r.ideaId === record.ideaId);
    if (run) gap.articleId = run.id;
    if (run?.pr) gap.pullRequestUrl = run.pr;
    const idea = ideas.find((i) => i.id === record.ideaId);
    gap.publishing =
      policy?.mode === "merge" &&
      policy.merges?.length &&
      !policy.merges.some((m) => m.ideaId === idea?.id && !m.spent)
        ? "request"
        : (policy?.mode ?? "manual");
    gap.status = idea?.status ?? gap.status;
    if (record.release) {
      const cohort = saved
        .filter((r) => r.ideaId === record.ideaId)
        .map((r) => r.baseline);
      gap.results = await citationResults(
        tx,
        scope,
        record.baseline,
        record.release,
        cohort,
      );
    }
    if (
      record.diagnosis &&
      !(await currentCitationFacts(tx, scope, record.diagnosis.contextVersions))
    ) {
      delete gap.diagnosis;
      gap.action = "No action";
      gap.reason =
        "The supporting facts have changed or are no longer available.";
      if (!gap.ideaId) gap.stage = "stale";
    }
    if (gap.stage === "review" && gap.action !== "No action") {
      const obsolete = await citationDependencies(
        tx,
        scope,
        required(record.diagnosis),
      );
      if (obsolete) {
        gap.action = "No action";
        gap.stage = "stale";
        gap.reason = obsolete;
        delete gap.diagnosis;
        result.push(gap);
        continue;
      }
      if (!fresh.some((r) => r.version === pairVersion(record))) {
        gap.stage = "monitoring";
        gap.reason =
          "The latest checks no longer show the same gap. Keep monitoring.";
        gap.action = "No action";
        result.push(gap);
        continue;
      }
      gap.estimate =
        gap.action === "Internal link"
          ? "No article generation. Preview checks may use your configured model."
          : average
            ? "Estimated writing cost $" +
              average +
              " based on recent drafts. Actual provider usage varies."
            : "No recent drafts to estimate costs. Writing and preview checks can use provider credits.";
      const duplicate = ideas.find(
        (i) =>
          !["failed", "published", "rejected"].includes(i.status) &&
          similar(terms(keyword(record)), terms(i.keyword)),
      );
      gap.blocked =
        site.content?.pause || schedule?.alarm
          ? "Resume automation before approving a change."
          : !schedule?.research.input ||
              schedule.research.readiness.blockers.length
            ? "Finish research setup before approving this change."
            : duplicate
              ? "A similar topic is already queued."
              : matchesBlockedTopic(
                    keyword(record),
                    stored?.research?.blockedTopics ?? [],
                  )
                ? "This topic is excluded."
                : (await planFor(tx, scope, record)).blocked;
      gap.eligibleAt = schedule?.timing.nextAt?.toISOString() ?? null;
    }
    if (gap.stage === "approved" && idea) {
      gap.blocked =
        schedule?.checks.get(idea.id) ??
        idea.reason ??
        schedule?.timing.hold ??
        null;
      gap.eligibleAt = schedule?.dates.get(idea.id) ?? null;
    }
    result.push(gap);
  }
  return result;
}

export async function decideVisibility(
  tx: Tx,
  scope: ProviderScope,
  actor: CurrentUser,
  input: VisibilityDecision,
  vault: string | undefined,
) {
  const { site, stored } = await researchSite(tx, scope);
  if (!site) throw new WorkspaceError(409, "SITE_VERIFICATION_REQUIRED");
  const saved = await readReviews(tx, scope, site.url);
  const fresh = await recentReviews(tx, scope, site);
  const row = combineReviews(saved, fresh).find((r) => r.id === input.id);
  if (!row || row.version !== input.version)
    throw new WorkspaceError(409, "STALE_REVISION");
  if (row.ideaId || row.stage === "dismissed")
    return { id: row.ideaId ?? row.id, status: row.status };
  const action = input.action;
  const outdated = row.diagnosis
    ? await citationDependencies(tx, scope, row.diagnosis)
    : null;
  if (action === "analyze") {
    if (row.stage === "analyzing") return { id: row.id, status: row.stage };
    if (
      (!["waiting", "stale"].includes(row.stage) && !outdated) ||
      row.blocked ||
      !fresh.some((r) => r.version === pairVersion(row))
    )
      conflict();
    const permit = await analysisGrant(tx, scope, site, actor.id, false, vault);
    if (!permit) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    await saveReview(tx, scope, queueAnalysis(row, permit, false));
    return { id: row.id, status: "analyzing" };
  }
  if (action !== "queue") {
    const dismiss = action === "dismiss";
    const status = dismiss ? "rejected" : "monitoring";
    if (row.status !== status) {
      await saveReview(tx, scope, {
        ...row,
        stage: dismiss ? "dismissed" : "monitoring",
        status,
        evidence: undefined,
        due: undefined,
        action: "No action",
      });
      await note(
        actor,
        tx,
        scope,
        (dismiss ? "Dismissed" : "Monitoring") +
          " AI visibility gap · " +
          row.question,
      );
    }
    return { id: row.id, status };
  }
  if (
    row.stage !== "review" ||
    row.action === "No action" ||
    !row.diagnosis ||
    row.blocked ||
    outdated ||
    !fresh.some((r) => r.version === pairVersion(row))
  )
    throw new WorkspaceError(409, "REQUEST_CONFLICT");
  const d = row.diagnosis;
  const state = await contentState(
    tx,
    scope,
    actor.id,
    vault,
    new Date(),
    null,
  );
  const { config, research } = state;
  const topic = keyword(row);
  if (
    !topic ||
    !research.input ||
    config.pause ||
    state.alarm ||
    research.readiness.blockers.length ||
    matchesBlockedTopic(topic, stored?.research?.blockedTopics ?? []) ||
    !(await currentCitationFacts(tx, scope, d.contextVersions))
  )
    conflict();
  if (
    state.displayed.some(
      (i) =>
        !["failed", "published", "rejected"].includes(i.status) &&
        similar(terms(topic), terms(i.keyword)),
    )
  )
    conflict();
  const { plan, blocked } = await planFor(tx, scope, row);
  if (
    blocked ||
    (plan && canonicalPage(plan.url) !== canonicalPage(required(d.url)))
  )
    conflict();
  const related = saved.filter(
    (other) =>
      other.stage === "review" &&
      other.version !== row.version &&
      sameChange(row, other) &&
      fresh.some((f) => f.version === pairVersion(other)),
  );
  const linked = [row, ...related];
  const id = requestId(scope.projectId, row.version);
  const [added] = await tx
    .insert(contentIdeas)
    .values({
      ...scope,
      id,
      site: site.url,
      keyword: topic,
      title: row.question,
      source: "agent",
      status: "approved",
      rationale: d.change,
      verification: {
        owner: actor.id,
        authorization: research.input!.authorization,
        request: row.version,
        automatic: false,
        visibilityChecks: [...new Set(linked.flatMap((r) => r.checks))],
        citation: brief(row),
        ...(plan && { improvement: plan, target: plan.url }),
      },
    })
    .onConflictDoNothing()
    .returning({ id: contentIdeas.id });
  if (!added) conflict();
  for (const r of linked)
    await saveReview(tx, scope, {
      ...r,
      stage: "approved",
      status: "approved",
      ideaId: id,
    });
  if (config.enabled && !config.check)
    await saveContent(tx, state, config, state.now);
  await note(
    actor,
    tx,
    scope,
    "Approved " + row.action.toLowerCase() + " for “" + row.question + "”",
  );
  return { id, status: "approved" };
}
