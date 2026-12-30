import { currentReview } from "./article-review-state";
import type { ContentCycle } from "@repo/contracts";
import { sql } from "drizzle-orm";
import { articleRuns as articles } from "./article-schema";
import type { ContentState } from "./content-view";
import { matches } from "./provider-targets";
import { researchRuns as research } from "./research-schema";
import { quietWindow } from "./content-timing";
import { day } from "./keyword-rules";
import { required, type Tx } from "./tenant";

type Activity = {
  id: string;
  status: string;
  reason: string | null;
  review: string | null;
  native: string | null;
  publication: string | null;
  live: string | null;
};

export function progress(
  job: Activity,
): Pick<ContentCycle, "stage" | "reason"> {
  const { status, review, native, publication, live } = job;
  if (status !== "completed") {
    if (["queued", "running", "waiting"].includes(status))
      return {
        stage: "writing",
        reason:
          job.reason ??
          (review === "checking"
            ? "Checking the draft against its sources."
            : "Preparing evidence, writing and checking the draft."),
      };
    return {
      stage: "blocked",
      reason: job.reason ?? "Check the interrupted draft before continuing.",
    };
  }
  if (publication === "merged") {
    if (live === "failed")
      return { stage: "blocked", reason: "Review the live page checks." };
    return {
      stage: "verification",
      reason: "Checking the deployed page and links.",
    };
  }
  if (review === "blocked")
    return {
      stage: "blocked",
      reason:
        "Open the editorial review to resolve unsupported claims or other required changes.",
    };
  if (publication) {
    if (["stale", "failed", "conflict", "blocked"].includes(publication))
      return { stage: "blocked", reason: "Review GitHub publication checks." };
    return {
      stage: "publication",
      reason: "Waiting for GitHub checks or merge.",
    };
  }
  if (native) {
    if (["failed", "stale"].includes(native))
      return {
        stage: "blocked",
        reason: "Check the website build before continuing.",
      };
    return native === "ready"
      ? { stage: "review", reason: "The website preview is ready for review." }
      : {
          stage: "implementation",
          reason: "Building and checking the website preview.",
        };
  }
  if (review === "checking")
    return {
      stage: "writing",
      reason: "Checking the draft against its sources.",
    };
  return {
    stage: "review",
    reason:
      review === "approved"
        ? "The approved article is ready for implementation."
        : "Review the draft and editorial checks.",
  };
}

