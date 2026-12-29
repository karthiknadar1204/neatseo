import { CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";
import { articleHref, projectHref } from "@/app/routes";
import { cn } from "@/lib/utils";
import { amount, dateLabel } from "../search/performance";
import { milestones } from "@repo/contracts";
import type { SeoProps } from "./seo-series";

export function SeoMilestones({ seo, base }: SeoProps) {
  if (!seo) return null;
  const { live, indexed, impression, click, growth, trend } = milestones(seo);
  const analytics = (date: string | undefined) =>
    date && projectHref(base, "/analytics", { from: date, to: date });
  const steps = [
    {
      label: "Website connected",
      date: seo.connectedAt,
      done: seo.verified || !!seo.connectedAt,
    },
    {
      label: "First article live",
      date: live?.publishedAt,
      href: live && articleHref(base, live.id),
    },
    {
      label: "First article indexed",
      date: indexed?.indexedAt,
      href: indexed && articleHref(base, indexed.id),
    },
    {
      label: "First impression",
      date: impression?.date,
      href: analytics(impression?.date),
      provisional: impression?.provisional,
    },
    {
      label: "First click",
      date: click?.date,
      href: analytics(click?.date),
      provisional: click?.provisional,
    },
    {
      label: "100 Google clicks",
      date: growth?.date,
      href: analytics(growth?.date),
      provisional: growth?.provisional,
    },
  ];
  return (
    <section aria-label="SEO progress" className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2>SEO progress</h2>
        {trend ? (
          <Link
            href={projectHref(base, "/analytics", {
              from: trend.from,
              to: trend.to,
            })}
            prefetch={false}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            <span
              className={cn(trend.recent > trend.previous && "text-chart-3")}
            >
              {amount(trend.recent)} site{" "}
              {trend.recent === 1 ? trend.metric.slice(0, -1) : trend.metric}
            </span>{" "}
            in the week ending {dateLabel(trend.to)} · {amount(trend.previous)}{" "}
            the week before
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">
            Neatseo publications and sitewide Google Search history
          </span>
        )}
      </div>
      <ol className="grid gap-x-10 md:grid-flow-col md:grid-cols-2 md:grid-rows-3">
        {steps.map((step) => {
          const done = step.done || !!step.date;
          const Icon = done ? CircleCheck : CircleDashed;
          const row = "grid grid-cols-[auto_1fr_auto] items-center gap-2 py-3";
          const body = (
            <>
              <Icon
                aria-hidden
                className={cn("size-4", done && "text-chart-3")}
              />
              <span>{step.label}</span>
              <span className="text-right text-xs text-muted-foreground max-sm:max-w-28">
                {step.date ? (
                  <time dateTime={step.date}>
                    {dateLabel(step.date)}
                    {step.provisional && " · Preliminary"}
                  </time>
                ) : done ? (
                  "Verified"
                ) : (
                  "Pending"
                )}
              </span>
            </>
          );
          return (
            <li key={step.label} className="min-w-0 border-t text-sm">
              {done && step.href ? (
                <Link
                  prefetch={false}
                  href={step.href}
                  className={cn(row, "hover:text-chart-1")}
                >
                  {body}
                </Link>
              ) : (
                <div className={cn(row, !done && "text-muted-foreground")}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
