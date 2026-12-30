import type {
  ContentDashboard,
  ContentItem,
  IndexingSample,
} from "@repo/contracts";
import {
  CalendarDays,
  Clock3,
  Check,
  FileClock,
  ChevronLeft,
  ChevronRight,
  Moon,
  Search,
} from "lucide-react";
import { useState } from "react";
import { statuses } from "./idea";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Reference } from "./reference";
import { cn } from "@/lib/utils";
import { dateLabel } from "../search/performance";

export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const day = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const monday = (d: Date) => +d - ((d.getUTCDay() + 6) % 7) * day;
const shortDate = (date: string) =>
  new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

type Props = {
  data: ContentDashboard;
  inspect: (item: ContentItem) => void;
  month: boolean;
};

function entries({ items, schedule }: ContentDashboard) {
  const days = new Map<string, ContentItem[]>();
  const starts = new Map<string, number>();
  for (const at of schedule.startsThisWeek) {
    const date = at.slice(0, 10);
    starts.set(date, (starts.get(date) ?? 0) + 1);
  }
  for (const item of items) {
    const at = item.startedAt ?? item.expectedAt;
    if (!at) continue;
    const date = at.slice(0, 10);
    days.set(date, [...(days.get(date) ?? []), item]);
    if (item.startedAt && starts.has(date))
      starts.set(date, starts.get(date)! - 1);
  }
  const open = new Set(schedule.open.map((at) => at.slice(0, 10)));
  return { days, starts, open };
}

