"use client";

import {
  defaultOverviewPeriod,
  type ContentOverview,
  type OverviewPeriod,
} from "@repo/contracts";
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { articleHref } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { amount } from "../search/performance";
import { SeoPeriod } from "./seo-period";

const visibleRows = 5;

export function TopPosts({
  posts,
  base,
}: {
  posts: ContentOverview["posts"];
  base: string;
}) {
  const [period, setPeriod] = useState<OverviewPeriod>(defaultOverviewPeriod);
  const [expanded, setExpanded] = useState(false);
  const rows = posts[period] ?? [];
  const mostImpressions = Math.max(1, ...rows.map((row) => row.impressions));
  if (!Object.values(posts).some((group) => group.length)) return null;
  return (
    <section aria-label="Top posts" className="@container grid min-w-0 gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2>Top posts</h2>
        <SeoPeriod
          label="Top posts period"
          value={period}
          onChange={(value) => {
            setPeriod(value);
            setExpanded(false);
          }}
        />
      </header>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">
          No posts received search impressions during this period.
        </p>
      ) : (
        <Card className="min-w-0 gap-0 py-0">
          <ol className="divide-y">
            {rows
              .slice(0, expanded ? rows.length : visibleRows)
              .map((post, i) => (
                <li key={post.page}>
                  <Link
                    href={post.id ? articleHref(base, post.id) : post.page}
                    prefetch={false}
                    {...(!post.id && { target: "_blank", rel: "noreferrer" })}
                    className="group grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 px-4 py-3 hover:bg-muted/70 focus-visible:outline-offset-[-2px] @xl:grid-cols-[1.25rem_minmax(0,1fr)_7rem_6rem]"
                  >
                    <span className="row-span-2 text-sm text-muted-foreground @xl:row-span-1">
                      {i + 1}
                    </span>
                    <span className="relative isolate flex min-w-0 items-center gap-1 px-2.5 py-1.5 font-medium group-hover:text-chart-1">
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-0 -z-10 rounded-md bg-chart-1/7 group-hover:bg-chart-1/12"
                        style={{
                          width:
                            (post.impressions / mostImpressions) * 100 + "%",
                        }}
                      />
                      <span
                        className="line-clamp-2 wrap-anywhere"
                        title={post.title}
                      >
                        {post.title}
                      </span>
                      {!post.id && (
                        <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                    </span>
                    <span className="col-start-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground @xl:contents">
                      <span className="@xl:grid @xl:gap-0.5 @xl:text-right">
                        <strong className="@xl:text-sm @xl:text-foreground">
                          {amount(post.impressions)}
                        </strong>{" "}
                        {post.impressions === 1 ? "impression" : "impressions"}
                      </span>
                      <span className="@xl:grid @xl:gap-0.5 @xl:text-right">
                        <strong className="@xl:text-sm @xl:text-chart-3">
                          {amount(post.clicks)}
                        </strong>{" "}
                        {post.clicks === 1 ? "click" : "clicks"}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
          </ol>
          {rows.length > visibleRows && (
            <Button
              variant="ghost"
              className="h-10 rounded-none border-t"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? (
                <>
                  Show fewer posts <ChevronUp />
                </>
              ) : (
                <>
                  Show all {rows.length} posts <ChevronDown />
                </>
              )}
            </Button>
          )}
        </Card>
      )}
    </section>
  );
}
