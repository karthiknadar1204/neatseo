import type { ArticleArchetype } from "./article-writer";

export const pageReviewCriteria = {
  comparison: {
    comparison_sources: "Evidence for both options",
    comparison_terms: "Comparable terms",
    comparison_pricing: "Prices and dates",
    comparison_disclosure: "Publisher disclosure",
    comparison_decision: "Balanced recommendation",
  },
  audience: {
    audience_task: "Audience-specific task",
    audience_proof: "Relevant proof",
    audience_action: "Practical next step",
    audience_originality: "Distinct from existing pages",
  },
} as const;

export const stylePassThreshold = 0.75;

export function passedPageReview(
  type: ArticleArchetype,
  scores: Record<string, number>,
) {
  if (type !== "comparison" && type !== "audience") return true;
  return Object.keys(pageReviewCriteria[type]).every(
    (key) => styleDecision(scores[key]) === "passed",
  );
}

export const templateCriteria = [
  "template_voice",
  "template_specificity",
  "template_usefulness",
  "template_evidence",
] as const;

export function styleDecision(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value) || value < 0 || value > 1)
    return "incomplete";
  if (value > stylePassThreshold) return "passed";
  return value <= 0.25 ? "failed" : "incomplete";
}

export function templateStyleReview(scores: Record<string, number>) {
  const decisions = templateCriteria.map((key) => styleDecision(scores[key]));
  if (decisions.includes("failed")) return "failed";
  return decisions.includes("incomplete") ? "incomplete" : "passed";
}
