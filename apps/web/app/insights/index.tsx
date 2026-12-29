import {
  can,
  citationMarkets,
  keywordLocations,
  competitorView,
  sourceFilters,
  dashboardStatus,
  dashboardViews,
  libraryState,
  projects,
  dashboardPeriod,
  reportQuery,
  resourceId,
  visibilityReport,
  workspaces,
  type DashboardStatus,
} from "@repo/contracts";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "../app-shell";
import { projectHref, websiteList } from "../routes";
import { AnalyticsNav } from "../dashboard/search/analytics-nav";
import { CitationSummary } from "../dashboard/search/keywords/citations";
import { account, read } from "../dashboard/api";
import {
  distinguishNames,
  portfolio,
  workspacePath,
  workspacesPath,
} from "../dashboard/paths";
import { Icon } from "./glyph";
import {
  carry,
  monitoringPath,
  pages,
  route,
  percent,
  type Page,
  type Query,
} from "./links";
import { Toolbar } from "./toolbar";
import { Sources } from "./sources";
import { Competitors } from "./competitors";
import { Prompts } from "./prompts";
import { Home } from "./home";
import { Recommendations } from "./recommendations";
import { ReportsAndAlerts } from "../reports/updates";
import { Visibility, Evidence } from "./visibility";
import ui from "./insights.module.css";

export type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function reportParams(query: Query, status: DashboardStatus) {
  const params = new URLSearchParams();
  if (query.snapshotId !== undefined) {
    if (!resourceId.safeParse(query.snapshotId).success) notFound();
    params.set("snapshotId", query.snapshotId);
    return params;
  }
  const parsed = reportQuery.safeParse(
    Object.fromEntries(
      Object.keys(reportQuery.shape)
        .filter((key) => query[key])
        .map((key) => [key, query[key]]),
    ),
  );
  if (!parsed.success) return null;
  for (const [key, value] of Object.entries(parsed.data))
    params.set(key, value);
  if (!parsed.data.from) {
    const period = dashboardPeriod(
      parsed.data.timeZone ?? status.timeZone,
      query.view !== "traffic" && status.latest
        ? new Date(status.latest)
        : new Date(),
    );
    for (const [key, value] of Object.entries(period)) params.set(key, value);
  }
  return params;
}

export async function dashboardContext(query: Query) {
  if ((query.workspace === undefined) !== (query.project === undefined))
    notFound();
  if (
    query.workspace !== undefined &&
    (!resourceId.safeParse(query.workspace).success ||
      !resourceId.safeParse(query.project).success)
  )
    notFound();

  const target =
    query.workspace && query.project
      ? workspacePath(query.workspace) + "/projects/" + query.project
      : null;
  const [user, available, list, overview] = await Promise.all([
    account(),
    read(workspacesPath, workspaces),
    query.workspace
      ? read(workspacePath(query.workspace) + "/projects", projects)
      : null,
    target ? read(target + "/reports/status", dashboardStatus) : null,
  ]);
  if (!user) redirect("/");
  const workspace = available.find((w) =>
    query.workspace === undefined
      ? w.personal && w.role === "owner"
      : w.id === query.workspace,
  );
  if (!workspace) notFound();
  const projectPath = workspacePath(workspace.id) + "/projects";
  const choices = list ?? (await read(projectPath, projects));
  const selected = query.project
    ? choices.find((p) => p.id === query.project)
    : choices[0];
  if (query.project && !selected) notFound();
  if (!selected) redirect(websiteList(workspace.id));
  const path = projectPath + "/" + selected.id;
  const status =
    overview ?? (await read(path + "/reports/status", dashboardStatus));
  return {
    user,
    workspace,
    selected,
    path,
    status,
    choices: distinguishNames(choices),
    available: distinguishNames(available),
  };
}

