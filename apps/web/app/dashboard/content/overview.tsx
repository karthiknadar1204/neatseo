import type {
  ArticleDashboard,
  ContentDashboard,
  ContentItem,
  ContentOverview,
} from "@repo/contracts";
import { ArrowUpRight, ChevronRight, FileText, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { articleHref, projectHref } from "@/app/routes";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "@/app/dashboard/placeholders";
import { time, usd } from "../providers/format";
import { amount, dateLabel } from "../search/performance";
import { ArticleStatus } from "./article-rows";
import { Attention } from "./attention";
import { Calendar } from "./calendar";
import { queueSummary } from "./idea";
import { firstPublication } from "@repo/contracts";
import { FirstPublication } from "./first-publication";
import { SeoMilestones } from "./seo-milestones";
import { SeoPerformance } from "./seo-performance";
import { TopPosts } from "./top-posts";

type Props = {
  data: ContentDashboard;
  writing: ArticleDashboard | null;
  overview: ContentOverview | null | undefined;
  base: string;
  inspect: (item: ContentItem) => void;
  configureWriting: () => void;
  suggest: () => void;
  check: ReactNode;
  activity: ReactNode;
};

function SectionLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      prefetch={false}
      href={href}
      className={buttonVariants({
        variant: "ghost",
        size: "sm",
        className: "text-muted-foreground",
      })}
    >
      {children}
      <ChevronRight />
    </Link>
  );
}

const shortDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function RecentArticles({
  writing,
  overview,
  base,
}: Pick<Props, "writing" | "overview" | "base">) {
  const visible = (writing?.articles ?? []).filter(
    (a) =>
      !a.superseded && a.status !== "cancelled" && a.review !== "discarded",
  );
  const releases = overview?.seo?.releases;
  const latest = releases?.length
    ? [...releases]
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        .slice(0, 3)
    : visible.slice(0, 3).map((a) => ({
        id: a.id,
        title: a.title || a.keyword,
        publishedAt: null,
      }));
  return (
    <section className="min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <h2>{releases?.length ? "Latest publications" : "Recent articles"}</h2>
        <SectionLink href={projectHref(base, "/articles")}>
          All articles
        </SectionLink>
      </header>
      {!writing && (
        <p role="alert" className="py-4 text-sm">
          Article details are unavailable.
        </p>
      )}
      {writing && !latest.length && (
        <p className="py-4 text-sm text-muted-foreground">
          Your first draft will appear here when writing starts.
        </p>
      )}
      <ul className="divide-y">
        {latest.map((row) => {
          const article = visible.find((a) => a.id === row.id);
          const stats = article?.stats;
          return (
            <li key={row.id}>
              <Link
                prefetch={false}
                className="group flex min-w-0 items-center gap-3 py-4 text-sm"
                href={articleHref(base, row.id)}
              >
                <FileText className="size-4 shrink-0 text-muted-foreground max-sm:hidden" />
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <span className="font-medium wrap-anywhere group-hover:text-chart-1">
                    {row.title}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {article && <ArticleStatus article={article} />}
                    {row.publishedAt
                      ? dateLabel(row.publishedAt.slice(0, 10))
                      : article && time(article.updatedAt)}
                  </div>
                </div>
                {row.publishedAt && stats && stats.clicks28d != null && (
                  <div className="grid shrink-0 gap-1 text-right text-xs tabular-nums">
                    <span>{amount(stats.clicks28d)} clicks</span>
                    <span className="text-muted-foreground">
                      {stats.impressions28d != null
                        ? amount(stats.impressions28d) + " impressions · "
                        : ""}
                      {stats.days} days
                    </span>
                  </div>
                )}
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Upcoming({
  data,
  inspect,
  base,
  suggest,
  check,
}: Pick<Props, "data" | "inspect" | "base" | "suggest" | "check">) {
  const { schedule, items, counts, nextId } = data;
  const { cycle, replenishment } = schedule;
  const queue = projectHref(base, "/queue");
  const upcoming = items
    .filter((i) => i.status === "approved" && !i.startedAt && !i.blocked)
    .sort((a, b) => Number(b.id === nextId) - Number(a.id === nextId))
    .slice(0, 3);
  return (
    <aside className="grid min-w-0 content-start gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2>Up next</h2>
        <div className="flex flex-wrap items-center gap-1">
          {check}
          <SectionLink href={queue}>View queue</SectionLink>
        </div>
      </header>
      <Card className="min-w-0 gap-0 px-4 py-1">
        {!upcoming.length && (
          <p className="py-4 text-sm text-muted-foreground">
            {cycle.activeResearch
              ? "Research is running. Eligible topics will appear here."
              : counts.approved
                ? "No approved topics are currently eligible."
                : "No approved topics are waiting."}
          </p>
        )}
        <ol className="divide-y">
          {upcoming.map((item, i) => (
            <li key={item.id}>
              <Button
                variant="ghost"
                className="h-auto w-full items-start justify-start gap-3 rounded-none px-0 py-3 text-left whitespace-normal hover:bg-transparent hover:text-chart-1"
                onClick={() => inspect(item)}
              >
                <span className="flex min-h-9 min-w-14 shrink-0 items-center justify-center rounded-lg bg-muted px-2 text-xs font-medium tabular-nums">
                  {schedule.enabled && !schedule.paused && item.expectedAt ? (
                    <time
                      dateTime={item.expectedAt}
                      title={time(item.expectedAt)}
                    >
                      {shortDate.format(new Date(item.expectedAt))}
                    </time>
                  ) : (
                    String(i + 1).padStart(2, "0")
                  )}
                </span>
                <span className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
                  <span>{item.title}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {[
                      schedule.paused
                        ? "Paused"
                        : !schedule.enabled || !item.expectedAt
                          ? "Unscheduled"
                          : null,
                      item.volume != null &&
                        amount(item.volume) + " searches/mo",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <ChevronRight className="self-center text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-xs text-muted-foreground">
          <span>{queueSummary(counts)}</span>
          {data.canManage && (
            <Button
              size="xs"
              variant="ghost"
              className="text-foreground"
              onClick={suggest}
            >
              <Plus />
              Suggest topic
            </Button>
          )}
        </div>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <Link
          prefetch={false}
          href={projectHref(base, "/queue", { section: "research" })}
          className="flex items-center gap-1 text-foreground hover:underline"
        >
          Topic research <ArrowUpRight className="size-3.5" />
        </Link>
        <span
          className="wrap-anywhere"
          title={
            cycle.lastResearchAt
              ? "Last run · " + time(cycle.lastResearchAt)
              : undefined
          }
        >
          {replenishment.state === "scheduled" && replenishment.nextAt ? (
            <time
              dateTime={replenishment.nextAt}
              title={time(replenishment.nextAt)}
            >
              Next check · {shortDate.format(new Date(replenishment.nextAt))}
            </time>
          ) : (
            replenishment.reason
          )}
          {replenishment.state === "backoff" &&
            replenishment.nextAt &&
            " Next check · " + time(replenishment.nextAt)}
        </span>
      </div>
    </aside>
  );
}

export function Overview(props: Props) {
  const { data, writing, base, inspect, overview, configureWriting, activity } =
    props;
  const { schedule } = data;
  const { cycle } = schedule;
  const seo = overview?.seo ?? null;
  const site = overview?.site ?? null;
  const activityHref = projectHref(base, "/dashboard", { section: "activity" });
  const first = firstPublication({ data, writing, site, base }, seo);
  return (
    <section aria-label="Content overview" className="grid min-w-0 gap-7">
      {overview === null && (
        <p role="alert" className="text-sm text-destructive">
          Connection status and search history are unavailable. Refresh Overview
          to try again.
        </p>
      )}
      {overview === undefined ? (
        <Placeholder shape="form" label="Loading website progress" />
      ) : (
        <>
          <Attention
            data={data}
            writing={writing}
            base={base}
            setup={site}
            primary={first?.action.href}
            seo={seo}
          />
          {first && <FirstPublication progress={first} schedule={schedule} />}
          {schedule.paused &&
            schedule.pauseReason &&
            schedule.pauseReason !== first?.action.detail && (
              <p role="status" className="text-sm text-muted-foreground">
                Automation paused · {schedule.pauseReason}
              </p>
            )}
          {overview && !seo && data.canManage && (
            <Link
              href={projectHref(base, "/start")}
              prefetch={false}
              className={buttonVariants({
                variant: "outline",
                className: "w-fit",
              })}
            >
              Set up your website <ChevronRight />
            </Link>
          )}
        </>
      )}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]">
        <Upcoming {...props} />
        <section className="grid min-w-0 gap-3">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2>Publishing calendar</h2>
            <SectionLink
              href={projectHref(base, "/queue", { section: "calendar" })}
            >
              Calendar
            </SectionLink>
          </header>
          <Calendar data={data} inspect={inspect} month={false} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-xs text-muted-foreground">
            <span>{cycle.verified} verified live</span>
            <span>{cycle.pendingReview} in review</span>
            <Link
              href={activityHref}
              prefetch={false}
              className="hover:text-foreground"
            >
              <span title={usd(cycle.costMicros)}>
                {cycle.costMicros > 0 && cycle.costMicros < 10000
                  ? "<$0.01"
                  : "$" + (cycle.costMicros / 1_000_000).toFixed(2)}{" "}
                recorded cost
              </span>
            </Link>
          </div>
        </section>
      </div>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,28rem),1fr))] items-start gap-6 empty:hidden">
        {(!first?.title ||
          !writing ||
          writing.articles.filter(
            (a) =>
              !a.superseded &&
              a.status !== "cancelled" &&
              a.review !== "discarded",
          ).length > 1) && <RecentArticles {...props} />}
        {overview && <TopPosts posts={overview.posts} base={base} />}
      </div>
      {seo && (
        <>
          <SeoPerformance seo={seo} base={base} />
          <SeoMilestones seo={seo} base={base} />
        </>
      )}
      <section className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <h2>Recent activity</h2>
          <SectionLink href={activityHref}>Full history</SectionLink>
        </header>
        {activity}
      </section>
      {data.canManage && (
        <div className="flex flex-wrap items-center gap-4 border-t pt-4 text-sm">
          {writing?.editable && (
            <Button
              variant="link"
              className="h-auto p-0 text-foreground"
              onClick={configureWriting}
            >
              Writing settings
            </Button>
          )}
          <Link
            prefetch={false}
            href={projectHref(base, "/analytics", { section: "keywords" })}
            className="hover:underline"
          >
            Rank tracking
          </Link>
        </div>
      )}
    </section>
  );
}
