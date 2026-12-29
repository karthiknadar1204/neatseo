"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  searchRolling,
  type SearchFilters,
  type SearchDashboard,
  type SearchDay,
  type SearchMetrics,
  type SearchArticleReport,
} from "@repo/contracts";
import { Activity, ChartColumn, Clock3, MousePointerClick } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { chartSeries } from "../content/seo-series";
import { SearchTrend } from "./search-trend";
import { keywordContext } from "./analytics-nav";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";

import { amount, rate, dateLabel } from "./search-format";
export { amount, rate, dateLabel } from "./search-format";
export function livePath(path: string, filters: SearchFilters, page?: string) {
  const params = new URLSearchParams();
  if (filters.country) params.set("country", filters.country);
  if (filters.device) params.set("device", filters.device);
  if (page) params.set("page", page);
  return path + "/live?" + params;
}

export function useLive<T>(
  path: string | null,
  schema: { parse: (value: unknown) => T },
) {
  const [result, setResult] = useState<{ path: string; data: T | null }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    fetch(path, { signal: controller.signal, cache: "no-store" })
      .then(async (r) => (r.ok ? schema.parse(await r.json()) : null))
      .then((data) => setResult({ data, path }))
      .catch(() => {
        if (!controller.signal.aborted) setResult({ path, data: null });
      });
    return () => controller.abort();
  }, [path, schema]);
  return result?.path === path ? result.data : undefined;
}

