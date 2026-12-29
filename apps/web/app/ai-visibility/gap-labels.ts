import type { CitationDiagnosis, VisibilityGap } from "@repo/contracts";

const stage = {
  waiting: "Awaiting analysis",
  analyzing: "Comparing sources",
  review: "Ready for review",
  monitoring: "Monitoring",
  dismissed: "Dismissed",
  approved: "Approved",
  published: "Published",
  stale: "Evidence changed",
};

const outcomes: Record<CitationDiagnosis["outcome"], string> = {
  update: "Update a section",
  create: "Create a page",
  link: "Add an internal link",
  technical: "Review a technical issue",
  coverage: "Consider external coverage",
  proof: "More evidence needed",
  inventory: "Check the site inventory",
  monitor: "Keep monitoring",
};

const signals = {
  mention: "Brand missing",
  citation: "Site citation missing",
  "wrong-page": "Another page cited",
};

export function gapStage(gap: VisibilityGap) {
  if (gap.release?.rolledBack) return "Rolled back";
  return stage[gap.stage];
}

export function gapAction(gap: VisibilityGap) {
  if (gap.diagnosis) return outcomes[gap.diagnosis.outcome];
  return gap.signals.map((signal) => signals[signal]).join(" · ");
}
