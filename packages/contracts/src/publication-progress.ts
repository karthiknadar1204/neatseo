import type { ArticleDashboard, ArticleSummary } from "./articles";
import type { ContentDashboard, OverviewSite, OverviewSeo } from "./content";
import type { SetupStep } from "./setup";
import { articleHref, projectHref } from "./project-links";
import { retryTime, stepTitle } from "./article-step";
import { liveLabels, publicationLabels } from "./article-state";

type PublicationProps = {
  base: string;
  data: ContentDashboard;
  site: OverviewSite | null;
  writing: ArticleDashboard | null;
};

const labels = {
  website: "Website analysis",
  repository: "GitHub connection",
  profile: "Business profile",
  keywords: "Keyword research",
  topic: "Topic selection",
  draft: "Article draft",
  review: "Facts and editorial review",
  build: "Website preview",
  publish: "GitHub publication",
  verify: "Live page verification",
};

type Step = keyof typeof labels;
type Action = {
  step: Step;
  label: string;
  detail?: string | null;
  href: string;
  link: string;
  issue?: boolean;
  retry?: boolean;
  next?: string | null;
};

function articleAction(
  article: ArticleSummary,
  base: string,
  editable: boolean,
): Action {
  const {
    id,
    status,
    stage,
    review,
    publicationStatus,
    nativeStatus,
    liveStatus,
  } = article;
  const preview = articleHref(base, id, "preview");
  if (publicationStatus === "merged") {
    const failed = article.deployment === "failure" || liveStatus === "failed";
    return {
      step: "verify",
      label:
        article.deployment === "failure"
          ? "Deployment failed"
          : liveLabels[liveStatus ?? "pending"],
      detail: article.liveReason,
      href: preview,
      link: "View deployment",
      issue: failed,
      retry: failed && !!article.liveNextAt,
      next: article.liveNextAt,
    };
  }
  if (publicationStatus) {
    return {
      step: "publish",
      label:
        publicationStatus === "ready" && article.autoMerge
          ? "Automatic merge pending"
          : publicationLabels[publicationStatus],
      detail: article.publicationReason,
      href: preview,
      link: "View publication",
      issue: ["stale", "blocked", "conflict", "failed"].includes(
        publicationStatus,
      ),
      next: article.publicationNextAt,
    };
  }
  if (nativeStatus || review === "approved") {
    const ready = nativeStatus === "ready";
    const retry =
      nativeStatus === "queued" &&
      !!article.nativeReason &&
      !!article.nativeNextAt;
    const actions = {
      ready: "Preview ready",
      queued: retry ? "Preview retry scheduled" : "Preview queued",
      running: "Building website preview",
      failed: "Preview failed",
      stale: "Preview needs an update",
    };
    return {
      step: ready ? "publish" : "build",
      label: nativeStatus ? actions[nativeStatus] : "Draft approved",
      detail: article.nativeReason,
      href: preview,
      link: nativeStatus ? "View preview" : "Open article",
      issue: nativeStatus === "failed" || nativeStatus === "stale",
      retry,
      next: article.nativeNextAt,
    };
  }
  if (status === "completed") {
    const label = {
      ready: "Awaiting approval",
      blocked: "Editorial changes needed",
      checking: "Checking facts and sources",
      discarded: "Discarded",
    };
    return {
      step: "review",
      label: review ? label[review] : "Draft ready for verification",
      detail: article.reason,
      href: articleHref(base, id, "review"),
      link: editable ? "Review draft" : "View review",
      issue: review === "blocked",
    };
  }
  const next = retryTime(article);
  const retry = status === "queued" && !!next;
  const names = {
    research: "Gathering sources",
    plan: "Planning the article",
    write: "Writing the draft",
    verify: "Checking facts and sources",
  };
  const progress = {
    failed: "Article interrupted",
    uncertain: "Provider response unconfirmed",
    paused: "Article paused",
    queued: retry ? "Retry scheduled" : names[stage],
    running: names[stage],
    waiting: article.taskId ? "Waiting for your agent" : "Waiting to continue",
    cancelled: "Article cancelled",
    parked: "Topic set aside",
  };
  return {
    step: stage === "verify" ? "review" : "draft",
    label: progress[status],
    detail: article.reason || stepTitle(article.step),
    href: articleHref(base, id, "activity"),
    link: "View activity",
    issue: status === "failed" || status === "uncertain",
    next,
    retry,
  };
}

