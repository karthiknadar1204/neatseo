import { activityMessage, type ArticleDetail } from "@repo/contracts";
import {
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  CheckCircle2,
  CircleAlert,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { amount } from "../search/performance";
import { readyForApproval } from "./templates/style-review";

export function ReviewGuide({
  article,
  open,
  reviewing,
}: {
  article: ArticleDetail;
  open: (tab: string) => void;
  reviewing?: boolean;
}) {
  const report = article.editorial?.revisions.at(-1)?.report;
  if (
    article.superseded ||
    !article.draft ||
    article.status !== "completed" ||
    article.review === "discarded" ||
    article.review === "approved"
  )
    return null;
  const blockers = report?.issues.filter((i) => i.severity === "block") ?? [];
  const blocker = blockers[0];
  const summary =
    blockers.length > 1
      ? `${blockers.length} findings need attention. ${reviewing ? "Check the flagged passages below." : "Open the checks to see the affected passages."}`
      : blocker?.message;
  const unchecked = report?.claims.filter(
    (c) => c.verdict === "unjudged",
  ).length;
  const ready = readyForApproval(article) && !unchecked;
  return (
    <div className="mb-6 flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-56 items-start gap-3">
        {ready ? (
          <CheckCircle2
            aria-hidden
            className="mt-0.5 size-5 shrink-0 text-chart-3"
          />
        ) : (
          <CircleAlert
            aria-hidden
            className="mt-0.5 size-5 shrink-0 text-chart-4"
          />
        )}
        <div className="grid min-w-0 gap-1 wrap-anywhere">
          <h2 className="text-base font-medium tracking-tight">
            {ready
              ? "Ready for your review"
              : blocker
                ? "Changes needed"
                : "Verification required"}
          </h2>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {summary ??
              (unchecked
                ? (unchecked === 1
                    ? "One claim could not be verified."
                    : unchecked + " claims could not be verified.") +
                  " Check the supporting evidence and verify the draft again before approval."
                : ready
                  ? "Read the article and check the evidence before approval."
                  : activityMessage(article.reason) ||
                    "Verify this revision before approval.")}
          </p>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={() => open(reviewing ? "draft" : "review")}
      >
        {reviewing ? (
          <>
            <BookOpen /> Read draft
          </>
        ) : (
          <>
            <ClipboardCheck /> View checks
          </>
        )}{" "}
        <ArrowRight />
      </Button>
    </div>
  );
}

export function KeywordDetails({ article }: { article: ArticleDetail }) {
  const { stats, focus, evidence } = article;
  if (!stats && !focus) return null;
  const intent = evidence?.intent || focus?.intent;
  return (
    <section aria-label="Keyword research" className="grid min-w-0 gap-2">
      <h2 className="flex items-center justify-between gap-2 text-sm font-medium">
        Keyword research
        {focus && (
          <span className="text-xs font-normal text-muted-foreground">
            {focus.country} · {focus.language}
          </span>
        )}
      </h2>
      <p>{article.keyword}</p>
      {intent && <p className="text-muted-foreground">Intent · {intent}</p>}
      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/60 p-3">
        <div>
          <dt className="text-xs text-muted-foreground">Searches / mo</dt>
          <dd className="pt-1 text-xl font-semibold tracking-tight tabular-nums">
            {amount(stats?.volume ?? null)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Difficulty</dt>
          <dd className="pt-1 text-xl font-semibold tracking-tight tabular-nums">
            {amount(stats?.difficulty ?? null)}
            {stats?.difficulty != null && (
              <span className="text-xs font-normal text-muted-foreground">
                {" "}
                / 100
              </span>
            )}
          </dd>
        </div>
      </dl>
      <Accordion>
        <AccordionItem>
          <AccordionTrigger className="py-1 text-[13px] font-normal text-muted-foreground">
            Difficulty and rank explained
          </AccordionTrigger>
          <AccordionContent className="grid gap-2 py-1 text-[13px] leading-relaxed text-muted-foreground">
            <p>
              Difficulty estimates how competitive this keyword is. Higher
              values mean more competition. We use the latest available
              DataForSEO measurement, then the tracked keyword or saved topic.
            </p>
            <p>
              Rank is the position of this page in a Google results check for
              the keyword and market. Position 1 is best. A dash means no
              measurement.
            </p>
            <p>
              {article.live?.verifiedAt
                ? "See Performance for rank checks and Google Search Console averages."
                : "Page rank tracking starts after live verification."}
            </p>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </section>
  );
}
