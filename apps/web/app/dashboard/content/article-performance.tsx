import type { ArticlePerformance, ArticleWindow } from "@repo/contracts";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import Link from "next/link";
import { projectHref } from "@/app/routes";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "@/app/dashboard/placeholders";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArticleHistory } from "./article-performance-history";
import { Results, portion } from "./outcome-metrics";
import { ArticleTrend, RankHistory } from "./article-trends";
import { amount, dateLabel } from "../search/performance";
import { SearchQueries } from "../search/records";
import { sources } from "./idea";

function Breakdown({
  period,
  keyword,
}: {
  period: ArticleWindow;
  keyword: string;
}) {
  const { search } = period;
  const best = search.daily
    .filter((d) => d.position !== null)
    .sort((a, b) => a.position! - b.position!)[0];
  return (
    <section className="grid min-w-0 gap-3">
      <h3 className="font-medium">Google Search</h3>
      {best && (
        <p className="text-xs text-muted-foreground">
          Best daily position · {amount(best.position)} on{" "}
          {dateLabel(best.date)}
        </p>
      )}
      {search.daily.length > 0 && <ArticleTrend days={search.daily} />}
      {search.queries.length ? (
        <SearchQueries
          keyword={keyword.trim().replace(/\s+/g, " ")}
          queries={search.queries.map((q) => ({
            ...q,
            ctr: portion(q.clicks, q.impressions),
          }))}
        />
      ) : (
        <p className="text-muted-foreground">
          {search.days
            ? "Google reported no queries for this page."
            : "No Search Console reports for this period."}
        </p>
      )}
      <RankHistory ranking={period.ranking} />
    </section>
  );
}

function Report({
  report,
  path,
  base,
  owner,
  rationale,
}: {
  report: ArticlePerformance;
  path: string;
  base: string;
  owner: boolean;
  rationale: string | null;
}) {
  const { idea } = report;
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: report.timeZone,
    dateStyle: "medium",
  });
  const measured = [report.before, report.after].some(
    (p) =>
      p.search.impressions !== null ||
      p.analytics.organicSessions !== null ||
      p.analytics.conversions != null ||
      p.ranking.checks > 0,
  );
  return (
    <section
      aria-label="Publication outcomes"
      className="grid min-w-0 gap-5 wrap-anywhere"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-lg font-medium tracking-tight">
            Publication outcomes
          </h2>
          <p className="text-[13px] text-muted-foreground">
            {report.newPage ? "New page" : "Page update"} · Published{" "}
            {date.format(Date.parse(report.publishedAt))} · Verified{" "}
            {date.format(Date.parse(report.verifiedAt))}
          </p>
          <p className="text-xs text-muted-foreground">
            As of {date.format(Date.parse(report.asOf))} · {report.timeZone}
            {report.newPage && " · No page baseline before publication"}
          </p>
        </div>
      </header>
      <ArticleHistory report={report} path={path} owner={owner} base={base} />
      <Results report={report} measured={measured} />
      <nav
        aria-label="Outcome data sources"
        className="flex flex-wrap items-center gap-2"
      >
        <Link
          href={projectHref(base, "/analytics")}
          prefetch={false}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          Google Search <ArrowUpRight />
        </Link>
        <Link
          href={projectHref(base, "/analytics", { section: "keywords" })}
          prefetch={false}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          Keyword tracking <ArrowUpRight />
        </Link>
      </nav>
      <Card className="min-w-0 px-4">
        <Tabs defaultValue="after" className="min-w-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">Search queries and rankings</h2>
            <TabsList aria-label="Reporting period">
              <TabsTrigger value="before">Before</TabsTrigger>
              <TabsTrigger value="after">After</TabsTrigger>
            </TabsList>
          </div>
          {(["before", "after"] as const).map((key) => (
            <TabsContent key={key} value={key} className="min-w-0">
              <Breakdown period={report[key]} keyword={report.keyword} />
            </TabsContent>
          ))}
        </Tabs>
      </Card>
      <Card className="min-w-0 gap-3 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-medium">Why this article was written</h2>
            <p className="text-xs text-muted-foreground">
              Original opportunity
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              prefetch={false}
              className={buttonVariants({ size: "sm", variant: "outline" })}
              href={projectHref(base, "/queue", { idea: idea.id })}
            >
              Open topic <ArrowUpRight />
            </Link>
            {idea.runId && (
              <Link
                prefetch={false}
                className={buttonVariants({ size: "sm", variant: "outline" })}
                href={projectHref(base, "/queue", {
                  section: "research",
                  report: "details",
                  run: idea.runId,
                })}
              >
                Research run <ArrowUpRight />
              </Link>
            )}
          </div>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">
            {sources[idea.source]}
          </p>
          <p className="font-medium">{idea.title}</p>
        </div>
        {(idea.rationale || rationale) && (
          <p className="leading-relaxed">{idea.rationale || rationale}</p>
        )}
      </Card>
    </section>
  );
}

export function Outcomes({
  path,
  id,
  base,
  owner,
  rationale,
}: {
  path: string;
  id: string;
  base: string;
  owner: boolean;
  rationale: string | null;
}) {
  const endpoint = path + "/" + id + "/performance";
  const [result, setResult] = useState<ArticlePerformance | null>();
  const [version, update] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const response = await fetch(endpoint, {
          signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok) throw new Error();
        const report: ArticlePerformance = await response.json();
        if (!signal.aborted) setResult(report);
      } catch {
        if (!signal.aborted) setResult(null);
      }
    }
    void read();
    return () => controller.abort();
  }, [endpoint, version]);
  if (result === undefined)
    return (
      <Placeholder shape="analytics" label="Loading publication outcomes" />
    );
  if (!result)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        Publication outcomes are unavailable.
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setResult(undefined);
            update((n) => n + 1);
          }}
        >
          <RefreshCw /> Retry
        </Button>
      </div>
    );
  return (
    <Report
      report={result}
      path={path.replace(/\/content\/articles$/, "")}
      base={base}
      owner={owner}
      rationale={rationale}
    />
  );
}
