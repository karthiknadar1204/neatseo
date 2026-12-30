import { pageReviewCriteria } from "@repo/contracts";
import type {
  ArticleDetail,
  EditorialCommand,
  EditorialReport,
  EvidenceSheet,
} from "@repo/contracts";
import { CheckCircle2, CircleAlert, History, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { time } from "../providers/format";
import { Choice } from "../search/keywords/market";
import { Support } from "./article-reader";
import { HistoryComparison } from "./revision-comparison";
import {
  readyForApproval,
  PageReview,
  StyleReview,
  styleNames,
} from "./templates/style-review";
import { blockNames } from "./templates/labels";

export type Decision = Exclude<EditorialCommand, { action: "edit" }>;
const verdicts = {
  supported: "Supported",
  contradicted: "Contradicted",
  unjudged: "Unchecked",
  weak: "Weak support",
  reasoning: "Reasoning",
};
const origins = {
  writer: "Original draft",
  edit: "Edited",
  repair: "Automatic repair",
  restore: "Restored",
  verify: "Verified again",
  feedback: "Revised from feedback",
};
const decisions = {
  approve: "Approved",
  reject: "Changes requested",
  discard: "Discarded",
  automatic: "Automatically approved",
};

const reviewLabels: Record<string, string> = {
  template_outline: "Required sections",
  template_link: "Required link",
  ...styleNames,
  ...pageReviewCriteria.comparison,
  ...pageReviewCriteria.audience,
  unjudged: "Incomplete review",
  ...Object.fromEntries(
    Object.entries(blockNames).map(([key, name]) => ["template_" + key, name]),
  ),
};

function findingName(key: string) {
  return (
    reviewLabels[key] ??
    key
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_-]/g, " ")
      .toLowerCase()
  );
}

