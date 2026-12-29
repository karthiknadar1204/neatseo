import type { ArticleDashboard, ArticleSummary } from "@repo/contracts";
import { articleState } from "@repo/contracts";

export const filters = [
  { value: "all", label: "All", empty: "No articles yet" },
  { value: "live", label: "Live", empty: "No verified publications yet" },
  { value: "progress", label: "In progress", empty: "No articles in progress" },
  {
    value: "waiting",
    label: "Waiting for you",
    empty: "Nothing needs your attention",
  },
  { value: "stopped", label: "Stopped", empty: "No stopped articles" },
] as const;

export const orders = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "clicks", label: "Most clicks" },
] as const;
export function pageOf<T>(items: T[], raw: string | null) {
  const size = 30;
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.max(1, Math.min(pages, Math.floor(Number(raw)) || 1));
  const offset = (page - 1) * size;
  return { page, pages, items: items.slice(offset, offset + size) };
}

export function articleList(data: ArticleDashboard, params: URLSearchParams) {
  const filter =
    filters.find((f) => f.value === params.get("status")) ?? filters[0];
  const order = orders.find((s) => s.value === params.get("sort")) ?? orders[0];
  const query = (params.get("q") ?? "").trim().toLowerCase();
  const counts = { all: 0, live: 0, progress: 0, waiting: 0, stopped: 0 };
  const rows: ArticleSummary[] = [];
  const approvals: ArticleSummary[] = [];
  const manual =
    data.manualPublishing ??
    (!data.publishing || data.publishing.mode === "manual");
  for (const a of data.articles) {
    if (
      query &&
      ![a.title, a.keyword, a.target, a.stats?.url].some((text) =>
        text?.toLowerCase().includes(query),
      )
    )
      continue;
    const { group, approval } = articleState(a, manual);
    counts.all++;
    counts[group]++;
    if (filter.value !== "all" && filter.value !== group) continue;
    if (approval) approvals.push(a);
    else rows.push(a);
  }
  const clicks = (a: ArticleSummary) =>
    a.liveStatus === "live" ? (a.stats?.clicks28d ?? -1) : -1;
  function compare(a: ArticleSummary, b: ArticleSummary) {
    if (order.value === "clicks" && clicks(a) !== clicks(b))
      return clicks(b) - clicks(a);
    const diff =
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.id.localeCompare(a.id);
    return order.value === "oldest" ? -diff : diff;
  }
  const result = pageOf(rows.sort(compare), params.get("page"));
  return {
    ...result,
    approvals: result.page === 1 ? approvals.sort(compare) : [],
    counts,
    filter,
    order,
    query,
    manual,
  };
}
