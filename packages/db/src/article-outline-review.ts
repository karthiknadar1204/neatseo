import { and, eq, sql } from "drizzle-orm";
import type { OutlineChange } from "@repo/contracts";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { matches, type ProviderScope } from "./provider-targets";
import {
  outlineSignature,
  outlineSupport,
  outlineIssues,
  templateOutlineIssues,
} from "./article-writer-plan";
import { WorkspaceError, type Tx } from "./tenant";

export async function changeOutline(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
  change: OutlineChange,
  updatedAt: string,
) {
  const { context, plan, evidence, input } = run;
  const review = context.outlineReview;
  if (
    !review ||
    review.releasedAt ||
    !plan ||
    !evidence ||
    run.draft ||
    run.status !== "paused" ||
    run.stage !== "write" ||
    run.updatedAt.toISOString() !== updatedAt
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const now = new Date(Math.max(Date.now(), +run.updatedAt + 1));
  let step = "Waiting for outline approval";
  let nextAt: Date | null = null;
  if (change.action === "edit-outline") {
    if (review.history.length >= 50)
      throw new WorkspaceError(400, "INVALID_INPUT");
    const gainIndex = plan.sections.findIndex(
      (s) => s.heading === plan.gain.where,
    );
    const gainHeading =
      change.sections.find((s) => s.heading === plan.gain.where)?.heading ??
      change.sections[gainIndex]?.heading;
    if (!gainHeading) throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
    const updated = {
      ...plan,
      gain: { ...plan.gain, where: gainHeading },
      sections: change.sections,
    };
    if (
      templateOutlineIssues(
        change.sections.map((s) => s.heading),
        input.template,
      ).length ||
      outlineSupport(updated, evidence).unsupported ||
      outlineIssues(updated, input).length
    )
      throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
    const linked =
      input.pages.find((p) => p.url === input.target)?.linkedSections ?? [];
    if (
      linked.some(
        (heading, index) => updated.sections[index]?.heading !== heading,
      )
    )
      throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
    review.history.push(structuredClone(plan));
    review.approvedAt = null;
    Object.assign(plan, updated);
  } else if (change.action === "approve-outline") {
    if (review.approvedAt) throw new WorkspaceError(409, "CONTENT_CHANGED");
    review.approvedAt = now.toISOString();
    step = "Outline approved. Start generation to write the draft.";
  } else {
    if (!review.approvedAt) throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
    if (
      change.mode === "agent" &&
      (context.settings.mode !== "agent" || !context.settings.delegate.length)
    )
      throw new WorkspaceError(409, "CONTENT_NOT_READY");
    if (change.mode) context.settings.mode = change.mode;
    review.releasedAt = now.toISOString();
    step = "Writing the article";
    nextAt = now;
  }
  const signature = outlineSignature(
    plan.title,
    plan.sections.map((s) => s.heading),
    input.keyword,
  );
  const [updated] = await tx
    .update(runs)
    .set({
      step,
      nextAt,
      status: nextAt ? "queued" : "paused",
      updatedAt: now,
      context,
      plan,
      signature,
    })
    .where(
      and(
        matches(scope, runs),
        eq(runs.id, run.id),
        eq(runs.status, "paused"),
        sql`date_trunc('milliseconds',${runs.updatedAt})=${updatedAt}::timestamptz`,
      ),
    )
    .returning({ id: runs.id });
  if (!updated) throw new WorkspaceError(409, "CONTENT_CHANGED");
  return step;
}
