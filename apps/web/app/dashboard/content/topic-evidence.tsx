import type { ContentItem, TopicEvidence } from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { projectHref } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/app/dashboard/placeholders";
import { SourceLink } from "../search/keywords/shared";
import { amount, dateLabel, rate } from "../search/performance";
import { Facts, type Fact } from "../search/research/history";
import { Reference } from "./reference";
import { formatNames } from "./templates/labels";

type Props = {
  item: ContentItem;
  path: string;
  base: string;
};

function angle(item: ContentItem, evidence: TopicEvidence) {
  const { planAngle, trend, opportunity } = evidence;
  if (planAngle || trend) return planAngle || trend?.angle;
  if (item.improvement) return item.improvement.reason;
  if (item.format) return formatNames[item.format] + " · " + item.title;
  if (item.title.toLowerCase() !== item.keyword.toLowerCase())
    return item.title;
  const format = opportunity?.competition?.outdated
    ? "Updated guidance"
    : opportunity?.competition?.forums
      ? "Practical answers to forum questions"
      : item.intent === "commercial"
        ? "Comparison"
        : item.intent === "informational"
          ? "Step-by-step guide"
          : null;
  if (!format) return null;
  return format + " · " + item.title;
}

export function TopicDetails({ item, base, path }: Props) {
  const [evidence, setEvidence] = useState<TopicEvidence | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const res = await fetch(path + "/topics/" + item.id, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (!res.ok) throw new Error();
        const result: TopicEvidence = await res.json();
        if (!signal.aborted) setEvidence(result);
      } catch {
        if (!signal.aborted) setEvidence(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [path, item.id, attempt]);
  if (evidence === undefined)
    return <Placeholder shape="metrics" label="Loading topic evidence" />;
  if (!evidence)
    return (
      <div role="alert">
        Could not load the supporting evidence.{" "}
        <Button
          variant="link"
          onClick={() => {
            setEvidence(undefined);
            retry(attempt + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  const {
    country,
    language,
    researchedAt,
    opportunity,
    related,
    pages,
    trend,
    planAngle,
  } = evidence;
  const competition = opportunity?.competition;
  const results = competition?.results ?? trend?.results ?? [];
  const proposed = angle(item, evidence);
  return (
    <div className="grid min-w-0 gap-5 text-sm wrap-anywhere">
      {!item.improvement && (
        <section className="grid gap-1.5">
          <h3>{planAngle ? "Article angle" : "Proposed angle"}</h3>
          <p>
            {proposed ??
              "The writer will choose an angle after checking search intent and sources."}
          </p>
          {evidence.readerNeed && !planAngle && !trend && (
            <p className="text-muted-foreground">{evidence.readerNeed}</p>
          )}
          {proposed &&
            !planAngle &&
            !trend &&
            item.title.toLowerCase() === item.keyword.toLowerCase() && (
              <p className="text-xs text-muted-foreground">
                Based on the search intent and available results. The article
                plan may change this approach.
              </p>
            )}
        </section>
      )}
      {trend && (
        <section className="grid gap-2">
          <h3>Why now</h3>
          <p>{trend.whyNow}</p>
          {trend.demand && <p>{trend.demand}</p>}
          {trend.ranking && <p>{trend.ranking}</p>}
          {trend.evidence.map((e, i) => (
            <div key={i}>
              <Reference url={e.url}>{e.title}</Reference>
              <p className="text-muted-foreground">{e.signal}</p>
            </div>
          ))}
        </section>
      )}
      {!item.improvement && (
        <section className="grid gap-3 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>Ranking opportunity</h3>
            <span className="text-xs text-muted-foreground">
              {country} · {language}
              {researchedAt && " · " + dateLabel(researchedAt)}
            </span>
          </div>
          {opportunity && (
            <Facts
              rows={[
                ...(opportunity.position === null
                  ? []
                  : ([
                      ["Google position", amount(opportunity.position)],
                      [
                        "Impressions",
                        amount(opportunity.impressions),
                        "This research run has no Search Console impression count for the query.",
                      ],
                      [
                        "Days seen",
                        amount(opportunity.days),
                        "This research run has no daily Search Console data for the query.",
                      ],
                    ] satisfies Fact[])),
                ...(opportunity.shortlist === null
                  ? []
                  : ([
                      ["Shortlist position", amount(opportunity.shortlist)],
                      [
                        "Opportunity score",
                        amount(opportunity.worth),
                        "The research run shortlisted this keyword without recording an opportunity score.",
                      ],
                    ] satisfies Fact[])),
                [
                  "Evergreen potential",
                  rate(opportunity.evergreen),
                  "The assessment did not score how long this topic will stay relevant.",
                ],
                ...(competition
                  ? ([
                      ["Forum results", amount(competition.forums)],
                      ["Outdated pages", amount(competition.outdated)],
                      [
                        "AI Overview",
                        competition.aiOverview ? "Present" : "Absent",
                      ],
                    ] satisfies [string, string][])
                  : []),
              ]}
            />
          )}
          {item.runId && (
            <Link
              className="inline-flex w-fit items-center gap-1 text-chart-1 hover:underline"
              prefetch={false}
              href={projectHref(base, "/queue", {
                section: "research",
                run: item.runId,
                report: "details",
              })}
            >
              Open research details <ArrowUpRight className="size-3.5" />
            </Link>
          )}
        </section>
      )}
      <section className="grid gap-2 border-t pt-4">
        <h3>Existing coverage</h3>
        {related.length ? (
          <>
            <p className="text-muted-foreground">
              Related page titles from the website scan. Check how their scope
              differs.
            </p>
            {related.map((page) => (
              <Reference key={page.url + page.title} url={page.url}>
                {page.title}
              </Reference>
            ))}
          </>
        ) : (
          <p className="text-muted-foreground">
            {pages
              ? "No similar titles in the latest scan of " +
                amount(pages) +
                (pages === 1 ? " page." : " pages.")
              : "No website scan available to compare page titles."}
          </p>
        )}
      </section>
      {!item.improvement && (
        <section className="grid min-w-0 gap-2 border-t pt-4">
          <h3>Competing search results</h3>
          {results.length ? (
            <ol className="grid min-w-0 divide-y">
              {results.map((r, i) => (
                <li
                  key={i}
                  className="grid min-w-0 justify-items-start gap-1 py-2"
                >
                  <SourceLink url={r.url}>
                    {r.title || r.url || "Untitled result"}
                  </SourceLink>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground">
              {opportunity?.shortlist
                ? "The ranking snapshot was unavailable. Competition has not been confirmed."
                : "No search results were saved for this topic."}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
