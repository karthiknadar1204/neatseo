"use client";
import Link from "next/link";
import { useId, useState } from "react";
import { articleHref, projectHref } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SeoSeries } from "../content/seo-series";
import { amount, rate, dateLabel, compact } from "./search-format";

type Metric = {
  key: "clicks" | "impressions" | "published" | "ctr" | "position";
  label: string;
  color: string;
};
type Period = SeoSeries["buckets"][number];

function value(period: Period, key: Metric["key"]) {
  if (key === "published") return period.articles.length;
  return period.reported ? period[key] : null;
}

function periodLabel(period: Period) {
  const start = dateLabel(period.from);
  return period.from === period.to
    ? start
    : start + " – " + dateLabel(period.to);
}

export function MetricButton({
  metric,
  count,
  previous,
  active,
  onSelect,
}: {
  metric: Metric;
  count: number | null;
  previous?: number | null;
  active: boolean;
  onSelect: () => void;
}) {
  const format = metric.key === "ctr" ? rate : amount;
  const label = format(count);
  return (
    <Button
      variant="ghost"
      onClick={onSelect}
      aria-pressed={active}
      className="@container relative grid h-auto min-w-0 grid-cols-1 content-start justify-items-start gap-1 px-1.5 py-2.5 text-left whitespace-normal tabular-nums sm:px-3.5"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-0 rounded-[inherit]",
          metric.color,
          active && "bg-current/5 ring-1 ring-current/25 ring-inset",
        )}
      />
      <span className="relative flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground sm:text-xs lg:text-[13px]">
        <span
          aria-hidden
          className={cn(
            "hidden size-2 rounded-full lg:block",
            metric.color,
            active ? "bg-current" : "border-[1.5px] border-current",
          )}
        />
        {metric.label}
      </span>
      <span
        className={cn(
          "relative text-xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-tight",
          active && metric.color,
        )}
        title={label}
      >
        {count !== null && count >= 10000 ? (
          <>
            <span className="@min-[10rem]:hidden">{compact.format(count)}</span>
            <span className="hidden @min-[10rem]:inline">{label}</span>
          </>
        ) : (
          label
        )}
      </span>
      {previous !== undefined && (
        <span className="relative text-xs font-normal wrap-anywhere text-muted-foreground">
          Previously {format(previous)}
        </span>
      )}
    </Button>
  );
}

function trendScale(peak: number, key: Metric["key"]) {
  const position = key === "position";
  const range = position ? peak - 1 : peak;
  const minimum = key === "ctr" ? 0.0001 : 1;
  const raw = Math.max(range / 4, minimum);
  const base = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = base * ([1, 2, 3, 4, 5, 10].find((n) => n * base >= raw) ?? 10);
  const intervals = Math.max(1, Math.ceil(range / step));
  const limit =
    key === "ctr" ? Math.min(1, intervals * step) : intervals * step;
  const height = (n: number) =>
    position ? 100 - ((n - 1) / limit) * 100 : (n / limit) * 100;
  const ticks = Array.from({ length: intervals + 1 }, (_, index) => {
    const v = (index * limit) / intervals;
    return {
      bottom: height(position ? v + 1 : v),
      text: position
        ? "#" + compact.format(v + 1)
        : key === "ctr"
          ? rate(v)
          : compact.format(v),
    };
  });
  return { height, ticks };
}

