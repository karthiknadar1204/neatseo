import {
  launchAutomation,
  nextDates,
  scheduleInput,
  type Schedule,
  type ContentDashboard,
} from "@repo/contracts";
import {
  client,
  fields,
  integer,
  select,
  version,
  type Call,
  type Client,
  type Fields,
} from "./editorial-common";
import { CliError } from "./session";

export const automationCommands: Record<string, string> = {
  "automation status": "get_automation_plan",
  "automation explain": "get_automation_plan",
  "automation setup": "change_automation_plan",
  "automation enable": "activate_project",
  "automation pause": "change_automation_plan",
  "automation resume": "change_automation_plan",
  "schedules list": "get_visibility_schedules",
  "schedules create": "create_visibility_schedule",
  "schedules edit": "replace_visibility_schedule",
  "schedules pause": "change_visibility_schedule",
  "schedules resume": "change_visibility_schedule",
  "schedules cancel": "change_visibility_schedule",
  calendar: "get_automation_plan",
};

type Plan = {
  project: Fields;
  site: string | null;
  version: string;
  paused: boolean;
  scheduledAccess: boolean;
  schedule: ContentDashboard["schedule"];
  writing: Fields;
  research: Fields;
  rankings: Fields;
  calendar: Fields[];
  market: Fields;
  nextRankCheck: string | null;
  grants: string[];
  health: string;
  review: boolean | null;
  publishing: Fields | null;
  writingSettings: Fields;
  providerWork: Fields;
};
type Schedules = {
  schedules: Schedule[];
  settings: { scheduleReady: boolean; scheduleBlocked: string | null };
};
function parse(flags: Map<string, string | undefined>, input: Fields) {
  const values = new Map(flags);
  for (const k of [
    "enabled",
    "improvements",
    "start-now",
    "discover-questions",
  ])
    if (values.has(k) && values.get(k) === undefined) values.set(k, "true");
  const v = fields(values, input);
  for (const k of [
    "enabled",
    "improvements",
    "startNow",
    "discoverQuestions",
  ]) {
    if (!(k in v)) continue;
    if (v[k] === "true") v[k] = true;
    if (v[k] === "false") v[k] = false;
    if (typeof v[k] !== "boolean")
      throw new CliError("Expected true or false for " + k + ".");
  }
  for (const k of [
    "monthlyLimitMicros",
    "setVersion",
    "articlesPerWeek",
    "weekday",
    "intervalDays",
  ])
    if (k in v && v[k] !== null) v[k] = integer(v[k], k);
  for (const k of ["quietDays", "blockedTopics", "competitors"])
    if (typeof v[k] === "string")
      v[k] = v[k]
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
  if (Array.isArray(v.quietDays))
    v.quietDays = v.quietDays.map((d) => integer(d, "quiet days"));
  return v;
}

const visibilityImpact =
  "Background access lets the server check approved schedules. Every schedule has its own approval and monthly limit. A paused schedule stays paused.";
