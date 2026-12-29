import {
  styleDecision,
  templateCriteria,
  templateStyleReview,
  type ArticleDetail,
} from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { formatNames, versionName } from "./labels";

export const styleNames = {
  template_voice: "Voice and language",
  template_specificity: "Specificity",
  template_usefulness: "Usefulness",
  template_evidence: "Evidence",
};

const outcomes = {
  passed: "Passed",
  failed: "Changes needed",
  incomplete: "Incomplete",
};

export function readyForApproval(data: ArticleDetail) {
  if (data.review !== "ready") return false;
  if (!data.template?.version) return true;
  const report = data.editorial?.revisions.at(-1)?.report;
  return (
    !!report &&
    !report.issues.some((issue) => issue.severity === "block") &&
    !report.claims.some((claim) => claim.verdict === "unjudged") &&
    templateStyleReview(report.scores) === "passed"
  );
}

export function StyleReview({ data }: { data: ArticleDetail }) {
  const { template, editorial, status, review } = data;
  if (!template?.version) return null;
  const report = editorial?.revisions.at(-1)?.report;
  const running =
    review === "checking" && ["running", "waiting", "queued"].includes(status);
  const result = templateStyleReview(report?.scores ?? {});
  const passed = result === "passed";
  return (
    <section
      aria-label="Style review"
      className="grid gap-3 rounded-xl border p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2>Style review</h2>
        <Badge
          variant={running ? "secondary" : passed ? "default" : "destructive"}
        >
          {running ? "In progress" : outcomes[result]}
        </Badge>
      </header>
      <p className="text-[13px] text-muted-foreground">
        {formatNames[template.format]} · {versionName(template)}
      </p>
      {report && (
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {templateCriteria.map((key) => {
            const outcome = styleDecision(report.scores[key]);
            return (
              <div
                key={key}
                className="flex flex-wrap justify-between gap-2 border-t pt-2 text-[13px]"
              >
                <dt>{styleNames[key]}</dt>
                <dd
                  className={
                    outcome === "passed" ? "text-primary" : "text-destructive"
                  }
                >
                  {outcomes[outcome]}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {!running && !passed && (
        <p className="text-[13px] text-muted-foreground">
          {result === "failed"
            ? "Review the findings and verify the revised draft before approval."
            : "Approval is blocked until verification completes the style review for this revision."}
        </p>
      )}
    </section>
  );
}
