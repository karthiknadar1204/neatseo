import {
  canRunManualQuote,
  spendQuote,
  type CitationChange,
  type CitationPeriod,
  type QuoteInput,
  type SpendQuote,
  type VisibilityGap,
} from "@repo/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Reference } from "../dashboard/content/reference";
import { useMutation } from "../dashboard/mutation";
import { time, usd } from "../dashboard/providers/format";
import { visibilityRoute } from "./channel";
import type { SavedAnswer } from "./evidence";

const trend = {
  pending: "Still measuring",
  insufficient: "Too little data for a trend",
  improved: "Improved",
  declined: "Declined",
  no_clear_change: "No clear change",
  invalid: "Comparison interrupted",
};
const points = (value: number) =>
  value.toLocaleString("en", {
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
  });

function Reading({
  period,
  metric,
  title,
}: {
  period: CitationPeriod;
  metric: "site" | "page";
  title: string;
}) {
  const rate = metric === "site" ? period.siteRate : period.pageRate;
  return (
    <div className="grid content-start gap-1">
      <dt className="text-xs text-muted-foreground">{title}</dt>
      <dd className="font-medium">
        {rate === null ? (
          period[metric] === null ? (
            "No earlier page"
          ) : (
            "No eligible data"
          )
        ) : (
          <>
            <span className="text-xl">
              {rate.toLocaleString("en", { maximumFractionDigits: 2 })}%
            </span>
            <span className="block text-xs font-normal text-muted-foreground">
              {period[metric]} of {period.eligible} answers
            </span>
          </>
        )}
      </dd>
    </div>
  );
}

