export type Query = Record<string, string | string[] | undefined>;

export { projectHref, articleHref } from "@repo/contracts";

export function websiteList(workspace: string, context?: string) {
  const params = new URLSearchParams({ workspace });
  if (context) params.set("context", context);
  return "/settings/websites?" + params;
}

export function researchSection(section?: string) {
  return section === "research" || section === "trends";
}

export const settingsSections = new Map([
  ["business-context", "business-context"],
  ["connections", "providers"],
  ["publishing", "publishing"],
  ["github", "github"],
  ["account", "account"],
  ["danger", "danger"],
  ["google", "google"],
  ["agents", "agents"],
  ["websites", "websites"],
  ["team", "members"],
  ["activity", "activity"],
]);

export function bookmark(path: string, params: URLSearchParams) {
  const view = params.get("view");
  const section = params.get("section");
  if (
    section === "backlinks" &&
    (view === "search" || path === "/queue" || path === "/analytics")
  ) {
    params.set("section", "research");
    for (const key of [
      "view",
      "prospect",
      "competitor",
      "keyword",
      "opportunities",
    ])
      params.delete(key);
    return "/queue?" + params;
  }
  if (path !== "/dashboard" && path !== "/home") return null;
  let destination: string | undefined;
  if (view === "content") {
    const article = params.get("article");
    if (article) {
      destination = "/articles/" + encodeURIComponent(article);
      params.delete("article");
      params.delete("section");
    } else {
      destination =
        section === "articles"
          ? "/articles"
          : section === "overview" || section === "activity"
            ? "/dashboard"
            : "/queue";
      if (
        !["calendar", "opportunities", "improvements", "activity"].includes(
          section ?? "",
        )
      )
        params.delete("section");
    }
  } else if (view === "search") {
    destination = researchSection(section ?? undefined)
      ? "/queue"
      : "/analytics";
  } else if (
    view === "projects" ||
    (!view && params.get("report") === "website")
  ) {
    destination = params.has("project") ? "/settings" : "/settings/websites";
  } else {
    for (const [key, value] of settingsSections)
      if (view === value) destination = "/settings/" + key;
  }
  if (destination) params.delete("view");
  else if (path === "/home")
    destination = ["snapshotId", "metric", "from", "to", "promptId"].some(
      (key) => params.has(key),
    )
      ? "/monitoring"
      : "/dashboard";
  return destination ? destination + (params.size ? "?" + params : "") : null;
}
