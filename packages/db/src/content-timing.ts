import type { IndexingSample } from "@repo/contracts";
import type { ContentObservations } from "./content-observations";
import { day, earlier } from "./search-history";

type TimingInput = {
  now: Date;
  articlesPerWeek: number;
  quietDays: number[];
  timeZone: string;
  starts: Date[];
  earlierStarts?: { at: Date; status: string }[];
  pendingReview: number;
  active: boolean;
  paused: boolean;
  earliest: Date | null;
  nextCheck: Date | null;
  count: number;
};

type Stage =
  | "no-gsc"
  | "pause"
  | "brake"
  | "ramp-1"
  | "ramp-2"
  | "awaiting-index"
  | "full";
export function contentPace(
  observations: ContentObservations,
  now: Date,
  articlesPerWeek: number,
) {
  const pace = (
    stage: Stage,
    cap: number,
    reason: string | null,
    indexingSample: IndexingSample | null,
  ) => ({
    stage,
    quota: Math.max(0, Math.min(articlesPerWeek, cap)),
    reason,
    indexingSample,
  });
  if (articlesPerWeek <= 0) return pace("full", 0, null, null);
  const since = earlier(now.toISOString().slice(0, 10), 14);
  if (!observations.history.some((h) => h.date >= since))
    return pace(
      "no-gsc",
      1,
      "One article per week until Search Console has recent data.",
      null,
    );
  const recent = observations.articles
    .filter((a) => a.managed && a.publishedAt)
    .slice(0, 40);
  const share = (days: number) => {
    const sample = recent.filter(
      (a) => Date.parse(a.publishedAt!) <= +now - days * day,
    );
    const count = sample.length;
    const rate = count ? sample.filter((a) => a.indexedAt).length / count : 0;
    const pages = sample.map(
      ({ page, publishedAt, indexedAt, inspection }) => ({
        page,
        publishedAt: publishedAt!,
        indexedAt,
        inspection: inspection ?? null,
      }),
    );
    return { count, rate, pages };
  };
  for (const days of [56, 28]) {
    const { count, rate, pages } = share(days);
    if (count < 6 || rate >= 0.4) continue;
    const action =
      days === 56
        ? "Review the Pages report in Search Console before resuming."
        : "Limited to one article per week.";
    const reason = `Indexing is confirmed for ${Math.round(rate * 100)}% of ${count} articles published at least ${days} days ago, below the 40% threshold. ${action}`;
    return pace(days === 56 ? "pause" : "brake", days === 56 ? 0 : 1, reason, {
      reason,
      days,
      pages,
    });
  }
  const age = (+now - +observations.createdAt) / day;
  if (age < 28)
    return pace(
      "ramp-1",
      1,
      "One article per week for the first four weeks.",
      null,
    );
  if (age < 56)
    return pace(
      "ramp-2",
      2,
      "Up to two articles per week through week eight.",
      null,
    );
  const mature = share(14);
  if (mature.count < 3 || mature.rate < 0.6) {
    const reason =
      "Up to two articles per week until at least three articles are 14 days old and Google has indexed 60% of them.";
    return pace("awaiting-index", 2, reason, {
      reason,
      days: 14,
      pages: mature.pages,
    });
  }
  return pace("full", articlesPerWeek, null, null);
}

const midnight = (date: Date) => Math.floor(+date / day) * day;
function monday(date: Date) {
  return midnight(date) - ((date.getUTCDay() + 6) % 7) * day;
}

export function quietWindow(days: number[], zone: string) {
  const quiet = new Set(
    days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
  );
  if (!quiet.size || quiet.size === 7) return (date: Date) => date;
  let formatter: Intl.DateTimeFormat | undefined;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      timeZone: zone.trim(),
    });
  } catch {
    formatter = undefined;
  }
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const blocked = (at: Date) =>
    quiet.has(at.getUTCDay()) ||
    (!!formatter && quiet.has(weekdays.indexOf(formatter.format(at))));
  const step = 15 * 60000;
  return (date: Date) => {
    if (!blocked(date)) return date;
    const start = Math.floor(+date / step) * step + step;
    let time = start;
    while (time < start + 8 * day && blocked(new Date(time))) time += step;
    return new Date(time);
  };
}

