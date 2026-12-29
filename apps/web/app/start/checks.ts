import type { SetupState } from "@repo/contracts";
import { githubStatus } from "./github";
import { inspectionSummary } from "./inspection";

const googleStatus = {
  ready: "Search Console connected",
  connected: "Account connected. Choose a matching Search Console property.",
  mismatch:
    "No matching Search Console property. Check the website or connect a different Google account.",
  revoked: "Google access expired. Reconnect your account.",
  missing: "Connect Search Console",
  unknown: "Check your Search Console connection.",
};
export function checks(site: SetupState) {
  return {
    website: {
      ok: site.verified,
      message: site.verified ? "Ownership verified" : "Verify ownership",
    },
    github: {
      ok: site.github === "ready",
      message:
        site.github === "ready"
          ? site.repository?.fullName
          : site.github === "unknown"
            ? (inspectionSummary(site) ?? githubStatus.unknown)
            : githubStatus[site.github],
    },
    google: { ok: site.google === "ready", message: googleStatus[site.google] },
    providers: {
      ok: site.providers.model && site.providers.research,
      message: [
        site.providers.model ? "AI model ready" : "AI model needed",
        site.providers.research
          ? "Keyword research ready"
          : "Keyword research needed",
      ].join(" · "),
    },
    activate: { ok: site.active, message: "Automation" },
  };
}
