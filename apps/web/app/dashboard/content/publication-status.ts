import type { LivePublication, Publication } from "@repo/contracts";

export function liveTone(status: LivePublication["status"]) {
  if (status === "live") return "text-chart-3";
  if (status === "failed") return "text-destructive";
  if (status === "rolled-back") return "text-muted-foreground";
  return "text-chart-2";
}

type Status = Publication["status"];

export function publicationTone(status: Status) {
  if (["conflict", "blocked", "empty", "stale"].includes(status))
    return "bg-chart-4/10 text-chart-4";
  if (status === "failed") return "bg-destructive/10 text-destructive";
  if (status === "merged" || status === "ready")
    return "bg-chart-3/10 text-chart-3";
  if (status === "closed" || status === "rolled-back")
    return "text-muted-foreground";
  return "bg-chart-2/10 text-chart-2";
}

export function updating(status: Status | null | undefined) {
  return status === "queued" || status === "running" || status === "checking";
}

export function watching(status: Status | null | undefined) {
  return (
    updating(status) ||
    status === "open" ||
    status === "ready" ||
    status === "blocked" ||
    status === "conflict"
  );
}
