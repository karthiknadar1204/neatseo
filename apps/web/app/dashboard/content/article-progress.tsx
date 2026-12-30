import type { ArticleDetail } from "@repo/contracts";
import {
  Check,
  CircleAlert,
  CircleDashed,
  CircleDot,
  Clock3,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { time } from "../providers/format";

const markers = {
  done: [Check, "text-chart-3"],
  current: [CircleDot, "text-chart-1"],
  waiting: [Clock3, "text-chart-4"],
  stopped: [CircleAlert, "text-destructive"],
  pending: [CircleDashed, "text-muted-foreground"],
} as const;
type State = keyof typeof markers;
type Milestone = [name: string, state: State, detail: string];

function Steps({ name, items }: { name: string; items: Milestone[] }) {
  return (
    <ol
      aria-label={name}
      className={cn(
        "grid gap-x-3 gap-y-4 text-[13px]",
        items.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "sm:grid-cols-3",
      )}
    >
      {items.map(([label, state, detail]) => {
        const [Icon, color] = markers[state];
        return (
          <li
            key={label}
            className="relative flex min-w-0 items-start gap-2 pt-3"
            aria-current={state === "current" ? "step" : undefined}
          >
            <span
              aria-hidden
              className={cn(
                "absolute inset-x-0 top-0 h-1 rounded-full bg-current",
                state === "pending" ? "text-border" : color,
              )}
            />
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", color)} />
            <span className="grid min-w-0 gap-0.5 wrap-anywhere">
              <span
                className={
                  state === "pending" ? "text-muted-foreground" : "font-medium"
                }
              >
                {label}
              </span>
              <span className="text-xs text-muted-foreground">{detail}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const writing = [
  ["research", "Research"],
  ["plan", "Outline"],
  ["write", "Draft"],
  ["verify", "Editorial checks"],
] as const;

export function WritingProgress({ article: a }: { article: ArticleDetail }) {
  const stage = writing.findIndex(([key]) => key === a.stage);
  const paused = [
    "failed",
    "paused",
    "uncertain",
    "parked",
    "cancelled",
  ].includes(a.status);
  const waiting = a.taskId || a.status === "waiting" || a.status === "queued";
  const steps = writing.map<Milestone>(([, label], i) => {
    if (i < stage) return [label, "done", "Complete"];
    if (i > stage) return [label, "pending", "Pending"];
    if (paused)
      return [
        label,
        "stopped",
        a.status === "uncertain" ? "Check required" : "Stopped",
      ];
    if (waiting)
      return [
        label,
        "waiting",
        a.taskId
          ? "Awaiting input"
          : a.status === "queued"
            ? "Queued"
            : "Waiting",
      ];
    return [label, "current", "In progress"];
  });
  const intent = a.evidence?.intent || a.focus?.intent;
  const topic = a.focus?.topic;
  return (
    <div className="grid w-full min-w-0 gap-4 border-b pb-4">
      <Steps name="Writing progress" items={steps} />
      <div className="grid gap-1 text-[13px] text-muted-foreground">
        {topic && topic !== (a.title || a.keyword) && <p>Topic · {topic}</p>}
        {intent && <p>Search intent · {intent}</p>}
        <p>
          {a.evidence
            ? a.facts + " facts from " + a.sources + " sources"
            : paused
              ? "No saved research summary"
              : "Collecting evidence"}
          {a.unread.length > 0 && " · " + a.unread.length + " unread sources"}
        </p>
        {a.focus?.rationale && <p>{a.focus.rationale}</p>}
        {paused && <p>Automatic retries have stopped for this run.</p>}
      </div>
    </div>
  );
}

const previewSteps = [
  ["prepare", "Sandbox preparation"],
  ["implement", "Website implementation"],
  ["build", "Build validation"],
  ["visual", "Desktop and mobile previews"],
] as const;

export function PublicationProgress({ article }: { article: ArticleDetail }) {
  const { implementation: build, publication: pr, live } = article;
  const phase = previewSteps.findIndex(([key]) => key === build?.phase);
  const items = previewSteps.map<Milestone>(([, label], i) => {
    const stopped = build?.status === "failed" || build?.status === "stale";
    if (build?.status === "stale") return [label, "waiting", "Outdated"];
    if (build?.status === "ready" || i < phase) {
      if (previewSteps[i]?.[0] === "visual") {
        const widths = new Set(
          build?.captures
            .filter((c) => !c.baseline && c.path === build.route)
            .map((c) => c.width),
        );
        if (widths.size < 2)
          return [label, "waiting", "Preview pair unavailable"];
      }
      return [label, "done", "Complete"];
    }
    if (i === (phase < 0 ? 0 : phase) && build) {
      if (stopped) return [label, "stopped", "Stopped"];
      return build.status === "queued"
        ? [label, "waiting", "Queued"]
        : [label, "current", "In progress"];
    }
    return [label, "pending", "Pending"];
  });
  const pending: [State, string] = ["pending", "Pending"];
  const checks = pr?.checks ?? [];
  const passed = checks.filter((c) => c.status === "passed").length;
  const failed = checks.filter((c) => c.status === "failed").length;
  const mergeBlocked =
    pr &&
    ["blocked", "conflict", "stale", "closed", "failed", "empty"].includes(
      pr.status,
    );
  function request(): [State, string] {
    if (pr?.status === "closed") return ["waiting", "Closed"];
    if (pr?.status === "failed") return ["stopped", "Update failed"];
    if (pr?.number) return ["done", "#" + pr.number];
    if (mergeBlocked) return ["waiting", "Needs attention"];
    return pr ? ["current", "Preparing"] : pending;
  }
  function ci(): [State, string] {
    if (failed) return ["stopped", failed + " failed"];
    if (checks.some((c) => c.status === "pending"))
      return ["waiting", "Checks pending"];
    if (passed) return ["done", passed + " passed"];
    if (checks.length) return ["waiting", "Skipped"];
    return pr?.number ? ["pending", "No checks reported"] : pending;
  }
  function merge(): [State, string] {
    if (pr?.status === "rolled-back") return ["waiting", "Rolled back"];
    if (pr?.status === "conflict") return ["stopped", "Conflict"];
    if (mergeBlocked) return ["waiting", "On hold"];
    if (pr?.status === "merged") return ["done", "Merged"];
    return pr?.status === "ready"
      ? ["current", pr.autoMerge ? "Auto-merge pending" : "Ready to merge"]
      : pending;
  }
  function deploy(): [State, string] {
    if (!live) return pending;
    if (live.deployment === "failure") return ["stopped", "Failed"];
    if (live.deployment === "success") return ["done", "Deployed"];
    return live.deployment === "unknown"
      ? ["pending", "No deployment report"]
      : ["current", "Deploying"];
  }
  function verify(): [State, string] {
    if (!live) return pending;
    if (live.status === "live" && live.verifiedAt) return ["done", "Verified"];
    if (live.status === "removed" || live.status === "rolled-back")
      return ["waiting", "No longer live"];
    if (live.status === "failed") return ["stopped", "Failed"];
    return [
      "current",
      live.status === "checking" ? "Checking" : "Awaiting verification",
    ];
  }
  items.push(
    ["GitHub pull request", ...request()],
    ["CI checks", ...ci()],
    ["Merge", ...merge()],
    ["Deployment", ...deploy()],
    ["Public verification", ...verify()],
  );
  const retry =
    live?.nextCheck ?? article.publicationNextAt ?? article.nativeNextAt;
  return (
    <Card className="min-w-0 gap-5 p-4 shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">
          {pr?.rollbackOf ? "Rollback progress" : "Publication progress"}
        </h2>
        {retry && (
          <span className="text-xs text-muted-foreground">
            Next check · {time(retry)}
          </span>
        )}
      </div>
      <Steps name="Publication steps" items={items} />
    </Card>
  );
}