export async function Dashboard({
  page,
  searchParams,
}: PageProps & { page: Page | "insights" | "updates" }) {
  const query: Query = Object.create(null);
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) notFound();
    query[key] = value;
  }
  if (page === "competitors" && !query.mode)
    query.mode = query.snapshotId ? "original" : "current";
  const comparison = competitorView.safeParse(
    page === "competitors" ? query : {},
  );
  const sources = sourceFilters.safeParse(page === "sources" ? query : {});
  if (!comparison.success || !sources.success) notFound();
  const { user, workspace, selected, path, status, choices, available } =
    await dashboardContext(query);
  const shell = {
    user,
    workspace,
    project: selected,
    choices,
    workspaces: available,
  };
  const settings = portfolio(workspace.id) + "&project=" + selected.id;
  const preferences = page === "updates" && query.tab === "preferences";
  if (page === "insights" || page === "updates")
    return (
      <AppShell {...shell} view={preferences ? "notifications" : page}>
        {page === "updates" ? (
          <div className="grid min-w-0 grid-cols-1 gap-6">
            {!preferences && (
              <div className="min-w-0 print:hidden">
                <AnalyticsNav base={settings} current="reports" />
              </div>
            )}
            <ReportsAndAlerts
              key={selected.id}
              workspace={workspace}
              project={selected}
              endpoint={path + "/reports/notifications"}
              query={query}
            />
          </div>
        ) : (
          <Recommendations
            proposal={query.proposal}
            path={path}
            workspace={workspace}
            project={selected}
            tab={
              query.actions === "1"
                ? "actions"
                : query.history === "1"
                  ? "history"
                  : "review"
            }
          />
        )}
      </AppShell>
    );
  const traffic = page === "sources" && sources.data.view === "traffic";
  if (
    !traffic &&
    !query.snapshotId &&
    !query.from &&
    !query.to &&
    !query.article &&
    !query.versionId &&
    !query.promptId &&
    !query.metric &&
    !query.promptIdDetail &&
    !query.observationId
  )
    redirect(projectHref(settings, "/reports"));
  const params = reportParams(
    traffic
      ? {
          view: query.view,
          from: query.from,
          to: query.to,
          timeZone: query.timeZone,
          snapshotId: query.snapshotId,
          cohort: "all",
        }
      : query,
    status,
  );
  const reset = projectHref(
    settings,
    monitoringPath(page),
    sources.data.view ? { view: sources.data.view } : undefined,
  );
  if (!params)
    return (
      <AppShell {...shell} view={traffic ? "traffic" : page}>
        <div className={ui.main}>
          {traffic && <AnalyticsNav base={settings} current="traffic" />}
          <p role="alert">
            Check the dates and time zone. The comparison must end before the
            selected period starts.
          </p>
          <Link
            className={buttonVariants({
              variant: "outline",
              className: "justify-self-start",
            })}
            href={reset}
          >
            Reset filters
          </Link>
        </div>
      </AppShell>
    );
  const loadLibrary = !traffic && status.reviewed;
  const [report, views, buyers, topics, products] = await Promise.all([
    read(path + "/reports?" + params, visibilityReport),
    traffic ? [] : read(path + "/reports/views", dashboardViews),
    loadLibrary ? read(path + "/buyers", libraryState.shape.buyers) : [],
    loadLibrary ? read(path + "/topics", libraryState.shape.topics) : [],
    loadLibrary ? read(path + "/products", libraryState.shape.products) : [],
  ]);
  const live = route(page, workspace.id, selected.id, report.filters);
  const base = live + "&snapshotId=" + report.snapshotId;
  const canManage = false;
  const liveView = !query.snapshotId;
  const { from, to, timeZone, market, language } = report.filters;
  const observations =
    !traffic &&
    liveView &&
    ["visibility", "competitors", "sources"].includes(page)
      ? await read(
          path +
            "/keywords/citations?" +
            new URLSearchParams({ from, to, timeZone }),
          citationMarkets,
        )
      : [];
  const waiting = status.running > 0 || !!report.excluded.analysis_pending;
  const rate = report.metrics.mentionRate;
  const brand = status.company ?? selected.name;
  const title =
    page === "home" && rate.denominator
      ? brand +
        " appeared in " +
        percent(rate.value) +
        " of " +
        (report.filters.cohort === "all"
          ? "answers"
          : report.filters.cohort + " answers")
      : pages[page];
  const beforeFirstCheck = !status.latest && !report.metrics.scheduled;
  const props = { path, report, query, base, live, canManage };
  const context =
    page === "sources"
      ? Object.keys(sourceFilters.shape)
      : page === "competitors"
        ? Object.keys(competitorView.shape)
        : page === "prompts"
          ? ["misses", "variants", "unmeasured"]
          : ["by"];
  const active = carry(query.snapshotId ? live : base, query, context);
  const current = traffic ? "Traffic" : pages[page];
  const label = ({ id, name }: { id: string; name: string }) => ({ id, name });
  return (
    <AppShell {...shell} view={traffic ? "traffic" : page}>
      <div className={ui.main}>
        {!traffic && (
          <p className="text-sm text-muted-foreground">
            Archived assistant report
          </p>
        )}
        {!traffic && (
          <Toolbar
            {...{ page, path, views, canManage }}
            reset={reset}
            {...comparison.data}
            {...sources.data}
            title={title}
            refreshing={liveView && waiting}
            filters={report.filters}
            workspace={workspace.id}
            project={selected.id}
            options={{
              buyers: buyers.map(label),
              topics: topics.map(label),
              products: products.map(label),
              markets: status.markets,
              languages: status.languages,
              assistants: status.assistants,
            }}
            by={query.by}
            variants={query.variants === "true"}
            misses={query.misses === "true"}
            unmeasured={query.unmeasured === "true"}
          />
        )}
        {page === "prompts" ? (
          <Prompts
            {...props}
            buyers={buyers}
            topics={topics}
            beforeFirstCheck={beforeFirstCheck}
          />
        ) : page === "sources" ? (
          <Sources
            {...props}
            canManage={status.reviewed && can(workspace.role, "sites.manage")}
            canExport={can(workspace.role, "exports.sensitive")}
            collectorSettings={
              can(workspace.role, "connections.manage")
                ? projectHref(settings, "/settings", { collector: "1" })
                : null
            }
            googleSettings={
              can(workspace.role, "connections.manage")
                ? projectHref(settings, "/settings/google")
                : null
            }
          />
        ) : page === "competitors" ? (
          <Competitors {...props} />
        ) : page === "visibility" ? (
          <Visibility {...props} />
        ) : (
          <Home
            {...props}
            status={status}
            workspace={workspace}
            project={selected}
            settings={settings}
            activityHref={
              can(workspace.role, "activity.read")
                ? "/settings/activity?" +
                  new URLSearchParams({
                    workspace: workspace.id,
                    context: selected.id,
                    projectId: selected.id,
                  })
                : null
            }
          />
        )}
        {observations.map((row) => {
          const label = keywordLocations[row.country].label;
          if (
            (market && ![row.country, label].includes(market)) ||
            (language && row.language !== language)
          )
            return null;
          return (
            <CitationSummary
              key={row.country + row.language}
              domain={row.domain}
              summary={row.summary}
              source={
                <p className="text-xs text-muted-foreground">
                  {label} · {row.language} · Google ranking checks are counted
                  separately from monitored answers.{" "}
                  <Link
                    className="text-chart-1 hover:underline"
                    href={projectHref(settings, "/analytics", {
                      section: "keywords",
                      keywordCountry: row.country,
                      keywordLanguage: row.language,
                    })}
                  >
                    Inspect rankings
                  </Link>
                </p>
              }
            />
          );
        })}
        {(page === "home" || page === "visibility") && query.metric && (
          <Evidence {...props} page={page} />
        )}
        <footer className={ui.spread}>
          <span className={ui.muted}>
            {current} ·{" "}
            {query.snapshotId
              ? sources.data.view === "traffic"
                ? "AI snapshot · Latest Google imports"
                : "Snapshot"
              : "Live view"}{" "}
            · {report.filters.timeZone}
          </span>
          <Link prefetch={false} href={active}>
            {query.snapshotId ? "Live data" : "Open snapshot"}{" "}
            <Icon name="arrow" />
          </Link>
        </footer>
      </div>
    </AppShell>
  );
}
