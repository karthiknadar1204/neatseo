"use client";

import type {
  ContentDashboard,
  ContentOverview,
  OverviewEvent,
} from "@repo/contracts";
import {
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Dot,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { articleHref, projectHref } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Placeholder } from "@/app/dashboard/placeholders";
import { cn } from "@/lib/utils";

const states = {
  success: {
    icon: Check,
    label: "Completed",
    color: "bg-chart-3/10 text-chart-3",
  },
  attention: {
    icon: CircleAlert,
    label: "Needs attention",
    color: "bg-chart-4/10 text-chart-4",
  },
  pending: {
    icon: Clock3,
    label: "Pending",
    color: "bg-muted text-muted-foreground",
  },
  info: { icon: Dot, label: "Update", color: "bg-muted text-muted-foreground" },
};

const filters = [
  { value: "all", label: "All milestones" },
  { value: "attention", label: "Needs attention" },
  { value: "pending", label: "Pending" },
  { value: "success", label: "Completed" },
  { value: "queue", label: "Queue changes" },
];

function destination(base: string, event: OverviewEvent) {
  switch (event.target) {
    case "article":
      return event.articleId
        ? articleHref(base, event.articleId, event.tab ?? "activity")
        : null;
    case "research":
      return projectHref(base, "/queue", { section: "research" });
    case "queue":
      return projectHref(base, "/queue");
    case "website":
      return projectHref(base, "/settings");
    case "analytics":
      return projectHref(base, "/analytics");
    case "connections":
    case "github":
    case "google":
      return projectHref(base, "/settings/" + event.target);
  }
}

function queueEvents(data: ContentDashboard, base: string) {
  const topics = new Map(data.items.map((item) => [item.id, item.title]));
  return data.activity.map(({ at, text, ideaId }, i) => ({
    id: "queue-" + at + "-" + i,
    at,
    title: text,
    detail: ideaId ? (topics.get(ideaId) ?? "") : "",
    status: "info" as const,
    target: "queue" as const,
    href:
      ideaId && topics.has(ideaId)
        ? projectHref(base, "/queue", { idea: ideaId })
        : null,
    action: "View topic",
    retryAt: null,
  }));
}

export function ActivityFeed({
  data,
  overview,
  base,
  compact,
  refresh,
}: {
  data: ContentDashboard;
  overview: ContentOverview | null | undefined;
  base: string;
  compact: boolean;
  refresh: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const { timeZone } = data.schedule;
  const stamp = new Intl.DateTimeFormat("en", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  if (overview === undefined)
    return <Placeholder shape="rows" label="Loading activity" />;
  const milestones = overview?.activity ?? [];
  const events =
    filter === "queue" || !milestones.length
      ? queueEvents(data, base)
      : milestones.map((entry) => ({
          ...entry,
          href: destination(base, entry),
        }));
  const query = search.trim().toLocaleLowerCase();
  const rows = compact
    ? events.slice(0, 5)
    : events.filter((e) => {
        if (filter !== "queue" && filter !== "all" && e.status !== filter)
          return false;
        return (e.title + " " + e.detail).toLocaleLowerCase().includes(query);
      });

  return (
    <div className="min-w-0">
      {!compact && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-52">
            <Search
              className="absolute top-2 left-2.5 size-4 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search activity"
              placeholder="Search activity"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            items={filters}
            value={filter}
            onValueChange={(value) => value && setFilter(value)}
          >
            <SelectTrigger
              aria-label="Filter activity"
              className="min-w-40 max-sm:w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filters.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex w-full flex-wrap justify-between gap-2 pt-1 text-xs text-muted-foreground">
            <span role="status">
              {rows.length} {rows.length === 1 ? "event" : "events"} in recent
              history
            </span>
            <span>{timeZone}</span>
          </div>
        </div>
      )}
      {overview === null && (
        <div
          className="flex flex-wrap items-center gap-2 py-3 text-sm"
          role="alert"
        >
          Only queue changes are available right now.
          <Button size="sm" variant="outline" onClick={refresh}>
            Retry activity
          </Button>
        </div>
      )}
      {!rows.length ? (
        <div className="flex flex-wrap items-center gap-2 py-5 text-sm text-muted-foreground">
          {filter !== "all" || query ? (
            <>
              No matching activity.
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
              >
                Clear filters
              </Button>
            </>
          ) : (
            overview &&
            "Website analysis, research and article updates will appear here."
          )}
        </div>
      ) : (
        <ol aria-label="Content activity" className="divide-y">
          {rows.map((row) => {
            const { icon: Icon, label, color } = states[row.status];
            return (
              <li
                key={row.id}
                className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-3.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
              >
                <span
                  className={cn(
                    "mt-0.5 grid size-6 place-items-center rounded-full",
                    color,
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  <span className="sr-only">{label}</span>
                </span>
                <div className="grid min-w-0 gap-1 wrap-anywhere">
                  <span className="text-sm font-medium">{row.title}</span>
                  {row.detail && (
                    <p className="text-[13px] text-muted-foreground">
                      {row.detail}
                    </p>
                  )}
                  <time
                    dateTime={row.at}
                    title={timeZone}
                    className="text-xs text-muted-foreground tabular-nums"
                  >
                    {stamp.format(new Date(row.at))}
                  </time>
                  {row.retryAt && (
                    <span className="text-xs">
                      Next retry{" "}
                      <time dateTime={row.retryAt}>
                        {stamp.format(new Date(row.retryAt))}
                      </time>
                    </span>
                  )}
                </div>
                {row.href && row.action && (
                  <Link
                    prefetch={false}
                    href={row.href}
                    className="col-start-2 inline-flex w-fit items-center gap-1 self-center rounded-sm py-1 text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:col-start-3"
                  >
                    {row.action}
                    <ChevronRight
                      className="size-3.5 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
