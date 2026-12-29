import {
  projectHref,
  difficultyBand,
  type ContentDashboard,
  type ContentItem,
  type ContentStatus,
} from "@repo/contracts";
import { Archive, ArrowUpToLine, ChevronRight, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Reference } from "./reference";
import { TopicDetails } from "./topic-evidence";
import { Modal } from "../modal";
import { time } from "../providers/format";
import { amount, dateLabel, rate } from "../search/performance";
import { Facts, type Fact } from "../search/research/history";
import { Confirm, type Controls } from "./controls";
import { improvements, ImprovementPlan } from "./improvement-plan";
import { PriorityBadge } from "./priority";
import { formatNames } from "./templates/labels";

export const statuses = {
  approved: "Approved",
  checking: "Checking",
  failed: "Check failed",
  pending: "Reserve",
  scheduled: "Scheduled",
  parked: "Parked",
  rejected: "Rejected",
  review: "In review",
  published: "Published",
} satisfies Record<ContentStatus, string>;
export const sources = {
  owner: "Your suggestion",
  agent: "Agent",
  search: "Search Console",
  discovery: "Keyword research",
};

type Schedule = ContentDashboard["schedule"];

export function queueSummary({
  available,
  approved,
  pending,
}: ContentDashboard["counts"]) {
  const held = approved - available;
  return [
    available + " available",
    held > 0 && held + " on hold",
    pending + " in reserve",
  ]
    .filter(Boolean)
    .join(" · ");
}

function startLabel(item: ContentItem, schedule: Schedule) {
  if (item.startedAt) return "Started " + dateLabel(item.startedAt);
  if (item.status !== "approved") return "";
  if (item.blocked) return "On hold";
  if (schedule.paused) return "Paused";
  if (!schedule.enabled) return "Manual";
  return item.expectedAt ? dateLabel(item.expectedAt) : "Awaiting a slot";
}

export function IdeaRow({
  item,
  next,
  order,
  inspect,
  schedule,
}: {
  item: ContentItem;
  next: boolean;
  order: number | null;
  inspect: () => void;
  schedule: Schedule;
}) {
  const band = difficultyBand(schedule.domainRating, item.difficulty);
  const start = startLabel(item, schedule);
  const page = item.improvement
    ? improvements[item.improvement.kind]
    : item.destination
      ? "Update existing page"
      : item.source !== "discovery" && sources[item.source];
  return (
    <li>
      <Button
        variant="ghost"
        aria-label={item.title}
        className="group grid h-auto w-full grid-cols-[1.55rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-none px-3 py-3.5 text-left whitespace-normal sm:px-4 lg:grid-cols-[1.8rem_minmax(0,1fr)_7rem_7rem_8rem_1rem] lg:gap-x-4 lg:py-4"
        onClick={inspect}
      >
        <span
          className={cn(
            "row-span-2 flex size-6 items-center justify-center rounded-md bg-muted text-xs text-muted-foreground tabular-nums lg:row-span-1",
            next && "bg-chart-1/15 text-chart-1",
          )}
        >
          {order ?? <Archive className="size-3.5" />}
        </span>
        <span className="grid min-w-0 gap-1 wrap-anywhere">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] leading-snug">
            {item.title}
            {item.priorityReason && <PriorityBadge />}
            {next && (
              <Badge
                variant="outline"
                className="border-chart-1/30 text-chart-1"
              >
                Up next
              </Badge>
            )}
            {item.needsDecision ? (
              <Badge
                variant="outline"
                className="border-chart-4/30 text-chart-4"
              >
                Needs approval
              </Badge>
            ) : (
              item.status !== "approved" && (
                <Badge variant="secondary">{statuses[item.status]}</Badge>
              )
            )}
          </span>
          {(item.format || page) && (
            <span className="text-xs font-normal text-muted-foreground">
              {[item.format && formatNames[item.format], page]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
          {item.blocked && (
            <span className="text-xs font-normal text-chart-4">
              {item.blocked}
            </span>
          )}
          {!item.blocked &&
            ["rejected", "parked", "failed"].includes(item.status) &&
            item.reason && (
              <span className="text-xs font-normal text-muted-foreground">
                {item.reason}
              </span>
            )}
        </span>
        <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs font-normal text-muted-foreground tabular-nums lg:contents lg:text-[13px]">
          <span className="lg:text-right lg:text-foreground">
            {item.volume === null ? (
              <>
                <span className="lg:sr-only">Volume unknown</span>
                <span className="hidden lg:inline">Unknown</span>
              </>
            ) : (
              <>
                {amount(item.volume)}
                <span className="lg:sr-only"> searches/mo</span>
              </>
            )}
          </span>
          <span className="flex items-center gap-1.5 lg:justify-end">
            {band === "unknown" ? (
              <>
                <span className="lg:sr-only">Difficulty unknown</span>
                <span className="hidden lg:inline">Unknown</span>
              </>
            ) : (
              <>
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    band === "easy"
                      ? "bg-chart-3"
                      : band === "stretch"
                        ? "bg-chart-4"
                        : "bg-destructive",
                  )}
                />
                <span>
                  <span className="lg:sr-only">Difficulty </span>
                  {amount(item.difficulty)}
                </span>
                <span className="hidden lg:inline">{band}</span>
              </>
            )}
          </span>
          <span className="lg:text-right">
            {start && (
              <>
                {item.expectedAt && !item.startedAt && (
                  <span className="lg:sr-only">Starts </span>
                )}
                {start}
              </>
            )}
          </span>
        </span>
        <ChevronRight className="col-start-3 row-span-2 row-start-1 text-muted-foreground group-hover:text-foreground lg:col-start-6 lg:row-span-1" />
      </Button>
    </li>
  );
}

