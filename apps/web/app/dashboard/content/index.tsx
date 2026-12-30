"use client";

import type {
  ArticleDashboard,
  ArticleCommand,
  ContentCommand,
  ContentDashboard,
  ContentOverview,
  Project,
  ContentItem,
  Improvement,
} from "@repo/contracts";
import {
  ArrowLeft,
  Bell,
  CalendarCheck2,
  ChevronRight,
  FilePenLine,
  History,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Target,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "@/app/dashboard/placeholders";
import { articleHref, projectHref } from "@/app/routes";
import { QueueNav } from "./queue-nav";
import { useMutation } from "../mutation";
import { refreshWhenVisible } from "../refresh";
import { ActivityFeed } from "./activity-feed";
import { Choice } from "../search/keywords/market";
import { amount } from "../search/performance";
import {
  ArticleStart,
  CheckNext,
  WritingSettings,
  active,
} from "./article-controls";
import { PublishingMode } from "./publishing-mode";
import { Overview } from "./overview";
import { Calendar } from "./calendar";
import { CycleHistory, CycleStatus } from "./cycle";
import { Automation, Confirm, PauseAutomation, Suggest } from "./controls";
import { Idea, IdeaRow, queueSummary, statuses } from "./idea";
import { Opportunities } from "./opportunities";
import { PriorityEditor, PriorityLabel } from "./priority";
import { updating } from "./publication-status";

const Articles = dynamic(() => import("./articles").then((m) => m.Articles), {
  loading: () => <Placeholder shape="rows" label="Loading articles" />,
});
const Templates = dynamic(() => import("./templates"), {
  loading: () => <Placeholder shape="rows" label="Loading templates" />,
});
const Improvements = dynamic(() => import("./improvements"), {
  loading: () => <Placeholder shape="rows" label="Loading improvements" />,
});
const ArticlePage = dynamic(() => import("./article-page"), {
  loading: () => <Placeholder shape="article" label="Loading article" />,
});
const errors = {
  WORKFLOW_UNAVAILABLE:
    "The automation worker is unavailable. Refresh before trying again.",
  ARTICLE_ACTIVE:
    "An article is in progress. Open it to view or cancel the current run.",
  BATCH_CANCELLATION_PENDING:
    "The provider has not confirmed cancellation yet. Check the batch status before trying again.",
  CONTENT_CHANGED:
    "The saved settings or content changed. Refresh the queue and try again.",
  NATIVE_REPOSITORY:
    "Check the connected repository and GitHub write permissions before enabling publishing.",
  TOPIC_DUPLICATE:
    "A similar topic is already in the inventory or on your website.",
  TOPIC_DESTINATION:
    "The existing page can no longer be updated. Scan your website again and check the page in your GitHub repository.",
  TOPIC_BLOCKED: "This topic is excluded from research.",
  TOPIC_SELF_RANKING:
    "Compare the options on specific criteria. Avoid declaring your own product the winner in advance.",
  TOPIC_FORMAT_LIMIT:
    "The queue already has enough lists or glossary pages. Try a different type of topic.",
  TOPIC_FORMAT_DISABLED:
    "This format is unavailable for the topic. Check the article types in Publishing settings. Comparisons need the comparison format.",
  TOPIC_LIMIT:
    "The topic suggestion limit has been reached. Try again tomorrow.",
  CONTENT_NOT_READY:
    "Check your website profile and provider connections before continuing.",
  RESEARCH_NOT_READY: "Review your research settings and provider connections.",
  INVALID_INPUT: "Check the details and try again.",
};
type Panel =
  | "automation"
  | "suggest"
  | "check"
  | "write-now"
  | "pause"
  | "resume"
  | "writing"
  | "priority";
type Props = { path: string; base: string; project: Project };

function contentTab(pathname: string, section: string | null) {
  if (pathname === "/articles") return "articles";
  if (pathname === "/queue")
    return section === "calendar" ||
      section === "opportunities" ||
      section === "improvements"
      ? section
      : "queue";
  return section === "activity" ? "activity" : "overview";
}

const headings = {
  overview: "Overview",
  activity: "Activity",
  articles: "Articles",
  queue: "Queue",
  calendar: "Queue",
  opportunities: "Queue",
  improvements: "Queue",
} as const;

function Board({
  tab,
  project,
  overview,
  writing,
  write,
  data,
  base,
  path: projectPath,
  pending,
  error,
  clear,
  commit,
  version,
  refresh,
}: Props & {
  tab: ReturnType<typeof contentTab>;
  overview: ContentOverview | undefined | null;
  writing: ArticleDashboard | null;
  write: (
    command: ArticleCommand,
    done: (updated: ArticleDashboard) => void,
  ) => void;
  data: ContentDashboard;
  pending: boolean;
  error: string;
  clear: () => void;
  version: number;
  commit: (
    command: ContentCommand | Pick<Improvement, "id" | "fingerprint">,
    done: (updated: ContentDashboard) => void,
  ) => void;
  refresh: () => void;
}) {
  const { items, schedule, counts, canManage } = data;
  const path = projectPath + "/content";
  const router = useRouter();
  const params = useSearchParams();
  const queue = usePathname() === "/queue";
  const heading = headings[tab];
  const topic = params.get("idea");
  const [panel, open] = useState<Panel | null>(null);
  const [choice, choose] = useState("upcoming");
  const [followId, follow] = useState<string | null>(topic);
  const followed = items.find((i) => i.id === followId);
  const filter =
    followed && followed.status !== "approved" ? followed.status : choice;
  const [notice, notify] = useState("");
  const current = writing?.articles.find(active);
  const canPause =
    schedule.enabled ||
    schedule.refill ||
    schedule.busy ||
    !!current ||
    !!schedule.cycle.activeResearch;
  const awaiting =
    writing?.articles
      .filter(
        (article) =>
          article.review === "ready" && !article.superseded && !active(article),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)) ?? [];
  const reviewLink = awaiting[0] && writing?.editable && (
    <Link
      prefetch={false}
      className={buttonVariants({
        size: "sm",
        variant: queue ? "outline" : "default",
      })}
      href={articleHref(base, awaiting[0].id, "review")}
    >
      {awaiting.length === 1 ? "Review draft" : "Review oldest"}{" "}
      <ChevronRight />
    </Link>
  );
  const singleReview =
    awaiting.length === 1 &&
    schedule.cycle.stage === "review" &&
    schedule.cycle.articleId === awaiting[0]?.id &&
    canManage;
  const next = items.find((item) => item.id === data.nextId);
  const canCheck = !current && next?.status === "approved";
  const canWriteNow =
    canManage &&
    canCheck &&
    !schedule.paused &&
    !schedule.busy &&
    schedule.canWriteNow;
  const approved = items.filter((item) => item.status === "approved");
  const decisions = items.filter(
    (item) => item.status === "pending" && item.needsDecision,
  );
  const research = schedule.replenishment;
  const researchHref = projectHref(base, "/queue", { section: "research" });
  const filtered = filter !== "upcoming";
  const selected = items.find((item) => item.id === topic);
  const groups = [
    { value: "upcoming", label: "Queue", items: approved },
    ...Object.entries(statuses)
      .filter(([key]) => key !== "approved")
      .map(([key, label]) => ({
        value: key,
        label,
        items: items.filter((i) => i.status === key),
      })),
  ];
  const rows = groups.find((group) => group.value === filter)!.items;
  const measuredRows = rows.filter((item) => item.volume !== null);
  const volume = measuredRows.reduce((sum, row) => sum + (row.volume ?? 0), 0);
  const choices = groups
    .filter(
      (group) =>
        group.items.length ||
        ["upcoming", "pending", "parked", filter].includes(group.value),
    )
    .map((group) => ({
      value: group.value,
      label: group.label + " · " + group.items.length,
    }));
  function display(value: Panel | null, idea?: string) {
    if (topic || idea) {
      const url = new URL(location.href);
      if (idea) url.searchParams.set("idea", idea);
      else url.searchParams.delete("idea");
      window.history.replaceState(null, "", url);
    }
    clear();
    notify("");
    open(value);
  }
  const inspect = (item: ContentItem) => display(null, item.id);
  function show(id: string) {
    display(null);
    router.push(articleHref(base, id));
  }
  const actions = {
    pending,
    error,
    submit: (command: ArticleCommand) =>
      write(command, (updated) => {
        if (command.action === "start") {
          const started = updated.articles.find(
            (a) => a.ideaId === command.ideaId,
          );
          if (started) {
            show(started.id);
            return;
          }
        }
        display(null);
        follow(null);
        notify(
          command.action === "settings"
            ? "Writing settings saved."
            : command.action === "publishing"
              ? "Publishing settings saved."
              : command.action === "resume"
                ? "Article resumed."
                : "Article updated.",
        );
      }),
  };
  function submit(command: ContentCommand) {
    commit(command, (updated) => {
      display(null);
      const id =
        command.action === "write-now"
          ? command.ideaId
          : "id" in command
            ? command.id
            : null;
      const changed = updated.items.find((row) => row.id === id);
      follow(changed?.id ?? null);
      if (changed) {
        choose("upcoming");
        notify("");
      } else if (command.action === "check") {
        notify(updated.schedule.reason ?? "Schedule check requested.");
      } else if (command.action === "settings") {
        notify("Automation settings saved.");
      } else if (command.action === "order") {
        notify("Queue order updated.");
      } else if (command.action === "priority") {
        notify(
          command.priority
            ? "Business priority saved."
            : "Priority cleared. Research will choose topics automatically.",
        );
      } else notify("Queue updated.");
    });
  }
  const controls = { pending, error, submit, close: () => display(null) };

  const nextActions = (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        size={queue ? "default" : "xs"}
        variant="outline"
        disabled={pending || !canCheck || schedule.busy}
        onClick={() => display("check")}
      >
        <CalendarCheck2 />
        {schedule.busy ? "Checking…" : "Check now"}
      </Button>
      {canWriteNow && (
        <Button
          size={queue ? "default" : "xs"}
          disabled={pending}
          onClick={() => display("write-now")}
        >
          <FilePenLine />
          Write now
        </Button>
      )}
    </div>
  );

  const priorityBar = (data.priority || canManage) && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-muted/20 px-4 py-2.5">
      <Target className="size-4 text-primary" />
      <div className="grid min-w-40 flex-1 gap-0.5">
        <span className="text-sm font-medium">Business priority</span>
        {data.priority ? (
          <PriorityLabel priority={data.priority} />
        ) : (
          <span className="text-xs text-muted-foreground">
            Automatic · Let research choose topics or set a focus.
          </span>
        )}
      </div>
      {canManage && (
        <Button variant="outline" size="sm" onClick={() => display("priority")}>
          {data.priority ? "Edit priority" : "Set priority"}
        </Button>
      )}
    </div>
  );
  const waiting = items.filter(
    (item) => item.status === "checking" || item.status === "failed",
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1
              aria-label={tab === "overview" ? heading : undefined}
              className="wrap-anywhere"
            >
              {tab === "overview" ? project.company || project.name : heading}
            </h1>
            {tab !== "activity" && (
              <Badge
                variant="secondary"
                className={
                  tab === "overview" && schedule.enabled && !schedule.paused
                    ? "bg-chart-3/10 text-chart-3"
                    : ""
                }
              >
                {tab === "overview" && (
                  <span className="size-1.5 rounded-full bg-current" />
                )}
                {schedule.paused
                  ? "Paused"
                  : schedule.enabled
                    ? tab === "overview"
                      ? "Autopilot on"
                      : "Scheduling on"
                    : schedule.refill
                      ? "Research only"
                      : canPause
                        ? "One-time run"
                        : "Scheduling off"}
              </Badge>
            )}
          </div>
          {tab === "overview" && (
            <p className="text-sm text-muted-foreground wrap-anywhere">
              {[
                project.hostname,
                writing?.publishing?.mode === "merge"
                  ? "Automatic merge"
                  : writing?.publishing?.mode === "request"
                    ? "Automatic pull requests"
                    : writing?.publishing
                      ? "Manual publishing"
                      : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {queue && (
            <p className="text-sm text-muted-foreground">
              {tab === "improvements"
                ? "Find pages to refresh, recover lost traffic and connect related articles."
                : tab === "opportunities"
                  ? "Review the buyer’s goal, evidence and destination before adding a topic to the queue."
                  : tab === "calendar"
                    ? "Explore planned writing dates and open slots."
                    : "Topics in writing order. Start dates adjust as the schedule changes."}
            </p>
          )}
          {tab === "articles" && (
            <p className="text-sm text-muted-foreground wrap-anywhere">
              {params.get("section") === "pages"
                ? "Pages discovered on your website. Neatseo publications appear in the article list."
                : "Drafts, page updates and published articles for " +
                  (project.company || project.name) +
                  "."}
              {params.get("section") !== "pages" &&
                !!writing?.articles.length && (
                  <>
                    {" "}
                    <Link
                      prefetch={false}
                      className="whitespace-nowrap text-foreground underline-offset-4 hover:underline"
                      href={projectHref(base, "/queue")}
                    >
                      View queue <ChevronRight className="inline size-3.5" />
                    </Link>
                  </>
                )}
            </p>
          )}
          {tab === "activity" && (
            <p className="text-sm text-muted-foreground">
              Website, research and publishing history for{" "}
              {project.company || project.name}.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            title={"Refresh " + heading.toLowerCase()}
            aria-label={"Refresh " + heading.toLowerCase()}
            onClick={refresh}
            disabled={pending}
          >
            <RefreshCw />
          </Button>
          {tab === "activity" && (
            <Link
              prefetch={false}
              href={projectHref(base, "/reports", { tab: "alerts" })}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Bell /> Alerts
            </Link>
          )}
          {tab === "activity" ? (
            <Link
              href={projectHref(base, "/dashboard")}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <ArrowLeft />
              Back to overview
            </Link>
          ) : (
            <Link
              title="Activity"
              prefetch={false}
              href={projectHref(base, "/dashboard", { section: "activity" })}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <History />
              <span className="sr-only">Activity</span>
            </Link>
          )}
          {(tab === "overview" || tab === "articles") && writing?.editable && (
            <PublishingMode data={writing} path={path} refresh={refresh} />
          )}
          {tab === "overview" &&
            canManage &&
            (schedule.paused || canPause) &&
            (schedule.paused ? (
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => display("resume")}
              >
                <Play /> Resume
              </Button>
            ) : (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => display("pause")}
              >
                <Pause /> Pause
              </Button>
            ))}
          <Button variant="outline" onClick={() => display("automation")}>
            <Settings2 />
            Automation
          </Button>
          {queue && canManage && (
            <Button onClick={() => display("suggest")}>
              <Plus />
              Suggest topic
            </Button>
          )}
        </div>
      </header>
      {queue && <QueueNav base={base} />}
      {!panel && !selected && error && <p role="alert">{error}</p>}
      {topic && !selected && (
        <Card
          className="flex-row flex-wrap items-center justify-between gap-2 p-4 text-sm"
          role="alert"
        >
          This topic is no longer available.
          <Button variant="outline" size="sm" onClick={() => display(null)}>
            Dismiss
          </Button>
        </Card>
      )}
      {(notice || followed) && (
        <p className="text-sm wrap-anywhere" role="status">
          {followed ? (
            <>
              {followed.title} ·{" "}
              {followed.status === "approved" && schedule.busy
                ? "Checking topic…"
                : statuses[followed.status]}
              {followed.reason &&
                ["parked", "rejected", "failed"].includes(followed.status) && (
                  <span className="block text-muted-foreground">
                    {followed.reason}
                  </span>
                )}
            </>
          ) : (
            notice
          )}
        </p>
      )}
      {(tab === "queue" || (tab === "calendar" && schedule.paused)) && (
        <div
          className={
            tab === "queue"
              ? "grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]"
              : undefined
          }
        >
          <section
            className="flex min-w-0 flex-col items-start justify-between gap-4 rounded-xl border bg-muted/45 p-5"
            aria-label="Schedule"
          >
            <CycleStatus
              schedule={schedule}
              writing={writing}
              next={next}
              base={base}
              inspect={inspect}
              show={show}
            />
            {canManage && (
              <div className="flex flex-wrap items-center gap-1">
                {singleReview && reviewLink}
                {schedule.paused ? (
                  <Button
                    variant="outline"
                    onClick={() => display("resume")}
                    disabled={pending}
                  >
                    <Play />
                    Resume
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      onClick={() => display("pause")}
                      disabled={pending}
                    >
                      <Pause />
                      Pause
                    </Button>
                    {nextActions}
                  </>
                )}
              </div>
            )}
          </section>
          {tab === "queue" && (
            <Calendar data={data} inspect={inspect} month={false} />
          )}
        </div>
      )}
      {tab === "queue" && !singleReview && awaiting[0] && writing?.editable && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-chart-3/20 bg-chart-3/5 px-4 py-3 text-sm"
        >
          <p className="min-w-0 flex-1 basis-48">
            <span className="font-medium">
              {awaiting.length}{" "}
              {awaiting.length === 1 ? "article needs" : "articles need"}{" "}
              approval
            </span>
            <span className="mt-0.5 block truncate text-muted-foreground">
              {awaiting[0].title || awaiting[0].keyword}
            </span>
          </p>
          {reviewLink}
        </div>
      )}
      {tab === "overview" && (
        <Overview
          overview={overview}
          check={canManage && !schedule.paused && canCheck && nextActions}
          configureWriting={() => display("writing")}
          suggest={() => display("suggest")}
          activity={
            <ActivityFeed
              data={data}
              overview={overview}
              base={base}
              compact
              refresh={refresh}
            />
          }
          data={data}
          writing={writing}
          base={base}
          inspect={inspect}
        />
      )}
      {tab === "opportunities" && priorityBar}
      {tab === "opportunities" && (
        <Opportunities
          data={data}
          writing={writing}
          base={base}
          inspect={inspect}
          pending={pending}
          submit={submit}
        />
      )}
      {tab === "queue" && (
        <div className="grid min-w-0 gap-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[13px]">
            <Link
              prefetch={false}
              href={researchHref}
              className="flex min-w-0 items-center gap-2 text-muted-foreground hover:text-foreground"
              aria-label="Automatic research status"
            >
              <RefreshCw className="size-3.5 shrink-0" />
              <span className="flex min-w-0 flex-wrap gap-x-2">
                <span
                  className={
                    research.state === "blocked" ? "text-chart-4" : undefined
                  }
                >
                  {research.reason}
                </span>
                {research.nextAt && research.state !== "due" && (
                  <time dateTime={research.nextAt}>
                    Next check ·{" "}
                    {new Date(research.nextAt).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZone: "UTC",
                      timeZoneName: "short",
                    })}
                  </time>
                )}
              </span>
              <ChevronRight className="size-3.5 shrink-0" />
            </Link>
            {canManage && research.state === "off" && (
              <Button
                size="xs"
                variant="link"
                className="px-0"
                onClick={() => display("automation")}
              >
                Set up research
              </Button>
            )}
          </div>
          {priorityBar}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Choice
              title="Filter topics"
              value={filter}
              choose={(value) => {
                follow(null);
                choose(value);
                notify("");
              }}
              options={choices}
            />
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground tabular-nums">
              {!filtered && <span>{queueSummary(counts)}</span>}
              {measuredRows.length > 0 && (
                <span>
                  {amount(volume)} monthly searches across {measuredRows.length}{" "}
                  measured {measuredRows.length === 1 ? "topic" : "topics"}
                </span>
              )}
            </div>
          </div>
          {!!decisions.length && filter === "upcoming" && (
            <Button
              className="h-auto w-fit max-w-full whitespace-normal text-left text-chart-4"
              variant="outline"
              size="sm"
              onClick={() => {
                follow(null);
                choose("pending");
                notify("");
              }}
            >
              {decisions.length === 1
                ? "1 topic needs approval"
                : decisions.length + " topics need approval"}{" "}
              · View reserve
              <ChevronRight />
            </Button>
          )}
          {!!waiting.length && filter === "upcoming" && (
            <div className="flex flex-wrap gap-2">
              {waiting.map((item) => (
                <Button
                  variant="outline"
                  size="sm"
                  key={item.id}
                  onClick={() => inspect(item)}
                  className="max-w-full"
                >
                  <span className="truncate">{item.title}</span>
                  <Badge variant="secondary">{statuses[item.status]}</Badge>
                </Button>
              ))}
            </div>
          )}
          {rows.length ? (
            <Card className="min-w-0 gap-0 overflow-hidden py-0">
              <div
                aria-hidden="true"
                className="hidden grid-cols-[1.8rem_minmax(0,1fr)_7rem_7rem_8rem_1rem] gap-x-4 border-b bg-muted/30 px-4 py-2.5 text-right text-xs text-muted-foreground lg:grid"
              >
                <span className="col-span-2 text-left">Topic</span>
                <span>Searches / mo</span>
                <span>Difficulty</span>
                <span>{filtered ? "Start date" : "Projected start"}</span>
              </div>
              <ol aria-label="Topics" className="min-w-0 divide-y">
                {rows.map((item, i) => (
                  <IdeaRow
                    key={item.id}
                    item={item}
                    next={
                      item.id === data.nextId &&
                      !schedule.paused &&
                      !item.startedAt
                    }
                    schedule={schedule}
                    order={filtered || item.blocked ? null : i + 1}
                    inspect={() => inspect(item)}
                  />
                ))}
              </ol>
            </Card>
          ) : (
            <Card className="items-center gap-2 px-5 py-9 text-center">
              <h3>
                {filter === "upcoming"
                  ? "No topics waiting"
                  : "No topics in this view"}
              </h3>
              <p className="max-w-md text-sm text-muted-foreground">
                {filter === "upcoming"
                  ? schedule.paused
                    ? "Resume automation when you want new topics to start."
                    : counts.pending || decisions.length
                      ? "Review the reserve to choose a topic to approve."
                      : schedule.cycle.activeResearch
                        ? "Research is running. Eligible topics will appear here automatically."
                        : "Research uses your site and search data to find new topics."
                  : "Change the filter to see the rest of your inventory."}
              </p>
              {filtered || counts.pending || decisions.length ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    follow(null);
                    choose(filtered ? "upcoming" : "pending");
                  }}
                >
                  {filtered ? "Back to queue" : "View reserve"}
                </Button>
              ) : (
                <Link
                  href={researchHref}
                  prefetch={false}
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  Open research
                  <ChevronRight />
                </Link>
              )}
            </Card>
          )}
          <p className="text-xs text-muted-foreground tabular-nums">
            Queue capacity · {counts.approved} of {counts.target} approved ·{" "}
            {counts.total} of {counts.backlog} total
            {schedule.quota < schedule.articlesPerWeek && (
              <> · Current limit {schedule.quota} per week</>
            )}
          </p>
        </div>
      )}
      {tab === "articles" && (
        <div className="grid min-w-0 gap-5">
          {writing ? (
            <Articles
              refresh={refresh}
              path={path}
              data={writing}
              base={base}
              settings={() => display("writing")}
            />
          ) : (
            <p role="alert">
              Unable to load articles.{" "}
              <Button variant="link" onClick={refresh}>
                Refresh
              </Button>
            </p>
          )}
        </div>
      )}
      {tab === "improvements" && (
        <Improvements
          key={version + ":" + params.get("target")}
          path={projectPath}
          base={base}
          canManage={canManage}
          automatic={schedule.enabled && !schedule.paused}
          publishing={writing?.publishing?.mode}
          pending={pending}
          error={error}
          clear={clear}
          refresh={refresh}
          queue={(request) =>
            commit(request, (updated) => {
              const item = updated.items.find(
                (i) => i.improvement?.id === request.id,
              );
              choose("upcoming");
              follow(item?.id ?? null);
              notify("Improvement queued.");
              router.push(projectHref(base, "/queue"));
            })
          }
        />
      )}
      {tab === "calendar" && <Calendar data={data} inspect={inspect} month />}
      {tab === "activity" && (
        <div className="grid min-w-0 gap-3">
          <CycleHistory cycle={schedule.cycle} timeZone={schedule.timeZone} />
          <ActivityFeed
            data={data}
            overview={overview}
            base={base}
            compact={false}
            refresh={refresh}
          />
        </div>
      )}
      {panel === "suggest" && (
        <Suggest {...controls} disabledTypes={data.disabledTypes} />
      )}
      {canManage && panel === "priority" && (
        <PriorityEditor {...controls} priority={data.priority} />
      )}
      {panel === "automation" && (
        <Automation
          {...controls}
          data={data}
          publishing={writing?.editable ? writing.publishing : undefined}
          save={actions.submit}
        />
      )}
      {(panel === "check" || (panel === "write-now" && canWriteNow)) &&
        next && (
          <CheckNext
            {...controls}
            action={panel}
            item={next}
            disabledTypes={data.disabledTypes}
          />
        )}
      {panel === "pause" && <PauseAutomation {...controls} />}
      {panel === "resume" && (
        <Confirm
          {...controls}
          title="Resume scheduling"
          command={{ action: "resume" }}
          detail={[
            "Resume eligible work under the saved schedule and review settings. Research and drafts can use DataForSEO and AI credits. Enabled rank and domain checks resume on their next scheduled date.",
            schedule.enabled &&
              schedule.cycle.improvements &&
              "Automatic updates to existing pages will resume.",
            writing?.publishing?.mode === "merge" &&
              "GitHub may automatically merge and deploy approved changes.",
            writing?.publishing?.mode === "request" &&
              "GitHub pull requests may open automatically.",
          ]
            .filter(Boolean)
            .join(" ")}
        />
      )}
      {panel === "writing" && writing && (
        <WritingSettings
          {...actions}
          initial={writing.settings}
          pictureCovers={writing.pictureCovers}
          writerDispatch={writing.writerDispatch}
          publishing={writing.publishing}
          close={controls.close}
        />
      )}
      {selected && (
        <Idea
          {...controls}
          key={selected.id}
          schedule={schedule}
          path={path}
          base={base}
          canRelease={!!writing && !current}
          article={
            writing && (
              <ArticleStart
                item={selected}
                dashboard={writing}
                disabledTypes={data.disabledTypes}
                show={show}
                {...actions}
              />
            )
          }
          item={selected}
          approved={approved.filter((item) => !item.blocked)}
          canManage={canManage}
        />
      )}
    </div>
  );
}

