import type { ResearchCandidate } from "@repo/contracts";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { matches, type ProviderScope } from "./provider-targets";
import { contentIdeas as ideas, type Idea } from "./content-schema";
import type { ResearchRun } from "./research-schema";
import { WorkspaceError, type Tx } from "./tenant";
import { siteProfiles } from "./site-schema";
import { researchSite } from "./research-site";
import { reserveFor } from "./content-order";
import { matchesBlockedTopic, normalizeKeyword } from "./research-choices-math";

export const titleFor = (topic: string) =>
  topic.charAt(0).toUpperCase() + topic.slice(1);
export function inventoryFor(scope: ProviderScope, site: string) {
  return and(matches(scope, ideas), eq(ideas.site, site));
}
export async function readIdeas(tx: Tx, scope: ProviderScope, site: string) {
  return tx
    .select()
    .from(ideas)
    .where(inventoryFor(scope, site))
    .orderBy(desc(ideas.createdAt), asc(ideas.rank), asc(ideas.id));
}
export function availableIdea(row: Idea, blocked: string[]) {
  return (
    (row.status === "approved" ||
      (row.status === "pending" &&
        !row.verification?.reviewRequired &&
        (row.source === "discovery" || row.source === "search"))) &&
    !matchesBlockedTopic(row.keyword, blocked)
  );
}

export async function changeResearchMarket(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  before: { country: string; language: string },
  after: { country: string; language: string },
) {
  if (before.country === after.country && before.language === after.language)
    return;
  const filter = inventoryFor(scope, site);
  const [active] = await tx
    .select({ id: ideas.id })
    .from(ideas)
    .where(and(filter, eq(ideas.status, "scheduled")))
    .limit(1);
  if (active) throw new WorkspaceError(409, "ARTICLE_ACTIVE");
  const outstanding = and(
    filter,
    inArray(ideas.status, ["approved", "pending", "checking", "parked"]),
  );
  await tx
    .update(ideas)
    .set({
      status: "failed",
      position: null,
      reason: `Market changed from ${before.country} (${before.language}) to ${after.country} (${after.language}). Research this topic again for the new market.`,
      changedAt: new Date(),
      volume: null,
      difficulty: null,
      fit: null,
      intent: null,
      verification: null,
    })
    .where(outstanding);
  const [remaining] = await tx
    .select({ id: ideas.id })
    .from(ideas)
    .where(outstanding)
    .limit(1);
  if (remaining) throw new WorkspaceError(403, "OWNER_ONLY");
}
export async function promoteReserve(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  inventory: Idea[],
  rate: number,
  blockedTopics: string[],
  now: Date,
) {
  const rows = reserveFor(
    inventory.filter((row) => availableIdea(row, blockedTopics)),
    rate,
  );
  if (!rows.length) return 0;
  const updated = await tx
    .update(ideas)
    .set({ status: "approved", changedAt: now })
    .where(
      and(
        inventoryFor(scope, site),
        eq(ideas.status, "pending"),
        inArray(
          ideas.id,
          rows.map((i) => i.id),
        ),
      ),
    )
    .returning({ id: ideas.id });
  return updated.length;
}
export async function recordResearchIdeas(
  tx: Tx,
  run: ResearchRun,
  candidates: ResearchCandidate[],
) {
  if (run.request.shadow) return;
  const { workspaceId, projectId, createdAt } = run;
  const site = run.input.profile.url;
  const {
    site: current,
    market,
    stored,
    profile,
  } = await researchSite(tx, run);
  if (
    !current ||
    current.url !== site ||
    !profile ||
    market.country !== run.input.market.country ||
    market.language !== run.input.market.language
  )
    return;
  const settings = stored?.research;
  if (
    run.request.scheduled &&
    (!settings?.enabled ||
      current.content?.pause ||
      settings.authorization !== run.input.authorization)
  )
    return;
  const blocked = settings?.blockedTopics ?? [];
  const rows = candidates.flatMap((c) => {
    if (
      c.status !== "pending" &&
      c.status !== "approved" &&
      !(c.source === "discovery" && c.status === "rejected")
    )
      return [];
    const keyword = normalizeKeyword(c.keyword);
    if (matchesBlockedTopic(keyword, blocked)) return [];
    return [
      {
        workspaceId,
        projectId,
        site,
        runId: run.id,
        source: c.source,
        keyword,
        title: titleFor(keyword),
        status:
          c.reviewRequired && c.status !== "rejected"
            ? ("pending" as const)
            : c.status,
        ...((c.format || c.priority || c.reviewRequired || c.target) && {
          verification: {
            owner: run.requesterId,
            request: run.id,
            authorization: run.input.authorization,
            format: c.format,
            priority: c.priority,
            reviewRequired: c.reviewRequired,
            target: c.target,
          },
        }),
        createdAt,
        rationale: c.reason,
        volume: c.volume,
        difficulty: c.difficulty,
        fit: c.fit,
        intent: c.intent,
        cluster: c.cluster,
        rank: c.rank,
      },
    ];
  });
  if (rows.length) {
    const previous = await tx
      .select({
        keyword: ideas.keyword,
        status: ideas.status,
        destination: sql<
          string | null
        >`coalesce(${ideas.verification}->>'target', ${ideas.verification}#>>'{improvement,url}')`,
      })
      .from(ideas)
      .where(
        and(
          inventoryFor(run, site),
          sql`${ideas.status} not in ('failed','rejected')`,
        ),
      );
    const published = new Set(
      previous.filter((i) => i.status === "published").map((i) => i.keyword),
    );
    const active = previous.filter((i) => i.status !== "published");
    const taken = new Set(active.map((i) => i.keyword));
    const destinations = new Set(active.map((i) => i.destination));
    const fresh = rows.filter((row) => {
      const target = row.verification?.target;
      if (taken.has(row.keyword) || (!target && published.has(row.keyword)))
        return false;
      if (row.status === "rejected") return true;
      if (target && destinations.has(target)) return false;
      if (target) destinations.add(target);
      taken.add(row.keyword);
      return true;
    });
    if (fresh.length)
      await tx.insert(ideas).values(fresh).onConflictDoNothing();
  }
  if (current.content?.pause) return;
  await promoteReserve(
    tx,
    run,
    site,
    await readIdeas(tx, run, site),
    settings?.articlesPerWeek ?? run.input.articlesPerWeek,
    blocked,
    new Date(),
  );
  if (!current.content?.enabled || current.content.check) return;
  await tx
    .update(siteProfiles)
    .set({ contentAt: new Date() })
    .where(
      and(
        matches(run, siteProfiles),
        eq(siteProfiles.url, site),
        sql`${siteProfiles.content}->>'enabled'='true' and ${siteProfiles.content}->>'pause' is null`,
      ),
    );
}