function beforeDraft({ base, data, site }: PublicationProps): Action {
  const { schedule, counts } = data;
  const { cycle } = schedule;
  const run = site?.research;
  const research = {
    step: "keywords",
    link: "View research",
    href: projectHref(base, "/queue", { section: "research" }),
  } as const;
  const queue = {
    step: "topic",
    link: "View queue",
    href: projectHref(base, "/queue"),
  } as const;
  if (cycle.articleId)
    return {
      step: "draft",
      label: "Open article for progress",
      detail: cycle.reason,
      href: articleHref(base, cycle.articleId),
      link: "Open article",
    };
  if (schedule.paused)
    return {
      ...queue,
      label: "Automation paused",
      detail: schedule.pauseReason,
    };
  if (
    cycle.activeResearch ||
    run?.status === "running" ||
    run?.status === "queued"
  )
    return {
      ...research,
      label:
        run?.status === "queued" ? "Research queued" : "Researching keywords",
      detail: run?.step || run?.reason,
      next: run?.status === "queued" ? run.nextAt : null,
    };
  if (schedule.busy)
    return {
      ...queue,
      label: "Checking the next topic",
      next: schedule.nextCheck,
    };
  if (site && data.canManage) {
    const setup = (
      step: Step,
      label: string,
      destination: SetupStep,
      issue: boolean,
    ): Action => ({
      step,
      label,
      issue,
      href: projectHref(base, "/start", { step: destination }),
      link: "View setup",
    });
    if (!site.verified)
      return setup("website", "Verify website ownership", "website", true);
    if (site.inspection === "failed")
      return setup("website", "Website check failed", "website", true);
    if (site.inspection === "pending")
      return setup("website", "Analysing your website", "website", false);
    if (site.github !== "ready") {
      const checking = site.github === "checking" || site.github === "queued";
      return setup(
        "repository",
        checking ? "Checking the repository" : "Check GitHub access",
        "github",
        !checking,
      );
    }
    if (site.inventory === "failed")
      return setup("profile", "Website analysis failed", "website", true);
    if (site.inventory === "scanning")
      return setup("profile", "Reading website pages", "website", false);
    if (!site.providers.model || !site.providers.research)
      return setup("keywords", "Connect research providers", "providers", true);
    if (site.inventory === "profile")
      return setup(
        "profile",
        "Preparing the business profile",
        "website",
        false,
      );
    if (site.google !== "ready")
      return setup("keywords", "Connect Search Console", "google", true);
    if (site.launch?.status === "failed" && !run)
      return setup("keywords", "Launch interrupted", "activate", true);
    if (!site.active && !schedule.enabled && !run && !counts.approved)
      return setup("keywords", "Ready to start research", "activate", false);
  }
  if (counts.approved)
    return {
      ...queue,
      label: data.nextId ? "Next topic ready" : "Waiting for an eligible topic",
      detail: schedule.reason || cycle.reason,
      next: schedule.enabled ? schedule.nextCheck : null,
    };
  if (run?.status === "failed")
    return {
      ...research,
      label: "Research interrupted",
      detail: run.reason,
      issue: true,
      next: schedule.refill ? schedule.researchAt : null,
    };
  return {
    ...research,
    label:
      cycle.stage === "blocked"
        ? "Research blocked"
        : cycle.lastResearchAt
          ? "Waiting for a qualifying topic"
          : schedule.refill
            ? "Research scheduled"
            : "Start keyword research",
    detail: run?.reason || cycle.reason,
    issue: cycle.stage === "blocked",
    next: schedule.refill ? schedule.researchAt : null,
  };
}

export function firstPublication(
  props: PublicationProps,
  seo: OverviewSeo | null,
) {
  const { data, site } = props;
  const { cycle } = data.schedule;
  if (cycle.verified || seo?.releases.length) return null;
  return site ||
    seo ||
    cycle.articleId ||
    data.counts.total ||
    cycle.activeResearch ||
    !data.canManage
    ? publicationProgress(props)
    : null;
}

export function publicationProgress(props: PublicationProps) {
  const { data, writing, site, base } = props;
  const { cycle } = data.schedule;
  const article = writing?.articles.find((a) => a.id === cycle.articleId);
  const action = article
    ? articleAction(article, base, !!writing?.editable)
    : beforeDraft(props);
  const preview =
    !!article?.publicationStatus || article?.nativeStatus === "ready";
  const done: Record<Step, boolean | undefined> = {
    website: site ? site.verified && site.inspection === "complete" : undefined,
    repository: site ? site.github === "ready" : undefined,
    profile: site ? site.inventory === "ready" : undefined,
    keywords:
      !!cycle.lastResearchAt ||
      data.counts.measured > 0 ||
      site?.research?.status === "completed",
    topic: !!cycle.articleId,
    draft: article?.stage === "verify" || article?.status === "completed",
    review:
      article?.review === "approved" || !!article?.nativeStatus || preview,
    build: preview,
    publish: article?.publicationStatus === "merged",
    verify: cycle.verified > 0,
  };
  const steps = (Object.keys(labels) as Step[])
    .filter((step) => done[step] !== undefined)
    .map((step) => ({
      label: labels[step],
      done: done[step],
      current: step === action.step && !done[step],
    }));
  return { steps, action, title: article?.title || article?.keyword };
}