async function schedules(
  api: Client,
  action: string,
  id: string | undefined,
  v: Fields,
) {
  const { settings, schedules } = await api.get<Schedules>(
    "get_visibility_schedules",
  );
  if (action === "list") {
    select(v, []);
    if (id) throw new CliError("Use schedules list without an ID.");
    return {
      settings,
      permission: visibilityImpact,
      schedules: schedules.map((s) => ({
        ...s,
        canRun: s.status === "active" && settings.scheduleReady,
        blockedBy: [
          s.status !== "active" ? s.status : null,
          s.reason,
          settings.scheduleBlocked,
        ].filter(Boolean),
      })),
    };
  }
  const { confirm: _confirm, dryRun: _dry, id: namedId, ...values } = v;
  if (id && namedId) throw new CliError("Specify the schedule ID once.");
  const current = schedules.find((s) => s.id === (id ?? namedId));
  if (action === "create" && (id || namedId))
    throw new CliError("Use schedules edit to replace an existing schedule.");
  if (action !== "create" && (!current || current.status === "canceled"))
    throw new CliError(
      "Select an active or paused schedule from schedules list.",
    );
  if (action === "create" || action === "edit") {
    const {
      cadence,
      timeZone,
      time,
      weekday,
      intervalDays,
      startNow,
      discoverQuestions,
      ...rest
    } = values;
    if (values.schedule) select(values, ["schedule"]);
    if (
      values.timing &&
      [cadence, timeZone, time, weekday, intervalDays].some(
        (n) => n !== undefined,
      )
    )
      throw new CliError("Supply timing once.");
    const parsed = scheduleInput.safeParse(
      values.schedule ?? {
        ...rest,
        requestKey: rest.requestKey ?? rest.quoteId,
        missed: rest.missed ?? "skip",
        ...(startNow ? { startNow } : {}),
        ...(discoverQuestions ? { discoverQuestions } : {}),
        timing: rest.timing ?? {
          cadence,
          timeZone,
          time,
          weekday: weekday ?? null,
          intervalDays,
        },
      },
    );
    if (!parsed.success)
      throw new CliError(
        "Provide a quote ID, set version, monthly limit in micros, cadence, local time and time zone. Use --weekday 0–6 for weekly, or --interval-days for custom.",
      );
    const schedule = parsed.data;
    if (current && current.quoteId === schedule.quoteId)
      throw new CliError("Replacing a schedule needs a new quote.");
    const quote = await api.get<{
      expired: boolean;
      blocked: string | null;
      capMicros: number;
    }>("preview_visibility_schedule", {
      quoteId: schedule.quoteId,
      setVersion: schedule.setVersion,
    });
    if (quote.capMicros > schedule.monthlyLimitMicros)
      throw new CliError("The monthly limit must cover at least one run.");
    const blocked = quote.blocked ?? (quote.expired ? "QUOTE_EXPIRED" : null);
    if (api.confirmed && blocked)
      throw new CliError("Cannot schedule. " + blocked);
    return api.mutate(
      current ? "replace_visibility_schedule" : "create_visibility_schedule",
      {
        schedule,
        confirm: true,
        ...(current && { id: current.id, previousQuote: current.quoteId }),
      },
      (current ? "Replace the previous schedule in one transaction. " : "") +
        (schedule.startNow
          ? "Run immediately, then repeat. "
          : "Start at the first scheduled time. ") +
        "Missed windows are skipped. Approved provider charges can continue until paused or canceled.",
      {
        prior: current,
        quote,
        blocked,
        scheduledDates: nextDates(schedule.timing, new Date(), 4),
      },
    );
  }
  if (!current) throw new CliError("Choose a schedule.");
  select(values, action === "resume" ? ["monthlyLimitMicros"] : []);
  if (
    (action === "resume" && current.status === "active") ||
    (action === "pause" && current.status === "paused")
  )
    return { changed: false, schedule: current };
  if (
    action === "resume" &&
    (!current.monthlyLimitMicros ||
      current.monthlyLimitMicros !== values.monthlyLimitMicros)
  )
    throw new CliError(
      current.monthlyLimitMicros
        ? "Review the saved monthly limit and pass --monthly-limit-micros " +
            current.monthlyLimitMicros +
            "."
        : "The previous approval has expired. Replace the schedule with a fresh quote.",
    );
  if (action === "resume" && api.confirmed && !settings.scheduleReady)
    throw new CliError("Schedule blocked. " + settings.scheduleBlocked);
  return api.mutate(
    "change_visibility_schedule",
    { id: current.id, change: { action, ...values }, confirm: true },
    action === "resume"
      ? "Run future checks under the original monthly limit. Skipped windows will not replay."
      : (action === "cancel" ? "Permanently cancel" : "Pause") +
          " future checks. Accepted requests can finish and incur charges.",
    { prior: current, settings },
  );
}

