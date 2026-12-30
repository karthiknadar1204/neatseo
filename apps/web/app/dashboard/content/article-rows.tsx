import type { ArticleSummary } from "@repo/contracts";
import { ChevronRight, FilePenLine, FileText } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { articleHref } from "@/app/routes";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { time } from "../providers/format";
import { amount, dateLabel } from "../search/performance";
import { articleState } from "@repo/contracts";
import { activityMessage } from "@repo/contracts";
import { retryTime } from "@repo/contracts";

type Rows = { items: ArticleSummary[]; base: string };
export const libraryKeys = ["status", "sort", "q", "page"] as const;

export function useLibraryLink() {
  const params = useSearchParams();
  const filters = new URLSearchParams();
  for (const key of libraryKeys) {
    const value = params.get(key);
    if (value) filters.set(key, value);
  }
  const query = filters.toString();
  return (href: string) =>
    query ? href + (href.includes("?") ? "&" : "?") + query : href;
}

const tones = {
  live: "bg-chart-3/10 text-chart-3",
  progress: "bg-chart-2/10 text-chart-2",
  waiting: "bg-chart-4/10 text-chart-4",
  stopped: "text-muted-foreground",
};

export function ArticleStatus({
  article,
  manual,
}: {
  article: ArticleSummary;
  manual?: boolean;
}) {
  const { group, label } = articleState(article, manual ?? false);
  const failed =
    article.status === "failed" ||
    article.liveStatus === "failed" ||
    article.nativeStatus === "failed" ||
    article.publicationStatus === "failed";
  return (
    <Badge
      variant="secondary"
      className={cn(
        tones[group],
        group === "stopped" &&
          !article.superseded &&
          failed &&
          "text-destructive bg-destructive/10",
        "h-auto min-h-6 gap-1.5 rounded-full px-2 text-left text-xs font-medium whitespace-normal",
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </Badge>
  );
}

export function Reviews({
  items,
  base,
  editable,
}: Rows & { editable: boolean }) {
  const libraryLink = useLibraryLink();
  return (
    <section aria-label="Awaiting approval">
      <Card className="min-w-0 gap-0 divide-y overflow-hidden py-0 shadow-none">
        {items.map((a) => {
          const preview = a.reviewPreview;
          const ready = preview?.readyAt ?? a.updatedAt;
          const title = a.title || a.keyword;
          return (
            <Link
              key={a.id}
              prefetch={false}
              href={libraryLink(articleHref(base, a.id, "review"))}
              className="group grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 p-4 transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @2xl:grid-cols-[auto_minmax(0,1fr)_auto] @2xl:gap-x-5 @2xl:p-5"
            >
              {preview?.svg ? (
                <picture className="overflow-hidden rounded-lg bg-muted">
                  <img
                    width={320}
                    height={180}
                    className="aspect-square h-auto w-20 object-cover @lg:aspect-[4/3] @lg:w-32 @2xl:aspect-video @2xl:w-44"
                    alt=""
                    loading="lazy"
                    src={
                      "data:image/svg+xml;charset=utf-8," +
                      encodeURIComponent(preview.svg)
                    }
                  />
                </picture>
              ) : (
                <span className="grid size-11 place-items-center rounded-lg border bg-muted text-muted-foreground">
                  <FilePenLine className="size-5" />
                </span>
              )}
              <div className="grid min-w-0 gap-1.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <ArticleStatus article={a} />
                  <time dateTime={ready}>{dateLabel(ready)}</time>
                  {preview && <span>{amount(preview.words)} words</span>}
                </div>
                <h2 className="text-base leading-snug font-semibold tracking-tight text-pretty wrap-anywhere group-hover:text-primary @lg:text-xl">
                  {title}
                </h2>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                  {a.keyword !== title && (
                    <span className="wrap-anywhere">{a.keyword}</span>
                  )}
                  {a.stats?.volume != null && (
                    <span>{amount(a.stats.volume)} searches/mo</span>
                  )}
                  {a.stats?.difficulty != null && (
                    <span>Difficulty {amount(a.stats.difficulty)}</span>
                  )}
                  {a.score != null && <span>Score {a.score}/100</span>}
                </div>
              </div>
              <span
                className={buttonVariants({
                  size: "sm",
                  className:
                    "col-span-2 @2xl:col-span-1 group-hover:bg-primary/85",
                })}
              >
                {editable ? "Review draft" : "View draft"} <ChevronRight />
              </span>
            </Link>
          );
        })}
      </Card>
    </section>
  );
}

const measures = [
  ["volume", "Volume", "Monthly searches for the target keyword"],
  ["difficulty", "Difficulty", "Keyword difficulty on a scale from 0 to 100"],
  [
    "impressions28d",
    "Impressions",
    "Google Search impressions in the last 28 reported days",
  ],
  ["clicks28d", "Clicks", "Google Search clicks in the last 28 reported days"],
] as const;
function ArticleTitle({ a, href }: { a: ArticleSummary; href: string }) {
  const published = a.liveStatus === "live" && a.stats?.publishedAt;
  const at = published || a.createdAt;
  const next = retryTime(a);
  const reason = activityMessage(
    a.liveReason || a.publicationReason || a.nativeReason || a.reason,
  );
  const title = a.title || a.keyword;
  return (
    <Link
      href={href}
      prefetch={false}
      className="grid gap-1.5 text-sm wrap-anywhere after:absolute after:inset-0 focus-visible:outline-none"
    >
      <span className="font-medium text-pretty group-hover:text-chart-1">
        {title}
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {a.target && <span>Page update</span>}
        <time dateTime={at} title={time(at)}>
          {published ? "Published" : "Started"} {dateLabel(at)}
        </time>
        {a.keyword !== title && <span>{a.keyword}</span>}
      </span>
      {next && (
        <time className="text-xs text-muted-foreground" dateTime={next}>
          {a.status === "queued" ? "Next retry" : "Next check"} {time(next)}
        </time>
      )}
      {reason && (
        <span className="line-clamp-2 text-xs text-muted-foreground">
          {reason}
        </span>
      )}
      <span className="sr-only">{articleState(a, false).label}</span>
      {a.liveStatus === "live" && a.stats?.clicks28d != null && (
        <span className="sr-only">
          {amount(a.stats.clicks28d)} clicks, {amount(a.stats.impressions28d)}{" "}
          impressions
        </span>
      )}
    </Link>
  );
}

export function ArticleTable({
  items,
  base,
  manual,
}: Rows & { manual: boolean }) {
  const libraryLink = useLibraryLink();
  const period = items.find(
    (a) => a.liveStatus === "live" && a.stats?.to,
  )?.stats;
  return (
    <div className="grid min-w-0 gap-3">
      <div className="overflow-hidden rounded-lg border">
        <Table
          aria-label="Articles"
          className="table-fixed tabular-nums @max-3xl:block"
        >
          <TableHeader className="bg-muted/40 text-xs text-muted-foreground @max-3xl:sr-only">
            <TableRow>
              <TableHead className="pl-4">Article</TableHead>
              <TableHead className="w-[18%]">Status</TableHead>
              {measures.map(([key, label, hint]) => (
                <TableHead
                  key={key}
                  title={hint}
                  className={cn(
                    "w-[11%] text-right",
                    key === "impressions28d" && "w-[14%]",
                    key === "clicks28d" && "w-[10%] pr-4",
                  )}
                >
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className="@max-3xl:block">
            {items.map((a) => (
              <TableRow
                key={a.id}
                className="group relative cursor-pointer has-focus-visible:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset @max-3xl:grid @max-3xl:grid-cols-4 @max-3xl:gap-y-3 @max-3xl:p-4"
              >
                <TableCell className="py-4 pl-4 whitespace-normal @max-3xl:col-span-4 @max-3xl:p-0">
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden
                      className="hidden size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground @4xl:flex"
                    >
                      {a.target ? (
                        <FilePenLine className="size-4" />
                      ) : (
                        <FileText className="size-4" />
                      )}
                    </span>
                    <ArticleTitle
                      a={a}
                      href={libraryLink(articleHref(base, a.id))}
                    />
                  </div>
                </TableCell>
                <TableCell className="@max-3xl:col-span-4 @max-3xl:p-0">
                  <ArticleStatus article={a} manual={manual} />
                </TableCell>
                {measures.map(([key, label]) => {
                  const metric =
                    key === "impressions28d" || key === "clicks28d";
                  const value =
                    metric && a.liveStatus !== "live"
                      ? null
                      : (a.stats?.[key] ?? null);
                  return (
                    <TableCell
                      key={key}
                      className={cn(
                        "text-right text-[13px] last:pr-4 @max-3xl:border-t @max-3xl:px-0 @max-3xl:pt-3 @max-3xl:pb-0 @max-3xl:text-left @max-3xl:last:pr-0",
                        value === null && "text-muted-foreground",
                      )}
                    >
                      <span className="block text-[11px] text-muted-foreground @3xl:hidden">
                        {label}
                      </span>
                      <span>{amount(value)}</span>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Volume is monthly searches.{" "}
        {period?.to
          ? "Google Search data covers " +
            period.days +
            " of 28 days ending " +
            dateLabel(period.to) +
            "."
          : "Impressions and clicks use the latest 28-day window for live pages."}{" "}
        A dash means no data.
      </p>
    </div>
  );
}
