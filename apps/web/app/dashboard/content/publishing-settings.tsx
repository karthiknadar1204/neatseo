"use client";

import type {
  ArticleCommand,
  ArticleDashboard,
  ContentCommand,
  ContentDashboard,
  SetupState,
} from "@repo/contracts";
import {
  ArrowRight,
  BookOpenText,
  CalendarDays,
  GitPullRequest,
  Palette,
  Pause,
  PenLine,
  Play,
  Settings2,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { projectHref } from "@/app/routes";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "@/app/dashboard/placeholders";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { time } from "../providers/format";
import { modes, WritingSettings } from "./article-controls";
import { weekdays } from "./calendar";
import { Confirm, PauseAutomation, Publishing, Schedule } from "./controls";
import { EditorialPreferences } from "./editorial-preferences";
import { PublishingMode } from "./publishing-mode";

type Props = { path: string; base: string; owner: boolean };
type Panel = "schedule" | "pause" | "resume" | "github" | "writing" | "design";
type Data = {
  content: ContentDashboard;
  articles: ArticleDashboard;
  setup: SetupState | null;
};

function Row({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-3 py-5 @2xl:grid-cols-[auto_minmax(0,1fr)_auto]">
      <Icon className="size-9 self-start rounded-lg bg-muted p-2 text-muted-foreground" />
      <div className="grid min-w-0 gap-1 wrap-anywhere">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="text-[13px] leading-relaxed text-muted-foreground">
          {children}
        </div>
      </div>
      {action && <div className="col-start-2 @2xl:col-start-3">{action}</div>}
    </div>
  );
}

const githubMode = {
  manual: "You open each pull request.",
  request: "You merge each pull request.",
  merge: "Merge automatically after checks pass.",
};

function scheduleStatus(schedule: ContentDashboard["schedule"]) {
  if (schedule.paused)
    return {
      label: "Paused",
      description:
        schedule.pauseReason || "Scheduling and recurring research are paused.",
    };
  if (schedule.enabled && schedule.blockers.length)
    return {
      label: "Needs attention",
      description: schedule.blockers[0],
    };
  if (schedule.enabled)
    return {
      label: "Scheduled",
      description: schedule.nextCheck
        ? "Next check · " + time(schedule.nextCheck)
        : "New drafts follow the weekly schedule.",
    };
  if (schedule.refill)
    return {
      label: "Research only",
      description: "Research refills the queue. Start drafts manually.",
    };
  return {
    label: "Off",
    description: "Set a schedule to start new drafts automatically.",
  };
}

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new Error();
  return response.json();
}

export function PublishingSettings(props: Props) {
  return <Settings key={props.path} {...props} />;
}

