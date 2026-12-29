"use client";

import {
  searchDate,
  searchFilters,
  type SearchFilters,
  type SearchDashboard,
} from "@repo/contracts";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { articleHref, projectHref } from "@/app/routes";
import { useState } from "react";
import { Modal } from "../modal";
import { SearchArticle } from "./records";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  livePath,
  chartContext,
  previousPeriod,
  Coverage,
  SearchChart,
  Summary,
} from "./performance";
import { amount, dateLabel, rate, propertyLabel } from "./search-format";
import { TrafficSummary } from "./traffic-summary";
import { keywordContext } from "./analytics-nav";
import { failureText } from "../google/status";

type Props = { base: string; data: SearchDashboard };

type ReportProps = Props & { filters: SearchFilters; path: string };
export function Publications({ base, data, path, filters }: ReportProps) {
  const [page, inspect] = useState<string | null>(null);
  const { releases } = data.report;
  if (!releases.length) return null;
  return (
    <section className="grid min-w-0 gap-2">
      <h2>Published this period</h2>
      <div className="divide-y">
        {releases.map((a) => (
          <div
            key={a.page}
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-sm"
          >
            {a.publishedAt && (
              <span className="text-xs text-muted-foreground">
                {dateLabel(searchDate(a.publishedAt))}
              </span>
            )}
            {a.id ? (
              <Link
                className="font-medium hover:underline"
                href={articleHref(base, a.id)}
              >
                {a.title ?? a.page}
              </Link>
            ) : (
              <a
                href={a.page}
                target="_blank"
                rel="noreferrer"
                className="font-medium hover:underline"
              >
                {a.title ?? a.page} <ArrowUpRight className="inline size-3" />
              </a>
            )}
            {!a.id && data.manage && (
              <Button
                size="xs"
                className="sm:ml-auto"
                variant="outline"
                onClick={() => inspect(a.page)}
              >
                View performance
              </Button>
            )}
          </div>
        ))}
      </div>
      {page && (
        <Modal
          title="Article performance"
          pending={false}
          wide
          close={() => inspect(null)}
        >
          <p className="text-sm text-muted-foreground wrap-anywhere">{page}</p>
          <SearchArticle
            endpoint={livePath(path, filters, page)}
            stored={data.report.pages.find((p) => p.page === page)}
          />
        </Modal>
      )}
    </section>
  );
}

