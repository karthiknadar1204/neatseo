"use client";

import { defaultOverviewPeriod, type OverviewPeriod } from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { projectHref } from "@/app/routes";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SeoPeriod } from "./seo-period";
import { cn } from "@/lib/utils";
import { amount, compact, dateLabel } from "../search/search-format";
import { SearchTrend } from "../search/search-trend";
import { searchSeries, type SeoProps } from "./seo-series";

const metrics = [
  { key: "clicks", label: "Clicks", color: "text-chart-3" },
  { key: "impressions", label: "Impressions", color: "text-chart-1" },
  { key: "published", label: "Published", color: "text-chart-2" },
] as const;
type Metric = (typeof metrics)[number];
export function SeoPerformance({ seo, base }: SeoProps) {
  const [days, setDays] = useState<OverviewPeriod>(defaultOverviewPeriod);
  const [chosen, choose] = useState<Metric | null>(null);
  const analytics = projectHref(base, "/analytics");
  const series = seo && searchSeries(seo, days);
  const clicks = seo?.daily.some((day) => day.clicks > 0);
  const stale = seo?.link?.status === "failed";
  if (
    !seo ||
    !series ||
    !(clicks || seo.daily.some((day) => day.impressions > 0))
  ) {
    return (
      <Card className="flex flex-row flex-wrap items-center justify-between gap-3 p-4">
        <div className="grid gap-1">
          <h2>Google performance</h2>
          <p className="text-sm text-muted-foreground">
            {!seo
              ? "Search history is unavailable."
              : !seo.link || stale
                ? "A working Search Console connection is needed for new reports."
                : !series
                  ? "Waiting for the first Search Console report."
                  : "No search impressions reported through " +
                    dateLabel(series.to) +
                    "."}
          </p>
        </div>
        <Link
          prefetch={false}
          className={buttonVariants({ variant: "outline", size: "sm" })}
          href={analytics}
        >
          Search Console <ArrowUpRight />
        </Link>
      </Card>
    );
  }
  const metric = chosen ?? (clicks ? metrics[0] : metrics[1]);
  const previous =
    metric.key !== "published" && series.previous
      ? series.previous[metric.key]
      : null;
  const delta = previous
    ? (series.counts[metric.key] - previous) / previous
    : null;
  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2>Google performance</h2>
        <SeoPeriod
          label="Google performance period"
          value={days}
          onChange={setDays}
        />
      </header>
      <div
        role="group"
        aria-label="Chart metric"
        className="grid grid-cols-3 gap-1 sm:gap-3"
      >
        {metrics.map((item) => (
          <Button
            key={item.key}
            variant="ghost"
            aria-pressed={metric.key === item.key}
            onClick={() => choose(item)}
            className="grid h-auto min-w-0 justify-start gap-1 px-1 py-2 text-left aria-pressed:bg-secondary sm:px-3"
          >
            <span
              className={cn(
                "flex items-center gap-1 text-[11px] sm:text-sm",
                item.color,
              )}
            >
              <span className="hidden size-1.5 rounded-full bg-current sm:inline-block" />
              {item.label}
            </span>
            <span
              className="text-lg font-medium tracking-tight sm:text-2xl"
              title={amount(series.counts[item.key])}
            >
              <span className="sm:hidden">
                {compact.format(series.counts[item.key])}
              </span>
              <span className="hidden sm:inline">
                {amount(series.counts[item.key])}
              </span>
            </span>
          </Button>
        ))}
      </div>
      <SearchTrend
        context={{ parentRange: String(days) }}
        key={days}
        series={series}
        base={base}
        metric={metric}
      />
      <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {series.size === 1
            ? "Daily"
            : series.size === 7
              ? "Weekly"
              : "30-day"}{" "}
          totals
          {series.reported < series.span &&
            " · " + series.reported + " of " + series.span + " days reported"}
          {series.provisional && " · Includes preliminary data"}
          {(stale || !seo.link) && " · Saved data only"}
          {delta !== null && (
            <span className={cn(delta > 0 && "text-chart-3")}>
              {" "}
              · {delta > 0 ? "+" : ""}
              {amount(delta * 100)}% vs. previous {series.span} days
            </span>
          )}
        </span>
        <Link
          prefetch={false}
          className={buttonVariants({
            variant: "ghost",
            size: "sm",
            className: "text-foreground",
          })}
          href={analytics}
        >
          View Analytics <ArrowUpRight />
        </Link>
      </footer>
    </Card>
  );
}
