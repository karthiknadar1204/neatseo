import { can, type Project, type Workspace } from "@repo/contracts";
import {
  Activity,
  CircleUserRound,
  GitBranch,
  Send,
  TriangleAlert,
  ArrowLeft,
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  ChartColumn,
  CodeXml,
  FileText,
  Gauge,
  Globe,
  House,
  ListOrdered,
  LayoutTemplate,
  ScanSearch,
  MousePointerClick,
  Plug,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { portfolio } from "./dashboard/paths";
import { projectHref, websiteList } from "./routes";

export type Destination = {
  name: string;
  href: string;
  icon: LucideIcon;
  keywords?: string;
};
export type Navigation = {
  workspace: Workspace;
  project: Project | null;
  view: string;
  user: { name: string; email: string; operator?: true };
};

export function destinations(
  { workspace, project, view, user }: Navigation,
  pathname: string,
) {
  const { role, id } = workspace;
  const root = portfolio(id);
  const context = project ? "&context=" + project.id : "";
  const base = project ? root + "&project=" + project.id : root;
  function page(
    name: string,
    icon: LucideIcon,
    path: string,
    keywords?: string,
    filter?: Record<string, string>,
  ): Destination {
    return { name, icon, href: projectHref(base, path, filter), keywords };
  }
  const overview = page(
    "Overview",
    House,
    "/dashboard",
    "home dashboard autopilot",
  );
  const settingsPage = page("Settings", Settings, "/settings", "preferences");
  const primary = [
    overview,
    page("Articles", FileText, "/articles", "drafts review publications"),
    page("Queue", ListOrdered, "/queue", "ideas topics keywords automation"),
    page("Analytics", ChartColumn, "/analytics", "performance search console"),
    page(
      "AI visibility",
      Sparkles,
      "/ai-visibility",
      "mentions questions competitors citations assistants",
    ),
    settingsPage,
  ];
  const site: Destination[] = [];
  const integrations: Destination[] = [];
  if (project) {
    site.push(page("General", Settings, "/settings", "website brand profile"));
    site.push(
      page(
        "Business context",
        BookOpen,
        "/settings/business-context",
        "knowledge evidence sources notion google docs",
      ),
    );
    if (role === "owner")
      site.push(
        page(
          "Publishing",
          Send,
          "/settings/publishing",
          "schedule review quiet days author writing design",
        ),
      );
    if (can(role, "connections.manage")) {
      site.push(
        page(
          "Connections",
          Plug,
          "/settings/connections",
          "api keys byok providers models",
        ),
      );
      if (role === "owner")
        integrations.push(
          page(
            "GitHub",
            GitBranch,
            "/settings/github",
            "repository access build preview",
          ),
        );
      integrations.push(
        page(
          "Google",
          ChartNoAxesCombined,
          "/settings/google",
          "analytics search console ga4",
        ),
      );
    }
    if (can(role, "agents.manage"))
      site.push(
        page("Developer access", CodeXml, "/settings/agents", "cli mcp api"),
      );
    site.push(
      page("Notifications", Bell, "/reports", "reports alerts", {
        tab: "preferences",
      }),
    );
  }
  const websites = {
    name: "Websites",
    icon: Globe,
    href: websiteList(id, project?.id),
    keywords: "projects switch",
  };
  const organization: Destination[] = [websites];
  if (can(role, "members.manage"))
    organization.push({
      name: "Team",
      icon: Users,
      href: "/settings/team?workspace=" + id + context,
      keywords: "people invite members",
    });
  const workspaceActivity = {
    name: "Activity",
    icon: Activity,
    href: "/settings/activity?workspace=" + id + context,
    keywords: "history audit",
  };
  if (can(role, "activity.read")) organization.push(workspaceActivity);
  const account = {
    name: "Account",
    icon: CircleUserRound,
    href: "/settings/account?workspace=" + id + context,
    keywords: "profile email sign out delete",
  };
  organization.push(account);
  if (project && role === "owner")
    site.push(
      page(
        "Danger zone",
        TriangleAlert,
        "/settings/danger",
        "delete website disconnect repository",
      ),
    );
  const operations = user.operator
    ? {
        name: "Operations",
        icon: Gauge,
        href: root + "&view=operations" + context,
      }
    : null;
  const shortcuts = [
    page(
      "Templates",
      LayoutTemplate,
      "/articles",
      "voice audience outline style",
      {
        section: "templates",
      },
    ),
    page("Website activity", Activity, "/dashboard", "events history", {
      section: "activity",
    }),
    page("Research", ScanSearch, "/queue", "keywords discovery", {
      section: "research",
    }),
  ];
  const search: Destination[] = [
    ...(project
      ? [
          ...primary,
          ...shortcuts,
          page("Trends", TrendingUp, "/queue", "trending topics", {
            section: "trends",
          }),
          page("Calendar", CalendarDays, "/queue", "schedule", {
            section: "calendar",
          }),
          page("Improvements", Sparkles, "/queue", "refresh pages", {
            section: "improvements",
          }),
          page("Rankings", TrendingUp, "/analytics", "positions", {
            section: "keywords",
          }),
          page("Keyword lookup", Search, "/analytics", "keyword research", {
            section: "keywords",
            keywordTab: "research",
          }),
          page("Traffic", MousePointerClick, "/sources", "analytics", {
            view: "traffic",
          }),
          page("Reports", FileText, "/reports", "delivery exports"),
          page("Alerts", Bell, "/reports", "warnings", { tab: "alerts" }),
          ...site,
          ...integrations,
        ]
      : []),
    ...organization.map((item) =>
      item === workspaceActivity
        ? { ...item, name: "Workspace activity" }
        : item,
    ),
    ...(operations ? [operations] : []),
  ];
  const settings = pathname.startsWith("/settings") || view === "notifications";
  const current = ["library", "checks", "reports"].includes(view)
    ? null
    : view === "notifications"
      ? "/reports"
      : integrations.some((entry) => entry.href.split("?")[0] === pathname)
        ? "/settings/connections"
        : settings
          ? pathname
          : pathname.startsWith("/articles/")
            ? "/articles"
            : view === "updates" || view === "traffic"
              ? "/analytics"
              : pathname;
  const active = (settings ? [...site, ...organization] : primary).find(
    (entry) => entry.href.split("?")[0] === current,
  );
  const switchingPath =
    settings &&
    site.some((entry) => entry === active) &&
    view !== "notifications"
      ? pathname
      : (primary.find((entry) => entry === active)?.href.split("?")[0] ??
        "/dashboard");
  return {
    primary,
    settingsPage,
    account,
    site,
    organization,
    settings,
    active,
    operations,
    websites,
    search,
    shortcuts,
    switchingPath,
    overview,
    back: { ...overview, name: "Back to overview", icon: ArrowLeft },
  };
}
