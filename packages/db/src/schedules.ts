import { isDeepStrictEqual } from "node:util";
import {
  nextDates,
  schedule,
  type ScheduleInput,
  type ScheduleAction,
  type Timing,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { required, WorkspaceError, type Tx } from "./tenant";
import { serviceGrants } from "./workspace-schema";
import { siteProfiles } from "./site-schema";
import { holds, quotes } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { schedules, type PlannedQuestion } from "./schedule-schema";

type Quote = typeof quotes.$inferSelect;

export async function scheduleAccess(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select({
      hostname: siteProfiles.hostname,
      timeZone: siteProfiles.timeZone,
      permission: serviceGrants.projectId,
      paused: sql<boolean>`${siteProfiles.content}->>'pause' is not null`,
      verified: sql<boolean>`neatseo.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
    })
    .from(siteProfiles)
    .leftJoin(serviceGrants, matches(scope, serviceGrants))
    .where(matches(scope, siteProfiles));
  const blocked = !site?.verified
    ? "SITE_VERIFICATION_REQUIRED"
    : site.paused
      ? "GLOBAL_PAUSE"
      : !site.permission
        ? "MONITORING_REQUIRED"
        : null;
  return { site, blocked };
}

async function permission(tx: Tx, scope: ProviderScope) {
  const { site, blocked } = await scheduleAccess(tx, scope);
  if (blocked) throw new WorkspaceError(409, blocked);
  return { hostname: required(site).hostname };
}

export async function scheduleList(tx: Tx, scope: ProviderScope, id?: string) {
  const items = await tx
    .select({
      id: schedules.id,
      quoteId: schedules.quoteId,
      timing: schedules.timing,
      status: schedules.status,
      missed: schedules.missed,
      nextDueAt: schedules.nextDueAt,
      capMicros: schedules.capMicros,
      monthlyLimitMicros: schedules.monthlyLimitMicros,
      spentMicros:
        sql<number>`neatseo.schedule_commitment(${schedules.id})`.mapWith(
          Number,
        ),
      reason: schedules.reason,
      data: quotes.data,
      occurrences: sql`(select coalesce(jsonb_agg(jsonb_build_object('dueAt',o.due_at,'startedAt',o.started_at,'status',o.status,'reason',o.reason,'checkId',o.check_id,'progress',neatseo.run_progress(c.comparison_id)) order by o.due_at desc),'[]') from
 (select * from schedule_occurrences so where so.workspace_id=${scope.workspaceId} and so.project_id=${scope.projectId} and so.schedule_id=${schedules.id} order by due_at desc limit 12) o
 left join checks c on o.check_id=c.id and c.workspace_id=o.workspace_id and c.project_id=o.project_id)`,
    })
    .from(schedules)
    .innerJoin(
      quotes,
      and(matches(scope, quotes), eq(quotes.id, schedules.quoteId)),
    )
    .where(
      and(matches(scope, schedules), id ? eq(schedules.id, id) : undefined),
    )
    .orderBy(desc(schedules.approvedAt));
  return items.map(({ data, nextDueAt, ...item }) =>
    schedule.parse({
      ...item,
      nextDueAt: nextDueAt?.toISOString() ?? null,
      planned: data.planned,
      targets: data.targets.map((t) => t.assistant),
      setVersion: data.setVersion,
      markets: data.plan.markets,
      repeats: data.plan.repeats,
    }),
  );
}

function nextRun(timing: Timing) {
  return new Date(required(nextDates(timing, new Date(), 1)[0]));
}

export async function saveSchedule(
  tx: Tx,
  scope: ProviderScope,
  ownerId: string,
  quote: Quote,
  input: ScheduleInput,
  plan: () => Promise<PlannedQuestion[]>,
) {
  const { requestKey, quoteId, missed, monthlyLimitMicros } = input;
  if ("startNow" in input.timing || "discoverQuestions" in input.timing)
    throw new WorkspaceError(409, "APPROVAL_CHANGED");
  const timing = {
    ...input.timing,
    ...(input.startNow && { startNow: input.startNow }),
    ...(input.discoverQuestions && {
      discoverQuestions: input.discoverQuestions,
    }),
  };
  const capMicros = quote.data.cost.total;
  if (
    !Number.isSafeInteger(monthlyLimitMicros) ||
    monthlyLimitMicros < capMicros ||
    missed !== "skip"
  )
    throw new WorkspaceError(409, "APPROVAL_CHANGED");
  const [prior] = await tx
    .select()
    .from(schedules)
    .where(
      and(matches(scope, schedules), eq(schedules.requestKey, requestKey)),
    );
  if (prior) {
    if (
      prior.ownerId !== ownerId ||
      prior.quoteId !== quoteId ||
      capMicros !== prior.capMicros ||
      monthlyLimitMicros !== prior.monthlyLimitMicros ||
      missed !== prior.missed ||
      !isDeepStrictEqual(prior.timing, timing)
    )
      throw new WorkspaceError(409, "REQUEST_CONFLICT");
    return required((await scheduleList(tx, scope, prior.id))[0]);
  }
  const site = await permission(tx, scope);
  if (quote.data.plan.purpose)
    throw new WorkspaceError(409, "APPROVAL_CHANGED");
  const [hold] = await tx
    .select({ id: holds.id })
    .from(holds)
    .where(and(matches(scope, holds), eq(holds.quoteId, quoteId)));
  if (hold) throw new WorkspaceError(409, "REQUEST_CONFLICT");
  const template = await plan();
  if (quote.expiresAt.getTime() <= Date.now())
    throw new WorkspaceError(409, "QUOTE_EXPIRED");
  const [row] = await tx
    .insert(schedules)
    .values({
      ...scope,
      ...site,
      ownerId,
      requestKey,
      quoteId,
      timing,
      capMicros,
      monthlyLimitMicros,
      missed,
      template,
      nextDueAt: nextRun(timing),
    })
    .onConflictDoNothing()
    .returning({ id: schedules.id });
  if (!row) throw new WorkspaceError(409, "REQUEST_CONFLICT");
  return required((await scheduleList(tx, scope, row.id))[0]);
}

export async function changeSchedule(
  tx: Tx,
  scope: ProviderScope,
  ownerId: string,
  id: string,
  input: ScheduleAction,
  validate: (quote: Quote) => Promise<void>,
) {
  const filter = and(matches(scope, schedules), eq(schedules.id, id));
  const [record] = await tx
    .select({ schedule: schedules, quote: quotes })
    .from(schedules)
    .innerJoin(
      quotes,
      and(matches(scope, quotes), eq(quotes.id, schedules.quoteId)),
    )
    .where(filter);
  const { schedule: current, quote } = required(record);
  const { action } = input;
  if (action === "resume") {
    if (
      current.monthlyLimitMicros === null ||
      current.reason === "MONITORING_RETIRED"
    )
      throw new WorkspaceError(409, "MONITORING_RETIRED");
    if (
      ownerId !== current.ownerId ||
      input.monthlyLimitMicros !== current.monthlyLimitMicros
    )
      throw new WorkspaceError(409, "APPROVAL_CHANGED");
  }
  const status =
    action === "resume" ? "active" : action === "pause" ? "paused" : "canceled";
  if (status === current.status)
    return required((await scheduleList(tx, scope, id))[0]);
  if (current.status === "canceled")
    throw new WorkspaceError(409, "SCHEDULE_CANCELED");
  if (status === "active") {
    const site = await permission(tx, scope);
    if (site.hostname !== current.hostname)
      throw new WorkspaceError(409, "APPROVAL_CHANGED");
    await validate(quote);
    await tx
      .update(schedules)
      .set({
        ...site,
        status,
        reason: null,
        approvedAt: sql`clock_timestamp()`,
        nextDueAt: nextRun(current.timing),
      })
      .where(filter);
  } else {
    await tx
      .update(schedules)
      .set({ status, nextDueAt: null, reason: null })
      .where(filter);
  }
  return required((await scheduleList(tx, scope, id))[0]);
}
