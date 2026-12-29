import type { ArticleSummary } from "./articles";

export function retryTime(article: ArticleSummary) {
  if (article.taskId || !article.nextAt) return null;
  return article.status === "waiting" ||
    (article.status === "queued" && article.reason)
    ? article.nextAt
    : null;
}

export function stepTitle(key: string) {
  const [stage, source, index, action, offset] = key.split("-");
  if (stage === "review") {
    if (index === "claim") return "Check claims";
    if (index === "rubric") return "Review quality";
    if (index === "source") return "Check source links";
    if (action === "numeric") return "Correct numerical claims";
    if (action === "patch") return "Repair draft";
    return "Editorial checks";
  }
  if (stage === "plan")
    return source === "judge"
      ? "Review outline · " + index
      : "Plan outline · " + source;
  if (stage === "draft") return "Write draft";
  if (stage === "cover") return "Create cover";
  if (stage === "figures") return "Draw figures";
  if (stage !== "evidence") return key;
  if (source === "serp") return "Search results";
  if (source === "rivals") return "Identify competitors";
  if (source === "redirect") return "Wait for source links";
  if (source === "page") return "Read search result " + (Number(index) + 1);
  const page =
    source === "site"
      ? "Site page " + index
      : "Round " + (Number(source) + 1) + ", page " + (Number(index) + 1);
  if (action === "extract") return page + " · Extract facts";
  if (action === "review")
    return page + " · Review facts from " + (Number(offset) + 1);
  return page;
}
