import type { OverviewSeo, OverviewPeriod } from "./content";
import { searchDate, type SearchArticle } from "./search-intelligence";
type Day = OverviewSeo["daily"][number];
const day = 86_400_000;

function searchHistory(seo: OverviewSeo) {
  return [...seo.daily].sort((a, b) => a.date.localeCompare(b.date));
}

function weeklyTrend(rows: Day[]) {
  let end = rows.length - 1;
  while (rows[end]?.provisional) end--;
  if (end < 13) return null;
  const weeks = rows.slice(end - 13, end + 1);
  const from = weeks[0]!.date;
  const to = weeks[13]!.date;
  if (
    Date.parse(to) - Date.parse(from) !== 13 * day ||
    weeks.some((row) => row.provisional)
  )
    return null;
  const previous = searchTotals(weeks.slice(0, 7));
  const recent = searchTotals(weeks.slice(7));
  const metric = previous.clicks || recent.clicks ? "clicks" : "impressions";
  if (!previous[metric] && !recent[metric]) return null;
  return {
    from: weeks[7]!.date,
    to,
    metric,
    previous: previous[metric],
    recent: recent[metric],
  };
}

export function milestones(seo: OverviewSeo) {
  const daily = searchHistory(seo);
  const first = (field: "publishedAt" | "indexedAt") =>
    seo.releases
      .filter((a) => a[field])
      .sort((a, b) => Date.parse(a[field]!) - Date.parse(b[field]!))[0];
  let clicks = 0;
  const growth = daily.find((row) => {
    clicks += row.clicks;
    return clicks >= 100;
  });
  return {
    live: first("publishedAt"),
    indexed: first("indexedAt"),
    impression: daily.find((row) => row.impressions > 0),
    click: daily.find((row) => row.clicks > 0),
    growth,
    trend: weeklyTrend(daily),
  };
}

function searchTotals(rows: Day[]) {
  return rows.reduce(
    (sum, row) => ({
      clicks: sum.clicks + row.clicks,
      impressions: sum.impressions + row.impressions,
    }),
    { clicks: 0, impressions: 0 },
  );
}

const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

export function searchSeries(seo: OverviewSeo, days: OverviewPeriod) {
  const rows = searchHistory(seo);
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) return null;
  const end = Date.parse(last.date);
  const start =
    days !== "all"
      ? end - (days - 1) * day
      : seo.releases.reduce(
          (at, item) => Math.min(at, Date.parse(searchDate(item.publishedAt))),
          Date.parse(first.date),
        );
  const span = (end - start) / day + 1;

  const from = iso(start);
  const to = last.date;
  const current = rows.filter((row) => row.date >= from);
  const previousFrom = iso(start - span * day);
  const before = rows.filter(
    (row) => row.date >= previousFrom && row.date < from,
  );
  const provisional = current.some((row) => row.provisional);
  const previous =
    before.length === span &&
    current.length === span &&
    !provisional &&
    !before.some((row) => row.provisional)
      ? searchTotals(before)
      : null;
  const plot = chartSeries(from, to, current, seo.releases);
  return {
    span,
    ...plot,
    previous,
    reported: current.length,
    provisional,
    counts: { ...searchTotals(current), published: plot.published },
  };
}

type Release = Pick<SearchArticle, "id" | "title" | "publishedAt">;

export function chartSeries(
  from: string,
  to: string,
  days: Day[],
  articles: Release[],
) {
  const start = Date.parse(from),
    end = Date.parse(to);
  const span = (end - start) / day + 1;
  const size = span > 730 ? 30 : span > 92 ? 7 : 1;
  const buckets = Array.from({ length: Math.ceil(span / size) }, (_, index) => {
    const finish = end - size * day * index;
    const begin = Math.max(start, finish - (size - 1) * day);
    return {
      from: iso(begin),
      to: iso(finish),
      days: (finish - begin) / day + 1,
      reported: 0,
      clicks: 0,
      impressions: 0,
      provisional: false,
      weight: 0,
      weighted: 0,
      articles: [] as Release[],
    };
  });
  const period = (date: string) =>
    buckets[Math.floor((end - Date.parse(date)) / (size * day))];
  for (const row of days) {
    const bucket = period(row.date)!;
    if (row.position !== null && row.impressions) {
      const known = row.positionImpressions ?? row.impressions;
      bucket.weighted += known * row.position;
      bucket.weight += known;
    }
    bucket.reported++;
    bucket.clicks += row.clicks;
    bucket.impressions += row.impressions;
    if (row.provisional) bucket.provisional = true;
  }
  let published = 0;
  for (const article of articles) {
    if (!article.publishedAt) continue;
    const date = searchDate(article.publishedAt);
    const bucket = period(date);
    if (!bucket || date < from) continue;
    bucket.articles.push(article);
    published++;
  }

  return {
    from,
    to,
    size,
    published,
    buckets: buckets.reverse().map(({ weight, weighted, ...b }) => ({
      ...b,
      ctr: b.impressions ? b.clicks / b.impressions : null,
      position: weight ? weighted / weight : null,
      ...(weight < b.impressions ? { positionImpressions: weight } : {}),
    })),
  };
}
export type SeoSeries = ReturnType<typeof chartSeries>;