function Comparison({
  metric,
  before,
  after,
  change,
}: {
  metric: "site" | "page";
  before: CitationPeriod;
  after: CitationPeriod;
  change: CitationChange;
}) {
  return (
    <Card className="gap-3 p-4 tabular-nums">
      <h3 className="font-medium">
        {metric === "site" ? "Site citations" : "Intended page citations"}
      </h3>
      <dl className="grid grid-cols-2 gap-3">
        <Reading title="Before" period={before} metric={metric} />
        <Reading title="After" period={after} metric={metric} />
      </dl>
      {before[metric] !== null && (
        <div className="grid gap-1 border-t pt-3 text-xs text-muted-foreground">
          <p>{trend[change.status]}</p>
          {change.changePoints !== null && (
            <p className="text-foreground">
              {points(change.changePoints)} percentage points
              {change.matchedQuestions > 1 && (
                <> across {change.matchedQuestions} matched questions</>
              )}
            </p>
          )}
          {change.interval && (
            <p>
              95% interval · {points(change.interval[0])} to{" "}
              {points(change.interval[1])} points
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

type Actions = {
  path: string;
  saved: (message: string) => void;
};

function RepeatCheck({ path, input, saved }: Actions & { input: QuoteInput }) {
  const { run, pending, error, clearError } = useMutation();
  const [price, setPrice] = useState<{
    quote: SpendQuote;
    requestKey: string;
  }>();
  function preview() {
    run(async (send) => {
      const response = await send(path + "/quotes", "POST", input, {
        CONNECTION_UNAVAILABLE:
          "Verify your original connection to repeat this question.",
        QUOTE_CHANGED: "The original check settings are no longer available.",
      });
      const quote = spendQuote.parse(await response.json());
      if (
        !input.repeatCheckId ||
        quote.plan.repeatCheckId !== input.repeatCheckId ||
        quote.eligible !== 1 ||
        quote.planned !== 1 ||
        !canRunManualQuote(quote)
      ) {
        throw new Error(
          "The original question and settings cannot be repeated with this connection.",
        );
      }
      setPrice({ quote, requestKey: crypto.randomUUID() });
    });
  }
  function approve() {
    if (!price) return;
    const { quote, requestKey } = price;
    run(async (send) => {
      await send(
        path + "/checks",
        "POST",
        {
          quoteId: quote.id,
          setVersion: quote.setVersion,
          approvedEligible: quote.eligible,
          requestKey,
        },
        {
          QUOTE_CHANGED: "The settings changed. Request a new price.",
          QUOTE_EXPIRED: "This price expired. Request a new price.",
          PROVIDER_UNAVAILABLE: "Verify the original connection and try again.",
        },
      );
      saved(
        "One repeat check queued. Results update when the answer has been analyzed.",
      );
    });
  }
  const target = price?.quote.targets[0];
  return (
    <div className="grid justify-items-start gap-3 rounded-xl border p-4">
      <h3 className="font-medium">Repeat this question once</h3>
      {price && target ? (
        <>
          <p>
            {target.assistant} · {visibilityRoute(target)} ·{" "}
            {price.quote.plan.markets.join(", ")} ·{" "}
            {target.search ? "Search on" : "Search off"}
          </p>
          <p className="text-xs text-muted-foreground">
            Estimated cost · {usd(price.quote.cost.total)} · Valid until{" "}
            {time(price.quote.expiresAt)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={approve} disabled={pending}>
              Run one check · {usd(price.quote.cost.total)}
            </Button>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => {
                setPrice(undefined);
                clearError();
              }}
            >
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">
            Use the original wording, market and channel. Review the cost before
            running a check.
          </p>
          <Button variant="outline" onClick={preview} disabled={pending}>
            Check price
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

type ResultsProps = Actions & {
  gap: VisibilityGap;
  owner: boolean;
  inspect: (answer: SavedAnswer) => void;
};

export function GapOutcome({ gap, path, owner, inspect, saved }: ResultsProps) {
  const { release, results } = gap;
  const { before, after } = results ?? {};
  if (!release)
    return (
      <div className="grid gap-2">
        <h3 className="font-medium">Waiting for a verified change</h3>
        <p className="text-muted-foreground">
          Once the change is live, compare citations for this question in the 28
          days before and after the release.
        </p>
      </div>
    );
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid gap-1">
        <h3 className="font-medium">
          {release.rolledBack ? "Rolled back" : "Verified live"} ·{" "}
          {time(release.at)}
        </h3>
        <Reference url={release.url}>{release.url}</Reference>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {release.commit && <span>Commit {release.commit.slice(0, 8)}</span>}
          {gap.pullRequestUrl && (
            <Reference url={gap.pullRequestUrl}>GitHub change</Reference>
          )}
        </div>
      </div>
      {results && before && after && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Comparison
              before={before}
              after={after}
              change={results.site}
              metric="site"
            />
            <Comparison
              before={before}
              after={after}
              change={results.page}
              metric="page"
            />
          </div>
          <div className="grid gap-1.5">
            {results.firstCitationAt && (
              <p>
                First page citation after release ·{" "}
                {time(results.firstCitationAt)}
              </p>
            )}
            {results.reasons.map((reason) => (
              <p className="text-muted-foreground" key={reason}>
                {reason}
              </p>
            ))}
            {results.nextCheckAt && (
              <p>Next scheduled check · {time(results.nextCheckAt)}</p>
            )}
            {results.hold && <p>{results.hold}</p>}
          </div>
          {owner && results.repeat && !results.hold && (
            <RepeatCheck path={path} input={results.repeat} saved={saved} />
          )}
          <div>
            <h3 className="mb-1 font-medium">Answers and coverage</h3>
            <Accordion>
              {[before, after].map((period) => (
                <AccordionItem key={period.from}>
                  <AccordionTrigger>
                    <span className="grid gap-1">
                      <span>
                        {period === before ? "Before" : "After"} ·{" "}
                        {period.eligible} of {period.answers.length} eligible ·{" "}
                        {period.weeks} of 4 weeks
                      </span>
                      <span className="text-xs font-normal text-muted-foreground">
                        {time(period.from)} – {time(period.to)}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="grid gap-1">
                      {period.answers.length === 0 && (
                        <span className="text-muted-foreground">
                          No answers in this period.
                        </span>
                      )}
                      {period.answers.map((answer) => (
                        <Button
                          key={answer.checkId}
                          variant="ghost"
                          className="h-auto justify-between py-2 text-left whitespace-normal"
                          onClick={() =>
                            inspect({ ...answer, question: gap.question })
                          }
                        >
                          <span className="grid gap-0.5">
                            <span>{time(answer.createdAt)}</span>
                            <span className="text-xs font-normal text-muted-foreground">
                              {answer.reason
                                ? "Excluded · " +
                                  answer.reason.replaceAll("_", " ")
                                : answer.page
                                  ? "Intended page cited"
                                  : answer.site
                                    ? "Site cited"
                                    : "Site absent"}
                            </span>
                          </span>
                          <ChevronRight />
                        </Button>
                      ))}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </>
      )}
    </div>
  );
}
