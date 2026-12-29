import type { Schedule, Occurrence, Timing } from "@repo/contracts";
import Link from "next/link";
import { useRefresh } from "../refresh";
import { localDate, usd } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./providers.module.css";

const days = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function frequency(rule: Timing) {
  if (rule.cadence === "custom")
    return rule.intervalDays === 1
      ? "Daily"
      : "Every " + rule.intervalDays + " days";
  return rule.weekday === null ? "Daily" : "Every " + days[rule.weekday];
}

const labels = {
  started: "Started",
  late: "Late",
  missed: "Missed",
  blocked: "Blocked",
};

function ScheduleRow({
  item,
  zone,
  back,
}: {
  item: Occurrence;
  zone: string;
  back: string;
}) {
  const result = item.progress;
  return (
    <li className={styles.record}>
      <div className={ui.row}>
        <div className={styles.info}>
          <span>
            Due {localDate(item.dueAt, zone)} · {labels[item.status]}
          </span>
          {item.startedAt && (
            <span>Started {localDate(item.startedAt, zone)}</span>
          )}
          {item.reason && <span>{item.reason.replaceAll("_", " ")}</span>}
          {result && (
            <span>
              {result.pending
                ? "In progress"
                : result.partial
                  ? "Partial"
                  : "Complete"}
              {" · "}
              {result.answered} answered · {result.noOverview} no Overview ·{" "}
              {result.pending} pending · {usd(result.spentMicros)} recorded
            </span>
          )}
        </div>
        {item.checkId && (
          <Link
            className={ui.secondary}
            href={back + "&view=checks&check=" + item.checkId}
            prefetch={false}
          >
            Open check
          </Link>
        )}
      </div>
    </li>
  );
}

export function Schedules({
  schedules,
  back,
}: {
  schedules: Schedule[];
  back: string;
}) {
  const pending = schedules.some((s) =>
    s.occurrences.some((o) => o.progress?.pending),
  );
  useRefresh(pending, 2500);
  return (
    <>
      <h2>Schedule history</h2>
      <p>
        {schedules.length
          ? "Past assistant checks and receipts remain available."
          : "No assistant checks have been scheduled for this website."}
      </p>
      {schedules.map((s) => {
        const zone = s.timing.timeZone;
        return (
          <section className={styles.card} key={s.id}>
            <div className={ui.row}>
              <h2>
                {frequency(s.timing)} at {s.timing.time} · {zone}
              </h2>
              <span className={styles.badge}>
                {s.status === "canceled" ? "Canceled" : "Retired"}
              </span>
            </div>
            <div>
              <p>
                Set version {s.setVersion} · {s.targets.join(", ")} ·{" "}
                {s.markets.join(", ")} · {s.repeats}{" "}
                {s.repeats === 1 ? "repeat" : "repeats"}
              </p>
              <p>
                {s.planned} requests · {usd(s.capMicros)} estimated per run ·{" "}
                {s.missed === "fresh"
                  ? "Run one fresh check after missed runs"
                  : "Skip missed runs"}
              </p>
              {s.reason && s.reason !== "MONITORING_RETIRED" && (
                <p className={css.reason}>{s.reason.replaceAll("_", " ")}</p>
              )}
            </div>
            {s.occurrences.length > 0 && (
              <div>
                <strong>Recent runs</strong>
                <ul className={styles.questions}>
                  {s.occurrences.map((item) => (
                    <ScheduleRow
                      key={item.dueAt}
                      item={item}
                      back={back}
                      zone={zone}
                    />
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
