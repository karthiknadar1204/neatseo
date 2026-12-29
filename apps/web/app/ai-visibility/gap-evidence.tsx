import type { CitationPassage, VisibilityGap } from "@repo/contracts";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Reference } from "../dashboard/content/reference";
import { time } from "../dashboard/providers/format";
import type { SavedAnswer } from "./evidence";

const signals = {
  mention: "Competitors mentioned without your brand",
  citation: "Competitors cited without your site",
  "wrong-page": "Your site was cited, but another page was used",
};

function Passage({
  source,
  gap,
}: {
  source: CitationPassage;
  gap: VisibilityGap;
}) {
  const owned = source.kind === "owned";
  return (
    <Card className="min-w-0 gap-3 p-4 text-sm">
      <div className="grid gap-1">
        <span className="text-xs text-muted-foreground">
          {owned
            ? "Your page"
            : source.kind === "competitor"
              ? "Competitor"
              : "Independent source"}
          {source.changed && (
            <Badge variant="outline" className="ml-2">
              Changed since last read
            </Badge>
          )}
        </span>
        <Reference url={source.url}>{source.title || source.url}</Reference>
        {source.heading && source.heading !== source.title && (
          <p className="font-medium">{source.heading}</p>
        )}
      </div>
      {source.passage && (
        <blockquote className="border-l-2 border-chart-1/60 pl-3 leading-relaxed whitespace-pre-line">
          {source.passage}
        </blockquote>
      )}
      {source.issue && <p className="text-chart-4">{source.issue}</p>}
      <div className="mt-auto grid gap-1 text-xs text-muted-foreground">
        {owned && (
          <>
            <p>
              Google indexing ·{" "}
              {source.indexed === null
                ? "Unknown"
                : source.indexed
                  ? "Confirmed"
                  : "Not indexed"}
            </p>
            <p>
              Canonical URL ·{" "}
              {source.canonical ? (
                <Reference url={source.canonical}>{source.canonical}</Reference>
              ) : (
                "Unknown"
              )}
            </p>
          </>
        )}
        <p>Checked {time(source.retrievedAt)}</p>
        {source.originals.length > 0 && (
          <div className="flex flex-wrap gap-x-2 gap-y-1">
            {source.originals.map((original, i) => {
              const index = gap.samples.findIndex(
                (s) => s.checkId === original.checkId,
              );
              return (
                <Reference key={i} url={original.url}>
                  {index < 0 ? "Original link" : "Answer " + (index + 1)}
                </Reference>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}

export function GapEvidence({
  gap,
  inspect,
}: {
  gap: VisibilityGap;
  inspect: (answer: SavedAnswer) => void;
}) {
  const evidence = gap.diagnosis?.evidence ?? [];
  const relevant = evidence.filter(
    (s) =>
      s.passage ||
      s.url === gap.url ||
      gap.diagnosis?.links.some((link) => link.from === s.url),
  );
  const visible = relevant.length ? relevant : evidence;
  const others = evidence.filter((s) => !visible.includes(s));
  const blocked = others.filter((s) => s.issue).length;
  const here = visible.filter((s) => s.kind === "owned");
  const elsewhere = visible.filter((s) => s.kind !== "owned");
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid gap-2">
        <h3 className="font-medium">Original answers</h3>
        <p className="text-muted-foreground">
          {gap.signals.map((s) => signals[s]).join(" · ")}
        </p>
        {gap.competitors.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Repeated competitors · {gap.competitors.join(", ")}
          </p>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {gap.samples.map((s, i) => (
            <Button
              key={s.checkId}
              variant="outline"
              className="h-auto justify-between px-3 py-3 text-left whitespace-normal"
              onClick={() => inspect(s)}
            >
              <span className="grid gap-1">
                <span>
                  Answer {i + 1} · {s.assistant}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {time(s.createdAt)}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {s.citations
                    ? s.pages.length +
                      (s.pages.length === 1 ? " cited page" : " cited pages")
                    : "Citation capture incomplete"}
                </span>
              </span>
              <ChevronRight />
            </Button>
          ))}
        </div>
      </div>
      {evidence.length > 0 && (
        <section className="grid grid-cols-1 gap-3">
          <h3 className="font-medium">Page comparison</h3>
          <p className="text-muted-foreground">
            These are the passages available when checked. They offer a possible
            explanation for the gap.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[here, elsewhere].map((group, i) => (
              <div key={i} className="grid min-w-0 content-start gap-3">
                {group.length === 0 && (
                  <p className="text-muted-foreground">
                    {i
                      ? "No external passage selected."
                      : "No passage selected from your site."}
                  </p>
                )}
                {group.map((source) => (
                  <Passage key={source.url} source={source} gap={gap} />
                ))}
              </div>
            ))}
          </div>
          {!!others.length && (
            <Accordion>
              <AccordionItem value="other-pages">
                <AccordionTrigger>
                  Other pages checked ({others.length})
                  {blocked > 0 ? " · " + blocked + " unavailable" : ""}
                </AccordionTrigger>
                <AccordionContent>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {others.map((source) => (
                      <Passage key={source.url} source={source} gap={gap} />
                    ))}
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}
        </section>
      )}
    </div>
  );
}