export async function cycleOverview(
  tx: Tx,
  state: Pick<
    ContentState,
    "scope" | "config" | "alarm" | "now" | "timeZone" | "research"
  >,
) {
  const { scope, config, alarm } = state;
  const { rows } = await tx.execute<{
    current: Activity | null;
    verified: number;
    latest: string | null;
    last: string | null;
    researching: boolean;
    cost: number;
    statuses: string[];
    unverified: number;
    started: string | null;
  }>(sql`
    with work as (
      select id,idea_id,status,reason,created_at,updated_at,
        context#>>'{publication,view,createdAt}' as requested,
        ${currentReview(state.research.site?.setup?.editorial?.ownerFacts ?? []).review} as review, context#>>'{native,view,status}' as native,
        context#>>'{publication,view,status}' as publication,
        context#>>'{publication,live,status}' as live,
        context#>>'{publication,live,verifiedAt}' as verified,
        coalesce((context#>>'{native,view,costMicros}')::bigint,0)+
        coalesce((context#>>'{publication,view,costMicros}')::bigint,0)+
        (select coalesce(sum((r->>'costMicros')::bigint),0)
          from jsonb_each(memo) m,jsonb_array_elements(m.value->'receipts') r) as cost
      from ${articles} where ${matches(scope, articles)} and input#>>'{profile,url}'=${config.site}
    ), latest as (
      select distinct on (idea_id) * from work order by idea_id,created_at desc,id desc
    ), focus as (
      select id,status,reason,review,native,publication,live from latest
      where status not in ('parked','cancelled') and review is distinct from 'discarded'
        and coalesce(publication,'') not in ('rolled-back','closed','empty')
        and coalesce(live,'') not in ('live','rolled-back','removed')
      order by (status in ('running','queued','waiting')) desc,
        (coalesce(native,'') in ('running','queued') or coalesce(publication,'') in ('running','queued','checking','merged')) desc,updated_at desc,id desc limit 1
    ), history as (
      select max(finished_at) filter(where status='completed' and request->>'shadow' is distinct from 'true') as last,
        coalesce(bool_or(status in ('running','queued') and request->>'shadow' is distinct from 'true'),false) as researching,
        sum((select coalesce(sum((r->>'costMicros')::bigint),0) from
          jsonb_each(checkpoints) c,jsonb_array_elements(c.value->'receipts') r
          where r->>'cached' is distinct from 'true')) as cost
      from ${research} where ${matches(scope, research)} and input#>>'{profile,url}'=${config.site}
    )
    select (select to_jsonb(focus) from focus) as current,
      array(select status from work where status not in ('parked','cancelled') order by created_at desc,id desc limit 10) as statuses,
      (select count(*)::int from latest where requested::timestamptz<=${new Date(+state.now - 2 * day)}
         and publication not in ('closed','rolled-back','empty') and verified is null) as unverified,
      max(created_at)::text as started,
      count(*) filter(where live='live' and publication='merged')::int as verified,
      max(verified) filter(where live='live' and publication='merged') as latest,
      (select last::text from history) as last, (select researching from history) as researching,
      (coalesce(sum(cost),0)+coalesce((select cost from history),0))::float8 as cost from work
  `);
  const row = required(rows[0]);
  const warnings: string[] = [];
  const { now } = state;
  if (!config.pause && !alarm) {
    const quiet = quietWindow(config.quietDays, state.timeZone);
    const since = new Date(+now - day / 4);
    if (row.unverified && +quiet(now) === +now && +quiet(since) === +since)
      warnings.push(
        "Still awaiting deployment after 48 hours. Check the pull request and public URL in Articles.",
      );
    const streak = row.statuses.findIndex(
      (s) => s !== "failed" && s !== "uncertain",
    );
    const failures = streak < 0 ? row.statuses.length : streak;
    if (failures >= 2)
      warnings.push(
        "Check the provider receipts for " +
          failures +
          " consecutive interrupted articles.",
      );
    if (
      config.enabled &&
      config.enabledAt &&
      +now - Date.parse(config.enabledAt) >= 7 * day &&
      (!row.started || +now - Date.parse(row.started) >= 14 * day)
    )
      warnings.push(
        row.started
          ? "No article has started in two weeks. Check the queue and provider access."
          : "Writing has been enabled for a week without starting an article. Check the queue and provider access.",
      );
  }
  return { row, warnings };
}

export async function contentCycle(
  tx: Tx,
  state: ContentState,
  canManage: boolean,
): Promise<ContentCycle> {
  const { config, pendingReview, alarm, timing } = state;
  const { row, warnings } = await cycleOverview(tx, state);
  const cycle = (
    stage: ContentCycle["stage"],
    reason: string,
    articleId: string | null,
  ): ContentCycle => ({
    warnings,
    stage,
    reason,
    articleId,
    pendingReview,
    verified: row.verified,
    latestVerifiedAt: row.latest,
    lastResearchAt: row.last ? new Date(row.last).toISOString() : null,
    activeResearch: row.researching,
    costMicros: row.cost,
    improvements: config.improvements === true,
  });
  const pause = config.pause ?? alarm;
  if (pause) return cycle("paused", pause.reason, row.current?.id ?? null);
  if (row.current) {
    const { stage, reason } = progress(row.current);
    return cycle(stage, reason, row.current.id);
  }
  if (config.check?.writeNow)
    return cycle("queue", "Checking the selected topic before writing.", null);
  if (row.researching)
    return cycle("research", "Research is replenishing the queue.", null);
  if (!config.enabled && !state.research.settings.enabled && !config.check)
    return cycle("off", "Automatic scheduling and research are off.", null);
  const blocker = state.research.readiness.blockers[0];
  if (canManage && blocker) return cycle("blocked", blocker, null);
  if (state.next || config.check)
    return cycle(
      "queue",
      timing.hold ?? "Checking the next eligible topic.",
      null,
    );
  if (row.verified)
    return cycle(
      "monitoring",
      "Tracking verified pages in Search Console.",
      null,
    );
  return cycle(
    "queue",
    config.message ?? "Waiting for an eligible topic.",
    null,
  );
}