export function DailyTable({
  days,
}: {
  days: (SearchDay & { reported?: boolean; provisional?: boolean })[];
}) {
  return (
    <Table className="text-right tabular-nums">
      <TableHeader>
        <TableRow>
          {["Date", "Clicks", "Impressions", "Position"].map((k, i) => (
            <TableHead key={k} className={i ? "text-right" : "text-left"}>
              {k}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {days
          .slice()
          .reverse()
          .map((d) => (
            <TableRow key={d.date}>
              <TableCell className="text-left">
                {dateLabel(d.date)}{" "}
                {d.provisional && (
                  <Badge variant="secondary">Preliminary</Badge>
                )}
              </TableCell>
              {d.reported === false ? (
                <TableCell colSpan={3} className="text-muted-foreground">
                  No report
                </TableCell>
              ) : (
                <>
                  <TableCell>{amount(d.clicks)}</TableCell>
                  <TableCell>{amount(d.impressions)}</TableCell>
                  <TableCell>{amount(d.position)}</TableCell>
                </>
              )}
            </TableRow>
          ))}
      </TableBody>
    </Table>
  );
}

const metrics = [
  { key: "clicks", label: "Clicks", color: "text-chart-3" },
  { key: "impressions", label: "Impressions", color: "text-chart-1" },
  { key: "ctr", label: "Click-through rate", color: "text-chart-4" },
  { key: "position", label: "Avg. position", color: "text-chart-5" },
] as const;

export function chartContext(filters: SearchFilters, market: URLSearchParams) {
  const params = Object.fromEntries(market);
  if (filters.country) params.country = filters.country;
  if (filters.device) params.device = filters.device;
  if (filters.range) params.parentRange = filters.range;
  if (filters.from) params.parentFrom = filters.from;
  if (filters.to) params.parentTo = filters.to;
  return params;
}

export function previousPeriod(r: SearchDashboard["report"]) {
  const provisional =
    r.provisionalFrom &&
    r.reportedDays === r.days &&
    r.previousDays === r.days &&
    !r.link?.limited &&
    !r.link?.error;
  return r.comparable || provisional ? r.previous : null;
}

export function Coverage({ data: { report: r } }: { data: SearchDashboard }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs leading-5 text-muted-foreground">
      {r.partial &&
        (!r.provisionalFrom ||
          r.reportedDays !== r.days ||
          r.link?.limited) && <Badge variant="secondary">Partial report</Badge>}
      {r.provisionalFrom && (
        <Badge variant="secondary">
          Preliminary from {dateLabel(r.provisionalFrom)}
        </Badge>
      )}
      <span>
        {r.reportedDays} of {r.days} days reported
      </span>
      {r.segmented && (
        <span>Filtered totals include visible query and page pairs only.</span>
      )}
      {r.truncated && <span>Showing the top results per breakdown.</span>}
      {r.link?.limited && <span>Google limited the import.</span>}
      {!r.reportedDays && (
        <span>
          {r.link?.status === "syncing" || r.link?.status === "queued"
            ? "Import in progress."
            : "No reported days in this range."}
        </span>
      )}
    </div>
  );
}

export function SearchChart({
  data,
  base,
  context,
}: {
  data: SearchDashboard;
  base: string;
  context: Record<string, string>;
}) {
  const r = data.report;
  const [selected, select] = useState<(typeof metrics)[number] | null>(null);
  const metric = selected ?? (r.metrics.clicks ? metrics[0] : metrics[1]);
  const baseline = previousPeriod(r);
  const series = chartSeries(
    r.from,
    r.to,
    r.daily.filter((d) => d.reported),
    r.releases,
  );
  const before =
    r.previousFrom === r.previousTo
      ? dateLabel(r.previousFrom)
      : dateLabel(r.previousFrom) + " – " + dateLabel(r.previousTo);
  return (
    <>
      <div
        role="group"
        aria-label="Chart metric"
        className="grid grid-cols-2 gap-1 sm:grid-cols-4 sm:gap-2"
      >
        {metrics.map((item) => {
          const n = r.metrics[item.key],
            previous = baseline?.[item.key];
          const format = item.key === "ctr" ? rate : amount;
          return (
            <Button
              key={item.key}
              variant="ghost"
              onClick={() => select(item)}
              aria-pressed={item.key === metric.key}
              className="grid h-auto min-w-0 justify-start gap-1 px-2 py-2 text-left tabular-nums aria-pressed:bg-secondary sm:px-3"
            >
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                <span
                  className={cn("size-2 rounded-full bg-current", item.color)}
                />
                {item.label}
              </span>
              <span className="text-xl font-medium tracking-tight sm:text-2xl">
                {r.reportedDays ? format(n) : "—"}
              </span>
              {baseline && (
                <span className="text-xs font-normal text-muted-foreground">
                  Previously {format(previous ?? null)}
                </span>
              )}
            </Button>
          );
        })}
      </div>
      {r.reportedDays || series.published ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {series.size === 1
                ? "Daily"
                : series.size === 7
                  ? "Weekly"
                  : "30-day"}{" "}
              {metric.label.toLowerCase()}
              {metric.key === "position" && " · Lower is better"}
            </span>
            {series.published > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rotate-45 rounded-[2px] bg-chart-2" />
                {series.published} published
              </span>
            )}
            <span>
              Choose a point to explore{" "}
              {series.size === 1
                ? "a day"
                : series.size === 7
                  ? "a week"
                  : "a month"}
            </span>
          </div>
          <SearchTrend
            series={series}
            base={base}
            context={context}
            metric={metric}
          />
        </>
      ) : null}
      <div className="grid gap-1">
        <Coverage data={data} />
        <span className="text-xs text-muted-foreground">
          {baseline ? "Compared with " : "Comparison unavailable · "}
          {before}
          {!baseline &&
            " (" + r.previousDays + " of " + r.days + " days reported)"}
          {r.dayRank &&
            r.metrics.clicks > 0 &&
            " · Day " + r.dayRank.rank + " of " + r.dayRank.of + " by clicks"}
        </span>
      </div>
    </>
  );
}

