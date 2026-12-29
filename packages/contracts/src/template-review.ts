export const templateCriteria = [
  "template_voice",
  "template_specificity",
  "template_usefulness",
  "template_evidence",
] as const;

export function styleDecision(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value) || value < 0 || value > 1)
    return "incomplete";
  if (value > 0.75) return "passed";
  return value <= 0.25 ? "failed" : "incomplete";
}

export function templateStyleReview(scores: Record<string, number>) {
  const decisions = templateCriteria.map((key) => styleDecision(scores[key]));
  if (decisions.includes("failed")) return "failed";
  return decisions.includes("incomplete") ? "incomplete" : "passed";
}
