import type {
  ArticleDashboard,
  ArticleSummary,
  ContentDashboard,
  OverviewSeo,
  OverviewSite,
  SetupStep,
} from "@repo/contracts";
import { ChevronDown, ChevronRight, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { articleHref, projectHref } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { publicationLabels } from "@repo/contracts";

type Props = {
  data: ContentDashboard;
  primary: string | undefined;
  writing: ArticleDashboard | null;
  setup: OverviewSite | null;
  seo: OverviewSeo | null;
  base: string;
};

type Issue = { title: string; detail: string; href: string };

function articleIssue(article: ArticleSummary, base: string, manual: boolean) {
  if (article.superseded || article.review === "discarded") return;
  const issue = (
    title: string,
    tab: "preview" | "activity" | "review",
  ): Issue => ({
    title,
    detail: article.title || article.keyword,
    href: articleHref(base, article.id, tab),
  });
  const publication = article.publicationStatus;
  if (article.liveStatus) {
    if (
      article.liveStatus === "live" ||
      article.liveStatus === "removed" ||
      article.liveStatus === "rolled-back"
    )
      return;
    if (article.deployment === "failure")
      return issue("Deployment failed", "preview");
    if (article.liveStatus === "failed")
      return issue("Live page verification failed", "preview");
    return;
  }
  if (publication) {
    if (["failed", "conflict", "stale", "blocked"].includes(publication))
      return issue(publicationLabels[publication], "preview");
    if (publication === "ready" && article.autoMerge === false)
      return issue("Pull request ready to merge", "preview");
    return;
  }
  if (article.nativeStatus === "failed" || article.nativeStatus === "stale")
    return issue("Check the website build", "preview");
  if (manual && article.nativeStatus === "ready")
    return issue("Preview ready for publication", "preview");
  if (article.status === "uncertain")
    return issue(
      "Confirm provider usage before retrying",
      article.stage === "verify" ? "review" : "activity",
    );
  if (article.status === "failed")
    return issue("Article interrupted", "activity");
  if (article.status === "paused") return issue("Article paused", "activity");
  if (article.status !== "completed") return;
  if (article.review === "blocked")
    return issue("Editorial checks blocked this draft", "review");
  if (article.review === "ready") return issue("Awaiting approval", "review");
}

const repositories = {
  missing: "Connect the repository that serves this website.",
  disabled: "Ask your administrator to enable the GitHub App.",
  read_only: "Grant write access to contents and pull requests.",
  mismatch: "Select the repository that matches this website.",
  changed: "Confirm the changed repository and run a new build.",
  revoked: "Reconnect the GitHub App to restore access.",
  unknown: "Check the repository match, article folder and build.",
  ready: null,
  queued: null,
  checking: null,
} satisfies Record<OverviewSite["github"], string | null>;

const search = {
  missing: "Connect Search Console to track visits from Google.",
  connected: "Select the Search Console property for this website.",
  mismatch: "Choose a property that matches this website.",
  revoked: "Reconnect your Google account to restore search data.",
  unknown: "Check access to your Search Console property.",
  ready: null,
} satisfies Record<OverviewSite["google"], string | null>;

function setupIssues({ base, setup, seo, data }: Props): Issue[] {
  const { blockers, cycle } = data.schedule;
  if (!data.canManage) return [];
  const issues: Issue[] = [];
  function add(step: SetupStep, title: string, detail: string) {
    issues.push({ title, detail, href: projectHref(base, "/start", { step }) });
  }
  if (setup) {
    const { providers, github, google, inventory, inspection, research } =
      setup;
    if (!setup.verified)
      add(
        "website",
        "Verify ownership",
        "Confirm the domain with a DNS record or website file.",
      );
    else if (inspection === "failed" || inventory === "failed")
      add(
        "website",
        "Website analysis stopped",
        "Check the website scan and business profile.",
      );
    const repository = repositories[github];
    if (repository) add("github", "GitHub", repository);
    if (!providers.model || !providers.research) {
      const missing = [
        !providers.model && "AI model access",
        !providers.research && "DataForSEO credentials",
      ].filter(Boolean);
      add(
        "providers",
        "Provider access",
        "Verify " + missing.join(" and ") + ".",
      );
    }
    const googleIssue = search[google];
    if (googleIssue) add("google", "Google", googleIssue);
    else if (seo?.link?.status === "failed")
      add(
        "google",
        "Search Console sync failed",
        "Check the connection and retry the import.",
      );
    if (research?.status === "failed" && !cycle.activeResearch)
      issues.push({
        title: "Keyword research stopped",
        detail: "Check the latest run before starting research again.",
        href: projectHref(base, "/queue", { section: "research" }),
      });
    else if (
      !issues.length &&
      setup.launch?.status === "failed" &&
      !research &&
      !cycle.verified
    )
      add(
        "activate",
        "Launch interrupted",
        "Check the last run and restart automation.",
      );
  }
  if (
    !issues.length &&
    blockers.length &&
    !cycle.activeResearch &&
    setup?.github !== "checking" &&
    setup?.github !== "queued" &&
    setup?.inventory !== "scanning" &&
    setup?.inventory !== "profile"
  )
    issues.push({
      title: "Research setup",
      detail: blockers.join(" "),
      href: projectHref(base, "/queue", { section: "research" }),
    });
  return issues;
}

export function Attention(props: Props) {
  const { base, data, writing } = props;
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const issues: Issue[] = [];
  if (writing) {
    const manual = writing.publishing?.mode === "manual";
    for (const article of writing.articles) {
      const issue = articleIssue(article, base, manual);
      if (issue) issues.push(issue);
    }
  }
  issues.push(...setupIssues(props));
  for (const warning of data.schedule.cycle.warnings)
    issues.push({
      title: "Publishing",
      detail: warning,
      href: projectHref(base, "/articles"),
    });
  if (
    !issues.length ||
    (issues.length === 1 && issues[0]?.href === props.primary)
  )
    return null;
  const visible = expanded ? issues : issues.slice(0, 2);
  return (
    <Card
      role="region"
      aria-label="Needs attention"
      className="min-w-0 gap-0 bg-chart-4/5 px-4 py-0 ring-chart-4/25"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-chart-4">
          <CircleAlert className="size-4" aria-hidden />
          Needs attention
        </h2>
        {issues.length > 2 && (
          <Button
            variant="ghost"
            size="xs"
            aria-controls={listId}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Show all " + issues.length}
            <ChevronDown
              aria-hidden
              className={expanded ? "rotate-180" : undefined}
            />
          </Button>
        )}
      </div>
      <ul id={listId} className="divide-y divide-chart-4/15">
        {visible.map(({ title, detail, href }) => (
          <li key={href + title + detail}>
            <Link
              href={href}
              prefetch={false}
              className="group flex min-w-0 items-center justify-between gap-3 rounded-sm py-3 focus-visible:outline-ring"
            >
              <span className="min-w-0 wrap-anywhere">
                <span className="font-medium group-hover:underline">
                  {title}
                </span>{" "}
                <span className="text-muted-foreground">· {detail}</span>
              </span>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
              />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