function Settings({ path, base, owner }: Props) {
  const [data, setData] = useState<Data>();
  const [revision, revise] = useState(0);
  const [failed, fail] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const { run, pending, error, clearError } = useMutation();

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    Promise.all([
      read<ContentDashboard>(path, signal),
      read<ArticleDashboard>(path + "/articles", signal),
      owner
        ? read<SetupState>(path.replace(/\/content$/, "/setup"), signal)
        : null,
    ])
      .then(([content, articles, setup]) => {
        if (signal.aborted) return;
        setData({ content, articles, setup });
        fail(false);
      })
      .catch(() => {
        if (!signal.aborted) fail(true);
      });
    return () => request.abort();
  }, [path, revision, owner]);

  function refresh() {
    fail(false);
    revise((value) => value + 1);
  }
  function show(next: Panel | null) {
    clearError();
    setPanel(next);
  }
  if (failed)
    return (
      <Card
        role="alert"
        className="flex-row flex-wrap items-center justify-between px-4"
      >
        Unable to load publishing settings.
        <Button variant="outline" size="sm" onClick={refresh}>
          Retry
        </Button>
      </Card>
    );
  if (!data)
    return (
      <Placeholder shape="form" label="Loading publishing settings" heading />
    );

  const { content, articles, setup } = data;
  const { schedule } = content;
  const { settings, publishing } = articles;
  const preferences = setup?.preferences;
  const manage = owner && content.canManage;
  const edit = owner && articles.editable;
  const close = () => show(null);
  const action = { pending, error, close };
  const configure = (panel: Panel, label: string) => (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => show(panel)}
    >
      {label}
    </Button>
  );
  function scheduleChange(command: ContentCommand) {
    run(async (send) => {
      const response = await send(path, "POST", command, {
        WORKFLOW_UNAVAILABLE:
          "The automation worker is unavailable. Try again when it reconnects.",
        CONTENT_NOT_READY:
          "Check website setup and provider connections before scheduling.",
        RESEARCH_NOT_READY:
          "Check the research market and provider connections.",
      });
      const content: ContentDashboard = await response.json();
      setData((current) => current && { ...current, content });
      close();
    });
  }
  function write(command: ArticleCommand) {
    run(async (send) => {
      const response = await send(path + "/articles", "POST", command, {
        NATIVE_REPOSITORY: "Check the repository and GitHub write permissions.",
        CONTENT_CHANGED:
          "The saved settings changed. Refresh this page and try again.",
      });
      const articles: ArticleDashboard = await response.json();
      setData((current) => current && { ...current, articles });
      close();
    });
  }
  const quiet = weekdays.filter((_, i) =>
    schedule.quietDays.includes((i + 1) % 7),
  );
  const frequency = schedule.articlesPerWeek;
  const status = scheduleStatus(schedule);
  const customCover = !!(settings.coverPalette || settings.coverBrief?.trim());
  const reviewCount = articles.articles.filter(
    (a) => a.status === "completed" && a.review === "ready" && !a.superseded,
  ).length;

  return (
    <section className="@container grid min-w-0 grid-cols-1 gap-7">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Publishing</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Choose when articles are written, who reviews them and how they go
            live.
          </p>
        </div>
        <Link
          href={projectHref(base, "/queue", { section: "calendar" })}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <CalendarDays /> View calendar
        </Link>
      </header>
      {!manage && (
        <p className="text-sm text-muted-foreground">
          Only the workspace owner can change publishing settings.
        </p>
      )}
      <div className="grid min-w-0 divide-y">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-none bg-muted/70 p-4 @lg:px-5">
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-medium">Automation</h2>
              <Badge
                variant="outline"
                className={
                  schedule.enabled &&
                  !schedule.paused &&
                  !schedule.blockers.length
                    ? "border-transparent bg-chart-3/10 text-chart-3"
                    : "bg-background"
                }
              >
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-current"
                />
                {status.label}
              </Badge>
            </div>
            <p className="max-w-md text-[13px] text-muted-foreground">
              {status.description}
            </p>
          </div>
          {manage && (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => show(schedule.paused ? "resume" : "pause")}
            >
              {schedule.paused ? (
                <>
                  <Play /> Resume
                </>
              ) : (
                <>
                  <Pause /> Pause
                </>
              )}
            </Button>
          )}
        </div>
        <Row
          icon={CalendarDays}
          title="Schedule"
          action={manage && configure("schedule", "Edit schedule")}
        >
          <p>
            Up to {frequency} {frequency === 1 ? "article" : "articles"} per
            week ·{" "}
            {quiet.length ? "Quiet on " + quiet.join(", ") : "No quiet days"}
          </p>
          <p>
            Queue refill {schedule.refill ? "on" : "off"} · Existing page
            improvements {schedule.cycle.improvements ? "on" : "off"}
          </p>
        </Row>
        {edit && articles.review != null && (
          <Row
            icon={PenLine}
            title="Editorial review"
            action={
              <PublishingMode data={articles} path={path} refresh={refresh} />
            }
          >
            {articles.review
              ? publishing?.mergeIdeaIds?.length
                ? "Review is required except for the scheduled articles selected under GitHub publishing."
                : "Approve each draft before the website build starts."
              : "New drafts that pass editorial checks are approved automatically."}
            {reviewCount > 0 && (
              <p>
                {reviewCount}{" "}
                {reviewCount === 1 ? "draft awaits" : "drafts await"} your
                approval.
              </p>
            )}
          </Row>
        )}
        {edit && (
          <Row
            icon={GitPullRequest}
            title="GitHub publishing"
            action={
              publishing ? (
                configure("github", "Edit GitHub")
              ) : (
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={projectHref(base, "/settings/github")}
                >
                  Connect GitHub
                </Link>
              )
            }
          >
            {publishing ? (
              <>
                <p>
                  {publishing.fullName} · {publishing.branch}
                </p>
                {publishing.mergeIdeaIds?.length ? (
                  <p>
                    One-time auto-merge for{" "}
                    {publishing.mergeIdeaIds
                      .map(
                        (id) =>
                          content.items.find((item) => item.id === id)?.title ??
                          "a scheduled article",
                      )
                      .join(" and ")}
                    . You review all other pull requests.
                  </p>
                ) : (
                  githubMode[publishing.mode]
                )}
              </>
            ) : (
              "Connect a repository with write access to publish from this website."
            )}
          </Row>
        )}
      </div>
      {!panel && error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {edit && (
        <div className="grid min-w-0">
          <h2 className="border-b pb-3 text-base font-semibold">
            Article preferences
          </h2>
          <div className="grid min-w-0 divide-y">
            {preferences && (
              <Row
                icon={BookOpenText}
                title="Author and guidelines"
                action={
                  <EditorialPreferences
                    path={path}
                    preferences={preferences}
                    refresh={refresh}
                  />
                }
              >
                <p>
                  Byline ·{" "}
                  {preferences.author?.name ||
                    preferences.company ||
                    "Your organization"}
                </p>
                <p className="line-clamp-2">
                  {preferences.houseRules ||
                    "Set editorial guidelines, article types and sections."}
                </p>
              </Row>
            )}
            <Row
              icon={Settings2}
              title="Writing"
              action={configure("writing", "Edit writing")}
            >
              {modes.find((m) => m.value === settings.mode)?.label} ·{" "}
              {settings.requireSources
                ? `2+ sources${articles.strictMinimumFacts ? " · " + articles.strictMinimumFacts + "+ facts" : ""}`
                : "1+ source · 4+ facts"}{" "}
              · Internal links {settings.internalLinks ? "on" : "off"}
            </Row>
            <Row
              icon={Palette}
              title="Website design"
              action={configure("design", "Edit design")}
            >
              {customCover
                ? "Custom cover style"
                : articles.pictureCovers
                  ? "Cloudflare picture covers"
                  : "Automatic cover style"}{" "}
              ·{" "}
              {settings.figureBrief?.trim()
                ? "Custom diagrams"
                : "Automatic diagrams"}
              {settings.coverPalette && (
                <div className="mt-1.5 flex gap-1">
                  {Object.entries(settings.coverPalette).map(
                    ([name, color]) => (
                      <span
                        key={name}
                        className="size-4 rounded-sm border"
                        style={{ backgroundColor: color }}
                        title={name + " · " + color}
                      />
                    ),
                  )}
                </div>
              )}
            </Row>
            <Row
              icon={Sparkles}
              title="Advanced models"
              action={
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={projectHref(base, "/settings/connections", {
                    section: "models",
                  })}
                >
                  Manage models <ArrowRight />
                </Link>
              }
            >
              Choose which connected models handle each step.
            </Row>
          </div>
        </div>
      )}
      {manage && panel === "schedule" && (
        <Modal title="Schedule" pending={pending} close={close}>
          <Schedule
            {...action}
            data={content}
            publishing={publishing?.mode}
            submit={scheduleChange}
          />
        </Modal>
      )}
      {manage && panel === "pause" && (
        <PauseAutomation {...action} submit={scheduleChange} />
      )}
      {manage && panel === "resume" && (
        <Confirm
          {...action}
          title="Resume scheduling"
          command={{ action: "resume" }}
          submit={scheduleChange}
          detail={[
            "Resume the saved schedule and any enabled ranking and research checks. Your AI and DataForSEO accounts may be charged.",
            schedule.enabled &&
              schedule.cycle.improvements &&
              "Eligible existing pages may be updated.",
            publishing?.mode === "merge" &&
              "Approved builds may merge and deploy automatically.",
            publishing?.mode === "request" &&
              "Approved builds may open pull requests automatically.",
          ]
            .filter(Boolean)
            .join(" ")}
        />
      )}
      {edit && panel === "github" && (
        <Modal title="GitHub publishing" pending={pending} close={close}>
          <Publishing
            settings={publishing}
            topics={content.items}
            pending={pending}
            error={error}
            save={write}
          />
        </Modal>
      )}
      {edit && (panel === "writing" || panel === "design") && (
        <WritingSettings
          {...action}
          initial={settings}
          strictMinimumFacts={articles.strictMinimumFacts}
          section={panel}
          publishing={publishing}
          pictureCovers={articles.pictureCovers}
          writerDispatch={articles.writerDispatch}
          submit={write}
        />
      )}
    </section>
  );
}
