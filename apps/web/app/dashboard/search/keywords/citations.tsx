import { searchCitations, type KeywordDashboard } from "@repo/contracts";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { percent } from "../../../insights/links";

export function SearchCitations({
  data,
  select,
}: {
  data: KeywordDashboard;
  select: (keyword: string) => void;
}) {
  if (!data.domain) return null;
  const summary = searchCitations(data.domain, data.tracked);
  return (
    <CitationSummary domain={data.domain} summary={summary} select={select} />
  );
}

export function CitationSummary({
  domain,
  summary,
  select,
  source,
}: {
  domain: string;
  summary: ReturnType<typeof searchCitations>;
  select?: (keyword: string) => void;
  source?: React.ReactNode;
}) {
  if (!summary.checked) return null;
  return (
    <Card className="gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Google AI Overviews</h2>
        <Badge variant="secondary">
          {summary.shown
            ? percent(summary.rate) + " cited this site"
            : "No overviews seen"}
        </Badge>
      </div>
      {source}
      <p className="text-sm text-muted-foreground">
        Google showed an overview for {summary.shown} of {summary.checked}{" "}
        keywords in the latest eligible checks. {summary.cited} cited {domain}.
      </p>
      {summary.gaps.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            Missing citations ({summary.gaps.length})
          </summary>
          <div className="mt-2 grid divide-y">
            {summary.gaps.map((t) => (
              <div
                key={t.keyword}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                {select ? (
                  <Button
                    variant="link"
                    className="h-auto max-w-full p-0 text-left whitespace-normal wrap-anywhere"
                    onClick={() => select(t.keyword)}
                  >
                    {t.keyword}
                  </Button>
                ) : (
                  <strong className="text-sm wrap-anywhere">{t.keyword}</strong>
                )}
                <span className="text-xs wrap-anywhere text-muted-foreground">
                  {t.domains.slice(0, 3).join(" · ") || "No sources returned"} ·{" "}
                  {t.at.slice(0, 10)}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
      {!!summary.competingDomains.length && (
        <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
          Most cited on missed keywords
          {summary.competingDomains.slice(0, 4).map((r) => (
            <Badge variant="outline" key={r.domain}>
              {r.domain} · {r.count}
            </Badge>
          ))}
        </div>
      )}
      {summary.days.length > 1 && (
        <details>
          <summary className="cursor-pointer text-sm">
            Daily observations
          </summary>
          {summary.days
            .slice()
            .reverse()
            .map((row) => (
              <p key={row.date} className="py-1 text-xs text-muted-foreground">
                {row.date} · {row.checks} checks · {row.shown} overviews ·{" "}
                {row.cited} citations
              </p>
            ))}
        </details>
      )}
    </Card>
  );
}
