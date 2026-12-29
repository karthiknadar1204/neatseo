import type { ResearchCandidate } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Modal } from "../../modal";
import { amount, rate } from "../performance";
import { SourceLink } from "../keywords/shared";
import { Facts } from "./history";
import { PriorityBadge, PriorityLabel } from "../../content/priority";
import { formatNames } from "../../content/templates/labels";

export const statuses = {
  approved: "Approved",
  pending: "Reserve",
  rejected: "Rejected",
  deferred: "Deferred",
  skipped: "Skipped",
  unresolved: "Unresolved",
} satisfies Record<ResearchCandidate["status"], string>;

export function Evidence({
  candidate: c,
  close,
  shadow,
}: {
  candidate: ResearchCandidate;
  close: () => void;
  shadow: boolean;
}) {
  const { competition } = c;
  const measurement =
    c.source === "search"
      ? "This idea came from Search Console. It reports your impressions and clicks, without market-wide keyword measurements."
      : "The keyword provider returned no measurement for this search in this market.";
  const assessment =
    "The AI assessment did not record this value in this research run.";
  const ranking =
    c.source === "search"
      ? "Search Console ideas skip the keyword ranking step."
      : "Only shortlisted keywords get a rank. This run did not record one for this search.";
  return (
    <Modal wide title={c.keyword} pending={false} close={close}>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">
            {shadow && "Comparison · "}
            {statuses[c.status]}
          </Badge>
          {c.source === "search" ? "Search Console" : "Keyword discovery"}
          {c.format && <Badge variant="outline">{formatNames[c.format]}</Badge>}
          {c.cluster && (
            <Badge
              variant="outline"
              className="h-auto max-w-full whitespace-normal"
            >
              {c.cluster}
            </Badge>
          )}
        </div>
        {c.priority && (
          <div className="flex flex-wrap items-center gap-2">
            <PriorityBadge />
            <PriorityLabel priority={c.priority} />
          </div>
        )}
        <p>{c.reason}</p>
        {c.target && (
          <p className="text-sm wrap-anywhere">
            Update existing page ·{" "}
            <SourceLink url={c.target}>{c.target}</SourceLink>
          </p>
        )}
        {c.reviewRequired && (
          <p className="text-sm text-chart-4">
            This topic needs approval before it can enter the queue.
          </p>
        )}
      </div>
      <Facts
        rows={[
          [
            "Monthly searches",
            c.reviewRequired && c.volume === null
              ? "Unknown"
              : amount(c.volume),
            measurement,
          ],
          [
            "Difficulty",
            c.reviewRequired && c.difficulty === null
              ? "Unknown"
              : amount(c.difficulty),
            measurement,
          ],
          ["Intent", c.intent, assessment],
          ...(c.source === "search"
            ? ([
                [
                  "Impressions",
                  amount(c.impressions),
                  "Search Console did not report impressions for this query.",
                ],
                [
                  "Google position",
                  amount(c.position),
                  "Search Console did not report a position for this query.",
                ],
                [
                  "Days seen",
                  amount(c.days),
                  "The report has no daily observations for this query.",
                ],
              ] satisfies [string, string, string][])
            : []),
        ]}
      />
      <section className="grid gap-3 border-t pt-4">
        <h3>AI qualification</h3>
        <Facts
          rows={[
            ["Audience fit", rate(c.fit), assessment],
            ["Evergreen potential", rate(c.evergreen), assessment],
            ["Competitor promotion", rate(c.competitor), assessment],
          ]}
        />
      </section>
      <section className="grid gap-3 border-t pt-4">
        <h3>Opportunity ranking</h3>
        <Facts
          rows={[
            ["Before competition", amount(c.shortlist), ranking],
            ["After competition", amount(c.rank), ranking],
            ["Opportunity score", amount(c.worth), ranking],
          ]}
        />
        {!competition && c.worth != null && (
          <p className="text-sm text-muted-foreground">
            Search results unavailable. The score uses monthly searches alone.
          </p>
        )}
        {competition && (
          <>
            <Facts
              rows={[
                ["Forum results", amount(competition.forums)],
                ["Outdated results", amount(competition.outdated)],
              ]}
            />
            <p>
              {competition.aiOverview
                ? "AI Overview present"
                : "No AI Overview detected"}
            </p>
            <ol className="list-inside list-decimal space-y-1 text-sm">
              {competition.results.map((result, i) => (
                <li key={i}>
                  <SourceLink url={result.url}>
                    {result.title || result.url || "Untitled result"}
                  </SourceLink>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    </Modal>
  );
}