export function contentTiming(
  observations: ContentObservations,
  input: TimingInput,
) {
  const { now, starts, count, earliest } = input;
  const pace = contentPace(observations, now, input.articlesPerWeek);
  const { quota } = pace;
  const gap = (quota >= 4 ? 1 : 2) * day;
  const week = monday(now);
  const reset = week + 7 * day;
  const earlierStarts = (input.earlierStarts ?? []).filter(
    (row) => row.at <= now,
  );
  const recorded = [
    ...starts.filter((start) => start <= now),
    ...earlierStarts.map((row) => row.at),
  ];
  const startsThisWeek = recorded
    .filter((start) => +start >= week)
    .sort((a, b) => +a - +b);
  const usedThisWeek = startsThisWeek.length;
  const prior = earlierStarts.filter((row) => +row.at >= week);
  const parked = prior.filter((row) => row.status === "parked").length;
  const discarded = prior.length - parked;
  const breakdown = [
    parked && parked + (parked === 1 ? " parked attempt" : " parked attempts"),
    discarded &&
      discarded + (discarded === 1 ? " discarded draft" : " discarded drafts"),
  ]
    .filter(Boolean)
    .join(" and ");
  const usageNote =
    usedThisWeek > quota || prior.length
      ? [
          usedThisWeek +
            (usedThisWeek === 1 ? " start" : " starts") +
            " since Monday 00:00 UTC" +
            (breakdown ? ", including " + breakdown : "") +
            ".",
          usedThisWeek > quota
            ? "Earlier starts still count toward the current weekly limit of " +
              quota +
              "."
            : null,
          pace.reason,
        ]
          .filter(Boolean)
          .join(" ")
      : null;
  const last = recorded.reduce(
    (latest, start) => Math.max(latest, midnight(start)),
    -Infinity,
  );
  const afterQuiet = quietWindow(input.quietDays, input.timeZone);
  const quietEnds = afterQuiet(now);
  const floor = Math.max(+now, earliest ? +earliest : 0);
  const readyAt = Math.max(
    floor,
    last + gap,
    usedThisWeek >= quota ? reset : 0,
  );
  function following(start: Date, used: number) {
    const afterGap = midnight(start) + gap;
    const earliest =
      used >= quota ? Math.max(afterGap, monday(start) + 7 * day) : afterGap;
    return afterQuiet(new Date(earliest));
  }
  function reason() {
    if (input.paused) return "Content automation is paused.";
    if (+quietEnds > +now) return "Publishing is paused for a quiet day.";
    if (input.pendingReview >= 3)
      return `Review or discard one of the ${input.pendingReview} waiting articles.`;
    if (input.active) return "An article is already in progress.";
    if (!quota) return pace.reason ?? "No articles are scheduled.";
    if (usedThisWeek >= quota)
      return "The weekly start limit has been reached.";
    if (last + gap > +now)
      return "The minimum interval between articles has not elapsed.";
    if (floor > +now) return "The next article is scheduled for a later date.";
    return null;
  }
  const hold = reason();
  const canWriteNow =
    !input.paused && quota > 0 && input.pendingReview < 3 && !input.active;
  const nextAt = canWriteNow ? afterQuiet(new Date(readyAt)) : null;
  const nextAfter = hold ? null : following(now, usedThisWeek + 1);
  const projected: Date[] = [];
  if (nextAt) {
    let start = afterQuiet(
      new Date(Math.max(+nextAt, input.nextCheck?.getTime() ?? 0)),
    );
    let startWeek = week;
    let used = usedThisWeek;
    while (projected.length < count || +start < +now + 31 * day) {
      const actualWeek = monday(start);
      if (actualWeek !== startWeek) {
        used = 0;
        startWeek = actualWeek;
      }
      projected.push(start);
      start = following(start, ++used);
    }
  }
  return {
    ...pace,
    spacingDays: gap / day,
    startsThisWeek,
    usedThisWeek,
    usageNote,
    hold,
    canStart: !hold,
    canWriteNow,
    nextAt,
    nextAfter,
    dates: projected.slice(0, count),
    open: projected.slice(count),
  };
}