export function SearchTrend({
  context,
  series,
  metric,
  base,
}: {
  context: Record<string, string>;
  series: SeoSeries;
  metric: Metric;
  base: string;
}) {
  const gradient = useId();
  const [point, setPoint] = useState<number | null>(null);
  const { buckets } = series;
  const articles = metric.key === "published";
  const selected = point === null ? null : buckets[point];
  const numbers = buckets.map((bucket) => value(bucket, metric.key));
  const peak = Math.max(0, ...numbers.map((v) => v ?? 0));
  const position = metric.key === "position";
  const format = metric.key === "ctr" ? rate : amount;
  const { height, ticks } = trendScale(peak, metric.key);
  const measured = numbers.some((n) => n !== null);
  const x = (i: number) => ((i + 0.5) * 100) / buckets.length;
  const segments: string[][] = [];
  if (!articles) {
    numbers.forEach((n, i) => {
      if (n === null) return;
      if (numbers[i - 1] == null) segments.push([]);
      segments.at(-1)!.push(x(i) + "," + (100 - height(n)));
    });
  }
  return (
    <div className="grid min-w-0 gap-4 pr-1 pl-11 text-xs text-muted-foreground tabular-nums">
      <div
        className="relative mt-2 flex h-36 sm:h-48"
        onMouseLeave={() => setPoint(null)}
        onBlur={() => setPoint(null)}
      >
        {measured ? (
          ticks.map((tick) => (
            <div
              key={tick.bottom}
              aria-hidden
              className="pointer-events-none absolute inset-x-0 border-t border-dashed"
              style={{ bottom: tick.bottom + "%" }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-2.5 text-[11px] whitespace-nowrap">
                {tick.text}
              </span>
            </div>
          ))
        ) : (
          <div className="pointer-events-none absolute inset-0 grid place-items-center border-y border-dashed text-center">
            No {metric.label.toLowerCase()} data for these dates.
          </div>
        )}
        <svg
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full overflow-visible",
            metric.color,
          )}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id={gradient} x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".17" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
            </linearGradient>
          </defs>
          {segments.map((points) => {
            const first = points[0]!;
            const last = points.at(-1)!;
            if (points.length < 2) return null;
            return (
              <g key={first}>
                <polygon
                  fill={`url(#${gradient})`}
                  points={`${first.split(",")[0]},100 ${points.join(" ")} ${last.split(",")[0]},100`}
                />
                <polyline
                  points={points.join(" ")}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.25"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </g>
            );
          })}
        </svg>
        {buckets.map((period, i) => {
          const count = numbers[i];
          const article =
            period.articles.length === 1 ? period.articles[0] : null;
          const href = articles
            ? article?.id
              ? articleHref(base, article.id)
              : projectHref(base, "/articles")
            : projectHref(base, "/analytics", {
                ...context,
                detail: "period",
                from: period.from,
                to: period.to,
              });
          const label =
            periodLabel(period) +
            " · " +
            (count == null
              ? period.reported
                ? "No measurement"
                : "No report"
              : format(count) +
                " " +
                (count === 1 &&
                (metric.key === "clicks" || metric.key === "impressions")
                  ? metric.key.slice(0, -1)
                  : metric.label.toLowerCase())) +
            (!articles && period.articles.length
              ? " · Published " + period.articles.map((a) => a.title).join(", ")
              : "");
          return (
            <Link
              key={period.to}
              href={href}
              prefetch={false}
              aria-label={label}
              tabIndex={i === (selected ? point : buckets.length - 1) ? 0 : -1}
              className={cn(
                "relative flex min-w-0 flex-1 items-end justify-center focus-visible:outline-offset-0",
                metric.color,
                point === i &&
                  "before:absolute before:inset-y-0 before:border-l before:border-dashed before:border-current/60",
              )}
              onMouseEnter={() => setPoint(i)}
              onFocus={() => setPoint(i)}
              onKeyDown={(event) => {
                const move = {
                  ArrowLeft: -1,
                  ArrowRight: 1,
                  Home: -i,
                  End: buckets.length - 1 - i,
                }[event.key];
                if (move === undefined) return;
                event.preventDefault();
                event.currentTarget.parentElement
                  ?.querySelectorAll("a")
                  [i + move]?.focus();
              }}
            >
              {!articles && period.articles.length > 0 && (
                <span
                  aria-hidden
                  className="absolute -bottom-1 size-2 rotate-45 rounded-[2px] bg-chart-2 ring-2 ring-card"
                />
              )}
              {count != null &&
                (articles ? (
                  <span
                    className="mx-px w-full max-w-10 rounded-t-sm bg-current"
                    style={{ height: height(count) + "%" }}
                  />
                ) : (
                  (point === i ||
                    (numbers[i - 1] == null && numbers[i + 1] == null)) && (
                    <span
                      className="absolute size-2.5 translate-y-1/2 rounded-full border-2 border-card bg-current shadow-sm ring-2 ring-current/10"
                      style={{ bottom: height(count) + "%" }}
                    />
                  )
                ))}
            </Link>
          );
        })}
        {selected && point !== null && (
          <div
            className="pointer-events-none absolute top-3 z-10 grid w-48 max-w-full -translate-x-1/2 gap-1 rounded-lg border bg-popover px-3 py-2 shadow-md"
            style={{ left: `clamp(6rem, ${x(point)}%, 100% - 6rem)` }}
          >
            <strong className="text-foreground">{periodLabel(selected)}</strong>
            <span>
              {selected.reported
                ? amount(selected.clicks) +
                  (selected.clicks === 1 ? " click · " : " clicks · ") +
                  amount(selected.impressions) +
                  (selected.impressions === 1 ? " impression" : " impressions")
                : "No search report"}
            </span>
            {selected.reported > 0 && (position || metric.key === "ctr") && (
              <span>
                {metric.label} {format(value(selected, metric.key))}
                {position && selected.positionImpressions != null && (
                  <span className="block">
                    {amount(selected.positionImpressions)} of{" "}
                    {amount(selected.impressions)} impressions with a position
                  </span>
                )}
              </span>
            )}
            {selected.days > 1 && selected.reported < selected.days && (
              <span>
                {selected.reported} of {selected.days} days reported
              </span>
            )}
            {selected.provisional && <span>Preliminary data</span>}
            {selected.articles.length > 0 && (
              <span className="line-clamp-2 wrap-anywhere text-chart-2">
                {selected.articles.length === 1
                  ? selected.articles[0]!.title
                  : selected.articles.length + " articles published"}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="flex justify-between text-[11px]">
        <span>{dateLabel(series.from)}</span>
        {buckets.length >= 5 && (
          <span className="hidden sm:inline">
            {dateLabel(buckets[Math.floor(buckets.length / 2)]!.from)}
          </span>
        )}
        {series.to !== series.from && <span>{dateLabel(series.to)}</span>}
      </div>
    </div>
  );
}
