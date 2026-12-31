import {
  analysisHistory,
  can,
  checkComparison,
  checkDetail,
  checkList,
  googleStatus,
  searchDashboard,
  searchFilters,
  runProgress,
  invitations,
  providerState,
  workflowHistory,
  members,
  projects,
  resourceId,
  workspaces,
  type Project,
  type SetupState,
} from "@repo/contracts";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Placeholder } from "./placeholders";
import { AppShell } from "../app-shell";
import { account, read } from "./api";
import { History } from "./activity";
import { Agents, agentSettings } from "./agents";
import { OperatorDashboard } from "./operations";
import { Checks, Details } from "./checks";
import { SearchView } from "./search";
import { Content } from "./content";
import { BusinessContextPage } from "./business-context";
import { PublishingSettings } from "./content/publishing-settings";
import { AccountSettings, IntegrationPage, WebsiteRemoval } from "./settings";
import { Github } from "../start/github";
import { GoogleConnections } from "./google";
import { Providers } from "./providers";
import { Reports } from "./reports";
import { Members } from "./members";
import {
  distinguishNames,
  portfolio,
  workspacesPath,
  workspacePath,
} from "./paths";
import { ProjectDetails, ProjectList } from "./projects";
import styles from "./workspace.module.css";

import {
  bookmark,
  projectHref,
  settingsSections,
  websiteList,
  researchSection,
  type Query,
} from "../routes";

export type PageProps = { searchParams: Promise<Query> };

function resolveView(path: string, query: Record<string, string>) {
  switch (path) {
    case "/dashboard":
      return query.view ?? "content";
    case "/articles":
      return "content";
    case "/queue":
      return researchSection(query.section) ? "search" : "content";
    case "/analytics":
      return "search";
    case "/settings":
      return "projects";
    default:
      return (
        settingsSections.get(path.slice("/settings/".length)) ?? notFound()
      );
  }
}

