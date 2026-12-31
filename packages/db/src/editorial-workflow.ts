import {
  liveSupport,
  missingSections,
  recordSupport,
} from "./context-dependencies";
import { writeCitationUpdate } from "./article-citation";
import { liveEvidence, resolveCitationRedirects } from "./editorial-live";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { EditorialIssue, EditorialReport } from "@repo/contracts";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";
import { researchSite } from "./research-site";
import { type ArticleRuntime } from "./article-runtime";
import {
  editorialChecks,
  editorialScore,
  editorialSignature,
  synchronizeArticle,
} from "./editorial-checks";
import {
  editorialJudge,
  editorialRepair,
  reviewPageReferences,
} from "./editorial-judge";
import {
  applyRepair,
  removeInterruptedClaim,
  rebuildDisputedSections,
  rewriteTask,
} from "./editorial-judge-repair";
import {
  disputeSources,
  disputedClaims,
  researchDisputes,
} from "./editorial-evidence";
import { hasMissingSection, restoreLinkedSections } from "./editorial-sections";
import { snapshot } from "./editorial-service";
import type { EditorialContext } from "./editorial-context";

const patchLimit = 2;
const passLimit = 8;

export function repairMode(
  patches: number,
  preflight: boolean,
  blocking: EditorialIssue[],
) {
  if (preflight) return "numeric";
  if (patches < patchLimit) return "patch";
  if (
    patches <= patchLimit + 1 &&
    blocking.some((i) => i.code === "word_count" || i.code === "keyword_intro")
  )
    return "patch";
  const needsRewrite = blocking.some((issue) =>
    ["source_overlap", "style_overlap", "site_voice"].includes(issue.code),
  );
  return patches === patchLimit && needsRewrite ? "patch" : "fallback";
}

export async function reviewContext(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
): Promise<EditorialContext> {
  const progress = required(run.context.verification);
  const { input } = run;
  const inventory = await tx
    .select({
      keyword: sql<string>`${runs.input}->>'keyword'`,
      title: sql<string>`${runs.plan}->>'title'`,
      slug: sql<string>`${runs.plan}->>'slug'`,
      markdown: sql<
        string | null
      >`case when row_number() over (order by ${runs.createdAt} desc, ${runs.id} desc) <= 20 then ${runs.draft}->>'markdown' end`,
    })
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        ne(runs.ideaId, run.ideaId),
        eq(runs.status, "completed"),
        sql`${runs.input}#>>'{profile,url}'=${input.profile.url} and (${runs.editorial}->>'state') is distinct from 'discarded'`,
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(1000);
  const corpus = inventory.flatMap((i) =>
    i.markdown ? [{ ...i, markdown: i.markdown }] : [],
  );

  const { rows } = await tx.execute<{ signature: string[] }>(
    sql`select * from neatseo.article_signatures(${scope.workspaceId},${scope.projectId},${input.keyword},${input.market.country},${input.market.language})`,
  );
  const { prefs, current } = await researchSite(tx, scope);
  const business = progress.business ?? input.business;
  const reviewInput = {
    ...input,
    now: new Date().toISOString(),
    business,
    pages: current?.snapshot?.pages ?? input.pages,
    prior: inventory.map(({ title, keyword, slug }) => ({
      title,
      keyword,
      slug,
      headings: [],
    })),
    ownerFacts: [
      ...new Set([
        ...(prefs?.ownerFacts ?? input.ownerFacts),
        ...(business?.facts.map((f) => f.text) ?? []),
      ]),
    ],
    crossSite: rows.map((r) => r.signature),
  };
  const evidence = required(run.evidence);
  const cacheKey = "review-" + progress.start;
  const prior = run.editorial?.revisions
    .slice()
    .reverse()
    .find((r) => !!r.support)?.support;
  const original = input.target && (await liveSupport(tx, scope, input.target));
  const missing = new Set(
    [prior, original || undefined].flatMap((support) =>
      missingSections(support, prefs?.ownerFacts ?? [], business?.facts ?? []),
    ),
  );
  return {
    ...(missing.size && { missingSections: [...missing] }),
    input: reviewInput,
    localOwnerFacts: prefs?.ownerFacts ?? [],
    corpus,
    plan: required(run.plan),
    draft: required(run.draft),
    evidence: {
      ...evidence,
      site: { ...evidence.site, ownerFacts: reviewInput.ownerFacts },
    },
    key: cacheKey + "-" + progress.passes,
    cacheKey,
    round: progress.patches,
  };
}

