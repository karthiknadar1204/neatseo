import { useEffect, useState } from "react";
import {
  checkSettings,
  nextDates,
  questionSet,
  scheduleInput,
  schedules,
  spendQuote,
  timing,
  type CheckSettings,
  type QuestionSet,
  type Schedule,
  type ScheduleInput,
  type SpendQuote,
  type Timing,
} from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useMutation } from "../dashboard/mutation";
import { decimal, localDate, usd } from "../dashboard/providers/format";
import { Choice, Field } from "./planner-fields";
import { loadPlan, QuotedRoutes } from "./planner-quote";

const messages: Record<string, string> = {
  SITE_VERIFICATION_REQUIRED: "Verify this website before scheduling checks.",
  GLOBAL_PAUSE:
    "The project is paused. Resume automation in project settings before scheduling checks.",
  MONITORING_REQUIRED: "Permission to run automatic checks changed.",
  MONITORING_RETIRED:
    "Retired schedule. Approve a new plan to start monitoring.",
  SCHEDULE_PAUSED: "This schedule is paused.",
  WINDOW_MISSED: "This time was missed. No catch-up check will run.",
  MONTHLY_LIMIT_REACHED: "Another check would exceed this month’s limit.",
  ROUTE_UNAVAILABLE: "A selected channel is unavailable.",
  CONNECTION_UNAVAILABLE: "A selected key needs verification.",
  QUOTE_CHANGED: "Pricing or channel settings changed. Approve a new quote.",
  QUOTE_EXPIRED:
    "This quote expired. Return to channels and preview the new cost.",
  APPROVAL_CHANGED: "Settings have changed. Review a new plan.",
  AUTHORIZATION_CHANGED: "Recheck your provider connections before resuming.",
  ACCESS_REVOKED: "Access was removed. Check your provider connections.",
  SCHEDULE_CANCELED: "This schedule was canceled.",
};
const days = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
function reason(code: string) {
  return messages[code] ?? code.replaceAll("_", " ").toLowerCase();
}
export function cadence(rule: Timing) {
  if (rule.weekday !== null) return "Every " + days[rule.weekday];
  if (rule.intervalDays && rule.intervalDays > 1)
    return "Every " + rule.intervalDays + " days";
  return "Daily";
}
type Common = { path: string; scheduled: boolean; onSaved: () => void };
export type MonitoringPlan = {
  input: ScheduleInput;
  quote: SpendQuote;
};
export type PrepareMonitoring = (plan: MonitoringPlan) => void;
function schedulingAllowed(settings: CheckSettings) {
  return (
    settings.scheduleReady || settings.scheduleBlocked === "MONITORING_REQUIRED"
  );
}

function PermissionNotice() {
  return (
    <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
      This lets Neatseo run approved checks for this project when you’re away.
      Other paused schedules stay paused.
    </p>
  );
}

