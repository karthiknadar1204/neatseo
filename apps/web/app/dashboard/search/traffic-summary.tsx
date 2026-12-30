import { searchDate, type SearchDashboard } from "@repo/contracts";
import { FileSearch, UsersRound } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { amount, dateLabel } from "./performance";

function Sessions({
  data: { analytics, manage, report },
  settings,
}: {
  data: SearchDashboard;
  settings: string;
}) {
  if (!analytics)
    return manage ? (
      <Link
        className={buttonVariants({
          variant: "link",
          size: "xs",
          className: "h-auto px-0",
        })}
        href={settings}
      >
        Connect GA4
      </Link>
    ) : (
      "No matching GA4 stream connected."
    );
  const importing =
    analytics.status === "queued" || analytics.status === "syncing";
  const coverage =
    analytics.days > 0
      ? `${analytics.days} of ${report.days} days reported`
      : importing
        ? "Import in progress"
        : "No session data for these dates";
  return (
    <>
      {analytics.property.name} · {analytics.property.timeZone}
      <br />
      {coverage}
      {analytics.limited && " · Google limited the import"}
      {analytics.status === "failed" &&
        (analytics.lastSyncedAt
          ? " · Sync failed. Showing data from " +
            dateLabel(analytics.lastSyncedAt)
          : " · Sync failed")}
      {report.segmented && " · All countries and devices"}
      {!report.link && ` · ${dateLabel(report.from)} – ${dateLabel(report.to)}`}
    </>
  );
}

export function TrafficSummary({
  data,
  settings,
}: {
  data: SearchDashboard;
  settings: string;
}) {
  const { analytics, indexing, report } = data;
  if (!report.link && !analytics) return null;
  const checked = indexing?.pages.filter((p) => !p.error && p.verdict) ?? [];
  const indexed = checked.filter((p) => p.verdict === "PASS").length;
  const unavailable = (indexing?.pages.length ?? 0) - checked.length;
  const partial =
    analytics &&
    (analytics.limited || (analytics.days > 0 && analytics.days < report.days));
  return (
    <section
      aria-label="Site traffic and indexing"
      className="grid min-w-0 divide-y overflow-hidden rounded-xl border bg-card text-sm sm:grid-flow-col sm:auto-cols-fr sm:divide-x sm:divide-y-0"
    >
      <div className="grid min-w-0 content-start gap-1.5 px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-muted-foreground">
          <UsersRound className="size-4 text-muted-foreground" />
          GA4 organic sessions
          {analytics && (
            <strong className="order-last w-full text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {amount(analytics.organicSessions)}
            </strong>
          )}
          {partial && <Badge variant="secondary">Partial</Badge>}
        </div>
        <div className="text-xs leading-5 text-muted-foreground">
          <Sessions data={data} settings={settings} />
        </div>
      </div>
      {report.link && (
        <div className="grid min-w-0 content-start gap-1.5 px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-muted-foreground">
            <FileSearch className="size-4 text-muted-foreground" />
            Indexed pages
            <strong className="order-last w-full text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {checked.length ? `${indexed} of ${checked.length}` : "—"}
            </strong>
          </div>
          <div className="text-xs leading-5 text-muted-foreground">
            {indexing?.pages.length
              ? "Search Console URL inspections · Last check " +
                dateLabel(searchDate(indexing.checkedAt))
              : "Waiting for the first Search Console URL inspections."}
            {unavailable > 0 && ` · ${unavailable} unavailable`}
          </div>
        </div>
      )}
    </section>
  );
}
