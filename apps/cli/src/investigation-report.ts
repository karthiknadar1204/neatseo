import type { researchShortlist as shortlist } from "@repo/contracts";
export function strategy(
  rows: Pick<
    ReturnType<typeof shortlist>[number],
    "ready" | "query" | "priority" | "action" | "target" | "measure" | "reason"
  >[],
  owner: string | null,
  start: string,
  days: number,
) {
  function onDay(n: number) {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + n - 1);
    return date.toISOString().slice(0, 10);
  }
  const actions = rows
    .filter((row) => row.ready)
    .map(({ query, target, priority, action, measure }) => ({
      query,
      target,
      priority,
      action,
      measure,
    }));
  const review = rows
    .filter((row) => !row.ready)
    .map(({ query, reason }) => ({ query, reason }));
  return {
    owner,
    days,
    starts: onDay(1),
    reviewOn: onDay(days),
    scheduled: false,
    actions,
    review,
    checkpoints: [
      {
        on: onDay(1),
        task: "Record the baseline, inspect candidate pages and resolve evidence gaps.",
      },
      {
        on: onDay(Math.ceil(days / 2)),
        task: "Check approved revisions, review evidence and verify any deployment.",
      },
      {
        on: onDay(days),
        task: "Inspect indexing and comparable search results. Keep missing measurements open.",
      },
    ],
  };
}
