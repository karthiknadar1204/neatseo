import { currentReview } from "./article-review-state";
import { priorStarts } from "./article-recovery";
import type { ContentDashboard, ContentItem } from "@repo/contracts";
import { articleRuns } from "./article-schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { contentHealth, type ZeroCheck } from "./content-health";
import { contentObservations } from "./content-observations";
import { revalidateImprovement } from "./improvements";
import { contentCycle } from "./content-cycle";
import { contentTiming } from "./content-timing";
import {
  orderQueue,
  relevantPriority,
  demandScore,
  preflight,
  nextPick,
} from "./content-order";
import { researchInput } from "./research-input";
import { auditEvents } from "./workspace-schema";
import type { ContentSettings } from "./content-schema";

export function initialContent(site: string, owner: string): ContentSettings {
  return {
    site,
    owner,
    enabled: false,
    authorization: "",
    pause: null,
    resumedAt: null,
    alerts: {},
    quietDays: [],
    earliest: null,
    message: null,
    check: null,
  };
}
export function asDate(value: string | null) {
  return value ? new Date(value) : null;
}
export async function contentState(
  tx: Tx,
  scope: ProviderScope,
  actor: string,
  vault: string | undefined,
  now: Date,
  confirmed: ZeroCheck | null,
) {
  const research = await researchInput(tx, scope, actor, vault, now);
  const { site, shared, ideas, settings, input } = research;
  const config =
    site?.content?.site === site?.url && site?.content
      ? structuredClone(site.content)
      : {
          ...initialContent(site?.url ?? shared?.url ?? "", actor),
          ...shared?.content,
        };
  const observations = await contentObservations(tx, scope, now);
  const alarm = contentHealth(
    observations,
    now,
    asDate(config.resumedAt),
    confirmed,
  );
  const active = ideas.find((i) => i.status === "scheduled");
  const priority = site?.setup?.editorial?.priority;
  const queue = orderQueue(ideas, priority);
  const checks = new Map<string, string>();
  const published = ideas.filter(
    (i) => i.status === "published" || i.status === "review",
  );
  const pages = [
    ...(input?.history.pages ?? []),
    ...observations.articles.map((a) => ({
      title: a.title,
      url: a.page,
      keywords: [],
    })),
  ];
  if (input)
    for (const row of queue) {
      const plan = row.verification?.improvement;
      const reason =
        plan && row.verification?.automatic && !config.improvements
          ? "Automatic edits to existing pages are turned off."
          : plan &&
              !(await revalidateImprovement(
                tx,
                scope,
                now,
                row.id,
                plan,
                row.verification?.citation,
              ))
            ? "The page or its evidence changed. Reassess the update."
            : preflight(row, input.profile, { ...input.history, pages });
      if (reason) checks.set(row.id, reason);
    }
  const eligible = queue.filter((i) => !checks.has(i.id));
  const selection = nextPick(
    queue,
    ideas,
    now,
    checks,
    config.check?.refused ?? 0,
    priority,
  );
  const next = active ?? selection.next;
  const ordered =
    next && !active ? [next, ...eligible.filter((i) => i !== next)] : eligible;
  const timeZone = (site ?? shared)?.timeZone || "UTC";
  const pending = published
    .filter((i) => i.status === "review")
    .map((i) => i.id);
  const waiting = pending.length
    ? await tx
        .selectDistinctOn([articleRuns.ideaId], {
          review: currentReview(site?.setup?.editorial?.ownerFacts ?? [])
            .review,
          publishing: sql<boolean>`
            ${articleRuns.context}#>>'{native,view,status}' in ('queued','running')
            or ${articleRuns.context}#>>'{publication,view,status}' in ('queued','running','checking')
            or (${articleRuns.context}#>>'{publication,view,autoMerge}'='true'
              and ${articleRuns.context}#>>'{publication,view,status}' in ('open','ready'))
            or (${articleRuns.context}#>>'{publication,view,status}'='merged'
              and ${articleRuns.context}#>>'{publication,live,status}' in ('pending','checking'))`,
        })
        .from(articleRuns)
        .where(
          and(
            matches(scope, articleRuns),
            eq(articleRuns.status, "completed"),
            inArray(articleRuns.ideaId, pending),
          ),
        )
        .orderBy(
          articleRuns.ideaId,
          desc(articleRuns.createdAt),
          desc(articleRuns.id),
        )
    : [];
  const pendingReview =
    pending.length -
    waiting.filter((r) => r.review === "approved" || r.review === "discarded")
      .length;
  const nextCheck = site?.contentAt ?? asDate(shared?.contentAt ?? null);
  const earlierStarts = await priorStarts(tx, scope, config.site, now);
  const timing = contentTiming(observations, {
    nextCheck,
    now,
    timeZone,
    quietDays: config.quietDays,
    articlesPerWeek: settings.articlesPerWeek,
    starts: ideas.flatMap((i) => (i.startedAt ? [i.startedAt] : [])),
    earlierStarts,
    active:
      !!active ||
      !!site?.setup?.githubJob ||
      waiting.some((row) => row.publishing),
    paused: !!config.pause || !!alarm,
    pendingReview:
      (site?.setup?.editorial?.review ?? shared?.review) ? pendingReview : 0,
    earliest: asDate(config.earliest),
    count: config.enabled ? ordered.length : 0,
  });
  const dates = new Map(
    ordered.map((i, n) => [i.id, timing.dates[n]?.toISOString() ?? null]),
  );
  const rest = ideas.filter((i) => i.status !== "approved");
  const displayed = [
    ...ordered,
    ...queue.filter((i) => checks.has(i.id)),
    ...rest,
  ];
  const titles = [
    ...new Set([
      ...pages.flatMap((p) => (p.title ? [p.title] : [])),
      ...published.map((i) => i.title),
    ]),
  ];
  return {
    scope,
    actor,
    now,
    config,
    observations,
    pendingReview,
    alarm,
    research,
    active,
    queue,
    checks,
    nextCheck,
    first: selection.first,
    selectionReason: active ? null : (selection.reason ?? null),
    next,
    displayed,
    dates,
    timing,
    timeZone,
    titles,
  };
}
export type ContentState = Awaited<ReturnType<typeof contentState>>;
function refillStatus(
  state: ContentState,
  active: boolean,
  canManage: boolean,
): ContentDashboard["schedule"]["replenishment"] {
  const { settings, readiness, stored, refillPolicy } = state.research;
  if (state.config.pause || state.alarm)
    return {
      state: "paused",
      reason: "Automatic research is paused.",
      nextAt: null,
    };
  if (active)
    return {
      state: "running",
      reason: "Research is checking new topics.",
      nextAt: null,
    };
  if (!settings.enabled)
    return { state: "off", reason: "Automatic research is off.", nextAt: null };
  const blocker = canManage && readiness.blockers[0];
  if (blocker || !stored?.researchAt)
    return {
      state: "blocked",
      reason: blocker || "Check automatic research settings.",
      nextAt: null,
    };
  const nextAt = stored.researchAt.toISOString();
  if (stored.researchAt <= state.now)
    return { state: "due", reason: "The next research check is due.", nextAt };
  if (
    readiness.backoffUntil &&
    Date.parse(readiness.backoffUntil) > +state.now &&
    !refillPolicy.immediate
  )
    return {
      state: "backoff",
      reason:
        "Research checks are less frequent after two searches found no new topics.",
      nextAt,
    };
  return {
    state: "scheduled",
    reason: "Automatic research checks for new topics.",
    nextAt,
  };
}

