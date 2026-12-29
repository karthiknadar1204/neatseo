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
import {
  decimal,
  localDate,
  observations,
  usd,
} from "../dashboard/providers/format";
import { Choice, Field } from "./planner-fields";
import { loadPlan, QuotedRoutes } from "./planner-quote";

const messages: Record<string, string> = {
  SITE_VERIFICATION_REQUIRED: "Verify this website before scheduling checks.",
  GLOBAL_PAUSE:
    "The project is paused. Resume automation in project settings before scheduling checks.",
  MONITORING_REQUIRED:
    "Enable scheduled access for this project to run checks while you’re away.",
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
function cadence(rule: Timing) {
  if (rule.weekday !== null) return "Every " + days[rule.weekday];
  if (rule.intervalDays) return "Every " + rule.intervalDays + " days";
  return "Daily";
}
type Common = { path: string; scheduled: boolean; onSaved: () => void };
function Access({
  path,
  scheduled,
  onSaved,
  settings,
  update,
}: Common & { settings: CheckSettings; update: (s: CheckSettings) => void }) {
  const { error, pending, run } = useMutation();
  if (settings.scheduleReady) return null;
  const active =
    scheduled && settings.scheduleBlocked !== "MONITORING_REQUIRED";
  function grant() {
    run(async (send) => {
      await send(path, "PATCH", { scheduled: true });
      update(checkSettings.parse(await loadPlan(path + "/check-settings")));
      onSaved();
    });
  }
  return (
    <div className="grid gap-2 rounded-lg border p-4">
      <p>{settings.scheduleBlocked && reason(settings.scheduleBlocked)}</p>
      {!active && settings.scheduleBlocked === "MONITORING_REQUIRED" && (
        <>
          <p className="text-xs text-muted-foreground">
            This allows the background service to run approved schedules. Each
            paid schedule needs your separate approval.
          </p>
          <Button variant="outline" disabled={pending} onClick={grant}>
            Enable scheduled access
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function Recurring({
  path,
  scheduled,
  onSaved,
  settings,
  quote,
  automated,
  requestKey,
  done,
}: Common & {
  settings: CheckSettings;
  automated?: boolean;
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
  const grantAccess =
    automated && current.scheduleBlocked === "MONITORING_REQUIRED";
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
  if (!current.scheduleReady && !grantAccess)
    return (
      <>
        <Access
          {...{ path, scheduled, onSaved }}
          settings={current}
          update={setCurrent}
        />
        {automated && (
          <p className="text-xs text-muted-foreground">
            Choose One time above to check now without a schedule.
          </p>
        )}
      </>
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
          {automated ? "First check now. Next checks on " : "Next checks · "}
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
      {grantAccess && (
        <p className="rounded-lg border p-3 text-sm">
          Approving also enables background access to run approved schedules for
          this project.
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
            ? automated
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
      reload((n) => n + 1);
      onSaved();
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
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {data.items.length ? "Scheduled checks" : "No schedules yet"}
        </h3>
        <Button variant="outline" size="sm" onClick={plan}>
          Plan a check
        </Button>
      </div>
      {!data.items.length && (
        <p className="text-muted-foreground">
          Choose a saved set, preview its cost, then change Frequency to
          Recurring.
        </p>
      )}
      <Access
        {...{ path, scheduled, onSaved }}
        settings={data.settings}
        update={(settings) => setData({ ...data, settings })}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {data.settings.scheduleReady &&
        !data.items.some((s) => s.status === "active") && (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(async (send) => {
                await send(path, "PATCH", { scheduled: false });
                reload((n) => n + 1);
                onSaved();
              })
            }
          >
            Disable scheduled access
          </Button>
        )}
      {data.items.map((s) => {
        const latest = s.occurrences[0]?.progress;
        const legacy =
          s.monthlyLimitMicros === null || s.reason === "MONITORING_RETIRED";
        return (
          <section
            className="grid min-w-0 gap-3 rounded-xl border p-4"
            key={s.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-medium">
                Set {s.setVersion} · {cadence(s.timing)} at {s.timing.time} ·{" "}
                {s.timing.timeZone}
              </h4>
              <Badge className="capitalize" variant="secondary">
                {legacy ? "Retired" : s.status}
              </Badge>
            </div>
            <p className="text-muted-foreground">
              {s.targets.join(", ")} · {s.markets.join(", ")} ·{" "}
              {observations(s.planned)} · {usd(s.capMicros)} estimated per run
            </p>
            {s.monthlyLimitMicros !== null && (
              <p>
                {usd(s.spentMicros)} of {usd(s.monthlyLimitMicros)} spent or
                reserved this month
              </p>
            )}
            {s.timing.discoverQuestions && (
              <p className="text-xs text-muted-foreground">
                {s.status === "active"
                  ? "Weekly question suggestions enabled. Your writing model bills these separately."
                  : "Weekly question suggestions are off while this schedule is inactive."}
              </p>
            )}
            {s.nextDueAt && (
              <p>Next · {localDate(s.nextDueAt, s.timing.timeZone)}</p>
            )}
            {s.reason && <p>{reason(s.reason)}</p>}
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
            {review?.id === s.id && (
              <>
                <QuotedRoutes quote={review.quote} set={review.set} />
                {s.status === "paused" && !legacy && (
                  <p>
                    Resuming starts at the next available time. Missed checks
                    are skipped.
                  </p>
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
              {review?.id !== s.id ? (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => details(s)}
                >
                  Review schedule
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => inspect(undefined)}>
                  Hide details
                </Button>
              )}
              {s.status === "paused" &&
                s.monthlyLimitMicros !== null &&
                !legacy &&
                review?.id === s.id && (
                  <Button
                    disabled={pending || !data.settings.scheduleReady}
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
    </>
  );
}
