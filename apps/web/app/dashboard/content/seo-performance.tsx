"use client";

import { defaultOverviewPeriod, type OverviewPeriod } from "@repo/contracts";
import { ArrowUpRight, ChartNoAxesCombined } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { projectHref } from "@/app/routes";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { SeoPeriod } from "./seo-period";
import { cn } from "@/lib/utils";
import { amount, dateLabel } from "../search/search-format";
import { MetricButton, SearchTrend } from "../search/search-trend";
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
      <Card className="flex flex-row flex-wrap items-center gap-4 p-5 sm:p-6">
        <ChartNoAxesCombined aria-hidden className="size-6 text-primary" />
        <div className="grid flex-1 basis-52 gap-1">
          <h2>Google performance</h2>
          <p className="text-sm text-muted-foreground">
            {!seo
              ? "Search history is unavailable."
              : !seo.link || stale
                ? "Connect Google Search Console to track clicks and impressions."
                : !series
                  ? "Clicks and impressions will appear after the first Search Console import."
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
    <Card className="min-w-0 gap-5 sm:[--card-spacing:--spacing(5)]">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <h2>Google performance</h2>
        <SeoPeriod
          label="Google performance period"
          value={days}
          onChange={setDays}
        />
      </CardHeader>
      <CardContent className="grid gap-6">
        <div
          role="group"
          aria-label="Chart metric"
          className="grid grid-cols-3 gap-1 sm:gap-3"
        >
          {metrics.map((item) => (
            <MetricButton
              key={item.key}
              metric={item}
              active={metric.key === item.key}
              onSelect={() => choose(item)}
              count={series.counts[item.key]}
            />
          ))}
        </div>
        <SearchTrend
          context={{ parentRange: String(days) }}
          key={days}
          series={series}
          base={base}
          metric={metric}
        />
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-1 bg-card py-2 text-xs text-muted-foreground">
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
            <span
              className={cn(
                delta > 0 && "text-chart-3",
                delta < 0 && "text-destructive",
              )}
            >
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
      </CardFooter>
    </Card>
  );
}