export async function present(
  tx: Tx,
  state: ContentState,
  canManage: boolean,
): Promise<ContentDashboard> {
  const {
    scope,
    config,
    alarm,
    research,
    queue,
    checks,
    displayed,
    dates,
    next,
    timeZone,
    timing,
  } = state;
  const { readiness, settings, stored } = research;
  const priority = canManage
    ? (research.site?.setup?.editorial?.priority ?? null)
    : null;
  const tracked = new Map(research.measurements.map((m) => [m.keyword, m]));
  const items = displayed.map((row): ContentItem => {
    const {
      site: _site,
      verification: _verification,
      workspaceId: _workspace,
      projectId: _project,
      changedAt: _changed,
      ...item
    } = row;
    const measured = ["scheduled", "review", "published"].includes(item.status)
      ? tracked.get(item.keyword)
      : undefined;
    const volume = measured?.volume ?? item.volume;
    const difficulty = measured?.difficulty ?? item.difficulty;
    const goal = relevantPriority(row, priority);
    return {
      ...item,
      format: row.verification?.format,
      priorityReason: goal
        ? "Matches your " +
          (goal.kind === "decision" ? "buyer decision" : goal.kind) +
          " priority — " +
          goal.text
        : null,
      destination:
        row.verification?.improvement?.url ?? row.verification?.target ?? null,
      needsDecision:
        item.status === "pending" && !!row.verification?.reviewRequired,
      visibilityChecks: row.verification?.visibilityChecks,
      improvement: row.verification?.improvement ?? null,
      selectionReason:
        next?.id === row.id && !state.active
          ? state.selectionReason
          : (row.verification?.selectionReason ?? null),
      volume,
      difficulty,
      intent: item.intent ?? measured?.intent ?? null,
      score: demandScore({ volume, difficulty }),
      createdAt: row.createdAt.toISOString(),
      startedAt: row.startedAt?.toISOString() ?? null,
      expectedAt: dates.get(row.id) ?? row.startedAt?.toISOString() ?? null,
      blocked: checks.get(row.id) ?? null,
    };
  });
  const events = canManage
    ? await tx
        .select({ at: auditEvents.createdAt, text: auditEvents.subject })
        .from(auditEvents)
        .where(
          and(
            matches(scope, auditEvents),
            eq(auditEvents.action, "content.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(60)
    : [];
  const activity: ContentDashboard["activity"] = events.map((e) => ({
    at: e.at.toISOString(),
    text: e.text,
    ideaId: null,
  }));
  for (const item of items)
    if (item.runId)
      activity.push({
        at: item.createdAt,
        text: "Research considered " + item.keyword,
        ideaId: item.id,
      });
  activity.sort((a, b) => b.at.localeCompare(a.at));
  const measured = items.filter(
    (row) =>
      ["approved", "scheduled", "review", "published"].includes(row.status) &&
      (row.volume ?? 0) > 0,
  );
  const pauseReason = config.pause?.reason ?? alarm?.reason ?? null;
  const cycle = await contentCycle(tx, state, canManage);
  return {
    canManage,
    ...(canManage && {
      disabledTypes: research.site?.setup?.editorial?.disabledTypes ?? [],
    }),
    priority,
    items,
    nextId: next?.id ?? null,
    activity: activity.slice(0, 60),
    counts: {
      approved: readiness.approved,
      measured: measured.length,
      monthlySearches: measured.reduce(
        (total, row) => total + (row.volume ?? 0),
        0,
      ),
      available: queue.length - checks.size,
      pending: readiness.inventory - readiness.approved,
      target: readiness.target,
      total: readiness.inventory,
      backlog: readiness.backlog,
    },
    schedule: {
      cycle,
      canWriteNow:
        canManage &&
        timing.canWriteNow &&
        !config.check &&
        next?.status === "approved" &&
        !readiness.blockers.length,
      asOf: state.now.toISOString(),
      spacingDays: timing.spacingDays,
      startHold: pauseReason ?? timing.hold,
      startsThisWeek: timing.startsThisWeek.map((date) => date.toISOString()),
      domainRating: research.input?.lastRating ?? null,
      replenishment: refillStatus(state, cycle.activeResearch, canManage),
      enabled: config.enabled,
      refill: settings.enabled,
      articlesPerWeek: settings.articlesPerWeek,
      quietDays: config.quietDays,
      timeZone,
      paused: !!pauseReason,
      pauseReason,
      pausedAt: config.pause?.at ?? null,
      resumedAt: config.resumedAt,
      nextCheck: state.nextCheck?.toISOString() ?? null,
      researchAt: stored?.researchAt?.toISOString() ?? null,
      stage: timing.stage,
      indexingSample: timing.indexingSample,
      quota: timing.quota,
      usedThisWeek: timing.usedThisWeek,
      usageNote: timing.usageNote,
      reason: pauseReason ?? timing.hold ?? config.message ?? timing.reason,
      nextAt: timing.nextAt?.toISOString() ?? null,
      open: config.enabled ? timing.open.map((d) => d.toISOString()) : [],
      blockers: canManage ? readiness.blockers : [],
      busy: !!config.check || items.some((i) => i.status === "checking"),
    },
  };
}
