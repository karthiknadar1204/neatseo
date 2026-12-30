"use client";

import type { VisibilityData } from "@repo/contracts";
import { useMemo, useState, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { dateLabel, rate } from "../dashboard/search/search-format";
import { channelLabel } from "./channel";

const measures = [
  { id: "mentionRate", name: "Mention rate", empty: "No usable answers." },
  {
    id: "ownedPage",
    name: "Site citations",
    empty: "No answers with complete citation data.",
  },
  {
    id: "exactPage",
    name: "Target page",
    empty: "No complete captures with a target page.",
  },
] as const;

type Measure = (typeof measures)[number];
type Point = { day: string; index: number; hits: number; count: number };
const dayMs = 86_400_000;
const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function daily(data: VisibilityData, metric: Measure["id"]) {
  const byDay = new Map<string, Point>();
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone: data.timeZone });
  for (const sample of data.samples) {
    if (!sample.answered) continue;
    if (metric !== "mentionRate" && !sample.citations) continue;
    if (metric === "exactPage" && !sample.targetUrl) continue;
    const day = format.format(new Date(sample.createdAt));
    const point = byDay.get(day) ?? {
      day,
      index: (Date.parse(day) - Date.parse(data.from)) / dayMs,
      hits: 0,
      count: 0,
    };
    point.count++;
    const hit =
      metric === "mentionRate"
        ? sample.mentions > 0
        : metric === "ownedPage"
          ? sample.owned
          : sample.exact;
    if (hit) point.hits++;
    byDay.set(day, point);
  }
  return [...byDay.values()].sort((a, b) => a.index - b.index);
}

function Plot({ data, metric }: { data: VisibilityData; metric: Measure }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const points = useMemo(() => daily(data, metric.id), [data, metric.id]);
  const latest = points.at(-1);
  if (!latest)
    return (
      <p className="grid min-h-20 place-items-center rounded-lg bg-muted/50 px-4 text-center text-sm text-muted-foreground">
        {metric.empty}
      </p>
    );

  const start = Date.parse(data.from);
  const span = (Date.parse(data.to) - start) / dayMs;
  const x = (index: number) => (span ? (index / span) * 100 : 50) + "%";
  const y = (p: Point) => (1 - p.hits / p.count) * 100 + "%";
  const last = points.length - 1;
  const active = Math.min(cursor ?? last, last);
  const selected = points[active]!;
  const value =
    rate(selected.hits / selected.count) +
    " (" +
    selected.hits +
    " of " +
    selected.count +
    ")";
  const ticks = Math.min(4, span);

  function inspect(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const day = Math.round(((event.clientX - rect.left) * span) / rect.width);
    const index = points.findIndex((p) => p.index === day);
    setCursor(index < 0 ? null : index);
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={metric.name + " by date"}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={active}
      aria-valuetext={dateLabel(selected.day) + ", " + value}
      className={cn(
        "relative text-xs text-muted-foreground outline-offset-4 select-none focus-visible:outline-1 focus-visible:outline-ring",
        last
          ? "mt-5 mr-2 mb-8 ml-11 h-32 cursor-crosshair sm:h-48"
          : "grid gap-3 py-1",
      )}
      onPointerMove={inspect}
      onPointerDown={inspect}
      onPointerLeave={() => setCursor(null)}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) setCursor(last);
      }}
      onBlur={() => setCursor(null)}
      onKeyDown={(event) => {
        const next = {
          Home: 0,
          End: last,
          ArrowLeft: active - 1,
          ArrowRight: active + 1,
          ArrowUp: active + 1,
          ArrowDown: active - 1,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setCursor(Math.max(0, Math.min(last, next)));
      }}
    >
      {last === 0 ? (
        <>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {dateLabel(latest.day)}
            <strong className="text-sm font-medium text-foreground">
              {value}
            </strong>
          </span>
          <span className="block h-2 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-chart-1"
              style={{ width: rate(latest.hits / latest.count) }}
            />
          </span>
          <span>
            Only one day has data. Check again on another day to see the trend.
          </span>
        </>
      ) : (
        <>
          {[0, 25, 50, 75, 100].map((tick) => (
            <span
              key={tick}
              aria-hidden
              className="absolute w-full border-t border-dashed"
              style={{ bottom: tick + "%" }}
            >
              <span className="absolute right-full mr-2 w-max -translate-y-1/2 whitespace-nowrap">
                {tick}%
              </span>
            </span>
          ))}
          <svg
            aria-hidden
            className="absolute inset-0 size-full overflow-visible fill-current text-chart-1"
          >
            {points.map((point, i) => {
              const prev = points[i - 1];
              return (
                <g key={point.day}>
                  {prev && prev.index + 1 === point.index && (
                    <line
                      x1={x(prev.index)}
                      y1={y(prev)}
                      x2={x(point.index)}
                      y2={y(point)}
                      stroke="currentColor"
                      strokeWidth={2}
                    />
                  )}
                  <circle
                    cx={x(point.index)}
                    cy={y(point)}
                    r={cursor === i ? 5 : 3}
                    stroke="var(--card)"
                    strokeWidth={1}
                  />
                </g>
              );
            })}
          </svg>
          {Array.from({ length: ticks + 1 }, (_, i) => {
            const index = ticks ? Math.round((i * span) / ticks) : 0;
            return (
              <span
                key={index}
                aria-hidden
                className={cn(
                  "absolute top-full mt-3 whitespace-nowrap",
                  i % 2 === 1 && i !== ticks && "max-sm:hidden",
                )}
                style={{
                  left: x(index),
                  transform:
                    "translateX(-" +
                    (i === 0 ? 0 : i === ticks ? 100 : 50) +
                    "%)",
                }}
              >
                {shortDate.format(start + index * dayMs)}
              </span>
            );
          })}
          {cursor !== null && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 border-l border-dotted border-foreground/40"
              style={{ left: x(selected.index) }}
            >
              <div
                className={cn(
                  "absolute grid w-max gap-1 rounded-md border bg-popover px-3 py-2 shadow-md",
                  selected.hits * 2 > selected.count ? "bottom-2" : "top-2",
                )}
                style={{ transform: "translateX(-" + x(selected.index) + ")" }}
              >
                <span>{dateLabel(selected.day)}</span>
                <strong className="font-medium text-foreground">{value}</strong>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function VisibilityChart({ data }: { data: VisibilityData }) {
  const sample = data.samples[0];
  if (!sample) return null;
  return (
    <Tabs
      defaultValue="mentionRate"
      className="min-w-0 gap-4 px-4 pt-4 sm:px-5 sm:pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList
          aria-label="Daily visibility metric"
          className="max-w-full justify-start overflow-x-auto"
        >
          {measures.map((m) => (
            <TabsTrigger
              key={m.id}
              value={m.id}
              className="max-sm:px-1 max-sm:text-xs"
            >
              {m.name}
            </TabsTrigger>
          ))}
        </TabsList>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="h-0.5 w-4 bg-chart-1" />
          {sample.assistant} · {channelLabel(sample)}
        </span>
      </div>
      {measures.map((metric) => (
        <TabsContent key={metric.id} value={metric.id}>
          <Plot data={data} metric={metric} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
