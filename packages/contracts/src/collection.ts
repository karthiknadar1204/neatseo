const premiumOperator =
  /(?:(?:all)?in(?:anchor|text|title|url)|cache|define|definition|filetype|id|info|link|site)\s*:/i;

export function responseProvider(targetId: string) {
  if (targetId === "claude-response") return "claude";
  if (targetId === "perplexity-response") return "perplexity";
  return null;
}

export function collectionEligible(
  targetId: string,
  question: string,
): boolean {
  if (!question.trim()) return false;
  if (responseProvider(targetId)) return question.length <= 500;
  switch (targetId) {
    case "app":
    case "gemini-app":
      return question.length <= 2000;
    case "google-mode":
      return question.length <= 700;
    case "google-overview":
      return (
        question.length <= 700 &&
        !premiumOperator.test(question.normalize("NFKC"))
      );
    default:
      return false;
  }
}