const confirmations = {
  dismiss: [
    "Dismiss topic",
    "This topic will move to Rejected and leave the active inventory. You cannot restore it from this queue.",
  ],
  retry: [
    "Retry check",
    "Your connected AI and DataForSEO accounts may incur charges for checking the topic again.",
  ],
  release: [
    "Return to queue",
    "This releases the scheduled start and pauses scheduling until you resume.",
  ],
} as const;

function Selection({
  item,
  approved,
}: {
  item: ContentItem;
  approved: ContentItem[];
}) {
  if (item.needsDecision)
    return (
      <div className="grid gap-1 rounded-lg border border-chart-4/30 bg-chart-4/5 p-3 text-sm">
        <h4 className="font-medium">Approval needed</h4>
        <p>
          {item.volume === null
            ? "Search demand is unknown. "
            : item.difficulty === null && "Difficulty is unknown. "}
          {item.destination
            ? "Approval queues an update to the existing page above."
            : "An owner can approve this topic to add it to the queue or dismiss it to skip it."}
        </p>
        {item.rationale && (
          <p className="text-muted-foreground">{item.rationale}</p>
        )}
      </div>
    );
  const competing = approved
    .filter(
      (row) =>
        !row.blocked &&
        row.id !== item.id &&
        !row.improvement &&
        row.source !== "owner" &&
        row.position === null,
    )
    .sort((a, b) => b.score - a.score)[0];
  if (
    !item.runId ||
    !["approved", "pending", "scheduled"].includes(item.status)
  )
    return (
      item.rationale && (
        <p className="whitespace-pre-line text-sm wrap-anywhere">
          {item.rationale}
        </p>
      )
    );
  if (item.source === "search")
    return (
      <p>
        Search Console found demand for “{item.keyword}” on your site.{" "}
        {item.rationale}
      </p>
    );
  const compare =
    item.position === null &&
    !item.blocked &&
    item.status === "approved" &&
    competing &&
    item.score > competing.score;
  return (
    <p className="text-sm">
      {item.fit !== null && <>Audience fit is {rate(item.fit)}. </>}
      {compare ? (
        <>
          After adjusting for difficulty, this topic scores {amount(item.score)}{" "}
          against {amount(competing.score)} for “{competing.keyword}”.
        </>
      ) : (
        <>
          This {item.intent ? item.intent + " " : ""}search{" "}
          {item.cluster
            ? "fits the “" + item.cluster + "” topic group"
            : "passed the research checks"}
          .
          {item.status === "pending" && " It is in reserve until a slot opens."}
        </>
      )}
    </p>
  );
}

