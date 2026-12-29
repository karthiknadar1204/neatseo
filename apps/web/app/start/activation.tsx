"use client";

import {
  launchAutomation,
  type LaunchAutomation,
  type SetupLaunch,
  type SetupState,
} from "@repo/contracts";
import {
  ArrowUpRight,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  FileText,
  GitBranch,
  LoaderCircle,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useOptimistic, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { stepTitle } from "@repo/contracts";
import { useMutation } from "../dashboard/mutation";
import { time } from "../dashboard/providers/format";
import { Choice } from "../dashboard/search/keywords/market";
import { articleHref, projectHref } from "../routes";
import { checks } from "./checks";
import { projectAPI, setupPath, steps } from "./paths";
import { Monitoring, type MonitoringStatus } from "./monitoring";
import type { MonitoringPlan } from "../ai-visibility/planner-schedules";
import { usd } from "../dashboard/providers/format";

const stage = {
  website: "Website scan",
  profile: "Business profile",
  repository: "Repository analysis",
  research: "Topic research",
  writing: "Writing",
  publishing: "Publishing",
  live: "Live article",
};
const errors = {
  MONITORING_ACTIVE:
    "Monitoring is already active. Refresh to see the existing schedule.",
  QUOTE_CHANGED:
    "The channel or price changed. Edit your monitoring plan for a fresh estimate.",
  QUOTE_EXPIRED:
    "The monitoring quote expired. Edit the plan for a new estimate.",
  APPROVAL_CHANGED:
    "The monitoring plan changed. Review the channels and limit again.",
  CONNECTION_UNAVAILABLE: "Verify the monitoring connection in Providers.",
  ROUTE_UNAVAILABLE:
    "A selected monitoring channel is unavailable. Edit the plan to choose another.",
  RESEARCH_NOT_READY:
    "Review the website profile, repository and research providers.",
  REQUEST_CONFLICT: "Research is already running for this project.",
  SETUP_INTERRUPTED: "Setup was interrupted. Enable automation to retry.",
  INVENTORY_FAILED:
    "Retry the website scan in the Website step before continuing.",
  NATIVE_REPOSITORY:
    "Check the publishing destination and repository permissions, then resume any paused schedule.",
  SETUP_CHANGED:
    "Your connections changed. Review them again before activating.",
  GITHUB_CI_ACCESS:
    "Give the GitHub App read access to Checks and Commit statuses, or choose pull requests only.",
  GITHUB_MERGE_DISABLED:
    "Enable a merge method in the repository settings or choose pull requests only.",
  SETUP_INCOMPLETE: "Finish the required connections before activation.",
  SETUP_OFFLINE:
    "Automation is offline. Try again when the service is available.",
  SETUP_MARKET:
    "Choose a supported country and language under Edit preferences.",
  GOOGLE_RECONNECT: "Reconnect your Google account.",
  GOOGLE_UNAVAILABLE: "Google reporting is unavailable. Check your connection.",
  GOOGLE_RETRY: "Google is temporarily unavailable. Try again later.",
};

function Requirements({ site }: { site: SetupState }) {
  const items = checks(site);
  const missing = steps.filter(({ id }) => id !== "activate" && !items[id].ok);
  if (!missing.length) {
    return site.canActivate ? null : (
      <p role="status" className="text-chart-4">
        {errors.SETUP_OFFLINE}
      </p>
    );
  }
  return (
    <section className="grid gap-2">
      <h2 className="flex items-center gap-2 font-medium">
        <CircleAlert className="size-4 text-chart-4" />
        Finish setup to start research
      </h2>
      <ul
        className="divide-y rounded-xl border"
        aria-label="Launch requirements"
      >
        {missing.map(({ id, label }) => (
          <li key={id}>
            <Link
              prefetch={false}
              href={setupPath(site, id)}
              className="flex items-center gap-3 rounded-lg px-4 py-2.5 hover:bg-muted"
            >
              <span className="grid min-w-0 flex-1 items-baseline gap-0.5 sm:grid-cols-[7rem_1fr]">
                <span className="font-medium">{label}</span>
                <span className="text-[13px] text-muted-foreground">
                  {items[id].message}
                </span>
              </span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const launchStatuses = {
  queued: { icon: Clock3, label: "Queued" },
  running: { icon: LoaderCircle, label: "In progress" },
  waiting: { icon: Clock3, label: "Waiting" },
  complete: { icon: CircleCheck, label: "Complete" },
  failed: { icon: CircleAlert, label: "Needs attention" },
};

function LaunchProgress({
  launch,
  base,
}: {
  launch: SetupLaunch;
  base: string;
}) {
  const { research, article, status } = launch;
  const { icon: Icon, label } = launchStatuses[status];
  return (
    <section
      aria-label="Setup progress"
      aria-live="polite"
      className="grid min-w-0 gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-medium">
          {launch.recurring
            ? "First publication"
            : research
              ? "First research run"
              : "Setup progress"}
        </h2>
        <Badge
          variant={status === "failed" ? "destructive" : "secondary"}
          className="h-6 gap-1.5"
        >
          <Icon
            className={
              status === "running" ? "motion-safe:animate-spin" : undefined
            }
          />
          {label}
        </Badge>
      </div>
      {article ? (
        <div className="grid min-w-0 gap-2">
          <Link
            href={articleHref(base, article.id)}
            className="group flex min-w-0 items-start gap-3 rounded-xl border bg-card p-4 hover:border-muted-foreground/50"
          >
            <FileText className="mt-0.5 size-5 shrink-0 text-chart-1" />
            <span className="grid min-w-0 flex-1 gap-1.5">
              <span className="font-medium">{article.title}</span>
              <span className="text-[13px] text-muted-foreground">
                {stepTitle(article.detail)}
              </span>
              {article.nextCheck && (
                <time
                  className="text-xs text-muted-foreground"
                  dateTime={article.nextCheck}
                >
                  Next check {time(article.nextCheck)}
                </time>
              )}
            </span>
            <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
          </Link>
          {article.url && (
            <a
              className="inline-flex w-fit items-center gap-1 text-chart-1 hover:underline"
              href={article.url}
              target="_blank"
              rel="noreferrer"
            >
              Open published page <ArrowUpRight className="size-4" />
            </a>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            {launch.stage === "research"
              ? research?.step || stage.research
              : stage[launch.stage]}
          </p>
          {launch.recurring && (
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={projectHref(base, "/queue")}
            >
              View queue
            </Link>
          )}
        </div>
      )}
      {launch.error && (
        <p role="alert" className="text-destructive">
          {errors[launch.error as keyof typeof errors] ??
            "Check your connections and refresh to see the latest progress."}
        </p>
      )}
      {research && (
        <div className="grid min-w-0 gap-2 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {research.status === "completed" && (
              <p className="text-muted-foreground">
                <span className="font-medium text-foreground">
                  {research.passed}
                </span>{" "}
                of {research.measured}{" "}
                {research.measured === 1 ? "keyword" : "keywords"} passed the
                research checks.
              </p>
            )}
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={projectHref(base, "/queue", { section: "research" })}
            >
              <Search /> View research
            </Link>
          </div>
          {!launch.recurring && (
            <p className="text-[13px] text-muted-foreground">
              This one-time run covers research only.
            </p>
          )}
          {research.reason && (
            <p className="text-[13px] text-muted-foreground">
              {research.reason}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function Option({
  title,
  detail,
  checked,
  disabled,
  change,
}: {
  title: string;
  detail: string;
  checked: boolean;
  disabled: boolean;
  change: (checked: boolean) => void;
}) {
  const description = useId();
  return (
    <Label className="cursor-pointer items-start gap-3 py-3 leading-5">
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        aria-label={title}
        aria-describedby={description}
        onCheckedChange={change}
      />
      <span className="grid gap-0.5">
        {title}
        <span
          id={description}
          className="text-[13px] font-normal text-muted-foreground"
        >
          {detail}
        </span>
      </span>
    </Label>
  );
}

const frequency = Array.from({ length: 7 }, (_, i) => ({
  value: i + 1,
  label: i + 1 + " per week",
}));
const destinations: { value: LaunchAutomation["publishing"]; label: string }[] =
  [
    { value: "merge", label: "Merge automatically" },
    { value: "request", label: "Open pull requests" },
    { value: "manual", label: "Publish manually" },
  ];
const permissions = {
  merge:
    "Neatseo can open and merge pull requests after checks pass. This can deploy changes to your live site.",
  request: "Neatseo can open pull requests. You decide when to merge them.",
  manual: "You decide when to open and merge each pull request.",
};

function useSchedule(site: SetupState) {
  const savedReview = site.preferences.review;
  const draftKey = [
    "neatseo.setup",
    site.workspaceId,
    site.projectId,
    site.repository?.repositoryId,
    site.repository?.branch,
  ].join(".");
  const [policy, setPolicy] = useState<LaunchAutomation>({
    recurring: true,
    publishing: site.activationPublishing,
    articlesPerWeek: 1,
    ranking: true,
    improvements: false,
    research: true,
    review: savedReview,
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
        const draft = launchAutomation.safeParse(saved?.policy ?? saved);
        if (draft.success)
          setPolicy({
            ...draft.data,
            review:
              saved.savedReview === savedReview
                ? draft.data.review
                : savedReview,
          });
      } catch {
        return;
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [draftKey, savedReview]);
  function choose(changes: Partial<LaunchAutomation>) {
    const next = { ...policy, ...changes };
    setPolicy(next);
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ policy: next, savedReview }),
      );
    } catch {
      return;
    }
  }
  return { policy, choose, draftKey };
}

export function Activation({
  site,
  monitoring,
}: {
  site: SetupState;
  monitoring?: MonitoringStatus;
}) {
  const router = useRouter();
  const { run, pending, error, clearError } = useMutation();
  const [selected, setSelected] = useState<MonitoringPlan>();
  const [expired, setExpired] = useState(false);
  const plan =
    !site.active &&
    monitoring?.items &&
    !monitoring.items.some((item) => item.status === "active")
      ? selected
      : undefined;
  useEffect(() => {
    if (!plan) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(plan.quote.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [plan]);
  const { policy, choose, draftKey } = useSchedule(site);
  const { publishing, articlesPerWeek, ranking, improvements, research } =
    policy;
  const { launch, repository, preferences } = site;
  const [activeReview, setActiveReview] = useOptimistic(preferences.review);
  const [action, setAction] = useState<
    "review" | "research" | "schedule" | null
  >(null);
  const base = setupPath(site);
  function changeReview(review: boolean) {
    if (!site.active) return choose({ review });
    setAction("review");
    run(async (send) => {
      setActiveReview(review);
      await send(projectAPI(site) + "/setup", "PATCH", { review }, errors);
      router.refresh();
    });
  }
  function activate(recurring: boolean) {
    setAction(recurring ? "schedule" : "research");
    const automation = recurring ? policy : undefined;
    run(async (send) => {
      try {
        const response = await send(
          projectAPI(site) + "/setup/activate",
          "POST",
          {
            revision: site.revision,
            firstResearch: true,
            automation,
            monitoring: recurring ? plan?.input : undefined,
          },
          errors,
        );
        const accepted: SetupState = await response.json();
        if (
          !accepted.launch ||
          accepted.projectId !== site.projectId ||
          accepted.workspaceId !== site.workspaceId ||
          accepted.launch.status === "failed"
        )
          throw new Error(
            "Launch did not start. Check your connections and retry.",
          );
      } catch (failure) {
        router.refresh();
        throw failure;
      }
      try {
        sessionStorage.removeItem(draftKey);
      } finally {
        router.replace(projectHref(base, "/dashboard"));
      }
    });
  }

  const failure = error && (
    <p role="alert" className="text-destructive">
      {error}
    </p>
  );
  const review = (
    <div>
      <Option
        checked={site.active ? activeReview : policy.review}
        disabled={pending}
        change={changeReview}
        title="Review articles before publication"
        detail={
          pending && action === "review"
            ? "Saving your review preference…"
            : "If you turn this off, drafts that pass editorial checks move forward automatically. GitHub changes still require your permission through the publishing setting."
        }
      />
      {action === "review" && failure}
    </div>
  );
  const visibility = monitoring && (
    <Monitoring
      site={site}
      status={monitoring}
      plan={plan}
      expired={!!plan && expired}
      select={(next) => {
        clearError();
        setExpired(false);
        setSelected(next);
      }}
    />
  );
  return (
    <div className="grid min-w-0 gap-6 text-sm leading-relaxed wrap-anywhere">
      {!site.active && <Requirements site={site} />}
      {launch && <LaunchProgress launch={launch} base={base} />}
      {site.active ? (
        <div className="grid gap-1">
          {visibility}
          {review}
        </div>
      ) : (
        <>
          <fieldset disabled={pending} className="grid min-w-0 gap-3">
            <legend className="mb-4 text-base font-medium">
              Article schedule
            </legend>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 [&_[data-slot=select-trigger]]:w-full [&_[data-slot=select-trigger][data-size=default]]:h-10">
              <div className="grid min-w-0 gap-1.5">
                <span className="text-[13px] text-muted-foreground">
                  Articles per week
                </span>
                <Choice
                  title="Articles per week"
                  options={frequency}
                  value={articlesPerWeek}
                  choose={(articlesPerWeek) => choose({ articlesPerWeek })}
                />
              </div>
              <div className="grid min-w-0 gap-1.5">
                <span className="text-[13px] text-muted-foreground">
                  GitHub publishing
                </span>
                <Choice
                  title="GitHub publishing"
                  options={destinations}
                  value={publishing}
                  choose={(publishing) => choose({ publishing })}
                />
              </div>
            </div>
            <div className="grid divide-y">
              {review}
              <Option
                checked={research !== false}
                disabled={pending}
                change={(research) => choose({ research })}
                title="Automatically research new topics"
                detail={
                  research !== false
                    ? "Research starts at launch and refills your queue as needed."
                    : "Research runs once. Writing pauses when the queue runs out."
                }
              />
              <Option
                checked={ranking}
                disabled={pending}
                change={(ranking) => choose({ ranking })}
                title="Check rankings weekly"
                detail={
                  ranking
                    ? "Track search positions using your DataForSEO credits."
                    : "Scheduled ranking checks will be off."
                }
              />
              <Option
                checked={improvements}
                disabled={pending}
                change={(improvements) => choose({ improvements })}
                title="Include updates to existing pages"
                detail={
                  improvements
                    ? "Neatseo can revise existing pages as well as write new articles."
                    : "Neatseo will only create new articles."
                }
              />
            </div>
            {visibility}
            <div className="grid gap-3 rounded-xl border bg-card p-4">
              {repository && (
                <div className="grid gap-1.5" aria-live="polite">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                    {repository.fullName}
                    <span className="inline-flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground">
                      <GitBranch className="size-3.5 shrink-0" />
                      {repository.branch}
                    </span>
                  </div>
                  <p>
                    {policy.review
                      ? "You approve each draft."
                      : "Drafts that pass editorial checks are approved automatically."}{" "}
                    {permissions[publishing]}
                  </p>
                </div>
              )}
              <p className="text-[13px] text-muted-foreground">
                SEO costs vary with keywords, sources and writing volume. Your
                AI provider and DataForSEO bill you directly. Selected
                repository files may be sent to your AI provider to prepare
                pages. Pause automation in Settings.
              </p>
              {plan && !expired && (
                <p className="text-[13px]">
                  You also approve recurring AI checks up to{" "}
                  {usd(plan.input.monthlyLimitMicros)} per month. This limit
                  covers monitoring only.
                </p>
              )}
              <Button
                size="lg"
                className="h-10 px-5 sm:justify-self-start"
                disabled={pending || !site.canActivate || (!!plan && expired)}
                onClick={() => activate(true)}
              >
                {pending && action === "schedule" && (
                  <LoaderCircle className="motion-safe:animate-spin" />
                )}
                {plan ? "Enable SEO and AI monitoring" : "Enable automation"}
              </Button>
              {action === "schedule" && failure}
            </div>
          </fieldset>
          {!plan && (
            <div className="flex flex-wrap items-center gap-4 border-t pt-5">
              <div className="grid min-w-0 flex-1 basis-72 gap-1">
                <h2 className="font-medium">Research only</h2>
                <p className="text-[13px] text-muted-foreground">
                  This starts one research run when your profile is ready.
                  Provider charges may apply. This does not enable recurring
                  research. No articles will be written or published by this
                  run.
                </p>
              </div>
              <Button
                variant="outline"
                size="lg"
                className="w-full sm:w-auto"
                disabled={pending || !site.canActivate}
                onClick={() => activate(false)}
              >
                {pending && action === "research" && (
                  <LoaderCircle className="motion-safe:animate-spin" />
                )}
                Run research once
              </Button>
              {action === "research" && failure}
            </div>
          )}
        </>
      )}
    </div>
  );
}