async function overview(api: Client, plan: Plan, action: string) {
  const [{ schedules, settings }, reports, sources] = await Promise.all([
    api.get<Schedules>("get_visibility_schedules"),
    plan.grants.includes("notifications")
      ? api.get("get_notification_settings")
      : { requiredGrant: "notifications" },
    plan.grants.includes("context")
      ? api.get("get_context_sources")
      : { requiredGrant: "context" },
  ]);
  const visibility = schedules.map(
    ({
      id,
      status,
      nextDueAt,
      timing,
      reason,
      setVersion,
      capMicros,
      monthlyLimitMicros,
      spentMicros,
    }) => ({
      id,
      status,
      nextDueAt,
      timing,
      blocked: reason ?? settings.scheduleBlocked,
      setVersion,
      capMicros,
      monthlyLimitMicros,
      spentMicros,
    }),
  );
  if (action === "calendar") {
    const {
      open,
      quietDays,
      usedThisWeek,
      quota,
      timeZone,
      nextAt,
      nextCheck,
      reason,
      replenishment,
    } = plan.schedule;
    return {
      project: plan.project,
      site: plan.site,
      paused: plan.paused,
      timeZone,
      open,
      quietDays,
      usedThisWeek,
      quota,
      nextAt,
      nextCheck,
      reason,
      replenishment,
      items: plan.calendar,
      nextRankCheck: plan.nextRankCheck,
      visibility,
    };
  }
  return {
    ...plan,
    visibility,
    visibilityAccess: settings,
    reports,
    sources,
    ...(action === "explain" && {
      permissions: visibilityImpact,
      timing:
        "Use automation enable --trigger once for first research, or --trigger now with an explicit recurring policy. Workflow changes follow scheduler eligibility, quiet days and weekly limits.",
      pause:
        "Project pause blocks new scheduled articles, research, rankings and AI checks. Pause --workflow writing affects writing alone. Context sync and reports remain separate.",
      cost: "Accepted requests may still complete and incur charges. Unreported amounts remain unknown. Visibility limits and provider costs use millionths of a US dollar.",
      delegation:
        plan.writingSettings.mode === "agent"
          ? "Delegated steps wait for a local writer. Run neatseo writer --watch. Other steps can still use paid providers."
          : null,
      approval: plan.review
        ? "Editorial verification then human approval."
        : "Check publishing mode before enabling automatic processing.",
      controls: [
        "settings editorial",
        "settings publishing",
        "settings writing",
        "templates list",
        "automation setup --workflow writing",
        "automation setup --workflow research",
        "automation setup --workflow rankings",
        "automation enable --workflow access",
        "schedules list",
      ],
    }),
  };
}

async function launch(api: Client, v: Fields, plan: Plan) {
  select(v, [
    "trigger",
    "revision",
    "automation",
    "monitoring",
    "dryRun",
    "confirm",
  ]);
  const state = await api.get<{
    revision: string;
    canActivate: boolean;
    active: boolean;
    step: string;
    launch: Fields | null;
  }>("get_setup");
  if (v.trigger !== "once" && v.trigger !== "now")
    throw new CliError(
      "Choose --trigger once for first research or --trigger now with an explicit recurring automation policy.",
    );
  if (v.trigger === "once" && (v.automation || v.monitoring))
    throw new CliError("A one-time launch cannot enable schedules.");
  if (v.trigger === "now" && !launchAutomation.safeParse(v.automation).success)
    throw new CliError(
      "Include the recurring automation policy. See neatseo describe activate_project.",
    );
  if (!state.canActivate && !state.active)
    throw new CliError(
      "Complete setup before activation. Current step is " + state.step + ".",
    );
  const revision = version(
    state.revision,
    v.revision,
    "revision",
    api.confirmed,
  );
  return api.mutate(
    "activate_project",
    {
      confirm: true,
      revision,
      firstResearch: true,
      automation: v.automation,
      monitoring: v.monitoring,
    },
    v.trigger === "once"
      ? "Start first research only. Provider charges apply."
      : "Launch research now and enable the specified recurring workflows and publication rules.",
    { plan, revision, existingLaunch: state.launch },
    "Confirm the plan with --revision " + revision + " --confirm.",
  );
}

