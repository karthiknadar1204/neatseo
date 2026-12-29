import {
  projects,
  workspaces,
  type SetupSummary,
  type Workspace,
} from "@repo/contracts";
import { getSessionCookie } from "better-auth/cookies";
import { cookies, headers } from "next/headers";
import { account, request } from "./dashboard/api";
import { portfolio, workspacePath, workspacesPath } from "./dashboard/paths";
import { setupPath } from "./start/paths";
import { websitePreference } from "./website-preference";

type Site = Pick<SetupSummary, "workspaceId" | "projectId">;
function destination(site: Site, ready: boolean) {
  if (!ready) return setupPath(site);
  return (
    portfolio(site.workspaceId) +
    "&project=" +
    encodeURIComponent(site.projectId)
  );
}

async function availableProjects(workspace: Workspace) {
  const response = await request(workspacePath(workspace.id) + "/projects");
  if (!response || response.status === 404 || response.status === 403)
    return [];
  if (!response.ok) throw new Error("Could not load websites.");
  return projects.parse(await response.json());
}

export async function entryDestination(): Promise<string | null> {
  if (!getSessionCookie(await headers())) return null;
  const user = await account();
  if (!user) return null;
  const preferred = (await cookies()).get(websitePreference(user.id))?.value;
  const setup = await request("/api/v1/setup");
  if (!setup) return null;
  if (!setup.ok) throw new Error("Could not load website setup.");
  const { projects: sites }: { projects: SetupSummary[] } = await setup.json();
  const selected = sites.find(
    (site) => site.workspaceId + "." + site.projectId === preferred,
  );
  if (selected) return destination(selected, selected.active);
  const owned = sites.find((site) => site.active) ?? sites[0];
  if (!preferred && owned) return destination(owned, owned.active);

  const response = await request(workspacesPath);
  if (!response) return null;
  if (!response.ok) throw new Error("Could not load workspaces.");
  const available = workspaces.parse(await response.json());
  const previous = available.find((w) => preferred?.startsWith(w.id + "."));
  if (previous) {
    const list = await availableProjects(previous);
    const last = list.find((p) => previous.id + "." + p.id === preferred);
    const project = last ?? (owned ? undefined : list[0]);
    if (project)
      return destination(
        { workspaceId: previous.id, projectId: project.id },
        previous.role !== "owner",
      );
  }
  if (owned) return destination(owned, owned.active);
  for (const workspace of available) {
    if (workspace === previous) continue;
    const [project] = await availableProjects(workspace);
    if (!project) continue;
    return destination(
      { workspaceId: workspace.id, projectId: project.id },
      workspace.role !== "owner",
    );
  }
  return "/start";
}
