export function clearResearch(params: URLSearchParams) {
  for (const key of [
    "run",
    "report",
    "trace",
    "researchQuery",
    "ranking",
    "decision",
  ])
    params.delete(key);
}

export function selectRun(id: string | null) {
  const url = new URL(window.location.href);
  clearResearch(url.searchParams);
  if (id) url.searchParams.set("run", id);
  window.history.replaceState(null, "", url);
}
