import type { SetupState, SetupSummary } from "@repo/contracts";
import { workspacePath } from "../dashboard/paths";

export function setupPath(
  site: Pick<SetupSummary, "workspaceId" | "projectId">,
  step?: SetupState["step"],
) {
  return (
    "/start?" +
    new URLSearchParams({
      workspace: site.workspaceId,
      project: site.projectId,
      ...(step && { step }),
    })
  );
}

export function projectAPI(site: SetupSummary) {
  return workspacePath(site.workspaceId) + "/projects/" + site.projectId;
}

export const steps = [
  {
    id: "website",
    complete: {
      title: "Your website",
      detail:
        "Neatseo uses this profile to research topics and write for your audience.",
    },
    label: "Website",
    title: "Your website",
    detail:
      "Confirm you control this domain so Neatseo can scan the site and prepare your business profile.",
  },
  {
    id: "github",
    complete: {
      title: "GitHub repository",
      detail:
        "Compare the live site with the build from your connected branch.",
    },
    label: "GitHub",
    title: "Connect GitHub",
    detail:
      "Share the repository that serves this site. Neatseo will check the match and build a private preview.",
  },
  {
    id: "google",
    complete: {
      title: "Google connections",
      detail: "See which properties supply your search and traffic data.",
    },
    label: "Google",
    title: "Connect Google",
    detail:
      "Connect Search Console to find queries and pages that already bring you traffic.",
  },
  {
    id: "providers",
    complete: {
      title: "Provider connections",
      detail:
        "These accounts power your website analysis, keyword research and writing.",
    },
    label: "Providers",
    title: "Connect providers",
    detail:
      "Connect an AI provider and DataForSEO. You pay each provider directly.",
  },
  {
    id: "activate",
    complete: {
      title: "Launch status",
      detail: "Follow your first run and check what needs your attention.",
    },
    label: "Activate",
    title: "Enable automation",
    detail:
      "Choose how often to write, what to publish and whether to track your visibility in AI answers.",
  },
] as const;
