import { automationSettings, researchHold } from "./content-continuation";

import { holdResearch, type ContentSource } from "./content-jobs";
import { recordResearchIdeas } from "./content-store";
import { and, eq, lte, sql } from "drizzle-orm";
import type { Database } from "./index";
import type { KeywordProvider } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { researchInput } from "./research-input";
import { researchRuns as runs } from "./research-schema";
import { researchService } from "./research-service";
import { researchProvider } from "./research-provider";
import {
  ResearchPaused,
  ResearchInterrupted,
  ResearchWaiting,
} from "./research-pause";
import { decideResearch } from "./research-decisions";

import { setupActor, setupService } from "./setup";
import { spendingAccess } from "./provider-access";

export async function dueResearchProjects(database: Database) {
  const { rows } = await database.db.execute<{ projectId: string }>(
    sql`select "projectId" from neatseo.research_due(null)`,
  );
  return rows.map((r) => r.projectId);
}
export async function runResearchJob(
  database: Database,
  vault: string,
  projectId: string,
  provider: KeywordProvider,
  source: ContentSource,
) {
  const { rows } = await database.db.execute<
    ProviderScope & { actorId: string }
  >(sql`select * from neatseo.research_due(${projectId})`);
  const entry = rows[0];
  if (!entry) return false;
  const { workspaceId, actorId } = entry;
  const scope = { workspaceId, projectId };
  const actor = await setupActor(database, actorId);
  if (!actor) return false;
  const access = spendingAccess(database, actor, workspaceId, projectId);
  await researchService(database, actor, scope, vault).due();
  const match = matches(scope, runs);
  const held = () => ({
    status: "queued" as const,
    step: null,
    reason: researchHold,
    nextAt: new Date(Date.now() + 86400000),
  });
  const lease = new Date(Date.now() + 300000);
  const run = await access("spend.write", async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(match, lte(runs.nextAt, new Date())))
      .for("update");
    if (!row) return;
    const { input, site, readiness, settings } = await researchInput(
      tx,
      scope,
      actorId,
      vault,
      new Date(),
    );
    if (!site) return;
    const blocked = row.request.shadow
      ? readiness.comparisonBlockers
      : readiness.blockers;
    const where = and(match, eq(runs.id, row.id));
    if (
      row.request.scheduled &&
      settings.enabled &&
      site.setup?.githubJob &&
      !site.content?.pause
    ) {
      await tx
        .update(runs)
        .set({
          status: "queued",
          step: "Waiting for GitHub reinspection",
          nextAt: new Date(Date.now() + 5 * 60000),
        })
        .where(where);
      return;
    }
    if (row.request.scheduled && settings.enabled && site.content?.pause) {
      await tx.update(runs).set(held()).where(where);
      return;
    }
    if (
      !input ||
      blocked.length ||
      actorId !== row.requesterId ||
      input.profile.url !== row.input.profile.url ||
      input.profile.priority?.kind !== row.input.profile.priority?.kind ||
      input.profile.priority?.text !== row.input.profile.priority?.text ||
      JSON.stringify(input.profile.disabledTypes ?? []) !==
        JSON.stringify(row.input.profile.disabledTypes ?? []) ||
      input.authorization !== row.input.authorization ||
      JSON.stringify(input.profile.blockedTopics) !==
        JSON.stringify(row.input.profile.blockedTopics) ||
      input.market.country !== row.input.market.country ||
      input.market.language !== row.input.market.language ||
      (row.request.scheduled && !settings.enabled)
    ) {
      const [failed] = await tx
        .update(runs)
        .set({
          status: "failed",
          nextAt: null,
          finishedAt: new Date(),
          step: null,
          reason:
            blocked[0] ??
            "Research settings changed. Review the project before starting again.",
        })
        .where(where)
        .returning();
      if (failed?.result)
        await recordResearchIdeas(tx, failed, failed.result.candidates);
      return;
    }
    const [claimed] = await tx
      .update(runs)
      .set({
        status: "running",
        reason: null,
        nextAt: lease,
        step: row.step ?? "Reviewing Search Console demand",
      })
      .where(where)
      .returning();
    return claimed;
  });
  if (!run) return false;
  const where = and(match, eq(runs.id, run.id), eq(runs.nextAt, lease));
  async function fail(reason: string) {
    await access("spend.write", async (tx) => {
      const [failed] = await tx
        .update(runs)
        .set({
          status: "failed",
          reason,
          step: null,
          nextAt: null,
          finishedAt: new Date(),
        })
        .where(where)
        .returning();
      if (failed?.result)
        await recordResearchIdeas(tx, failed, failed.result.candidates);
    });
    return false;
  }
  if (
    run.request.scheduled &&
    (await holdResearch(database, actor, scope, vault, source))
  ) {
    await access("spend.write", async (tx) => {
      const config = await automationSettings(tx, scope);
      await tx
        .update(runs)
        .set(config?.pause ? held() : { nextAt: new Date() })
        .where(where);
    });
    return false;
  }
  if (!run.request.shadow) {
    const { setup } = await setupService(database, actor, scope).current();
    const repo = setup.repository;
    const accessStatus = repo ? await source.check(repo) : "missing";
    if (accessStatus === "unknown") {
      await access("spend.write", (tx) =>
        tx
          .update(runs)
          .set({
            status: "queued",
            step: "Waiting for GitHub access verification",
            nextAt: new Date(Date.now() + 5 * 60000),
          })
          .where(where),
      );
      return false;
    }
    if (accessStatus !== "ready") {
      return fail(
        "Recheck the GitHub repository and its write access before research.",
      );
    }
  }
  let outcome;
  try {
    outcome = await decideResearch(
      run,
      researchProvider(database, actor, scope, vault, provider, run),
    );
  } catch (error) {
    if (error instanceof ResearchWaiting) {
      const now = Date.now();
      const nextAt = new Date(
        Math.min(now + 60000, Math.max(now + 2000, +error.nextAt)),
      );
      await access("spend.write", (tx) =>
        tx.update(runs).set({ nextAt, step: error.message }).where(where),
      );
      return false;
    }
    if (error instanceof ResearchPaused) {
      await access("spend.write", (tx) =>
        tx.update(runs).set({ nextAt: new Date() }).where(where),
      );
      return true;
    }
    if (error instanceof ResearchInterrupted) return fail(error.message);
    const reason =
      error instanceof Error &&
      error.message.startsWith("All initial suggestions failed")
        ? "The keyword provider returned no usable responses. Review the receipts."
        : "Research stopped before qualification finished. Review the provider receipts.";
    return fail(reason);
  }
  await access("spend.write", async (tx) => {
    if (run.request.scheduled) {
      if ((await automationSettings(tx, scope))?.pause) {
        await tx.update(runs).set(held()).where(where);
        return;
      }
    }
    const [saved] = await tx
      .update(runs)
      .set({ ...outcome, step: null, nextAt: null, finishedAt: new Date() })
      .where(where)
      .returning({ id: runs.id });
    if (saved && outcome.result)
      await recordResearchIdeas(tx, run, outcome.result.candidates);
  });
  return false;
}