const checks = {
  indexed: "Indexed",
  "not-indexed": "Not indexed",
  pending: "Waiting for inspection",
  unknown: "Indexing unconfirmed",
  failed: "Inspection failed",
  unavailable: "Inspection unavailable",
};
function IndexingDetails({ sample }: { sample: IndexingSample }) {
  const { pages, reason, days } = sample;
  const confirmed = pages.filter((row) => row.indexedAt).length;
  return (
    <Accordion className="border-t">
      <AccordionItem value="indexing">
        <AccordionTrigger>
          Indexing ·{" "}
          {pages.length
            ? confirmed + " of " + pages.length + " confirmed"
            : "Waiting for articles to reach " + days + " days"}
        </AccordionTrigger>
        <AccordionContent>
          <p className="text-muted-foreground">{reason}</p>
          <ul className="mt-2 max-h-72 divide-y overflow-y-auto text-sm wrap-anywhere">
            {pages.map(({ page, publishedAt, indexedAt, inspection }) => (
              <li key={page} className="grid gap-1 py-2">
                <Reference url={page}>{page}</Reference>
                <span className="text-xs text-muted-foreground">
                  Published {dateLabel(publishedAt)}
                  {indexedAt && " · Confirmed " + dateLabel(indexedAt)}
                  {inspection?.checkedAt
                    ? " · " +
                      checks[inspection.status] +
                      " on " +
                      dateLabel(inspection.checkedAt)
                    : !indexedAt &&
                      " · No inspection recorded since publication"}
                </span>
              </li>
            ))}
          </ul>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

export function Calendar({ data, inspect, month }: Props) {
  const [offset, shift] = useState(0);
  const { schedule, nextId } = data;
  const today = schedule.asOf.slice(0, 10);
  const now = new Date(today);
  const year = now.getUTCFullYear();
  const index = now.getUTCMonth() + offset;
  const first = new Date(Date.UTC(year, index, 1));
  const start = month ? monday(first) : monday(now) + offset * day * 7;
  const end = month ? Date.UTC(year, index + 1, 1) : start + day * 7;
  const length = Math.ceil((end - start) / (day * 7)) * 7;
  const dates = Array.from({ length }, (_, i) => iso(start + day * i));
  const period = month ? "month" : "week";
  const title = month
    ? first.toLocaleString("en", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : offset === 0
      ? "This week"
      : shortDate(dates[0]!) + " – " + shortDate(dates[6]!);
  const { days, starts, open } = entries(data);
  const queue = data.items.filter(
    (row) => row.status === "approved" && !row.blocked,
  );
  const range = [...days.keys(), ...starts.keys(), ...open, today].sort();
  return (
    <Card className="min-w-0 gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-2 text-sm" aria-live="polite">
            <CalendarDays className="size-4 text-muted-foreground" />
            {title}
          </h2>
          <span className="text-xs text-muted-foreground">
            {!month && offset === 0 && (
              <>
                {schedule.quota
                  ? Math.min(schedule.usedThisWeek, schedule.quota) +
                    " of " +
                    schedule.quota +
                    (schedule.quota === 1
                      ? " weekly slot used"
                      : " weekly slots used")
                  : "Starts on hold"}{" "}
                ·{" "}
              </>
            )}
            UTC
          </span>
        </div>
        <div className="flex items-center gap-1">
          {(month || offset !== 0) && (
            <Button
              variant="ghost"
              size="sm"
              disabled={!offset}
              onClick={() => shift(0)}
            >
              Today
            </Button>
          )}
          <Button
            variant="outline"
            size="icon-xs"
            aria-label={"Previous " + period}
            disabled={range[0]! >= iso(month ? +first : start)}
            onClick={() => shift(offset - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-xs"
            aria-label={"Next " + period}
            disabled={range.at(-1)! < iso(end)}
            onClick={() => shift(offset + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      {schedule.usageNote && offset === 0 && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {schedule.usageNote}
          {schedule.nextAt &&
            schedule.usedThisWeek >= schedule.quota &&
            " Next eligible date · " + dateLabel(schedule.nextAt)}
        </p>
      )}
      <ol
        aria-label={title + " in UTC"}
        className="grid grid-cols-7 gap-1 sm:gap-1.5"
      >
        {dates.map((date, i) => {
          const ideas = days.get(date);
          const previous = starts.get(date) ?? 0;
          const quiet = schedule.quietDays.includes((i + 1) % 7);
          const current = date === today;
          const outside = month && date.slice(0, 7) !== iso(+first).slice(0, 7);
          const next = ideas?.some(
            (item) => item.id === nextId && !item.startedAt,
          );
          return (
            <li
              key={date}
              aria-current={current ? "date" : undefined}
              className="flex min-w-0 flex-col"
            >
              {i < 7 && month && (
                <p className="mb-1.5 text-center text-xs text-muted-foreground">
                  {weekdays[i]}
                </p>
              )}
              <div
                className={cn(
                  "flex flex-1 flex-col gap-1 rounded-lg border border-transparent bg-muted/50 p-1 text-center text-xs tabular-nums sm:p-2",
                  month ? "min-h-16 sm:min-h-24" : "min-h-16",
                  quiet && "bg-transparent text-muted-foreground",
                  outside && "text-muted-foreground",
                  current && "border-primary/25 bg-primary/5",
                  next && "border-chart-1/30 bg-chart-1/5",
                )}
              >
                <time
                  dateTime={date}
                  aria-label={dateLabel(date)}
                  className="flex flex-col items-center justify-center gap-1"
                >
                  {!month && (
                    <span className="text-[11px] text-muted-foreground sm:text-xs">
                      {weekdays[i]}
                    </span>
                  )}
                  <span
                    className={cn(
                      "inline-flex size-6 items-center justify-center rounded-full font-medium",
                      current && "bg-primary text-primary-foreground",
                    )}
                  >
                    {Number(date.slice(-2))}
                  </span>
                </time>
                {!month && ideas && (
                  <span
                    className="mx-auto size-1.5 rounded-full bg-chart-1"
                    aria-hidden
                  />
                )}
                {month &&
                  ideas?.map((item) => (
                    <Button
                      key={item.id}
                      aria-description={
                        item.startedAt ? statuses[item.status] : "Planned"
                      }
                      title={
                        item.title +
                        " · " +
                        (item.startedAt ? statuses[item.status] : "Planned")
                      }
                      aria-label={dateLabel(date) + " · " + item.title}
                      variant="ghost"
                      size="xs"
                      onClick={() => inspect(item)}
                      className={cn(
                        "h-auto min-h-5 w-full min-w-0 gap-1 px-1 py-0.5 text-xs",
                        item.status === "published"
                          ? "bg-chart-3/10 text-chart-3"
                          : item.startedAt || next
                            ? "bg-chart-1/15 text-chart-1"
                            : "bg-chart-2/10 text-chart-2",
                      )}
                    >
                      {item.status === "published" ? (
                        <Check />
                      ) : item.startedAt ? (
                        <FileClock />
                      ) : (
                        <span className="sm:hidden">
                          {queue.indexOf(item) + 1}
                        </span>
                      )}
                      <span className="hidden truncate sm:block">
                        {item.title}
                      </span>
                    </Button>
                  ))}
                {previous > 0 && (
                  <span
                    className="flex items-center justify-center gap-1 text-chart-3"
                    title="Earlier attempt counted toward the weekly limit"
                  >
                    <Check className="size-3" />
                    <span className="max-sm:sr-only">Earlier</span>
                    {previous > 1 && previous}
                  </span>
                )}
                {open.has(date) && (
                  <span
                    title="Open for research"
                    className="flex min-h-5 items-center justify-center gap-1 text-muted-foreground"
                  >
                    <Search className="size-3" />
                    <span className="max-sm:sr-only">Open</span>
                  </span>
                )}
                {!ideas && previous === 0 && quiet && (
                  <span
                    className="flex items-center justify-center gap-1"
                    title="Quiet day"
                  >
                    <Moon className="size-3" />
                    <span className="max-sm:sr-only">Quiet</span>
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!month && (
        <ul className="divide-y empty:hidden">
          {dates.flatMap((date) =>
            (days.get(date) ?? []).map((item) => (
              <li key={item.id}>
                <Button
                  variant="ghost"
                  aria-label={dateLabel(date) + " · " + item.title}
                  aria-description={
                    item.startedAt ? statuses[item.status] : "Planned"
                  }
                  onClick={() => inspect(item)}
                  className="h-auto min-h-9 w-full justify-start gap-2 px-1 py-2 text-left whitespace-normal"
                >
                  <time
                    dateTime={date}
                    className="w-12 shrink-0 text-xs font-normal text-muted-foreground"
                  >
                    {shortDate(date)}
                  </time>
                  {item.status === "published" ? (
                    <Check className="size-3.5 text-chart-3" />
                  ) : item.startedAt ? (
                    <FileClock className="size-3.5 text-chart-1" />
                  ) : (
                    <Clock3 className="size-3.5 text-chart-1" />
                  )}
                  <span className="flex-1 wrap-anywhere">
                    {item.title}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {item.startedAt ? statuses[item.status] : "Planned"}
                    </span>
                  </span>
                  <ChevronRight className="size-3.5 text-muted-foreground" />
                </Button>
              </li>
            )),
          )}
        </ul>
      )}
      {month && (
        <p className="text-xs text-muted-foreground">
          Dates show when writing can start. Open dates have no assigned topic.
          Quiet days block starts in{" "}
          {schedule.timeZone === "UTC"
            ? "UTC"
            : "either UTC or " + schedule.timeZone}
          .
        </p>
      )}
      {schedule.indexingSample && (
        <IndexingDetails sample={schedule.indexingSample} />
      )}
    </Card>
  );
}
