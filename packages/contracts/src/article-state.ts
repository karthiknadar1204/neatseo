import type { LivePublication, Publication } from "./publication";
import type { ArticleSummary } from "./articles";
import { retryTime } from "./article-step";
export const liveLabels = {
  pending: "Awaiting deployment",
  checking: "Checking live page",
  live: "Verified live",
  removed: "Removed from website",
  failed: "Live verification failed",
  "rolled-back": "Rolled back",
} satisfies Record<LivePublication["status"], string>;

export const publicationLabels = {
  queued: "Queued for GitHub",
  running: "Updating GitHub",
  open: "Pull request open",
  checking: "Checks running",
  blocked: "Merge blocked",
  conflict: "Merge conflict",
  failed: "GitHub update failed",
  ready: "Ready to merge",
  merged: "Merged",
  closed: "Closed without merge",
  empty: "No article changes",
  stale: "Review required",
  "rolled-back": "Rolled back",
} satisfies Record<Publication["status"], string>;

type Group = "live" | "progress" | "waiting" | "stopped";
export type ArticleWorkflow = {
  group: Group;
  label: string;
  approval?: boolean;
};
const stages = {
  research: "Research",
  plan: "Planning",
  write: "Writing",
  verify: "Verifying",
};

export function articleState(
  a: ArticleSummary,
  manual: boolean,
): ArticleWorkflow {
  if (a.superseded) return { group: "stopped", label: "Superseded" };
  if (a.liveStatus) {
    const label = liveLabels[a.liveStatus];
    if (a.liveStatus === "live") return { group: "live", label };
    if (a.liveStatus === "removed" || a.liveStatus === "rolled-back")
      return { group: "stopped", label };
    if (a.deployment === "failure" || a.liveStatus === "failed")
      return {
        group: a.liveNextAt ? "progress" : "stopped",
        label: a.deployment === "failure" ? "Deployment failed" : label,
      };
    return { group: "progress", label };
  }
  const publication = a.publicationStatus;
  if (publication) {
    const label = publicationLabels[publication];
    switch (publication) {
      case "ready":
        return a.autoMerge
          ? { group: "progress", label: "Automatic merge pending" }
          : { group: "waiting", label };
      case "blocked":
      case "conflict":
      case "stale":
        return { group: "waiting", label };
      case "closed":
      case "empty":
      case "rolled-back":
      case "failed":
        return { group: "stopped", label };
      case "merged":
        return { group: "progress", label: liveLabels.pending };
      default:
        return { group: "progress", label };
    }
  }
  switch (a.nativeStatus) {
    case "ready":
      return { group: manual ? "waiting" : "progress", label: "Preview ready" };
    case "queued":
      return { group: "progress", label: "Preview queued" };
    case "running":
      return { group: "progress", label: "Building preview" };
    case "stale":
      return { group: "waiting", label: "Preview outdated" };
    case "failed":
      return { group: "stopped", label: "Preview failed" };
  }
  switch (a.status) {
    case "completed":
      switch (a.review) {
        case "discarded":
          return { group: "stopped", label: "Discarded" };
        case "blocked":
          return {
            group: "waiting",
            label: a.score == null ? "Needs verification" : "Needs changes",
          };
        case "ready":
          return {
            group: "waiting",
            label: "Awaiting approval",
            approval: true,
          };
        case "approved":
          return { group: manual ? "waiting" : "progress", label: "Approved" };
        case "checking":
          return { group: "progress", label: "Checking draft" };
        default:
          return { group: "waiting", label: "Draft ready" };
      }
    case "uncertain":
      return {
        group: "waiting",
        label:
          a.stage === "verify" ? "Verification interrupted" : "Check provider",
      };
    case "queued":
      return {
        group: "progress",
        label: retryTime(a) ? "Retry scheduled" : "Queued",
      };
    case "waiting":
      return {
        group: "progress",
        label: a.taskId ? "Awaiting agent" : "Waiting to resume",
      };
    case "running":
      return { group: "progress", label: stages[a.stage] };
    case "paused":
      return { group: "stopped", label: "Paused" };
    case "cancelled":
      return { group: "stopped", label: "Cancelled" };
    case "failed":
      return { group: "stopped", label: "Failed" };
    case "parked":
      return { group: "stopped", label: "Parked" };
  }
}