function DayHours({ data }: { data: SearchDashboard }) {
  const hours = data.hours.filter(
    (h) => h.at.slice(0, 10) === data.report.from,
  );
  if (data.report.segmented)
    return (
      <p className="text-sm text-muted-foreground">
        Hourly readings are only available across all countries and devices.
      </p>
    );
  if (!hours.length)
    return (
      <p className="text-sm text-muted-foreground">
        No hourly readings available for this day.
      </p>
    );
  const peak = Math.max(1, ...hours.map((h) => h.impressions));
  return (
    <section className="grid min-w-0 gap-2">
      <h2>Hourly search activity</h2>
      <p className="text-xs text-muted-foreground">
        Reported hours in Pacific time. Missing hours are omitted.
      </p>
      <Table className="text-right tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead>Hour</TableHead>
            <TableHead className="text-right">Clicks</TableHead>
            <TableHead className="text-right">Impressions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {hours.map((h) => (
            <TableRow key={h.at}>
              <TableCell className="text-left">
                {h.at.slice(11, 16)}{" "}
                <span className="text-xs text-muted-foreground">
                  {h.at.endsWith("-07:00") ? "PDT" : "PST"}
                </span>{" "}
                {h.provisional && (
                  <Badge variant="secondary">Preliminary</Badge>
                )}
              </TableCell>
              <TableCell>{amount(h.clicks)}</TableCell>
              <TableCell className="w-1/2">
                <div className="flex items-center justify-end gap-3">
                  <span
                    aria-hidden
                    className="relative h-1 flex-1 rounded-full bg-muted"
                  >
                    <span
                      className="absolute inset-y-0 left-0 rounded-full bg-chart-1"
                      style={{ width: (h.impressions / peak) * 100 + "%" }}
                    />
                  </span>
                  {amount(h.impressions)}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function Breakdown({
  base,
  data,
  kind,
}: Props & { kind: "pages" | "queries" }) {
  const r = data.report;
  const pages = kind === "pages";
  const rows = r[kind]
    .filter((row) => row.current.days || row.current.clicks)
    .slice(0, 10);
  const published = new Map(data.articles.map((a) => [a.page, a]));
  return (
    <section className="grid min-w-0 content-start gap-3">
      <h2>{pages ? "Top landing pages" : "Search queries"}</h2>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">
          No {kind} reported for this period.
        </p>
      ) : (
        <Table className="text-right tabular-nums">
          <TableHeader>
            <TableRow>
              <TableHead>{pages ? "Landing page" : "Search query"}</TableHead>
              <TableHead className="text-right">Clicks</TableHead>
              <TableHead className="text-right">Impressions</TableHead>
              <TableHead className="hidden text-right sm:table-cell">
                CTR
              </TableHead>
              <TableHead className="hidden text-right sm:table-cell">
                Avg. position
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const page = "page" in row ? row.page : null;
              const article = page ? published.get(page) : null;
              const label = "query" in row ? row.query : row.page;
              const m = row.current;
              return (
                <TableRow key={label}>
                  <TableCell className="w-full text-left whitespace-normal wrap-anywhere">
                    {article?.id ? (
                      <Link
                        href={articleHref(base, article.id)}
                        className="hover:underline"
                      >
                        {article.title ?? label}
                      </Link>
                    ) : page ? (
                      <a
                        href={page}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:underline"
                      >
                        {article?.title ?? page}{" "}
                        <ArrowUpRight className="inline size-3" />
                      </a>
                    ) : (
                      label
                    )}
                  </TableCell>
                  <TableCell>{amount(m.clicks)}</TableCell>
                  <TableCell>{amount(m.impressions)}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {rate(m.ctr)}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {amount(m.position)}
                    {m.positionImpressions != null && (
                      <span className="block text-xs text-muted-foreground">
                        {amount(m.positionImpressions)} of{" "}
                        {amount(m.impressions)} impressions
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        {pages
          ? r.unattributed
            ? amount(r.unattributed) + " clicks outside the reported pages."
            : "Ranked by clicks, then impressions."
          : "Google may withhold some search queries for privacy."}
      </p>
    </section>
  );
}

export function PeriodView({ base, data, filters, path }: ReportProps) {
  const params = useSearchParams();
  const r = data.report;
  const parent = searchFilters.safeParse({
    from: params.get("parentFrom") ?? undefined,
    to: params.get("parentTo") ?? undefined,
    range: params.get("parentRange") ?? undefined,
  });
  const origin = {
    ...parent.data,
    country: filters.country,
    device: filters.device,
  };
  const market = keywordContext(params);
  const context = chartContext(origin, market);
  const back = new URLSearchParams(market);
  for (const [key, value] of Object.entries(origin))
    if (value) back.set(key, value);
  const day = r.days === 1;
  const baseline = previousPeriod(r);
  const title = day
    ? dateLabel(r.from)
    : (r.days === 7 ? "Week of " : "") +
      dateLabel(r.from) +
      " – " +
      dateLabel(r.to);
  const shift = (date: string, direction: number) =>
    new Date(Date.parse(date) + direction * r.days * 86400000)
      .toISOString()
      .slice(0, 10);
  const href = (direction: number) =>
    projectHref(base, "/analytics", {
      ...context,
      detail: "period",
      from: shift(r.from, direction),
      to: shift(r.to, direction),
    });
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 wrap-anywhere">
      <header className="grid gap-3">
        <Link
          href={projectHref(base, "/analytics", back)}
          className="flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to Analytics
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1>{title}</h1>
          <nav aria-label="Adjacent periods" className="flex gap-1">
            {[-1, 1].map((dir) => (
              <Link
                key={dir}
                href={href(dir)}
                prefetch={false}
                aria-label={dir < 0 ? "Previous period" : "Next period"}
                className={buttonVariants({
                  variant: "outline",
                  size: "icon-sm",
                })}
              >
                {dir < 0 ? <ChevronLeft /> : <ChevronRight />}
              </Link>
            ))}
          </nav>
        </div>
        <p className="text-sm text-muted-foreground">
          Search Console · {r.link && propertyLabel(r.link.property.id)} · Web ·
          Pacific time{" "}
          {filters.country && " · " + filters.country.toUpperCase()}{" "}
          {filters.device && " · " + filters.device}
        </p>
      </header>
      {r.link?.error && (
        <p role="alert">{failureText[r.link.error]} Showing saved readings.</p>
      )}
      <Card className="grid min-w-0 grid-cols-1 gap-4 p-4 sm:p-6">
        {day ? (
          <>
            <Summary
              metrics={r.metrics}
              reported={!!r.reportedDays}
              previous={baseline}
            />
            <Coverage data={data} />
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              {r.dayRank && r.metrics.clicks > 0 && (
                <span>
                  Day {r.dayRank.rank} of {r.dayRank.of} by clicks
                </span>
              )}
              <span>
                {baseline ? "Compared with " : "Comparison unavailable for "}
                {dateLabel(r.previousFrom)}
              </span>
            </div>
          </>
        ) : (
          <SearchChart base={base} data={data} context={context} />
        )}
      </Card>
      <TrafficSummary
        data={data}
        settings={projectHref(base, "/settings/google")}
      />
      <Publications base={base} data={data} path={path} filters={filters} />
      <Breakdown kind="pages" base={base} data={data} />
      <Breakdown kind="queries" base={base} data={data} />
      {day && <DayHours data={data} />}
    </div>
  );
}
