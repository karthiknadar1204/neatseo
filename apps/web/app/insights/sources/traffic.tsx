import {
  googleTraffic,
  siteTraffic,
  type GoogleTraffic,
  type VisibilityReport,
} from "@repo/contracts";
import { Activity, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AnalyticsNav } from "../../dashboard/search/analytics-nav";
import { projectHref } from "../../routes";
import { Card, CardHeader, CardDescription } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requestSummary, SiteRequests } from "./site-traffic";
import { Realtime } from "./realtime";
import { read } from "../../dashboard/api";
import {
  importing,
  propertyName,
  serviceNames,
  SyncDetails,
  SyncStatus,
} from "../../dashboard/google/status";
import { percent } from "../links";
import { Refresh } from "./controls";
import { Outside } from "./common";
import ui from "../insights.module.css";
import css from "./traffic.module.css";

const counts = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const count = (value: number | null) =>
  value === null ? "—" : counts.format(value);
const searchColumns = ["Clicks", "Impressions", "CTR", "Avg. position"];
const analyticsColumns = ["Sessions", "Key events", "Signups", "Purchases"];
type Page = GoogleTraffic["pages"][number];

function searchMetrics({
  clicks,
  impressions,
  ctr,
  position,
  positionImpressions,
}: Pick<
  Page,
  "clicks" | "impressions" | "ctr" | "position" | "positionImpressions"
>) {
  const coverage =
    positionImpressions !== undefined
      ? " · " +
        count(positionImpressions) +
        " of " +
        count(impressions) +
        " impressions"
      : "";
  return [
    count(clicks),
    count(impressions),
    percent(ctr),
    count(position) + coverage,
  ];
}

function analyticsMetrics({
  sessions,
  keyEvents,
  signups,
  purchases,
}: Pick<Page, "sessions" | "keyEvents" | "signups" | "purchases">) {
  return [sessions, keyEvents, signups, purchases].map(count);
}