function queuePositionHelp(item: ContentItem) {
  if (item.startedAt)
    return "Work has started. Only topics still waiting in the approved queue have a position.";
  if (item.status === "approved" && item.blocked)
    return "This topic is on hold. It gets a position once it passes the eligibility checks.";
  switch (item.status) {
    case "pending":
      return "This topic is in reserve. It gets a position when approved.";
    case "parked":
      return "This topic is parked. It gets a new position when restored to the queue.";
    case "rejected":
      return "Rejected topics are outside the publishing queue.";
    default:
      return "A position appears when the topic passes its checks and joins the approved queue.";
  }
}

function topicMetrics(item: ContentItem): Fact[] {
  if (item.improvement) return [];
  const checking = item.status === "checking";
  const search = item.source === "search";
  const measurement = checking
    ? "The check is running. This appears if the keyword provider returns a measurement."
    : search
      ? "Search Console reports impressions and clicks. This value needs a separate keyword measurement."
      : "No measurement is available for this keyword in the selected market.";
  return [
    [
      "Monthly searches",
      item.needsDecision && item.volume === null
        ? "Unknown"
        : amount(item.volume),
      measurement,
    ],
    [
      "Difficulty",
      item.needsDecision && item.difficulty === null
        ? "Unknown"
        : amount(item.difficulty),
      measurement + " Priority uses 50 until a score is available.",
    ],
    [
      "Audience fit",
      rate(item.fit),
      checking
        ? "The check is running. The score appears if the audience assessment succeeds."
        : item.source === "agent"
          ? "The agent suggested this topic directly, outside the audience scoring step."
          : "No audience score was saved when this topic was evaluated. Publishing does not add one.",
    ],
    [
      "Intent",
      item.intent,
      item.startedAt
        ? "No search intent was saved for this topic or found in recent keyword measurements."
        : "Search intent can come from keyword research or from the final topic check before writing.",
    ],
    [
      "Topic",
      item.cluster,
      "Keyword research groups related searches. This topic was not assigned to a group.",
    ],
    [
      "Search priority score",
      item.volume === null ? "Unknown" : amount(item.score),
    ],
    [
      "Research rank",
      amount(item.rank),
      search
        ? "Search Console suggestions skip the keyword ranking step."
        : item.runId
          ? "This research run did not rank the keyword. Its rank is separate from its position in the queue."
          : "This topic came from outside a ranked research run. Publishing it will not add a research rank.",
    ],
  ];
}

type Props = Controls & {
  path: string;
  base: string;
  schedule: Schedule;
  item: ContentItem;
  article: ReactNode;
  canRelease: boolean;
  approved: ContentItem[];
  canManage: boolean;
};

