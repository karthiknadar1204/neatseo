import type {
  CurrentUser,
  LaunchAutomation,
  SetupLaunch,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import type { Site } from "./inventory";
import { WorkspaceError, type Tx } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { siteProfiles } from "./site-schema";
import { initialContent } from "./content-view";
import { setPublishing } from "./publication-policy";
import { researchService } from "./research-service";
import { researchSite } from "./research-site";
import { saveRankSchedule } from "./keyword-service";
import { day } from "./keyword-rules";
import { articleRuns } from "./article-schema";
import { researchRuns } from "./research-schema";
import { progress } from "./content-cycle";

export async function applyLaunch(
  tx: Tx,
  database: Database,
  scope: ProviderScope,
  actor: CurrentUser,
  site: Site,
  vault: string | undefined,
  policy: LaunchAutomation,
  authorization: string,
) {
  const repo = site.setup?.repository;
  const { stored, market } = await researchSite(tx, scope);
  if (!repo?.canPublish || site.content?.pause || repo.ownerId !== actor.id)
    throw new WorkspaceError(409, "SETUP_CHANGED");
  const now = new Date();
  const current =
    site.content?.site === site.url
      ? site.content
      : initialContent(site.url, actor.id);
  await setPublishing(tx, scope, site, actor.id, {
    action: "publishing",
    mode: policy.publishing,
    branch: repo.branch,
    repositoryId: repo.repositoryId,
    installationId: repo.installationId,
  });
  await researchService(database, actor, scope, vault).scheduleIn(
    tx,
    {
      articlesPerWeek: policy.articlesPerWeek,
      enabled: policy.research !== false,
      policy: stored?.research?.policy ?? "default",
    },
    new Date(+now + 4 * day),
  );
  await saveRankSchedule(tx, scope, actor.id, vault, market, {
    enabled: policy.ranking,
    cadence: "weekly",
    competitors: stored?.competitors ?? [],
  });
  await tx
    .update(siteProfiles)
    .set({
      content: {
        ...current,
        enabled: true,
        enabledAt: now.toISOString(),
        owner: actor.id,
        authorization,
        improvements: policy.improvements,
      },
      contentAt: now,
    })
    .where(matches(scope, siteProfiles));
}

export async function firstArticle(
  tx: Tx,
  scope: ProviderScope,
  id: string,
): Promise<Pick<SetupLaunch, "status" | "stage" | "article"> | null> {
  const r = articleRuns;
  const [row] = await tx
    .select({
      id: r.id,
      status: r.status,
      reason: r.reason,
      step: r.step,
      nextAt: r.nextAt,
      enabled: sql<boolean>`${siteProfiles.content}->>'enabled'='true'`,
      pause: sql<string | null>`${siteProfiles.content}#>>'{pause,reason}'`,
      scheduledCheck: siteProfiles.contentAt,
      delegated: sql<boolean>`${r.task} is not null`,
      title: sql<string>`coalesce(${r.plan}->>'title',${r.input}->>'keyword')`,
      review: sql<string | null>`${r.editorial}->>'state'`,
      native: sql<string | null>`${r.context}#>>'{native,view,status}'`,
      publication: sql<
        string | null
      >`${r.context}#>>'{publication,view,status}'`,
      live: sql<string | null>`${r.context}#>>'{publication,live,status}'`,
      url: sql<string | null>`${r.context}#>>'{publication,live,url}'`,
    })
    .from(r)
    .innerJoin(siteProfiles, matches(scope, siteProfiles))
    .innerJoin(
      researchRuns,
      and(matches(scope, researchRuns), eq(researchRuns.id, id)),
    )
    .where(
      and(
        matches(scope, r),
        sql`${r.input}#>>'{profile,url}'=${researchRuns.input}#>>'{profile,url}'`,
        sql`${r.createdAt}>=${researchRuns.createdAt}`,
        sql`${r.status}<>'cancelled'`,
        sql`${r.editorial}->>'state' is distinct from 'discarded'`,
        sql`coalesce(${r.context}#>>'{publication,view,status}','') not in ('rolled-back','closed','empty')`,
      ),
    )
    .orderBy(
      sql`case when ${r.context}#>>'{publication,live,status}'='live' and ${r.context}#>>'{publication,view,status}'='merged' then ${r.createdAt} end asc nulls last`,
      sql`(${r.status}='parked') asc`,
      sql`${r.createdAt} desc, ${r.id} desc`,
    )
    .limit(1);
  if (!row) return null;
  if (row.status === "parked") {
    const check = row.enabled && !row.pause ? row.scheduledCheck : null;
    return {
      status: "waiting",
      stage: "writing",
      article: {
        id: row.id,
        title: row.title,
        url: null,
        detail:
          row.pause ??
          (row.enabled
            ? "Topic set aside. Neatseo will check the queue for another eligible topic automatically."
            : "Topic set aside. Automatic writing is off."),
        ...(check && { nextCheck: check.toISOString() }),
      },
    };
  }
  const live = row.live === "live" && row.publication === "merged";
  const current = progress(row);
  const retry = row.status === "queued" && !!row.reason && !!row.nextAt;
  return {
    status: live
      ? "complete"
      : retry ||
          row.status === "waiting" ||
          current.stage === "blocked" ||
          current.stage === "review"
        ? "waiting"
        : "running",
    stage: live
      ? "live"
      : row.publication || row.native
        ? "publishing"
        : "writing",
    article: {
      id: row.id,
      title: row.title,
      detail: live
        ? "Your article is live."
        : current.stage === "writing" && row.status !== "waiting" && !retry
          ? row.step || current.reason
          : current.reason,
      ...((row.status === "waiting" || retry) && row.nextAt && !row.delegated
        ? { nextCheck: row.nextAt.toISOString() }
        : {}),
      url: live ? row.url : null,
    },
  };
}
