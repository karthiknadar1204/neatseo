import { articleHref, projectHref, researchSection } from "../routes";
import {
  contentReport,
  type ContentReport,
  type Workspace,
} from "@repo/contracts";
import { ArrowUpRight, BookOpen, CircleAlert, ListChecks } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Recovery } from "./recovery";
import { read } from "../dashboard/api";
import { localDate, usd } from "../dashboard/providers/format";

const number = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("en");
const delta = (value: number | null | undefined) =>
  value == null ? "" : (value > 0 ? "+" : "") + value + "%";
const stamp = (date: string) =>
  new Date(date).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const secondary = "text-xs text-muted-foreground";
const linkStyle = "inline-flex items-center gap-1 hover:underline";

function Traffic({ data }: { data: NonNullable<ContentReport["search"]> }) {
  const end = Date.parse(data.through);
  const daily = new Map(data.daily.map((d) => [Date.parse(d.date), d]));
  const points = Array.from({ length: 90 }, (_, i) =>
    daily.get(end - (89 - i) * 86400000),
  );
  return (
    <Card className="min-w-0 gap-3">
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap justify-between gap-2">
          <h3 className="font-medium">Search Console</h3>
          <span className={secondary}>
            {stamp(data.from)} – {stamp(data.through)} · {data.days} of 28 days
          </span>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {(["clicks", "impressions"] as const).map((metric) => {
            const peak = Math.max(1, ...data.daily.map((d) => d[metric]));
            const trend = data.trend?.[metric];
            return (
              <div key={metric} className="min-w-0">
                <p className="flex items-baseline gap-2">
                  <span className="text-xl font-medium tabular-nums">
                    {number(data[metric])}
                  </span>{" "}
                  {metric} <span className={secondary}>{delta(trend)}</span>
                </p>
                <div
                  role="img"
                  aria-label={`Daily ${metric} over 90 days, peak ${Math.max(...data.daily.map((d) => d[metric]))}`}
                  className="mt-3 flex h-16 items-end gap-px border-b"
                >
                  {points.map((day, i) => (
                    <span
                      key={i}
                      title={
                        day
                          ? `${day.date} · ${day[metric]} ${metric}`
                          : "No observation"
                      }
                      style={{
                        height: day
                          ? Math.max(2, (100 * day[metric]) / peak) + "%"
                          : "0%",
                      }}
                      className={`min-w-0 flex-1 rounded-t-sm ${metric === "clicks" ? "bg-chart-1" : "bg-chart-3"} hover:opacity-70`}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <p className={secondary}>
          Bars show 90 days of settled data. Gaps indicate missing days.{" "}
          {data.trend
            ? "Changes compare the preceding 28 days."
            : "Changes need two complete 28-day periods."}
        </p>
      </CardContent>
    </Card>
  );
}

function Breakdown({
  data,
  base,
  zone,
  role,
}: {
  role: Workspace["role"];
  data: ContentReport;
  base: string;
  zone: string;
}) {
  const { articles, activity, rankings, search } = data;
  return (
    <Tabs defaultValue="articles" className="min-w-0 gap-4">
      <div className="overflow-x-auto">
        <TabsList aria-label="Content report details">
          <TabsTrigger value="articles">Articles</TabsTrigger>
          <TabsTrigger value="research">Research</TabsTrigger>
          <TabsTrigger value="ranks">Rankings</TabsTrigger>
          <TabsTrigger value="queries">Queries</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="articles" className="min-w-0">
        {!articles.length ? (
          <p className={secondary}>
            Articles appear after the first draft or site scan.
          </p>
        ) : (
          <Table aria-label="Articles and publication status">
            <TableHeader>
              <TableRow>
                {[
                  "Article",
                  "Latest status",
                  "Clicks",
                  "Impressions",
                  "Cost",
                ].map((t) => (
                  <TableHead key={t}>{t}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {articles.map((a) => {
                const current = [
                  "failed",
                  "uncertain",
                  "paused",
                  "parked",
                  "cancelled",
                ].includes(a.status)
                  ? a.status
                  : (a.live ??
                    (a.publication
                      ? "GitHub · " + a.publication
                      : a.build
                        ? "Build · " + a.build
                        : a.review
                          ? "Review · " + a.review
                          : a.status));
                return (
                  <TableRow key={a.id ?? a.page}>
                    <TableCell className="min-w-52 max-w-sm whitespace-normal wrap-anywhere">
                      {a.id && role === "owner" ? (
                        <Link
                          prefetch={false}
                          className={linkStyle}
                          href={articleHref(base, a.id)}
                        >
                          {a.title}
                        </Link>
                      ) : (
                        a.title
                      )}
                      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                        {a.mode && (
                          <span>
                            {a.mode === "agent" ? "CLI / MCP" : a.mode}
                          </span>
                        )}
                        {a.updatedAt && (
                          <span>{localDate(a.updatedAt, zone)}</span>
                        )}
                        {a.pr?.startsWith("https://github.com/") && (
                          <a
                            className={linkStyle}
                            href={a.pr}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Pull request ↗
                          </a>
                        )}
                        {a.page?.startsWith("https://") && (
                          <a
                            className={linkStyle}
                            href={a.page}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Page ↗
                          </a>
                        )}
                      </div>
                      {a.taskId && (
                        <p className="mt-1 text-xs text-chart-4">
                          Agent task · {a.taskStep}{" "}
                          {a.taskExpiresAt &&
                            " · Due " + localDate(a.taskExpiresAt, zone)}
                        </p>
                      )}
                      {a.reason && (
                        <p className="mt-1 text-xs text-chart-4">{a.reason}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="capitalize">
                        {current}
                      </Badge>
                      {a.indexedAt && (
                        <p className={secondary}>
                          Indexed {stamp(a.indexedAt)}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>{number(a.clicks)}</TableCell>
                    <TableCell>{number(a.impressions)}</TableCell>
                    <TableCell>{a.id ? usd(a.costMicros) : "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <p className={"mt-3 " + secondary}>
          Page metrics use the same 28-day window. A dash means there is no
          matching observation.
        </p>
      </TabsContent>
      <TabsContent value="research" className="min-w-0">
        {!activity.length ? (
          <p className={secondary}>No research runs recorded.</p>
        ) : (
          <Card className="gap-0 divide-y py-0">
            {activity.map((run) => (
              <CardContent
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <Link
                    prefetch={false}
                    className={linkStyle}
                    href={projectHref(
                      base,
                      researchSection(run.section) ? "/queue" : "/analytics",
                      run.section === "research"
                        ? {
                            section: run.section,
                            report: "details",
                            run: run.id,
                          }
                        : { section: run.section },
                    )}
                  >
                    {run.type}
                    <ArrowUpRight className="size-3.5" />
                  </Link>{" "}
                  <Badge variant="secondary">{run.status}</Badge>
                  <p className="text-sm wrap-anywhere">{run.detail}</p>
                  <p className={secondary}>
                    {localDate(run.finishedAt ?? run.createdAt, zone)}
                  </p>
                </div>
                <span className="text-sm tabular-nums">
                  {usd(run.costMicros)}
                </span>
              </CardContent>
            ))}
          </Card>
        )}
      </TabsContent>
      <TabsContent value="ranks" className="min-w-0">
        <p className={secondary}>
          {rankings.length
            ? "First and latest checks in 30 days. Outside indicates a confirmed absence from the top 100."
            : "No keywords tracked."}
        </p>
        {!!rankings.length && (
          <Table aria-label="Ranking changes">
            <TableHeader>
              <TableRow>
                {[
                  "Keyword",
                  "Market",
                  "First",
                  "Latest",
                  "Movement",
                  "AI Overview",
                  "Checks",
                ].map((t) => (
                  <TableHead key={t}>{t}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rankings.map((r) => (
                <TableRow key={[r.country, r.language, r.keyword].join(":")}>
                  <TableCell className="whitespace-normal">
                    {r.keyword}
                  </TableCell>
                  <TableCell>
                    {r.country} · {r.language}
                  </TableCell>
                  <TableCell>
                    {r.previous ?? (r.checkedAt ? "Outside" : "—")}
                  </TableCell>
                  <TableCell>
                    {r.position ?? (r.checkedAt ? "Outside" : "—")}
                  </TableCell>
                  <TableCell className="capitalize">
                    {r.movement === "unknown" ? "—" : r.movement}
                  </TableCell>
                  <TableCell className="capitalize">
                    {r.aiOverview ?? "—"}
                  </TableCell>
                  <TableCell>{r.history.length}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TabsContent>
      <TabsContent value="queries" className="min-w-0">
        {!search?.queries.length ? (
          <p className={secondary}>No query data available.</p>
        ) : (
          <Table aria-label="Top search queries">
            <TableHeader>
              <TableRow>
                {["Query", "Clicks", "Impressions", "Avg. position"].map(
                  (t) => (
                    <TableHead key={t}>{t}</TableHead>
                  ),
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {search.queries.map((q) => (
                <TableRow key={q.query}>
                  <TableCell className="whitespace-normal">{q.query}</TableCell>
                  <TableCell>{number(q.clicks)}</TableCell>
                  <TableCell>{number(q.impressions)}</TableCell>
                  <TableCell>
                    {q.position?.toFixed(1) ?? "—"}
                    {q.positionImpressions != null && (
                      <span className="block text-xs text-muted-foreground">
                        {number(q.positionImpressions)} of{" "}
                        {number(q.impressions)} impressions
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TabsContent>
      {data.truncated && (
        <p className={secondary}>
          Showing up to 300 articles and 100 recent research runs.
        </p>
      )}
    </Tabs>
  );
}

export async function ContentSummary({
  endpoint,
  base,
  zone,
  role,
}: {
  role: Workspace["role"];
  endpoint: string;
  base: string;
  zone: string;
}) {
  const data = await read(endpoint + "/content", contentReport);
  if (!data.site)
    return (
      <p>
        Verify the website to see research, publication and search performance.
      </p>
    );
  return (
    <section className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-1">
          <h2 className="flex items-center gap-2">
            <BookOpen className="size-4 text-muted-foreground" />
            Content performance
          </h2>
          <p className={secondary}>
            {data.paused
              ? "Paused"
              : data.enabled
                ? "Scheduling on"
                : "Scheduling off"}{" "}
            · {data.started} {data.started === 1 ? "start" : "starts"} this week
            · Current weekly limit {data.quota} · Research{" "}
            {data.refill ? "on" : "off"}
          </p>
        </div>
        <Link
          prefetch={false}
          href={projectHref(base, "/queue")}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Content queue <ArrowUpRight />
        </Link>
      </header>
      <Card className="gap-0 py-0">
        <CardContent className="grid grid-cols-2 gap-4 py-4 md:grid-cols-4">
          {[
            ["Approved topics", data.approved],
            ["Awaiting review", data.pendingReview],
            ["Verified publications", data.verified],
            ["Recorded cost", usd(data.costMicros)],
          ].map(([name, n]) => (
            <div key={name}>
              <p className={secondary}>{name}</p>
              <p className="mt-1 text-xl font-medium tabular-nums">{n}</p>
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          This week · {data.thisWeek.published} verified ·{" "}
          {data.thisWeek.inFlight} writing
        </span>
        <span>
          This month · {data.thisMonth.published} verified ·{" "}
          {data.thisMonth.inFlight} writing
        </span>
        {data.nextArticleAt && (
          <span>
            Next planned start · {localDate(data.nextArticleAt, zone)}
          </span>
        )}
      </div>
      {!!data.actions.length && (
        <div className="grid gap-2">
          <h3 className="flex items-center gap-2 font-medium">
            {data.warnings.length ? (
              <CircleAlert className="size-4 text-chart-4" />
            ) : (
              <ListChecks className="size-4" />
            )}
            Recommended actions
          </h3>
          <ul className="grid gap-1.5 text-sm">
            {data.actions.map((action, i) => {
              const issue = data.warnings[i];
              return (
                <li className="grid gap-1 py-1 wrap-anywhere" key={i}>
                  {action}
                  {issue && (
                    <Recovery
                      base={base}
                      issue={issue}
                      role={role}
                      resolved={false}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {data.search && !data.setup.search && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary">Saved Search Console data</Badge>
          Last available day {data.search.through}. Reconnect Google to resume
          imports.
        </p>
      )}
      {data.search ? (
        <Traffic data={data.search} />
      ) : (
        <p className={secondary}>
          Search Console has no settled traffic data yet.
        </p>
      )}
      <Breakdown role={role} data={data} base={base} zone={zone} />
      {data.next.length > 0 && (
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">Next in the queue</h3>
          {data.next.map((t, i) => (
            <p key={i} className="text-sm text-muted-foreground">
              {t}
            </p>
          ))}
        </div>
      )}
      {data.pace && <p className={secondary}>{data.pace}</p>}
    </section>
  );
}
