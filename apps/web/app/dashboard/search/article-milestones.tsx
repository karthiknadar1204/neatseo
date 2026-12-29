import type { SearchDay } from "@repo/contracts";
import { amount, dateLabel } from "./search-format";
function milestones(days: SearchDay[]) {
  const seen = days.filter((day) => day.impressions > 0);
  const clicked = seen.filter((day) => day.clicks > 0);
  const ranked = seen.filter((day) => day.position !== null);
  return {
    impression: seen[0],
    click: clicked[0],
    busiest: clicked.sort((a, b) => b.clicks - a.clicks)[0],
    latest: ranked.at(-1),
    best: ranked.sort((a, b) => a.position! - b.position!)[0],
  };
}

function reading(label: string, value: string, detail?: string) {
  return (
    <div key={label} className="grid content-start gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-[15px] font-medium tracking-tight tabular-nums">
        {value}
      </dd>
      {detail && <dd className="text-xs text-muted-foreground">{detail}</dd>}
    </div>
  );
}

export function ArticleMilestones({
  days,
  traffic,
}: {
  days: SearchDay[];
  traffic: { clicks: number | null; impressions: number | null };
}) {
  const { impression, click, busiest, latest, best } = milestones(days);
  if (!impression)
    return (
      <p className="text-sm text-muted-foreground">
        No impressions reported yet. Search Console can take several days to
        show a new page.
      </p>
    );
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      {reading("First impression", dateLabel(impression.date))}
      {reading("First click", click ? dateLabel(click.date) : "No clicks yet")}
      {reading(
        "Best day by clicks",
        busiest ? dateLabel(busiest.date) : "—",
        busiest &&
          amount(busiest.clicks) +
            (busiest.clicks === 1 ? " click" : " clicks"),
      )}
      {reading(
        "Latest daily avg. position",
        amount(latest?.position ?? null),
        latest && dateLabel(latest.date),
      )}
      {reading(
        "Best daily avg. position",
        amount(best?.position ?? null),
        best && dateLabel(best.date),
      )}
      {reading(
        "Page clicks",
        amount(traffic.clicks),
        amount(traffic.impressions) + " impressions",
      )}
    </dl>
  );
}