export async function WorkspacePage({
  path: route,
  searchParams,
  article,
}: PageProps & { path: string; article?: string }) {
  const query: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) notFound();
    if (value !== undefined) query[key] = value;
  }
  if (
    (query.project !== undefined || query.context !== undefined) &&
    !query.workspace
  )
    notFound();
  if (route === "/dashboard" || route === "/home") {
    if (
      query.article !== undefined &&
      (query.view !== "content" || !resourceId.safeParse(query.article).success)
    )
      notFound();
  } else if (query.view !== undefined || query.article !== undefined)
    notFound();
  const destination = bookmark(route, new URLSearchParams(query));
  if (destination) redirect(destination);
  const view = resolveView(route, query);
  if (article !== undefined && !resourceId.safeParse(article).success)
    notFound();
  if (
    query.workspace !== undefined &&
    !resourceId.safeParse(query.workspace).success
  )
    notFound();
  const [user, available, projectList, connections] = await Promise.all([
    account(),
    read(workspacesPath, workspaces),
    query.workspace
      ? read(workspacePath(query.workspace) + "/projects", projects)
      : null,
    view === "agents" &&
    query.workspace &&
    query.project &&
    resourceId.safeParse(query.project).success
      ? agentSettings(query.workspace, query.project)
      : undefined,
  ]);
  if (!user) redirect("/");
  const workspace =
    query.workspace === undefined
      ? available.find((item) => item.personal && item.role === "owner")
      : available.find((item) => item.id === query.workspace);
  if (!workspace) notFound();

  const manageMembers = can(workspace.role, "members.manage");
  const viewHistory = can(workspace.role, "activity.read");
  const workspacePage = [
    "members",
    "activity",
    "operations",
    "websites",
    "account",
  ].includes(view);
  const base = portfolio(workspace.id);
  const api = workspacePath(workspace.id);
  if (
    query.check !== undefined &&
    (view !== "checks" || !resourceId.safeParse(query.check).success)
  )
    notFound();
  if (
    query.context !== undefined &&
    (query.project !== undefined ||
      !workspacePage ||
      !resourceId.safeParse(query.context).success)
  )
    notFound();
  const accessible = projectList ?? (await read(api + "/projects", projects));
  if (!workspacePage && query.project === undefined) {
    if (!accessible[0]) redirect(websiteList(workspace.id));
    const destination = article ? "/articles/" + article : route;
    const params = new URLSearchParams({
      ...query,
      workspace: workspace.id,
      project: accessible[0].id,
    });
    redirect(destination + "?" + params);
  }
  const choices = distinguishNames(accessible);
  const requested = query.project ?? query.context;
  const selected: Project | null =
    accessible.find((item) => item.id === requested) ?? null;
  if (requested !== undefined && !selected) notFound();

  let content;
  if (query.project !== undefined) {
    if (
      !query.workspace ||
      ![
        "projects",
        "library",
        "providers",
        "checks",
        "reports",
        "google",
        "search",
        "content",
        "agents",
        "github",
        "business-context",
        "publishing",
        "danger",
      ].includes(view) ||
      !resourceId.safeParse(query.project).success
    )
      notFound();
    if (!selected) notFound();
    const path = `${api}/projects/${selected.id}`;
    const details = { workspace, project: selected };
    const projectBase = base + "&project=" + selected.id;
    const owner = workspace.role === "owner";
    if (["github", "publishing", "danger"].includes(view) && !owner) notFound();
    const setup = () =>
      owner && selected.hostname
        ? read(
            path + (view === "github" ? "/setup?refresh=github" : "/setup"),
            {
              parse: (value) => value as SetupState,
            },
          )
        : null;
    if (view === "reports") {
      content = <Reports {...details} query={query} />;
    } else if (view === "checks") {
      let detail;
      if (query.check) {
        const checkPath = path + "/checks/" + query.check;
        const [check, progress] = await Promise.all([
          read(checkPath, checkDetail),
          read(checkPath + "/progress", runProgress),
        ]);
        const comparison =
          check.comparisonId === check.id
            ? [check]
            : await read(
                path + "/checks/" + check.id + "/comparison",
                checkComparison,
              );
        const selectedCheck =
          comparison.find((item) => item.id === check.id) ?? check;
        const analysis =
          selectedCheck.answer && selectedCheck.purpose === "measurement"
            ? await read(
                path + "/answers/" + selectedCheck.answer.id + "/analysis",
                analysisHistory,
              )
            : null;
        const revision =
          query.revision === undefined ? null : Number(query.revision);
        if (
          revision !== null &&
          !analysis?.versions.some((item) => item.revision === revision)
        )
          notFound();
        detail = (
          <Details
            key={check.id + "-" + revision}
            revision={revision}
            {...details}
            initial={selectedCheck}
            analysis={analysis}
            comparison={comparison}
            progress={progress}
          />
        );
      }
      content = (
        <>
          <Checks
            key={selected.id}
            {...details}
            detailOpen={!!detail}
            initial={await read(path + "/checks", checkList)}
          />
          {detail}
        </>
      );
    } else if (view === "agents") {
      if (!can(workspace.role, "agents.manage")) notFound();
      content = (
        <Agents
          key={selected.id}
          workspaceId={workspace.id}
          project={selected}
          response={
            connections === undefined
              ? await agentSettings(workspace.id, selected.id)
              : connections
          }
        />
      );
    } else if (view === "content") {
      if (!can(workspace.role, "reports.read")) notFound();
      content = (
        <Content
          key={selected.id}
          article={article}
          project={selected}
          owner={workspace.role === "owner"}
          path={path}
          base={base + "&project=" + selected.id}
        />
      );
    } else if (view === "search") {
      if (!can(workspace.role, "reports.read")) notFound();
      const { from, to, country, device } = query;
      const range =
        query.range ??
        (!from && !to && route === "/analytics" ? "30" : undefined);
      const filters = searchFilters.safeParse({
        from,
        to,
        country,
        device,
        range,
      });
      if (!filters.success) notFound();
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters.data))
        if (value) params.set(key, value);
      const endpoint = path + "/google/search";
      content = read(endpoint + "?" + params, searchDashboard).then((data) => (
        <SearchView
          key={selected.id + "?" + params}
          data={data}
          filters={filters.data}
          path={endpoint}
          base={base + "&project=" + selected.id}
        />
      ));
    } else if (view === "business-context") {
      content = (
        <BusinessContextPage
          key={selected.id}
          path={path + "/business-context"}
          base={projectBase}
          project={selected.name}
          account={user.email}
        />
      );
    } else if (view === "publishing") {
      content = !selected.hostname ? (
        <>
          <h1>Publishing</h1>
          <Link
            href={projectHref(projectBase, "/settings")}
            className="text-chart-1 hover:underline"
          >
            Add a website in General to configure publishing →
          </Link>
        </>
      ) : (
        <PublishingSettings
          path={path + "/content"}
          base={projectBase}
          owner={owner}
        />
      );
    } else if (view === "danger") {
      content = (
        <WebsiteRemoval
          key={selected.id}
          project={selected}
          workspace={workspace}
          base={projectBase}
          site={await setup()}
        />
      );
    } else if (view === "github") {
      const site = await setup();
      content = (
        <IntegrationPage base={projectBase} name="GitHub">
          <h1>GitHub</h1>
          {site ? (
            <>
              <p className="text-sm text-muted-foreground">
                Manage repository access and check the build for{" "}
                {selected.hostname}.
              </p>
              <Github
                key={selected.id}
                site={site}
                result={query.github}
                settings
              />
            </>
          ) : (
            <Link
              href={projectHref(projectBase, "/settings")}
              className="text-chart-1 hover:underline"
            >
              Add a website in General to connect a repository →
            </Link>
          )}
        </IntegrationPage>
      );
    } else if (view === "google") {
      if (!can(workspace.role, "connections.manage")) notFound();
      content = (
        <IntegrationPage base={projectBase} name="Google">
          <GoogleConnections
            key={selected.id}
            workspaceId={workspace.id}
            project={selected}
            status={await read(path + "/google", googleStatus)}
            result={query.google}
          />
        </IntegrationPage>
      );
    } else if (view === "providers") {
      if (!can(workspace.role, "connections.manage")) notFound();
      content = Promise.all([
        read(path + "/providers", providerState),
        can(workspace.role, "spend")
          ? read(path + "/workflows", workflowHistory)
          : null,
        setup(),
        read(path + "/google", googleStatus),
      ]).then(([state, history, site, google]) => (
        <Providers
          key={selected.id}
          {...details}
          state={state}
          site={site}
          google={google}
          history={history}
        />
      ));
    } else if (view === "library") {
      redirect(projectHref(projectBase, "/queue"));
    } else {
      content = <ProjectDetails key={selected.id} {...details} />;
    }
  } else if (view === "account") {
    content = (
      <AccountSettings key={user.id} user={user} workspaces={available} />
    );
  } else if (view === "websites") {
    content = (
      <ProjectList
        key={workspace.id}
        workspace={workspace}
        projects={choices}
      />
    );
  } else if (manageMembers && view === "members") {
    content = Promise.all([
      read(api + "/members", members),
      read(api + "/invitations", invitations),
    ]).then(([people, pending]) => (
      <Members
        key={workspace.id}
        workspace={workspace}
        people={people}
        invitations={pending}
        projects={choices}
      />
    ));
  } else if (viewHistory && view === "activity") {
    content = <History workspaceId={workspace.id} query={query} />;
  } else if (view === "operations" && user.operator) {
    const context = selected ? "&context=" + selected.id : "";
    return (
      <main className="mx-auto max-w-6xl px-5 py-9">
        <Link
          prefetch={false}
          href={
            selected
              ? "/dashboard?workspace=" +
                workspace.id +
                "&project=" +
                selected.id
              : base
          }
          className={styles.back}
        >
          ← Back to {selected?.name ?? workspace.name}
        </Link>
        <OperatorDashboard
          base={base + "&view=operations" + context}
          section={query.section ?? "health"}
          days={query.days ?? "7"}
        />
      </main>
    );
  } else {
    notFound();
  }

  const section = view === "providers" ? "" : (query.section ?? "");
  return (
    <AppShell
      user={user}
      workspace={workspace}
      project={selected}
      view={view}
      choices={choices}
      workspaces={distinguishNames(available)}
    >
      <div className={styles.shell}>
        <Suspense
          key={selected?.id + ":" + view + ":" + section}
          fallback={
            <Placeholder
              label="Loading workspace"
              heading
              shape={
                route === "/analytics" && !query.section ? "analytics" : "rows"
              }
            />
          }
        >
          {content}
        </Suspense>
      </div>
    </AppShell>
  );
}