export function Content({
  project,
  path,
  base,
  article,
  owner,
}: Props & { article?: string; owner: boolean }) {
  const pathname = usePathname();
  const section = useSearchParams().get("section");
  if (article)
    return (
      <ArticlePage
        key={article}
        id={article}
        path={path + "/content/articles"}
        base={base}
        editable={owner}
        errors={errors}
      />
    );
  if (pathname === "/articles" && section === "templates")
    return <Templates path={path + "/content/templates"} base={base} />;
  return <ContentWorkspace path={path} base={base} project={project} />;
}

function ContentWorkspace({ path: projectPath, base, project }: Props) {
  const path = projectPath + "/content";
  const tab = contentTab(usePathname(), useSearchParams().get("section"));
  const heading = headings[tab].toLowerCase();
  const [data, setData] = useState<ContentDashboard | null>();
  const [writing, setWriting] = useState<ArticleDashboard | null>(null);
  const [overview, setOverview] = useState<ContentOverview | null>();
  const [stale, markStale] = useState(false);
  const [version, update] = useState(0);
  const { run, pending, error, clearError } = useMutation();
  const refresh = () => update((v) => v + 1);
  const library = tab === "articles";
  const liveCount = data?.schedule.cycle.verified ?? 0;
  const researching = !!data?.schedule.cycle.activeResearch;
  const working = !!writing?.articles.some(
    (a) =>
      active(a) ||
      updating(a.publicationStatus) ||
      a.liveStatus === "checking" ||
      a.nativeStatus === "running",
  );
  useEffect(() => {
    if (tab !== "overview" && tab !== "activity") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function loadOverview() {
      const { signal } = controller;
      if (signal.aborted) return;
      try {
        const response = await fetch(path + "/overview", {
          signal,
          cache: "no-store",
          redirect: "error",
        });
        const result: ContentOverview | null = response.ok
          ? await response.json()
          : null;
        if (signal.aborted) return;
        setOverview(result);
        const site = result?.site;
        const running =
          site &&
          (site.inspection === "pending" ||
            site.inventory === "scanning" ||
            site.github === "checking" ||
            site.research?.status === "running" ||
            site.research?.status === "queued");
        timer = refreshWhenVisible(
          loadOverview,
          running || working ? 15000 : 60000,
          signal,
        );
      } catch {
        if (signal.aborted) return;
        setOverview(null);
        timer = refreshWhenVisible(loadOverview, 15000, signal);
      }
    }
    void loadOverview();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [tab, path, version, liveCount, researching, working]);
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const options = {
          cache: "no-store",
          redirect: "error",
          signal,
        } as const;
        const [response, articles] = await Promise.all([
          fetch(path, options),
          fetch(
            path + (library ? "/articles?scope=library" : "/articles"),
            options,
          ),
        ]);
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setData(null);
          markStale(false);
          return;
        }
        if (!response.ok) throw new Error();
        const fresh: ContentDashboard = await response.json();
        const updated: ArticleDashboard | null = articles.ok
          ? await articles.json()
          : null;
        if (signal.aborted) return;
        setWriting(updated);
        setData(fresh);
        markStale(false);
        const busy =
          updated?.articles.some(
            (a) =>
              a.liveStatus === "checking" ||
              a.liveStatus === "pending" ||
              a.nativeStatus === "queued" ||
              a.nativeStatus === "running" ||
              updating(a.publicationStatus) ||
              ["queued", "running", "waiting"].includes(a.status),
          ) ||
          fresh.schedule.busy ||
          fresh.schedule.cycle.activeResearch ||
          fresh.schedule.cycle.stage === "implementation" ||
          fresh.items.some((item) => item.status === "checking");
        timer = refreshWhenVisible(load, busy ? 4000 : 60_000, signal);
      } catch {
        if (signal.aborted) return;
        markStale(true);
        timer = refreshWhenVisible(load, 15000, signal);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, version, pending, library]);
  if (!data && !stale && data !== null)
    return (
      <Placeholder
        shape={
          tab === "improvements" || tab === "opportunities" ? "queue" : tab
        }
        heading
        label={"Loading " + heading}
      />
    );
  return (
    <>
      {(stale || !data) && (
        <Card
          role="alert"
          className="mb-4 flex-row flex-wrap items-center justify-between gap-2 p-4 text-sm"
        >
          {data
            ? "Refresh failed. Showing the last saved data."
            : "Unable to load " + heading + "."}{" "}
          <Button variant="link" onClick={refresh}>
            Refresh
          </Button>
        </Card>
      )}
      {data && (
        <Board
          project={project}
          overview={overview}
          tab={tab}
          writing={writing}
          write={(command, done) =>
            run(async (send) => {
              const response = await send(
                path + "/articles",
                "POST",
                command,
                errors,
              );
              const updated: ArticleDashboard = await response.json();
              if (!library) setWriting(updated);
              done(updated);
              refresh();
            })
          }
          path={projectPath}
          base={base}
          data={data}
          refresh={refresh}
          pending={pending}
          error={error}
          clear={clearError}
          version={version}
          commit={(command, done) =>
            run(async (send) => {
              const endpoint =
                "action" in command ? path : path + "/improvements";
              const response = await send(endpoint, "POST", command, errors);
              const fresh: ContentDashboard = await response.json();
              setData(fresh);
              done(fresh);
              refresh();
            })
          }
        />
      )}
    </>
  );
}