function Report({
  report,
  sheet,
  weights,
}: {
  weights?: ArticleDetail["reviewWeights"];
  report: EditorialReport;
  sheet: EvidenceSheet | null;
}) {
  const [filter, select] = useState("all");
  const [query, search] = useState("");
  const { issues, claims, fixes, scores } = report;
  const review = useRef<HTMLElement>(null);
  const unchecked = claims.filter((c) => c.verdict === "unjudged").length;
  const blockers = issues.filter((i) => i.severity === "block");
  const warnings = issues.filter((i) => i.severity === "warning");
  const matches = claims.filter(
    (c) =>
      (filter === "all" || c.verdict === filter) &&
      [c.text, c.reason, ...c.factIds]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const options = [
    { value: "all", label: "All verdicts" },
    ...Object.entries(verdicts).flatMap(([value, label]) => {
      const n = claims.filter((c) => c.verdict === value).length;
      return n ? [{ value, label: label + " · " + n }] : [];
    }),
  ];
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center gap-5 rounded-xl border p-4 @lg:p-5">
        <div className="relative flex size-24 shrink-0 flex-col items-center justify-center text-xs text-muted-foreground tabular-nums">
          <svg
            aria-hidden
            viewBox="0 0 72 72"
            className="absolute inset-0 size-full -rotate-90"
            fill="none"
            strokeWidth="5"
          >
            <circle
              cx="36"
              cy="36"
              r="32"
              stroke="currentColor"
              className="text-muted"
            />
            <circle
              cx="36"
              cy="36"
              r="32"
              pathLength="100"
              strokeDasharray={report.score + " 100"}
              stroke="currentColor"
              className={
                blockers.length || unchecked ? "text-chart-4" : "text-primary"
              }
            />
          </svg>
          <span className="text-2xl leading-tight font-semibold tracking-tight text-foreground">
            {report.score}
          </span>
          /100
        </div>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-lg font-semibold tracking-tight">
            Editorial score
          </h2>
          {claims.length > 0 && (
            <p className="mt-1 text-sm">
              {claims.filter((claim) => claim.verdict === "supported").length}{" "}
              of {claims.length} claims supported
            </p>
          )}
          <p className="mt-1 text-[13px] text-muted-foreground">
            {blockers.length
              ? blockers.length + " blocking"
              : unchecked
                ? "Verification incomplete"
                : "No blockers"}{" "}
            · {warnings.length} {warnings.length === 1 ? "warning" : "warnings"}{" "}
            · {time(report.at)}
          </p>
          {unchecked > 0 && (
            <Button
              variant="link"
              size="sm"
              className="h-auto max-w-full px-0 text-left whitespace-normal text-chart-4"
              onClick={() => {
                search("");
                select("unjudged");
                review.current?.focus({ preventScroll: true });
                review.current?.scrollIntoView({ block: "start" });
              }}
            >
              {unchecked} of {claims.length} claims unchecked · Approval blocked
            </Button>
          )}
        </div>
        {weights && (
          <Accordion className="basis-full border-t">
            <AccordionItem>
              <AccordionTrigger className="pb-0 font-normal text-muted-foreground">
                How is the score calculated?
              </AccordionTrigger>
              <AccordionContent className="grid gap-2 pt-3 pb-0 text-[13px] leading-relaxed text-muted-foreground">
                <p className="font-medium text-foreground tabular-nums">
                  100 × (1 − {weights.lost} / {weights.total}) ≈ {weights.score}
                </p>
                <p>
                  Checks with findings carry a combined weight of {weights.lost}{" "}
                  out of {weights.total}. Each distinct check counts once, using
                  its most severe finding. A blocker weighs 3 and a warning
                  weighs 1.
                </p>
                <p>
                  {issues.length} findings across {weights.checks} checks. A
                  blocker prevents approval at any score. Claim coverage is
                  shown separately.
                </p>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        )}
      </div>
      {issues.length > 0 && (
        <section>
          <h3 className="pb-1 font-medium">Findings</h3>
          <ol aria-label="Editorial findings" className="divide-y">
            {[...blockers, ...warnings].map((issue, i) => (
              <li key={i} className="grid min-w-0 gap-2 py-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className={
                      issue.severity === "block"
                        ? "bg-destructive/10 text-destructive"
                        : "bg-chart-4/10 text-chart-4"
                    }
                  >
                    <CircleAlert />{" "}
                    {issue.severity === "block" ? "Blocking" : "Warning"}
                  </Badge>
                  <span className="first-letter:uppercase">
                    {findingName(issue.code)}
                  </span>
                  {issue.confidence != null && issue.confidence > 0 && (
                    <span>
                      · {Math.round(issue.confidence * 100)}% confidence
                    </span>
                  )}
                </div>
                {issue.passage && (
                  <blockquote className="rounded-r-lg border-l-2 border-chart-4/50 bg-muted/50 px-4 py-3 leading-relaxed text-muted-foreground">
                    {issue.passage.replace(
                      /\[([^\]\n]+)\]\(https?:\/\/[^)\n]+\)/gu,
                      "$1",
                    )}
                  </blockquote>
                )}
                <p className="leading-relaxed">{issue.message}</p>
                <Support ids={issue.factIds ?? []} sheet={sheet} />
              </li>
            ))}
          </ol>
        </section>
      )}
      {!!fixes.length && (
        <section className="grid gap-2">
          <h3 className="font-medium">Changes made</h3>
          {fixes.map((text, i) => (
            <p key={i} className="flex gap-2 leading-relaxed">
              <CheckCircle2 className="mt-1 size-4 shrink-0 text-chart-3" />
              {text}
            </p>
          ))}
        </section>
      )}
      {!!Object.keys(scores).length && (
        <details>
          <summary className="cursor-pointer font-medium">
            Quality scores
          </summary>
          <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {Object.entries(scores).map(([key, value]) => (
              <div
                className="flex justify-between gap-2 border-t py-2"
                key={key}
              >
                <dt className="text-muted-foreground first-letter:uppercase">
                  {findingName(key)}
                </dt>
                <dd className="tabular-nums">{Number(value.toFixed(2))}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {!!claims.length && (
        <section
          ref={review}
          aria-label="Claim review"
          tabIndex={-1}
          className="grid min-w-0 scroll-mt-28 gap-3 border-t pt-5"
        >
          <div className="flex justify-between gap-2">
            <h3 className="font-medium">Claim review</h3>
            <span aria-live="polite" className="text-muted-foreground">
              {matches.length} of {claims.length}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Search claims"
              className="min-w-0 flex-1 basis-44"
              type="search"
              placeholder="Search claims, reasons or fact IDs"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <Choice
              title="Filter verdicts"
              options={options}
              value={filter}
              choose={select}
            />
          </div>
          {!matches.length && (
            <p className="text-muted-foreground">No matching claims.</p>
          )}
          <ol aria-label="Claims" className="divide-y">
            {matches.map((claim, i) => (
              <li
                key={filter + query + i}
                className="grid min-w-0 gap-2 py-5 leading-relaxed wrap-anywhere"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className={
                      claim.verdict === "supported"
                        ? "text-chart-3"
                        : claim.verdict === "contradicted"
                          ? "text-destructive"
                          : ""
                    }
                  >
                    {verdicts[claim.verdict]}
                  </Badge>
                  {claim.verdict !== "unjudged" && claim.confidence > 0 && (
                    <span>
                      {Math.round(claim.confidence * 100)}% confidence
                    </span>
                  )}
                </div>
                <p>{claim.text}</p>
                <p className="text-muted-foreground">{claim.reason}</p>
                {claim.quote && !claim.factIds.length && (
                  <blockquote className="border-l-2 pl-3 text-muted-foreground">
                    {claim.quote}
                  </blockquote>
                )}
                <Support ids={claim.factIds} sheet={sheet} />
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

export function Revisions({
  data,
  restore,
}: {
  data: ArticleDetail;
  restore: ((action: Decision) => void) | null;
}) {
  const history = data.editorial;
  const [open, setOpen] = useState(new Set<number>());
  if (!history?.revisions.length) return null;
  const current = history.revisions.at(-1)!;
  return (
    <section className="mb-6 grid min-w-0 gap-2 border-b pb-6">
      <h2 className="flex items-center gap-2 font-medium">
        <History size={16} /> Revision history
      </h2>
      {[...history.revisions].reverse().map((r) => (
        <details
          id={`article-revision-${r.revision}`}
          key={r.revision}
          className="min-w-0 scroll-mt-32 border-t py-2"
          onToggle={(event) => {
            const visible = event.currentTarget.open;
            setOpen((previous) => {
              const next = new Set(previous);
              if (visible) next.add(r.revision);
              else next.delete(r.revision);
              return next;
            });
          }}
        >
          <summary className="cursor-pointer text-sm">
            <span className="font-medium">
              Revision {r.revision} · {origins[r.origin]}
            </span>
            {r === current && (
              <Badge className="ml-2" variant="secondary">
                Current
              </Badge>
            )}
            <span className="ml-4 mt-1 block text-xs text-muted-foreground">
              {time(r.at)} {r.report && " · Score " + r.report.score + "/100"}
            </span>
          </summary>
          {open.has(r.revision) && (
            <div className="mt-4 grid min-w-0 gap-4 text-sm">
              {r.feedback && (
                <blockquote className="whitespace-pre-wrap border-l-2 pl-3 text-muted-foreground">
                  {r.feedback}
                </blockquote>
              )}
              {history.decisions
                .filter((d) => d.revision === r.revision)
                .map((d, i) => (
                  <p key={i}>
                    {decisions[d.action]} · {time(d.at)}
                    {d.feedback && (
                      <span className="mt-1 block whitespace-pre-wrap text-muted-foreground">
                        {d.feedback}
                      </span>
                    )}
                  </p>
                ))}
              <HistoryComparison revision={r} revisions={history.revisions} />
              <details>
                <summary className="cursor-pointer">Saved text</summary>
                <p className="my-3 text-muted-foreground">{r.description}</p>
                <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {r.markdown}
                </pre>
              </details>
              {r.report && (
                <details>
                  <summary className="mb-3 cursor-pointer">
                    Saved review
                  </summary>
                  <Report report={r.report} sheet={data.evidence} />
                </details>
              )}
              {r !== current && restore && (
                <Button
                  variant="outline"
                  className="justify-self-start"
                  onClick={() =>
                    restore({
                      action: "restore",
                      id: data.id,
                      updatedAt: data.updatedAt,
                      revision: r.revision,
                    })
                  }
                >
                  <RotateCcw /> Restore revision {r.revision}
                </Button>
              )}
            </div>
          )}
        </details>
      ))}
    </section>
  );
}

export function Checks({
  data,
  confirm,
}: {
  data: ArticleDetail;
  confirm: ((action: Decision) => void) | null;
}) {
  const current = data.editorial?.revisions.at(-1);
  return (
    <div className="grid min-w-0 gap-6">
      <PageReview data={data} />
      <StyleReview data={data} />
      {current?.report ? (
        <Report
          report={current.report}
          sheet={data.evidence}
          weights={data.reviewWeights}
        />
      ) : (
        <div className="grid gap-2">
          <h2 className="text-lg font-medium">
            {data.review !== "checking"
              ? "No review for this revision"
              : data.status === "running"
                ? "Verification in progress"
                : data.status === "waiting" || data.status === "queued"
                  ? "Waiting for verification"
                  : "Verification incomplete"}
          </h2>
          <p className="text-muted-foreground">
            Verification checks the article’s links, structure and claims
            against the collected evidence. Repairs are saved as separate
            revisions.
          </p>
        </div>
      )}
      {confirm && readyForApproval(data) && (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() =>
            confirm({
              action: "verify",
              id: data.id,
              updatedAt: data.updatedAt,
            })
          }
        >
          Verify again
        </Button>
      )}
    </div>
  );
}