function Overview({ data }: { data: GoogleTraffic }) {
  return (
    <div className={ui.grid}>
      {data.links.map((link) => {
        const search = link.property.service === "search";
        const columns = search ? searchColumns : analyticsColumns;
        const values = search
          ? data.search && searchMetrics(data.search)
          : data.analytics && analyticsMetrics(data.analytics);
        const outside =
          link.from && link.to && (link.from > data.to || link.to < data.from);
        const partial =
          link.from && link.to && (link.from > data.from || link.to < data.to);
        return (
          <Card className={ui.panel} key={link.id}>
            <div className={ui.spread}>
              <h2>{serviceNames[link.property.service]}</h2>
              <SyncStatus link={link} />
            </div>
            {values ? (
              <dl className="grid grid-cols-2 gap-4 min-[1130px]:grid-cols-4">
                {columns.map((name, index) => (
                  <div key={name}>
                    <dt className={ui.muted}>{name}</dt>
                    <dd className="text-[22px] font-medium tracking-tight">
                      {values[index]}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className={ui.muted}>
                {importing(link)
                  ? "Waiting for the first import."
                  : search
                    ? "No data available for these dates."
                    : "No sessions reported for these dates. Daily reports include completed days only."}
              </p>
            )}
            <div className="grid gap-1 border-t pt-3 text-[13px]">
              <p>{propertyName(link.property)}</p>
              <SyncDetails link={link} />
              {partial && (
                <p className="text-chart-4">
                  {outside
                    ? "Choose dates within the imported period."
                    : "Imported dates cover only part of the selected period."}
                </p>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function ReportTable({
  title,
  description,
  label,
  columns,
  rows,
  children,
}: {
  title: string;
  description: string;
  label: string;
  columns: string[];
  rows: { key: string; name: ReactNode; values: string[] }[];
  children?: ReactNode;
}) {
  return (
    <Card className={"min-w-0 gap-0 py-0 " + css.report}>
      <CardHeader className="px-5 py-4">
        <h2>{title}</h2>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {rows.length ? (
        <div className={css.scroll}>
          <Table className={ui.table + " " + css.table} aria-label={title}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{label}</TableHead>
                {columns.map((column) => (
                  <TableHead scope="col" key={column}>
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableHead scope="row" className="whitespace-normal">
                    {row.name}
                  </TableHead>
                  {row.values.map((value, index) => (
                    <TableCell key={columns[index]} data-label={columns[index]}>
                      {value}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className={ui.detail}>No results for these dates.</p>
      )}
      {children}
    </Card>
  );
}

export async function Traffic({
  path,
  live,
  report,
  settings,
  collector,
  base,
  batch,
}: {
  path: string;
  live: boolean;
  report: VisibilityReport;
  settings: string | null;
  collector: string | null;
  base: string;
  batch: string | undefined;
}) {
  const { from, to, timeZone } = report.filters;
  const params = new URLSearchParams({
    from,
    to,
    snapshotId: report.snapshotId,
  });
  const dates = new URLSearchParams({ from, to, timeZone });
  const [data, traffic] = await Promise.all([
    read(path + "/traffic?" + params, googleTraffic),
    read(path + "/site-events/report?" + dates, siteTraffic),
  ]);
  const analytics = data.links.find(
    (link) => link.property.service === "analytics",
  );
  const header = (
    <>
      <header className="grid min-w-0 gap-2">
        <h1>Analytics</h1>
        <p className="text-sm text-muted-foreground">
          See where visitors come from and which pages they visit.
        </p>
      </header>
      <AnalyticsNav base={base} current="traffic" />
      {live && settings && analytics?.property.streamId && (
        <Realtime key={analytics.id} path={path + "/google/realtime"} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Form
          action="/sources"
          scroll={false}
          key={dates.toString()}
          className="flex flex-wrap items-center gap-2"
        >
          <input type="hidden" name="workspace" value={report.workspaceId} />
          <input type="hidden" name="project" value={report.projectId} />
          <input type="hidden" name="view" value="traffic" />
          <input type="hidden" name="timeZone" value={timeZone} />
          <div className="flex min-w-0 items-center gap-2">
            <Input
              type="date"
              aria-label="Start date"
              name="from"
              defaultValue={from}
              required
              className="w-auto min-w-0"
            />
            <span className="text-muted-foreground">–</span>
            <Input
              type="date"
              aria-label="End date"
              name="to"
              defaultValue={to}
              required
              className="w-auto min-w-0"
            />
          </div>
          <Button type="submit" variant="outline">
            Apply
          </Button>
          <span className="text-xs text-muted-foreground">{timeZone}</span>
        </Form>
        {settings && data.links.length > 0 && (
          <Link
            href={settings}
            prefetch={false}
            className={buttonVariants({ variant: "ghost" })}
          >
            Manage connections <ArrowRight />
          </Link>
        )}
      </div>
    </>
  );
  const requests = requestSummary(traffic, data.pages);
  const collected = traffic.rows.length > 0;
  if (
    !data.links.length &&
    !traffic.collectors.some((site) => site.collection) &&
    !collected &&
    !traffic.gaps.length
  )
    return (
      <>
        {header}
        <section className={ui.start}>
          <Activity size={27} aria-hidden />
          <h2>Compare AI citations with website traffic</h2>
          <p>
            Search Console shows clicks from Google Search. Google Analytics 4
            shows where visitors came from and what they did next.
          </p>
          {settings ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                href={settings}
                prefetch={false}
                className={buttonVariants()}
              >
                Connect Google <ArrowRight />
              </Link>
            </div>
          ) : (
            <p>Ask a project administrator to link a Google property.</p>
          )}
        </section>
      </>
    );
  const pageSize = 25;
  const maxPage = Math.ceil(requests.pages.length / pageSize);
  const page = Math.max(
    1,
    Math.min(maxPage, Number.parseInt(batch ?? "1", 10) || 1),
  );
  const start = (page - 1) * pageSize;
  const rows = requests.pages.slice(start, start + pageSize);
  const hasSearch = data.links.some((l) => l.property.service === "search");
  const hasAnalytics = Boolean(analytics);
  return (
    <>
      <Refresh active={data.links.some(importing)} />
      {header}
      {settings && !data.links.length && (
        <Link
          href={settings}
          prefetch={false}
          className={buttonVariants({
            variant: "outline",
            className: "justify-self-start",
          })}
        >
          Connect Google <ArrowRight />
        </Link>
      )}
      {(traffic.collectors.some((site) => site.collection) ||
        collected ||
        traffic.gaps.length > 0) && (
        <SiteRequests
          traffic={traffic}
          settings={collector}
          timeZone={timeZone}
          total={requests.total}
          sources={requests.sources}
        />
      )}
      {!!data.links.length && <Overview data={data} />}
      {data.links.some((link) => link.property.timeZone !== timeZone) && (
        <p className={ui.muted}>
          Each property uses its own reporting time zone. The same calendar
          dates can cover different hours.
        </p>
      )}
      {data.truncated && (
        <p className={ui.loss}>
          Showing a limited set of rows. Narrow the date range for more detail.
        </p>
      )}
      <ReportTable
        title="Page performance"
        description="Failures include HTTP 4xx and 5xx responses. A dash means data is unavailable."
        label="Page"
        columns={[
          "AI citations",
          ...(collected
            ? ["Bots", "Other automation", "Failures", "AI referrals"]
            : []),
          ...(hasSearch ? searchColumns : []),
          ...(hasAnalytics ? analyticsColumns : []),
        ]}
        rows={rows.map((row) => ({
          key: row.page,
          name: (
            <>
              {row.page.includes("[redacted]") ? (
                row.page.replace(/^https?:\/\//, "")
              ) : (
                <Outside
                  href={row.page}
                  label={row.page.replace(/^https?:\/\//, "")}
                />
              )}
              {row.assistants.length > 0 && (
                <small>Cited by {row.assistants.join(", ")}</small>
              )}
            </>
          ),
          values: [
            count(row.citations),
            ...(collected
              ? [
                  count(row.requests?.bots ?? null),
                  count(row.requests?.automation ?? null),
                  count(row.requests?.failures ?? null),
                  count(row.requests?.referrals ?? null),
                ]
              : []),
            ...(hasSearch ? searchMetrics(row) : []),
            ...(hasAnalytics ? analyticsMetrics(row) : []),
          ],
        }))}
      >
        {maxPage > 1 && (
          <div className={ui.bar}>
            <p className={ui.muted}>
              {start + 1}–{start + rows.length} of {requests.pages.length}
            </p>
            <div className={ui.row}>
              {page > 1 && (
                <Link
                  prefetch={false}
                  className={ui.button}
                  href={base + "&batch=" + (page - 1)}
                >
                  <ChevronLeft size={14} /> Previous
                </Link>
              )}
              {page < maxPage && (
                <Link
                  prefetch={false}
                  className={ui.button}
                  href={base + "&batch=" + (page + 1)}
                >
                  Next <ChevronRight size={14} />
                </Link>
              )}
            </div>
          </div>
        )}
      </ReportTable>
      {hasAnalytics && (
        <ReportTable
          title="Session sources"
          description="GA4 uses the selected web stream and its configured hostname when available. Signups and purchases count sign_up and purchase events separately. Some may also count as key events."
          label="Source"
          columns={analyticsColumns}
          rows={data.sources.map((row) => ({
            key: row.source,
            name: row.source || "Unattributed",
            values: analyticsMetrics(row),
          }))}
        />
      )}
      {hasSearch && (
        <ReportTable
          title="Search queries"
          description="Search Console omits anonymized queries. These rows may add up to less than the property totals."
          label="Query"
          columns={searchColumns}
          rows={data.queries.map((row) => ({
            key: row.query,
            name: row.query,
            values: searchMetrics(row),
          }))}
        >
          <Link
            href={projectHref(base, "/analytics", { from, to })}
            prefetch={false}
            className={buttonVariants({
              variant: "ghost",
              className: "m-3 self-start",
            })}
          >
            Google Search <ArrowRight />
          </Link>
        </ReportTable>
      )}
    </>
  );
}
