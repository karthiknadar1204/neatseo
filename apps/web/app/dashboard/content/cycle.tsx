import type {
  ArticleDashboard,
  ContentCycle,
  ContentDashboard,
  ContentItem,
} from "@repo/contracts";
import { ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { projectHref } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { retryTime } from "@repo/contracts";
import { setupPath } from "../../start/paths";
import { localDate, time, usd } from "../providers/format";
import { dateLabel } from "../search/performance";
import { Facts } from "../search/research/history";

const stages = {
  paused: "Automation paused",
  off: "Manual queue",
  blocked: "Needs attention",
  research: "Researching topics",
  queue: "Scheduling",
  writing: "Preparing draft",
  review: "Ready for review",
  implementation: "Building preview",
  publication: "GitHub publication",
  verification: "Checking deployment",
  monitoring: "Monitoring results",
} satisfies Record<ContentCycle["stage"], string>;

export function CycleStatus({
  schedule,
  writing,
  next,
  base,
  inspect,
  show,
}: {
  schedule: ContentDashboard["schedule"];
  writing: ArticleDashboard | null;
  next: ContentItem | undefined;
  base: string;
  inspect: (item: ContentItem) => void;
  show: (id: string) => void;
}) {
  const query = useSearchParams();
  const { cycle, paused, enabled, nextAt } = schedule;
  const { stage, reason, articleId } = cycle;
  const article = writing?.articles.find((row) => row.id === articleId);
  const retry = article && retryTime(article);
  const nextDate = next?.startedAt ? null : enabled ? next?.expectedAt : nextAt;
  const first = !paused && next && next.id !== article?.ideaId;
  const open = enabled && !paused && !next && schedule.open[0];
  const setup = setupPath({
    workspaceId: query.get("workspace") ?? "",
    projectId: query.get("project") ?? "",
  });
  return (
    <div className="grid min-w-0 flex-1 basis-72 gap-1 wrap-anywhere">
      {first && (
        <div className="grid min-w-0 justify-items-start gap-0.5">
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <span>{next.startedAt ? "Scheduled" : "Next topic"}</span>
            {nextDate && (
              <time dateTime={nextDate}>
                · {enabled ? "Projected start" : "Earliest start"}{" "}
                {dateLabel(nextDate)}
              </time>
            )}
          </div>
          <Button
            variant="link"
            className="h-auto max-w-full justify-start px-0 py-0 text-left text-lg font-medium tracking-tight whitespace-normal text-foreground sm:text-xl"
            onClick={() => inspect(next)}
          >
            {next.title}
            <ChevronRight className="text-muted-foreground" />
          </Button>
        </div>
      )}
      {open && (
        <p className="text-sm text-muted-foreground">
          Next open slot · <time dateTime={open}>{dateLabel(open)}</time>
        </p>
      )}
      <h2
        className={
          first
            ? "flex flex-wrap items-center gap-x-1.5 text-sm font-normal text-muted-foreground"
            : "flex flex-wrap items-center gap-1.5"
        }
      >
        {stage === "writing" && retry
          ? article?.status === "queued"
            ? "Retry scheduled"
            : "Waiting to continue"
          : stage === "writing" && article?.stage === "verify"
            ? "Checking draft"
            : stages[stage]}
        {articleId && (
          <Button
            variant="link"
            className="h-auto max-w-full gap-0 p-0 text-left text-base whitespace-normal text-chart-1"
            onClick={() => show(articleId)}
          >
            {article?.title || article?.keyword || "Open article"}
            <ChevronRight />
          </Button>
        )}
      </h2>
      {(!first ||
        stage !== "review" ||
        retry ||
        article?.review !== "ready") && (
        <p className="text-sm text-muted-foreground">
          {reason}{" "}
          {retry && (
            <time dateTime={retry}>
              {article?.status === "queued" ? "Next retry" : "Next check"} ·{" "}
              {time(retry)}
            </time>
          )}
          {stage === "blocked" && !articleId && (
            <Link
              prefetch={false}
              href={setup}
              className="text-chart-1 underline-offset-4 hover:underline"
            >
              Review setup
            </Link>
          )}
          {stage === "research" && (
            <Link
              prefetch={false}
              href={projectHref(base, "/queue", { section: "research" })}
              className="text-chart-1 underline-offset-4 hover:underline"
            >
              View research
            </Link>
          )}
        </p>
      )}
      {cycle.warnings?.map((warning) => (
        <p key={warning} className="text-sm text-chart-4">
          {warning}
        </p>
      ))}
    </div>
  );
}

export function CycleHistory({
  cycle,
  timeZone,
}: {
  cycle: ContentCycle;
  timeZone: string;
}) {
  return (
    <section
      aria-label="Automation history"
      className="grid gap-3 border-b pb-5"
    >
      <Facts
        rows={[
          ["Verified publications", cycle.verified],
          ["Awaiting review", cycle.pendingReview],
          ["Recorded cost", usd(cycle.costMicros)],
          [
            "Last verification",
            cycle.latestVerifiedAt &&
              localDate(cycle.latestVerifiedAt, timeZone),
            "This updates when a published article passes live verification.",
          ],
          [
            "Last research",
            cycle.lastResearchAt && localDate(cycle.lastResearchAt, timeZone),
            "This updates when a research run finishes.",
          ],
          ["Research", cycle.activeResearch ? "In progress" : "Idle"],
        ]}
      />
      <p className="text-xs text-muted-foreground">
        Costs include recorded project usage for research, writing, builds and
        GitHub publication.
      </p>
    </section>
  );
}
