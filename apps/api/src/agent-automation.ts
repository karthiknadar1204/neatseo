import {
  keywordSchedule,
  researchSchedule,
  scheduleInput,
  setupEdit,
} from "@repo/contracts";
import {
  articleService,
  checkService,
  contentService,
  setupService,
  workflowService,
  workspaceService,
  WorkspaceError,
} from "@repo/db";
import { z } from "zod";
import {
  destructiveMutation,
  operation,
  none,
  scope,
  type AgentContext,
} from "./agent-definition";

const approved = { confirm: z.literal(true) };
const changes = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["pause", "resume"]) }),
  z.strictObject({ action: z.literal("research"), settings: researchSchedule }),
  z.strictObject({
    action: z.literal("rankings"),
    enabled: z.boolean(),
    cadence: z.enum(["daily", "weekly"]),
    competitors: keywordSchedule.shape.competitors,
  }),
  z.strictObject({
    action: z.literal("writing"),
    enabled: z.boolean(),
    improvements: z.boolean(),
    timeZone: z
      .string()
      .min(1)
      .refine(
        (t) =>
          !t.startsWith("+") &&
          !t.startsWith("-") &&
          setupEdit.shape.timeZone.safeParse(t).success,
      ),
    articlesPerWeek: researchSchedule.shape.articlesPerWeek,
    quietDays: z
      .array(z.int().min(0).max(6))
      .max(6)
      .refine((days) => new Set(days).size === days.length),
  }),
]);
const project = (c: AgentContext) => ({
  projectId: c.projectId,
  workspaceId: c.workspaceId,
});
const content = (c: AgentContext) =>
  contentService(c.database, c.actor, project(c), c.vaultKey);
const checks = (c: AgentContext) => checkService(...scope(c), c.vaultKey);
async function plan(c: AgentContext) {
  const selected = project(c);
  const data = await content(c).plan();
  const [current, prefs, articles, health, jobs] = await Promise.all([
    workspaceService(c.database, c.actor).getProject(
      c.workspaceId,
      c.projectId,
    ),
    data.site
      ? setupService(c.database, c.actor, selected).preferences()
      : null,
    articleService(c.database, c.actor, selected, c.vaultKey).dashboard(),
    c.workflows?.health() ?? "disabled",
    workflowService(c.database, c.actor, selected).history(),
  ]);
  const pending = jobs.operations.filter(
    (op) => op.nextAt || op.status === "uncertain",
  );
  return {
    ...data,
    project: { ...selected, name: current.name },
    scheduledAccess: current.scheduled,
    review: prefs?.review ?? null,
    writingSettings: articles.settings,
    publishing: articles.publishing,
    health,
    grants: c.grantedScopes ?? [],
    providerWork: {
      queue: jobs.queue,
      requests: pending.map(
        ({ id, status, stage, responseId, costMicros, nextAt }) => ({
          id,
          status,
          stage,
          externalReceipt: !!responseId,
          costMicros,
          nextAt,
        }),
      ),
    },
  };
}

export const automationOperations = [
  operation(
    "get_automation_plan",
    "Inspect current automation permissions, calendar, research and rank schedules, publication policy and pending provider requests.",
    none,
    "read",
    plan,
  ),
  destructiveMutation(
    "change_automation_plan",
    "Change one workflow at an approved policy revision. Project pause stops new scheduled writing, research, ranking and visibility runs. Existing provider work can still finish and incur charges.",
    z.strictObject({
      expected: z.string().regex(/^[a-f0-9]{64}$/),
      change: changes,
      ...approved,
    }),
    "automation",
    async (c, { expected, change }) => {
      if (
        change.action === "rankings" &&
        !c.grantedScopes?.includes("keywords")
      )
        throw new WorkspaceError(403, "INSUFFICIENT_SCOPE");
      const starting =
        change.action === "resume" ||
        (change.action === "research"
          ? change.settings.enabled
          : "enabled" in change && change.enabled);
      if (
        starting &&
        (!c.workflows || (await c.workflows.health()) !== "ready")
      )
        throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
      const { schedule } = await content(c).change(change, expected);
      if (schedule.nextCheck)
        await c.workflows?.content?.(c.projectId).catch(() => undefined);
      return { schedule };
    },
  ),
  destructiveMutation(
    "change_monitoring_access",
    "Allow or block background AI visibility checks for this project. Existing approvals are independent of this permission.",
    z.strictObject({
      expected: z.boolean(),
      scheduled: z.boolean(),
      ...approved,
    }),
    "checks",
    async (c, { expected, scheduled }) => {
      if (!c.grantedScopes?.includes("automation"))
        throw new WorkspaceError(403, "INSUFFICIENT_SCOPE");
      return workspaceService(c.database, c.actor).updateProject(
        c.workspaceId,
        c.projectId,
        { scheduled },
        expected,
      );
    },
  ),
  operation(
    "preview_visibility_schedule",
    "Read cost, market and channel details for a saved monitoring quote without running a check.",
    z.strictObject({ quoteId: z.uuid(), setVersion: z.int().positive() }),
    "read",
    (c, { quoteId, setVersion }) =>
      checks(c).previewSchedule(quoteId, setVersion),
  ),
  destructiveMutation(
    "replace_visibility_schedule",
    "Use a new approved quote to replace one AI schedule. Cancel the previous schedule only if the replacement succeeds. Existing accepted checks can still finish.",
    z.strictObject({
      id: z.uuid(),
      previousQuote: z.uuid(),
      schedule: scheduleInput,
      ...approved,
    }),
    "checks",
    (c, { id, previousQuote, schedule }) =>
      checks(c).replaceSchedule(id, previousQuote, schedule),
  ),
];