export async function reviewPass(
  run: ArticleRun,
  ctx: EditorialContext,
  runtime: ArticleRuntime,
) {
  const progress = { ...required(run.context.verification) };
  const history = structuredClone(required(run.editorial));
  const revision = required(history.revisions.at(-1));
  const previous = history.revisions.at(-2);
  if (
    !ctx.input.citationOriginal &&
    progress.parked &&
    !progress.evidenceRepair &&
    revision.origin === "verify" &&
    previous?.markdown === revision.markdown &&
    previous.report &&
    disputedClaims(previous.report.issues).length
  )
    progress.evidenceRepair = {
      phase: "research",
      revision: previous.revision,
    };
  const recovery = progress.evidenceRepair;
  if (recovery && recovery.phase !== "done") {
    const report = required(
      history.revisions.find((r) => r.revision === recovery.revision)?.report,
    );
    if (recovery.phase === "research") {
      const urls = await disputeSources(ctx, report.issues, runtime);
      progress.evidenceRepair = urls.length
        ? { phase: "read", revision: recovery.revision, urls }
        : { phase: "rewrite", revision: recovery.revision };
      return {
        editorial: history,
        context: { ...run.context, verification: progress },
        step: urls.length
          ? "Reading supporting sources"
          : "Rechecking existing evidence",
        reason: null,
      };
    }
    if (recovery.phase === "read") {
      const evidence = await researchDisputes(
        ctx,
        report.issues,
        recovery.urls,
        runtime,
      );
      progress.evidenceRepair = {
        revision: recovery.revision,
        phase: "rewrite",
      };
      return {
        evidence,
        editorial: history,
        context: { ...run.context, verification: progress },
        step: "Rebuilding disputed sections from verified evidence",
        reason: null,
      };
    }
    const repaired = await rebuildDisputedSections(ctx, report.issues, runtime);
    const draft = synchronizeArticle({ ...ctx, draft: repaired });
    if (draft.markdown !== revision.markdown)
      history.revisions.push(
        snapshot(ctx.plan, draft, "repair", revision.revision + 1, new Date()),
      );
    progress.evidenceRepair = { ...recovery, phase: "done" };
    return {
      draft,
      editorial: history,
      signature: editorialSignature(ctx.plan, draft, ctx.input.keyword),
      context: { ...run.context, verification: progress },
      step: "Checking the revised article",
      reason: null,
    };
  }
  if (progress.rewrite) {
    const { feedback, requestedBy, request } = progress.rewrite;
    const { task, targets } = rewriteTask(ctx, feedback);
    const response = await runtime.model(
      ctx.key + "-rewrite-" + request,
      "patcher",
      task,
    );
    const patch = applyRepair(ctx, targets, response.text ?? "");
    const { plan } = patch;
    const draft = synchronizeArticle({ ...ctx, ...patch });
    const changed =
      patch.draft.markdown !== revision.markdown ||
      plan.title !== revision.title ||
      plan.description !== revision.description;
    if (changed) {
      history.revisions.push({
        ...snapshot(plan, draft, "feedback", revision.revision + 1, new Date()),
        feedback,
        requestedBy,
      });
    } else history.state = "blocked";
    delete progress.rewrite;
    return {
      plan: changed ? plan : ctx.plan,
      draft: changed ? draft : ctx.draft,
      editorial: history,
      signature: changed
        ? editorialSignature(plan, draft, ctx.input.keyword)
        : run.signature,
      context: { ...run.context, verification: progress },
      step: changed
        ? "Verifying the revised draft"
        : "No safe revision returned",
      reason: changed
        ? null
        : "The editor returned no usable changes. Your previous draft is intact. Try more specific feedback or edit it directly.",
    };
  }
  if (
    !ctx.input.citationOriginal &&
    !progress.restored &&
    hasMissingSection(ctx)
  ) {
    const restored = await restoreLinkedSections(ctx, runtime);
    if (restored.draft.markdown !== revision.markdown) {
      const draft = synchronizeArticle({ ...ctx, draft: restored.draft });
      history.revisions.push(
        snapshot(ctx.plan, draft, "repair", revision.revision + 1, new Date()),
      );
      progress.restored = true;
      return {
        draft,
        editorial: history,
        signature: editorialSignature(ctx.plan, draft, ctx.input.keyword),
        context: { ...run.context, verification: progress },
        step: "Checking the restored sections",
        reason: null,
      };
    }
    progress.restored = progress.passes > 0;
  }
  revision.ownerFacts = ctx.input.ownerFacts;
  const focused = !!ctx.input.citationOriginal;
  const deduplicated = focused
    ? ctx.draft
    : await reviewPageReferences(ctx, runtime);
  const markdown = focused
    ? deduplicated.markdown
    : await resolveCitationRedirects({ ...ctx, draft: deduplicated }, runtime);
  const initial = editorialChecks({
    ...ctx,
    draft: { ...deduplicated, markdown },
  });
  if (markdown !== deduplicated.markdown)
    initial.fixes.push(
      "Replaced redirected citations with their verified source URLs.",
    );
  if (deduplicated.markdown !== ctx.draft.markdown)
    initial.fixes.push(
      "Consolidated repeated internal references after checking their context.",
    );
  let normalized = { ...ctx, plan: initial.plan, draft: initial.draft };
  const numeric = initial.issues.filter(
    (i) => i.code === "unsupported_number" && i.severity === "block",
  );
  const invalidScope = initial.issues.some((i) => i.code === "citation_scope");
  const preflight = invalidScope || (!progress.numeric && numeric.length > 0);
  if (!focused && progress.numeric && numeric.length) {
    const trimmed = await editorialRepair(
      normalized,
      runtime,
      numeric,
      "fallback",
    );
    normalized = {
      ...normalized,
      draft: synchronizeArticle({ ...normalized, draft: trimmed.draft }),
    };
    initial.fixes.push(...trimmed.fixes);
  }
  const judged = preflight ? null : await editorialJudge(normalized, runtime);
  const corrected = judged
    ? editorialChecks({ ...normalized, draft: judged.draft })
    : initial;
  const reviewed = { ...ctx, plan: corrected.plan, draft: corrected.draft };
  const issues = preflight
    ? initial.issues
    : [
        ...corrected.issues,
        ...required(judged).issues,
        ...(await liveEvidence(reviewed, runtime, required(judged).claims)),
      ];
  const blocking = issues.filter((i) => i.severity === "block");
  const report: EditorialReport = {
    at: new Date().toISOString(),
    issues,
    score: editorialScore(issues),
    claims: judged?.claims ?? [],
    scores: judged?.scores ?? {},
    fixes: [
      ...new Set([
        ...initial.fixes,
        ...(judged?.fixes ?? []),
        ...corrected.fixes,
      ]),
    ],
  };
  let next = reviewed;
  progress.passes++;
  let retry = false;
  const canRepair =
    blocking.length &&
    !blocking.some((i) => i.code === "unjudged") &&
    progress.passes < passLimit;
  const [interrupted] = judged?.interrupted ?? [];
  const trimmed =
    interrupted &&
    !progress.manual &&
    progress.passes < passLimit &&
    history.revisions.every(
      (r) => r.origin === "writer" || r.origin === "repair",
    ) &&
    blocking.filter((issue) => issue.code === "unjudged").length === 1
      ? removeInterruptedClaim(reviewed, interrupted)
      : undefined;
  if (trimmed) {
    next = {
      ...reviewed,
      draft: synchronizeArticle({ ...reviewed, draft: trimmed }),
    };
    report.fixes.push(
      "Removed one unverified sentence after an interrupted claim check. Rechecking the revised article.",
    );
    retry = true;
  } else if (focused) {
    if (
      canRepair &&
      !invalidScope &&
      !progress.manual &&
      progress.patches < patchLimit
    ) {
      const patch = await writeCitationUpdate(
        ctx.input,
        ctx.evidence,
        runtime,
        blocking,
        progress.patches + 1,
      );
      progress.patches++;
      if (patch.markdown !== reviewed.draft.markdown) {
        next = {
          ...reviewed,
          draft: synchronizeArticle({ ...reviewed, draft: patch }),
        };
        retry = true;
      }
    }
  } else if (
    canRepair &&
    !progress.manual &&
    !progress.evidenceRepair &&
    progress.patches > 0 &&
    disputedClaims(blocking).length
  ) {
    progress.evidenceRepair = {
      phase: "research",
      revision: revision.revision,
    };
    retry = true;
  } else if (canRepair) {
    const mode = repairMode(progress.patches, preflight, blocking);
    const repeated =
      mode === "patch" &&
      revision.origin === "verify" &&
      revision.markdown === previous?.markdown &&
      blocking.every(
        (issue) =>
          issue.code === "unsupported_claim" &&
          issue.passage &&
          previous.report?.issues.some(
            (prior) =>
              prior.severity === "block" &&
              prior.code === issue.code &&
              prior.passage === issue.passage,
          ),
      );
    const trimmed = repeated
      ? await editorialRepair(reviewed, runtime, blocking, "fallback")
      : undefined;
    const repaired =
      trimmed && trimmed.draft.markdown !== reviewed.draft.markdown
        ? trimmed
        : await editorialRepair(
            reviewed,
            runtime,
            preflight ? numeric : blocking,
            mode,
          );
    const patch = { ...reviewed, draft: repaired.draft, plan: repaired.plan };
    next = { ...patch, draft: synchronizeArticle(patch) };
    report.fixes.push(...repaired.fixes);
    if (
      mode === "patch" &&
      (repaired.usedPatch || next.draft.markdown === reviewed.draft.markdown)
    )
      progress.patches++;
    if (mode === "numeric") progress.numeric = true;
    retry =
      mode !== "fallback" || next.draft.markdown !== reviewed.draft.markdown;
  }
  const changed =
    revision.markdown !== next.draft.markdown ||
    revision.title !== next.plan.title ||
    revision.description !== next.plan.description ||
    (revision.slug && revision.slug !== next.plan.slug);
  if (changed) {
    const record = snapshot(
      next.plan,
      next.draft,
      "repair",
      revision.revision + 1,
      new Date(),
    );
    if (retry) revision.report = report;
    else {
      record.report = report;
      record.ownerFacts = ctx.input.ownerFacts;
    }
    history.revisions.push(record);
  } else revision.report = report;
  if (!retry) {
    history.state = blocking.length ? "blocked" : "ready";
    recordSupport(
      required(history.revisions.at(-1)),
      ctx.input,
      ctx.localOwnerFacts ?? ctx.input.ownerFacts,
    );
  }
  return {
    plan: next.plan,
    draft: next.draft,
    editorial: history,
    signature: editorialSignature(next.plan, next.draft, ctx.input.keyword),
    context: { ...run.context, verification: progress },
    step:
      progress.evidenceRepair?.phase === "research"
        ? "Researching disputed claims"
        : retry
          ? "Rechecking editorial repairs"
          : blocking.length
            ? "Needs revision"
            : "Ready for review",
    reason:
      !retry && blocking.length
        ? [...new Set(blocking.map((i) => i.message))].join(" ").slice(0, 800)
        : null,
  };
}