export function Recurring({
  path,
  onSaved,
  settings,
  quote,
  automated,
  requestKey,
  prepare,
  done,
}: Omit<Common, "scheduled"> & {
  settings: CheckSettings;
  automated?: boolean;
  prepare?: PrepareMonitoring;
  quote: SpendQuote;
  requestKey: string;
  done: () => void;
}) {
  const [current, setCurrent] = useState(settings);
  const [frequency, setFrequency] = useState("weekly");
  const [interval, setIntervalDays] = useState("7");
  const [zone, setZone] = useState(
    settings.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const [now] = useState(() => new Date());
  const [weekday, setWeekday] = useState(() =>
    automated
      ? String(
          days.indexOf(
            now.toLocaleDateString("en", { weekday: "long", timeZone: zone }),
          ),
        )
      : "1",
  );
  const [clock, setClock] = useState(() =>
    automated
      ? now.toLocaleTimeString("en", {
          hourCycle: "h23",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: zone,
        })
      : "09:00",
  );
  const [changedLimit, setLimit] = useState<string>();
  const [discover, setDiscover] = useState(!!automated);
  const grantAccess = current.scheduleBlocked === "MONITORING_REQUIRED";
  const { pending, error, run } = useMutation();
  const rule = timing.safeParse({
    cadence: frequency,
    timeZone: zone,
    time: clock,
    weekday: frequency === "weekly" ? Number(weekday) : null,
    ...(frequency === "custom" && { intervalDays: Number(interval) }),
  });
  const dates = rule.success ? nextDates(rule.data, new Date(), 2) : [];
  const spacing = rule.data?.intervalDays ?? (frequency === "weekly" ? 7 : 1);
  const monthlyRuns = Math.ceil(31 / spacing);
  const suggestedLimit =
    automated && rule.success ? decimal(quote.cost.total * monthlyRuns) : "";
  const limit = changedLimit ?? suggestedLimit;
  const monthlyLimitMicros = Math.round(Number(limit) * 1_000_000);
  const parsed = scheduleInput.safeParse({
    ...(automated && {
      startNow: true,
      ...(discover && { discoverQuestions: true }),
    }),
    quoteId: quote.id,
    requestKey,
    setVersion: quote.setVersion,
    timing: rule.data,
    missed: "skip",
    monthlyLimitMicros,
  });
  const enough = monthlyLimitMicros >= quote.cost.total;
  function save() {
    if (!parsed.success || !enough) return;
    if (prepare) return prepare({ input: parsed.data, quote });
    run(async (send) => {
      if (grantAccess) {
        await send(path, "PATCH", { scheduled: true });
        const granted = checkSettings.parse(
          await loadPlan(path + "/check-settings"),
        );
        setCurrent(granted);
        onSaved();
        if (!granted.scheduleReady) return;
      }
      await send(path + "/schedules", "POST", parsed.data, messages);
      done();
    });
  }
  if (!schedulingAllowed(current))
    return (
      <p className="rounded-lg border p-3">
        {current.scheduleBlocked && reason(current.scheduleBlocked)}{" "}
        {prepare
          ? "You can still start SEO on its own."
          : "Choose One time to run a single check."}
      </p>
    );
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice
          label="Repeat"
          value={frequency}
          change={setFrequency}
          options={[
            { value: "daily", label: "Daily" },
            { value: "weekly", label: "Weekly" },
            { value: "custom", label: "Every few days" },
          ]}
        />
        {frequency === "weekly" && (
          <Choice
            label="Day"
            value={weekday}
            change={setWeekday}
            options={days.map((label, i) => ({ value: String(i), label }))}
          />
        )}
        {frequency === "custom" && (
          <label className="grid gap-1 text-xs">
            Interval in days
            <Input
              type="number"
              min={1}
              max={90}
              value={interval}
              onChange={(e) => setIntervalDays(e.target.value)}
            />
          </label>
        )}
        <label className="grid gap-1 text-xs text-muted-foreground">
          Local time
          <Input
            className="text-foreground"
            type="time"
            value={clock}
            onChange={(e) => setClock(e.target.value)}
          />
        </label>
        <Field label="Time zone" value={zone} change={setZone} />
      </div>
      {rule.success ? (
        <p className="text-xs text-muted-foreground">
          {prepare
            ? "First check at launch. Then "
            : automated
              ? "First check now. Next checks on "
              : "Next checks · "}
          {dates.map((d) => localDate(d, rule.data.timeZone)).join(" and ")}.
          Missed checks are skipped.
        </p>
      ) : (
        <p role="alert">Enter a valid time, interval and time zone.</p>
      )}
      <label className="grid gap-1.5">
        {automated
          ? "Monthly limit for checks (USD)"
          : "Monthly limit for this schedule (USD)"}
        <Input
          type="number"
          min={decimal(quote.cost.total)}
          step="0.000001"
          placeholder={"At least " + usd(quote.cost.total)}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
        <span className="text-xs text-muted-foreground">
          {automated &&
            rule.success &&
            changedLimit === undefined &&
            "Based on " +
              monthlyRuns +
              (monthlyRuns === 1 ? " run" : " runs") +
              " in a 31-day month. "}
          Checks whose estimate exceeds the remaining limit are skipped. The
          limit resets each month in UTC.
        </span>
      </label>
      {automated && (
        <label className="flex items-start gap-3">
          <Checkbox
            className="mt-0.5"
            checked={discover}
            onCheckedChange={setDiscover}
          />
          <span className="grid gap-1">
            Suggest new questions each week
            <span className="text-xs text-muted-foreground">
              After the first week, allow one request per week to your writing
              model, billed separately from DataForSEO. Suggestions wait for
              your review and leave these questions unchanged.
            </span>
          </span>
        </label>
      )}
      {grantAccess && <PermissionNotice />}
      {prepare && (
        <p className="text-xs text-muted-foreground">
          You’ll approve these checks on the activation screen. You can remove
          them before launch.
        </p>
      )}
      {limit && !enough && (
        <p role="alert">
          Allow at least {usd(quote.cost.total)} to cover one check.
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button
        className="h-auto min-h-9 whitespace-normal"
        disabled={!parsed.success || !enough || pending}
        onClick={save}
      >
        {pending
          ? "Scheduling…"
          : parsed.success && enough
            ? prepare
              ? "Add to launch · " + usd(quote.cost.total) + " per check"
              : automated
                ? "Start now · " +
                  cadence(parsed.data.timing) +
                  " · " +
                  usd(monthlyLimitMicros) +
                  "/month"
                : "Approve up to " + usd(monthlyLimitMicros) + " per month"
            : "Approve schedule"}
      </Button>
    </>
  );
}

export function Schedules({
  path,
  scheduled,
  onSaved,
  plan,
}: Common & { plan: () => void }) {
  const [data, setData] = useState<{
    settings: CheckSettings;
    items: Schedule[];
  }>();
  const [failed, setFailed] = useState(false);
  const [attempt, reload] = useState(0);
  const [review, inspect] = useState<{
    id: string;
    quote: SpendQuote;
    set: QuestionSet;
  }>();
  const [cancel, setCancel] = useState<string>();
  const { run, error, pending } = useMutation();
  useEffect(() => {
    const c = new AbortController();
    Promise.all(
      ["/check-settings", "/schedules"].map((resource) =>
        loadPlan(path + resource, c.signal),
      ),
    )
      .then(([settings, items]) => {
        if (!c.signal.aborted)
          setData({
            settings: checkSettings.parse(settings),
            items: schedules.parse(items),
          });
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, [path, attempt]);
  useEffect(() => {
    if (
      failed ||
      pending ||
      !data?.items.some((s) => s.occurrences.some((o) => o.progress?.pending))
    )
      return;
    const timer = setTimeout(() => reload((n) => n + 1), 8000);
    return () => clearTimeout(timer);
  }, [data, failed, pending]);

  function change(s: Schedule, action: "pause" | "resume" | "cancel") {
    run(async (send) => {
      if (action === "resume" && needsPermission)
        await send(path, "PATCH", { scheduled: true });
      try {
        await send(
          path + "/schedules/" + s.id,
          "PATCH",
          action === "resume"
            ? { action, monthlyLimitMicros: s.monthlyLimitMicros }
            : { action },
          messages,
        );
        inspect(undefined);
        setCancel(undefined);
      } finally {
        reload((n) => n + 1);
        onSaved();
      }
    });
  }
  function details(s: Schedule) {
    run(async () => {
      const quote = spendQuote.parse(
        await loadPlan(path + "/quotes/" + s.quoteId),
      );
      const set = questionSet.parse(
        await loadPlan(path + "/prompt-sets/" + quote.plan.setId),
      );
      inspect({ id: s.id, quote, set });
    });
  }
  if (failed)
    return (
      <p role="alert">
        Could not load schedules.{" "}
        <Button
          variant="outline"
          onClick={() => {
            setFailed(false);
            reload((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </p>
    );
  if (!data) return <Skeleton className="h-32" />;
  const active = data.items.some((s) => s.status === "active");
  const hasPaused = data.items.some((s) => s.status === "paused");
  const needsPermission =
    data.settings.scheduleBlocked === "MONITORING_REQUIRED";
  const maySchedule = schedulingAllowed(data.settings);
  const blocked = data.settings.scheduleBlocked;
  const hasPermission =
    data.settings.scheduleReady || (!needsPermission && scheduled);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {!data.items.length
            ? "No schedules yet"
            : active && data.settings.scheduleReady
              ? "Scheduled checks"
              : "No upcoming checks"}
        </h3>
        <Button variant="outline" size="sm" onClick={plan}>
          Plan a check
        </Button>
      </div>
      {!maySchedule && blocked ? (
        <p className="rounded-lg border p-3">{reason(blocked)}</p>
      ) : !data.items.length ? (
        <p className="text-muted-foreground">
          Choose Schedule on a question set to review the timing and cost.
        </p>
      ) : needsPermission ? (
        <p className="text-sm text-muted-foreground">
          Automatic checks are off.
          {hasPaused && " Review a paused schedule to restart it."}
        </p>
      ) : null}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {data.items.map((s) => {
        const latest = s.occurrences[0]?.progress;
        const legacy =
          s.monthlyLimitMicros === null || s.reason === "MONITORING_RETIRED";
        const paused = s.status === "paused" && !legacy;
        const running =
          s.status === "active" && data.settings.scheduleReady && !legacy;
        const reviewing = review?.id === s.id;
        return (
          <section
            className="grid min-w-0 gap-4 rounded-xl border p-4"
            key={s.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="grid gap-1">
                <h4 className="font-medium">
                  {cadence(s.timing)} at {s.timing.time} {s.timing.timeZone}
                </h4>
                <p className="text-xs text-muted-foreground">
                  Question set {s.setVersion} · {s.markets.join(", ")}
                </p>
              </div>
              <Badge
                className="capitalize"
                variant={running ? "default" : "secondary"}
              >
                {legacy
                  ? "Retired"
                  : !running && s.status === "active"
                    ? "Blocked"
                    : s.status}
              </Badge>
            </div>
            <div className="grid gap-1">
              <p className="text-xs text-muted-foreground">Saved channels</p>
              <p>{s.targets.join(", ")}</p>
            </div>
            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/50 p-3 text-sm tabular-nums">
              <div>
                <dt className="text-xs text-muted-foreground">
                  Estimate per run
                </dt>
                <dd className="font-medium">{usd(s.capMicros)}</dd>
                <dd className="text-xs text-muted-foreground">
                  {s.planned} {s.planned === 1 ? "request" : "requests"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">This month</dt>
                <dd className="font-medium">
                  {usd(s.spentMicros)}
                  {s.monthlyLimitMicros !== null &&
                    " of " + usd(s.monthlyLimitMicros)}
                </dd>
                <dd className="text-xs text-muted-foreground">
                  Spent or reserved
                </dd>
              </div>
            </dl>
            {running && s.nextDueAt && (
              <p>Next check · {localDate(s.nextDueAt, s.timing.timeZone)}</p>
            )}
            {s.timing.discoverQuestions && running && (
              <p className="text-xs text-muted-foreground">
                Weekly question suggestions are on and billed separately by your
                writing model.
              </p>
            )}
            {s.reason && s.reason !== blocked && <p>{reason(s.reason)}</p>}
            {latest && latest.pending > 0 && (
              <div className="grid gap-1.5 text-xs" role="status">
                <span>
                  {latest.planned - latest.pending} of {latest.planned}{" "}
                  processed · {latest.answered} answers
                </span>
                <progress
                  aria-label="Check progress"
                  className="h-1.5 w-full accent-primary"
                  value={latest.planned - latest.pending}
                  max={latest.planned}
                />
              </div>
            )}
            {s.occurrences.length > 0 && (
              <Accordion>
                <AccordionItem>
                  <AccordionTrigger>Recent checks</AccordionTrigger>
                  <AccordionContent>
                    <ul className="grid gap-2">
                      {s.occurrences.map((o) => (
                        <li key={o.dueAt}>
                          {localDate(o.dueAt, s.timing.timeZone)} ·{" "}
                          {o.progress?.finishedAt
                            ? o.progress.partial
                              ? "Partial results"
                              : "Completed"
                            : o.status}
                          {o.reason && <p>{reason(o.reason)}</p>}
                          {o.progress && (
                            <p>
                              {o.progress.answered} answers ·{" "}
                              {o.progress.noOverview} without Overview ·{" "}
                              {o.progress.pending} pending · {o.progress.failed}{" "}
                              failed
                              {o.progress.unknown > 0 &&
                                ` · ${o.progress.unknown} unconfirmed`}
                              {o.progress.skipped > 0 &&
                                ` · ${o.progress.skipped} skipped`}
                              {o.progress.canceled > 0 &&
                                ` · ${o.progress.canceled} canceled`}
                              {" · "}
                              {usd(o.progress.spentMicros)}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
            {reviewing && (
              <>
                <QuotedRoutes quote={review.quote} set={review.set} saved />
                {paused && maySchedule && (
                  <div className="grid gap-2">
                    <p>
                      First check after resuming ·{" "}
                      {localDate(
                        nextDates(s.timing, new Date(), 1)[0]!,
                        s.timing.timeZone,
                      )}
                    </p>
                    {s.timing.discoverQuestions && (
                      <p className="text-xs text-muted-foreground">
                        Weekly question suggestions will also resume, billed
                        separately by your writing model.
                      </p>
                    )}
                    {needsPermission && <PermissionNotice />}
                  </div>
                )}
              </>
            )}
            <div className="flex flex-wrap gap-2">
              {s.status === "active" && (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => change(s, "pause")}
                >
                  Pause
                </Button>
              )}
              {!reviewing ? (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => details(s)}
                >
                  {paused && maySchedule ? "Review & resume" : "View details"}
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => inspect(undefined)}>
                  Hide details
                </Button>
              )}
              {paused &&
                maySchedule &&
                s.monthlyLimitMicros !== null &&
                reviewing && (
                  <Button
                    className="h-auto min-h-8 max-w-full whitespace-normal"
                    disabled={pending}
                    onClick={() => change(s, "resume")}
                  >
                    Resume · {usd(s.monthlyLimitMicros)}/month
                  </Button>
                )}
              {s.status !== "canceled" &&
                !legacy &&
                (cancel === s.id ? (
                  <>
                    <Button
                      variant="destructive"
                      disabled={pending}
                      onClick={() => change(s, "cancel")}
                    >
                      Confirm cancellation
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => setCancel(undefined)}
                    >
                      Keep schedule
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setCancel(s.id)}
                  >
                    Cancel schedule
                  </Button>
                ))}
            </div>
          </section>
        );
      })}
      {hasPermission && !active && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <p className="min-w-44 flex-1 text-xs text-muted-foreground">
            Neatseo can run approved checks when you’re away. Paused schedules
            stay paused.
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              run(async (send) => {
                await send(path, "PATCH", { scheduled: false });
                reload((n) => n + 1);
                onSaved();
              })
            }
          >
            Turn off automatic checks
          </Button>
        </div>
      )}
    </>
  );
}