export async function automation(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  _base: string,
): Promise<unknown> {
  const [group, action, id] = path;
  const v = parse(flags, input);
  const api = client(call, v);
  if (path.length > (group === "calendar" ? 1 : group === "schedules" ? 3 : 2))
    throw new CliError("Unexpected arguments.");
  if (group === "schedules" && action) return schedules(api, action, id, v);
  const plan = await api.get<Plan>("get_automation_plan");
  if (group === "calendar" || action === "status" || action === "explain") {
    select(v, []);
    return overview(api, plan, action ?? "calendar");
  }
  if (
    action === "enable" &&
    (v.trigger !== undefined || v.automation !== undefined)
  )
    return launch(api, v, plan);
  const workflow = v.workflow ?? (action === "enable" ? "writing" : "project");
  if (action === "setup" && workflow === "project") {
    select(v, ["workflow"]);
    return overview(api, plan, "explain");
  }
  if (workflow === "access") {
    if (action === "setup")
      throw new CliError("Use automation enable or pause --workflow access.");
    select(v, ["workflow", "confirm", "dryRun"]);
    const scheduled = action !== "pause";
    if (scheduled === plan.scheduledAccess)
      return { changed: false, scheduled };
    return api.mutate(
      "change_monitoring_access",
      { confirm: true, expected: plan.scheduledAccess, scheduled },
      visibilityImpact,
      {
        project: plan.project,
        requiredGrants: ["checks", "automation"],
        schedules: (await api.get<Schedules>("get_visibility_schedules"))
          .schedules,
      },
    );
  }
  const {
    expected,
    confirm: _confirm,
    dryRun: _dry,
    workflow: _workflow,
    ...patch
  } = v;
  const setup = action === "setup";
  let change: Fields;
  if (workflow === "project") {
    select(patch, []);
    if ((action === "pause") === plan.paused)
      return { changed: false, paused: plan.paused };
    change = { action };
  } else {
    if (
      workflow !== "writing" &&
      workflow !== "research" &&
      workflow !== "rankings"
    )
      throw new CliError(
        "Choose project, research, writing, rankings or access.",
      );
    const before = plan[workflow];
    select(patch, setup ? Object.keys(before) : []);
    const settings = {
      ...before,
      ...(setup ? patch : { enabled: action !== "pause" }),
    };
    if (plan.paused && settings.enabled && action !== "setup")
      throw new CliError(
        "Project automation is paused. Review automation explain first.",
      );
    if (
      Object.keys(before).every(
        (key) => JSON.stringify(before[key]) === JSON.stringify(settings[key]),
      )
    )
      return { changed: false, settings };
    change =
      workflow === "research"
        ? { action: workflow, settings }
        : { action: workflow, ...settings };
  }
  const guard = version(plan.version, expected, "expected", api.confirmed);
  return api.mutate(
    "change_automation_plan",
    { change, expected: guard, confirm: true },
    (workflow === "project"
      ? "Affects scheduled writing, research, rank purchases and AI checks. "
      : workflow === "research"
        ? "Exclusions may reject matching queued topics. "
        : workflow === "writing"
          ? "Weekly frequency also affects replenishment. Existing drafts can finish. "
          : "Affects tracked keywords and competitor rankings. ") +
      "Accepted requests can still finish and incur charges. Context sync and reports remain independent.",
    {
      expected: guard,
      requiredGrants:
        workflow === "rankings" ? ["automation", "keywords"] : ["automation"],
      current: plan,
      ...(workflow === "project" && {
        visibility: await api.get("get_visibility_schedules"),
      }),
    },
    "Review changes and repeat with --expected " + guard + " --confirm.",
  );
}