export function Idea({
  item,
  base,
  path,
  schedule,
  article,
  canRelease,
  approved,
  canManage,
  pending,
  error,
  submit,
  close,
}: Props) {
  const [confirm, ask] = useState<keyof typeof confirmations | null>(null);
  const { id, status } = item;
  const destination = item.improvement?.url ?? item.destination;
  const index = approved.findIndex((row) => row.id === id);
  const band = difficultyBand(schedule.domainRating, item.difficulty);
  const reposition = (to: number) => {
    const ids = approved.map((row) => row.id);
    ids.splice(index, 1);
    ids.splice(to, 0, id);
    submit({ action: "order", ids });
  };
  return (
    <Modal title={item.title} pending={pending} close={close} wide>
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">{statuses[status]}</Badge>
          {item.format && (
            <Badge variant="outline">{formatNames[item.format]}</Badge>
          )}
          {item.visibilityChecks
            ? "AI visibility"
            : item.improvement
              ? "Page improvement"
              : sources[item.source]}{" "}
          · {dateLabel(item.createdAt)}
        </div>
        {!item.improvement &&
          item.keyword.toLowerCase() !== item.title.toLowerCase() && (
            <p className="text-sm text-muted-foreground">{item.keyword}</p>
          )}
        {destination && (
          <p className="text-sm wrap-anywhere">
            Update existing page ·{" "}
            <Reference url={destination}>{destination}</Reference>
          </p>
        )}
        {item.reason && item.reason !== item.rationale && (
          <p className="text-sm text-muted-foreground">{item.reason}</p>
        )}
        {item.blocked && <p className="text-chart-4">{item.blocked}</p>}
      </section>
      <section className="grid min-w-0 gap-3 border-t pt-4">
        <h3>{status === "approved" ? "Why this topic" : "Topic details"}</h3>
        {item.priorityReason && (
          <div className="grid gap-1.5 text-sm wrap-anywhere">
            <PriorityBadge />
            <p>{item.priorityReason}</p>
          </div>
        )}
        {item.selectionReason &&
          item.selectionReason !== item.priorityReason && (
            <p className="text-sm leading-relaxed wrap-anywhere">
              {item.selectionReason}
            </p>
          )}
        {!item.improvement && <Selection item={item} approved={approved} />}
        {item.visibilityChecks && (
          <div className="flex gap-4">
            {item.visibilityChecks.map((check, i) => (
              <Link
                key={check}
                className="text-sm underline"
                href={
                  projectHref(base, "/dashboard") +
                  "&view=checks&check=" +
                  encodeURIComponent(check)
                }
              >
                Supporting answer {i + 1}
              </Link>
            ))}
          </div>
        )}
        <Facts
          rows={[
            [
              "Queue position",
              index === -1 ? null : index + 1,
              queuePositionHelp(item),
            ],
            [
              item.startedAt ? "Started" : "Projected start",
              item.startedAt
                ? time(item.startedAt)
                : startLabel(item, schedule) || null,
              "A start date appears for approved topics when scheduling is active and a slot is available.",
            ],
            ...topicMetrics(item),
          ]}
        />
        {!item.improvement && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {item.position !== null
              ? "The queue order was set manually. "
              : item.source === "owner"
                ? "Your suggestions go ahead of automatic topics. "
                : ""}
            {band !== "unknown" &&
              (schedule.domainRating === null
                ? "Difficulty uses the baseline until a domain rating is available. "
                : "Difficulty is relative to this site’s domain rating of " +
                  amount(schedule.domainRating) +
                  ". ")}
            {item.volume === null
              ? "Search demand is unknown. "
              : "Search priority uses monthly searches ÷ (1 + difficulty ÷ 20). "}
            {item.volume !== null &&
              item.difficulty === null &&
              "Missing difficulty counts as 50. "}
            {item.priorityReason &&
              "Business priority can change queue order without changing search data. "}
            Research rank is the order within one research run.
          </p>
        )}
      </section>
      {canManage && (
        <div className="grid gap-3">
          <fieldset className="flex flex-wrap gap-2" disabled={pending}>
            {index >= 0 && (
              <>
                <Button
                  variant={index === 0 ? "outline" : "default"}
                  disabled={index === 0}
                  onClick={() => submit({ action: "front", id })}
                >
                  <ArrowUpToLine />
                  Move to front
                </Button>
                <Button
                  variant="outline"
                  disabled={index === 0}
                  onClick={() => reposition(index - 1)}
                >
                  Move up
                </Button>
                <Button
                  variant="outline"
                  disabled={index === approved.length - 1}
                  onClick={() => reposition(index + 1)}
                >
                  Move down
                </Button>
              </>
            )}
            {status === "approved" && (
              <>
                <Button
                  variant="outline"
                  onClick={() => submit({ action: "park", id })}
                >
                  <Archive />
                  Park topic
                </Button>
              </>
            )}
            {status === "parked" && (
              <Button onClick={() => submit({ action: "restore", id })}>
                <RotateCcw />
                Restore to queue
              </Button>
            )}
            {status === "pending" && (
              <Button
                disabled={!!item.blocked}
                onClick={() => submit({ action: "approve", id })}
              >
                {destination ? "Approve page update" : "Approve topic"}
              </Button>
            )}
            {status === "failed" && (
              <Button onClick={() => ask("retry")}>Retry check</Button>
            )}
            {status === "scheduled" && canRelease && (
              <Button variant="outline" onClick={() => ask("release")}>
                Return to queue
              </Button>
            )}
            {["pending", "approved", "parked", "failed"].includes(status) && (
              <Button variant="ghost" onClick={() => ask("dismiss")}>
                Dismiss
              </Button>
            )}
          </fieldset>
          {!confirm && error && <p role="alert">{error}</p>}
        </div>
      )}
      {item.improvement && <ImprovementPlan item={item.improvement} />}
      <TopicDetails item={item} base={base} path={path} />
      {article}
      {confirm && (confirm !== "release" || canRelease) && (
        <Confirm
          title={confirmations[confirm][0]}
          detail={confirmations[confirm][1]}
          command={{ action: confirm, id }}
          submit={submit}
          error={error}
          pending={pending}
          close={() => ask(null)}
        />
      )}
    </Modal>
  );
}
