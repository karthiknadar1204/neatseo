import type { ArticlePerformance, ArticleWindow } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { time } from "../providers/format";
import { amount, dateLabel, rate } from "../search/performance";

export function portion(value: number | null, total: number | null) {
  return value !== null && total ? value / total : null;
}

function position(rank: ArticleWindow["ranking"]) {
  if (rank.position !== null) return "#" + amount(rank.position);
  return rank.checks && rank.depth ? "Outside top " + rank.depth : "—";
}

function Measurement({
  name,
  before,
  after,
  comparable,
  format,
}: {
  name: string;
  before: number | null;
  after: number | null;
  comparable: boolean;
  format: "number" | "rate" | "position";
}) {
  const value = format === "rate" ? rate : amount;
  const delta =
    comparable && before !== null && after !== null ? after - before : null;
  const change =
    delta === null ? null : format === "rate" ? delta * 100 : delta;
  return (
    <TableRow>
      <TableCell className="pl-4 text-left whitespace-normal">{name}</TableCell>
      <TableCell className="text-muted-foreground">{value(before)}</TableCell>
      <TableCell className="font-medium">{value(after)}</TableCell>
      <TableCell className="pr-4 text-muted-foreground">
        {change === null ? (
          "—"
        ) : (
          <span
            className={
              change === 0
                ? ""
                : (format === "position" ? change < 0 : change > 0)
                  ? "text-chart-3"
                  : "text-chart-4"
            }
          >
            {change > 0 && "+"}
            {amount(change)}
            {format === "rate" && " pp"}
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}

function Period({ name, period }: { name: string; period: ArticleWindow }) {
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{name}</span>
        {!period.complete && (
          <Badge variant="secondary">
            {period.days ? "In progress" : "Awaiting data"}
          </Badge>
        )}
      </div>
      <span>
        {period.days
          ? dateLabel(period.from) + " – " + dateLabel(period.to)
          : "Starts " + dateLabel(period.from)}
      </span>
      {period.days > 0 && (
        <p className="text-xs text-muted-foreground">
          {period.days} full {period.days === 1 ? "day" : "days"} · Search
          Console {period.search.days}/{period.days} · GA4{" "}
          {period.analytics.days}/{period.days} · {period.ranking.checks} rank
          checks
          {period.search.positionImpressions != null && (
            <>
              {" "}
              · Position reported for{" "}
              {amount(period.search.positionImpressions)} of{" "}
              {amount(period.search.impressions)} impressions
            </>
          )}
        </p>
      )}
    </div>
  );
}

export function Results({
  report,
  measured,
}: {
  report: ArticlePerformance;
  measured: boolean;
}) {
  const { before: a, after: b, comparable } = report;
  const events =
    a.analytics.conversions != null || b.analytics.conversions != null;
  const traffic = [
    ["Impressions", "search", (p) => p.search.impressions, "number"],
    ["Clicks", "search", (p) => p.search.clicks, "number"],
    [
      "Click-through rate",
      "search",
      (p) => portion(p.search.clicks, p.search.impressions),
      "rate",
    ],
    ["Average position", "search", (p) => p.search.position, "position"],
    [
      "Organic sessions",
      "analytics",
      (p) => p.analytics.organicSessions,
      "number",
    ],
    [
      "GA4 key events",
      "analytics",
      (p) => p.analytics.conversions ?? null,
      "number",
    ],
    [
      "Share of site impressions",
      "search",
      (p) => portion(p.search.impressions, p.search.siteImpressions),
      "rate",
    ],
    [
      "Share of site clicks",
      "search",
      (p) => portion(p.search.clicks, p.search.siteClicks),
      "rate",
    ],
    [
      "Share of organic sessions",
      "analytics",
      (p) =>
        portion(p.analytics.organicSessions, p.analytics.siteOrganicSessions),
      "rate",
    ],
  ] satisfies [
    string,
    "search" | "analytics",
    (p: ArticleWindow) => number | null,
    "number" | "rate" | "position",
  ][];
  const available = traffic.filter(
    ([, , read]) => read(a) !== null || read(b) !== null,
  );
  return (
    <Card className="min-w-0 gap-0 py-0">
      <div className="grid gap-3 border-b bg-muted/20 p-4 sm:grid-cols-2">
        <Period name="Before publication" period={a} />
        <Period name="After publication" period={b} />
      </div>
      {measured ? (
        <>
          <Table
            aria-label="Article performance"
            className="text-right text-[13px] tabular-nums"
          >
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Page traffic</TableHead>
                {["Before", "After", "Change"].map((name) => (
                  <TableHead className="text-right last:pr-4" key={name}>
                    {name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {!available.length && (
                <TableRow>
                  <TableCell
                    colSpan={4}
                    className="px-4 py-3 text-left whitespace-normal text-muted-foreground"
                  >
                    No page traffic has been reported yet. Site totals are
                    excluded.
                  </TableCell>
                </TableRow>
              )}
              {available.map(([name, channel, read, format]) => (
                <Measurement
                  key={name}
                  name={name}
                  before={read(a)}
                  after={read(b)}
                  comparable={comparable[channel]}
                  format={format}
                />
              ))}
              <TableRow>
                <TableCell className="pl-4 text-left whitespace-normal">
                  Target keyword rank
                </TableCell>
                {[a, b].map((p) => (
                  <TableCell
                    key={p.from}
                    className="whitespace-normal"
                    title={
                      p.ranking.checkedAt
                        ? time(p.ranking.checkedAt)
                        : undefined
                    }
                  >
                    {position(p.ranking)}
                  </TableCell>
                ))}
                <TableCell className="pr-4">
                  {comparable.ranking &&
                  a.ranking.position !== null &&
                  b.ranking.position !== null
                    ? amount(b.ranking.position - a.ranking.position)
                    : "—"}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="pl-4 whitespace-normal">
                  Page cited in Google AI Overviews
                </TableCell>
                {[a, b].map((p) => {
                  const results = p.ranking.overviews;
                  return (
                    <TableCell key={p.from}>
                      {!results?.checks
                        ? "—"
                        : !results.shown
                          ? "No overview"
                          : results.cited + " of " + results.shown}
                    </TableCell>
                  );
                })}
                <TableCell className="pr-4">—</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <div className="grid gap-1 border-t p-4 text-xs leading-5 text-muted-foreground">
            <p>
              {events
                ? "Key events count conversions marked in GA4 for organic search visits to this page."
                : "GA4 key events unavailable. No conversion data was reported for organic search visits to this page."}
            </p>
            <p>
              A dash means no eligible data or comparison. Changes use
              comparable periods only. Rates change in percentage points (pp).
              Lower positions are better.
            </p>
          </div>
        </>
      ) : (
        <div className="grid gap-1 p-4">
          <h3 className="font-medium">No observations yet</h3>
          <p className="text-muted-foreground">
            Search reports and ranking checks will appear here as they arrive.
            Comparisons need two complete periods with matching data.
          </p>
          <p className="text-xs text-muted-foreground">
            GA4 key events unavailable until conversion data is reported for
            this page.
          </p>
        </div>
      )}
    </Card>
  );
}
