"use client";
import Link from "next/link";
import { useId, useState } from "react";
import { articleHref, projectHref } from "@/app/routes";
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
  const height = (n: number) =>
    position
      ? 100 - ((n - 1) / Math.max(1, peak - 1)) * 100
      : (n / (peak || 1)) * 100;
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
    <div className="grid gap-2 text-xs text-muted-foreground">
      <div
        className="relative mx-1 mt-2 flex h-36 border-y bg-[linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-size-[100%_50%] sm:h-44"
        onMouseLeave={() => setPoint(null)}
        onBlur={() => setPoint(null)}
      >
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
              <stop stopColor="currentColor" stopOpacity=".28" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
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
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </g>
            );
          })}
        </svg>
        <span className="pointer-events-none absolute -top-2 left-0 rounded-sm bg-card pr-1">
          {position
            ? "#1"
            : metric.key === "ctr"
              ? rate(peak)
              : compact.format(peak)}
        </span>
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
              tabIndex={i === (point ?? buckets.length - 1) ? 0 : -1}
              className={cn(
                "relative flex min-w-0 flex-1 items-end justify-center focus-visible:outline-offset-0",
                metric.color,
                point === i && "bg-current/10",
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
                      className="absolute size-2 translate-y-1/2 rounded-full bg-current ring-2 ring-card"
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
        {series.to !== series.from && <span>{dateLabel(series.to)}</span>}
      </div>
    </div>
  );
}
