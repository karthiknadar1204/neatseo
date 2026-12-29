import { useState } from "react";
import type { ArticleWindow, SearchDay } from "@repo/contracts";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { amount, dateLabel } from "../search/performance";
import { time } from "../providers/format";

const labels = {
  clicks: "Clicks",
  impressions: "Impressions",
  position: "Average position",
};
type Metric = keyof typeof labels;

function total(days: SearchDay[], key: Metric) {
  if (key !== "position") return days.reduce((sum, d) => sum + d[key], 0);
  let total = 0,
    weight = 0;
  for (const day of days) {
    if (day.position === null) continue;
    const known = day.positionImpressions ?? day.impressions;
    total += day.position * known;
    weight += known;
  }
  return weight ? total / weight : null;
}

function comparison(days: SearchDay[], key: Metric) {
  const length = days.length >= 56 ? 28 : days.length >= 14 ? 7 : 0;
  if (!length) return null;
  const period = days.slice(-2 * length);
  const span = Date.parse(period.at(-1)!.date) - Date.parse(period[0]!.date);
  if (span !== (period.length - 1) * 86400000) return null;
  const previous = total(period.slice(0, length), key);
  const current = total(period.slice(length), key);
  if (previous == null || current == null) return null;
  const delta = current - previous;
  const diff =
    key === "position" || !previous
      ? amount(Math.abs(delta))
      : amount(Math.abs(delta / previous) * 100) + "%";
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      Last {length} days · {amount(current)} vs {amount(previous)} in the prior{" "}
      {length} days
      {delta !== 0 && (
        <span
          className={
            (key === "position" ? delta < 0 : delta > 0)
              ? "text-chart-3"
              : "text-chart-4"
          }
        >
          {" "}
          · {delta > 0 ? "+" : "−"}
          {diff}
        </span>
      )}
    </p>
  );
}

export function ArticleTrend({ days }: { days: SearchDay[] }) {
  const [metric, choose] = useState<Metric>("impressions");
  const [date, select] = useState<string>();
  const selected = days.find((d) => d.date === date) ?? days.at(-1);
  if (!selected) return null;
  const values = days.flatMap((d) => d[metric] ?? []);
  const low = metric === "position" ? Math.min(...values) : 0;
  const high = Math.max(1, ...values);
  const height = (value: number) =>
    metric === "position" ? 1 - (value - low) / (high - low + 1) : value / high;
  return (
    <div className="grid min-w-0 gap-3">
      <Tabs
        value={metric}
        onValueChange={(v) => {
          if (v === "clicks" || v === "impressions" || v === "position")
            choose(v);
        }}
      >
        <TabsList
          aria-label="Search chart metric"
          variant="line"
          className="max-w-full overflow-x-auto"
        >
          {Object.entries(labels).map(([k, label]) => (
            <TabsTrigger key={k} value={k} className="px-1.5 text-xs sm:px-3">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {comparison(days, metric)}
      <p
        className="text-xs text-muted-foreground tabular-nums"
        aria-live="polite"
      >
        {dateLabel(selected.date)} · {labels[metric]} {amount(selected[metric])}
      </p>
      {values.length ? (
        <>
          <div className="relative h-36 rounded-sm focus-within:ring-2 focus-within:ring-ring">
            <div
              aria-hidden
              className="flex h-full items-end border-b bg-[linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-size-[100%_33.333%]"
              style={{ columnGap: "min(1px," + 15 / days.length + "%)" }}
            >
              {days.map((d) => {
                const value = d[metric];
                return (
                  <span
                    key={d.date}
                    className="flex h-full min-w-0 flex-1 items-end justify-center"
                  >
                    {value !== null && (
                      <span
                        className={
                          d === selected
                            ? "w-full max-w-9 rounded-t bg-chart-1"
                            : "w-full max-w-9 rounded-t bg-chart-3/70"
                        }
                        style={{
                          height: value
                            ? Math.max(1, height(value) * 100) + "%"
                            : "0%",
                        }}
                      />
                    )}
                  </span>
                );
              })}
            </div>
            <input
              aria-label="Inspect search day"
              aria-valuetext={
                dateLabel(selected.date) +
                " " +
                labels[metric] +
                " " +
                amount(selected[metric])
              }
              type="range"
              min={0}
              max={days.length - 1}
              value={days.indexOf(selected)}
              onChange={(e) => select(days[Number(e.target.value)]?.date)}
              className="absolute inset-0 h-full w-full cursor-crosshair opacity-0"
              onPointerMove={(e) => {
                const { left, width } = e.currentTarget.getBoundingClientRect();
                select(
                  days[Math.floor(((e.clientX - left) / width) * days.length)]
                    ?.date,
                );
              }}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{dateLabel(days[0]!.date)}</span>
            {days.length > 1 && <span>{dateLabel(days.at(-1)!.date)}</span>}
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">
          No positions were reported for this page.
        </p>
      )}
      {metric === "position" && (
        <p className="text-xs text-muted-foreground">
          Position 1 is best. Search Console weights each position by its
          impressions. Gaps indicate days with no reported position.
        </p>
      )}
    </div>
  );
}

export function RankHistory({
  ranking,
}: {
  ranking: ArticleWindow["ranking"];
}) {
  return (
    <section
      aria-label="Ranking history"
      className="grid min-w-0 gap-2 border-t pt-4"
    >
      <h3 className="font-medium">Ranking history</h3>
      <p className="text-[13px] text-muted-foreground">
        Each DataForSEO check shows the best result for this URL and target
        keyword in the selected market. Search Console averages include other
        queries.
      </p>
      {ranking.history?.length ? (
        <div className="max-h-64 overflow-y-auto">
          <Table className="text-[13px] tabular-nums">
            <TableHeader>
              <TableRow>
                <TableHead>Checked</TableHead>
                <TableHead className="text-right">Rank</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ranking.history.map((row, i) => (
                <TableRow key={row.checkedAt + i}>
                  <TableCell className="whitespace-normal">
                    {time(row.checkedAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    {row.position != null
                      ? "#" + row.position
                      : row.depth
                        ? "Outside top " + row.depth
                        : "No match"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="text-[13px]">No keyword checks in this period.</p>
      )}
    </section>
  );
}