export function Summary({
  metrics,
  previous,
  reported,
}: {
  reported?: boolean;
  metrics: SearchMetrics | SearchArticleReport;
  previous: SearchMetrics | null;
}) {
  const fields = [
    ["Impressions", "impressions"],
    ["Clicks", "clicks"],
    ["Click-through rate", "ctr"],
    ["Avg. position", "position"],
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-5 tabular-nums sm:grid-cols-4">
      {fields.map(([label, k]) => {
        const n = metrics[k],
          prior = previous?.[k];
        const format = k === "ctr" ? rate : amount;
        return (
          <div key={k} className="grid content-start gap-1">
            <div className="text-xs text-muted-foreground">{label}</div>
            <span className="text-2xl font-medium tracking-tight">
              {(reported ?? metrics.days !== 0) ? format(n) : "—"}
            </span>
            {prior != null && (
              <span className="text-xs text-muted-foreground">
                Previously {format(prior)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function readings({
  clicks,
  impressions,
}: {
  clicks: number;
  impressions: number;
}) {
  return (
    amount(clicks) +
    (clicks === 1 ? " click" : " clicks") +
    " · " +
    amount(impressions) +
    (impressions === 1 ? " impression" : " impressions")
  );
}
export function Performance({
  base,
  data,
  path,
  filters,
}: {
  base: string;
  data: SearchDashboard;
  path: string;
  filters: SearchFilters;
}) {
  const r = data.report;
  const [open, setOpen] = useState<"daily" | "hours" | null>(null);
  const live = useLive(
    data.manage && !r.link?.error ? livePath(path, filters) : null,
    searchRolling,
  );
  const rolling = live ?? data.rolling;
  const market = keywordContext(useSearchParams());
  return (
    <Card className="min-w-0 gap-0 py-0">
      <div className="grid min-w-0 gap-5 p-4 sm:p-6">
        <SearchChart
          data={data}
          base={base}
          context={chartContext(filters, market)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-muted/20 px-4 py-3 text-sm sm:px-6">
        <span className="inline-flex items-center gap-2 font-medium">
          <Activity className="size-4 text-emerald-500" />
          Last 24 hours
        </span>
        {rolling?.current.hours ? (
          <span className="inline-flex items-center gap-2 tabular-nums">
            <MousePointerClick className="size-4 text-muted-foreground" />
            {readings(rolling.current)}
          </span>
        ) : (
          <span>
            {live === undefined && data.manage && !r.link?.error
              ? "Checking Google…"
              : "No hourly readings"}
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          {rolling?.previous.hours
            ? "Prior 24h · " + readings(rolling.previous)
            : ""}
          {live === null && " · Live refresh unavailable"}
        </span>
        <Button
          className="sm:ml-auto"
          size="sm"
          variant="ghost"
          onClick={() => setOpen("daily")}
        >
          <ChartColumn />
          Daily history
        </Button>
        {data.hours.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setOpen("hours")}>
            <Clock3 />
            Hourly history
          </Button>
        )}
      </div>
      <DetailSheet
        open={!!open}
        onOpenChange={(v) => {
          if (!v) setOpen(null);
        }}
      >
        <DetailContent>
          <DetailHeader>
            <SheetTitle>
              {open === "hours" ? "Hourly history" : "Daily history"}
            </SheetTitle>
            <SheetDescription>
              {open === "hours"
                ? "Saved Search Console readings in Pacific time. Only reported hours appear."
                : "Google web search · Missing days are marked separately from zero."}
            </SheetDescription>
          </DetailHeader>
          <DetailBody>
            {open === "hours" ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Hour (PT)</TableHead>
                    <TableHead>Clicks</TableHead>
                    <TableHead>Impressions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.hours
                    .slice()
                    .reverse()
                    .map((h) => (
                      <TableRow key={h.at}>
                        <TableCell>
                          {h.at.replace("T", " ")}{" "}
                          {h.provisional && (
                            <Badge variant="secondary">Preliminary</Badge>
                          )}
                        </TableCell>
                        <TableCell>{h.clicks}</TableCell>
                        <TableCell>{h.impressions}</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            ) : (
              <DailyTable days={r.daily} />
            )}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </Card>
  );
}
