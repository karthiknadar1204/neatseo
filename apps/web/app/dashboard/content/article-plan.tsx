import type { ArticlePlan, EvidenceSheet } from "@repo/contracts";
import { BookOpen, ClipboardCheck, Lightbulb, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Facts } from "../search/research/history";
import { Passages, supportingPassages } from "./article-evidence";
import { Reference } from "./reference";

function References({
  title,
  ids,
  sheet,
}: {
  title: string;
  ids: string[];
  sheet: EvidenceSheet | null;
}) {
  if (!sheet || !ids.length) return null;
  const rows = supportingPassages(ids, sheet);
  if (!rows.length) return null;
  return (
    <DetailSheet>
      <SheetTrigger
        aria-label={`Supporting facts for ${title}`}
        render={<Button variant="outline" size="sm" />}
      >
        <BookOpen />
        {rows.length} {rows.length === 1 ? "reference" : "references"}
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            Supporting facts and source passages
          </SheetDescription>
        </DetailHeader>
        <DetailBody>
          <Passages rows={rows} />
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

function Reviews({ reviews }: { reviews: ArticlePlan["reviews"] }) {
  if (!reviews.length) return null;
  return (
    <DetailSheet>
      <SheetTrigger render={<Button size="sm" variant="outline" />}>
        <ClipboardCheck />
        Plan reviews ({reviews.length})
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Plan reviews</SheetTitle>
          <SheetDescription>
            Scores and changes, most recent first
          </SheetDescription>
        </DetailHeader>
        <DetailBody>
          {[...reviews].reverse().map((review) => (
            <section
              className="grid gap-4 border-b pb-5 last:border-0"
              key={review.attempt}
            >
              <h3 className="text-base">Review {review.attempt}</h3>
              <Facts
                rows={Object.entries(review.scores).map(([key, value]) => [
                  key.replaceAll("_", " "),
                  value,
                ])}
              />
              {review.issues.map((s, i) => (
                <p key={i}>{s}</p>
              ))}
              {review.fixes.map((s, i) => (
                <p key={i}>
                  <strong className="text-chart-1">Revision</strong> · {s}
                </p>
              ))}
              {review.unjudged.map((s, i) => (
                <p key={i}>Unchecked · {s.replaceAll("_", " ")}</p>
              ))}
            </section>
          ))}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

export function Plan({
  plan,
  sheet,
}: {
  plan: ArticlePlan;
  sheet: EvidenceSheet | null;
}) {
  return (
    <section className="@container grid min-w-0 gap-7 leading-relaxed wrap-anywhere">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
            Page details
          </h2>
          <Reviews reviews={plan.reviews} />
        </div>
        <p className="text-xs text-muted-foreground">
          {plan.mode === "edit" ? "Page update" : "New article"} ·{" "}
          {plan.archetype.replaceAll("-", " ")} ·{" "}
          {plan.targetWords.toLocaleString()} words planned
        </p>
        <p>{plan.description}</p>
        <div className="text-sm text-muted-foreground">
          {plan.targetUrl ? (
            <Reference url={plan.targetUrl}>{plan.targetUrl}</Reference>
          ) : (
            "/" + plan.slug
          )}
        </div>
      </div>
      <Card>
        <CardContent className="grid gap-5 divide-y @2xl:grid-cols-2 @2xl:divide-x @2xl:divide-y-0">
          <section className="grid content-start gap-1.5 pb-4 @2xl:pr-5 @2xl:pb-0">
            <h3 className="flex items-center gap-2 text-chart-1">
              <Users className="size-4" /> Reader
            </h3>
            <p>{plan.reader}</p>
            <p className="text-muted-foreground">{plan.intent.join(" · ")}</p>
          </section>
          <section className="grid gap-2">
            <h3
              data-article-heading
              tabIndex={-1}
              className="flex scroll-mt-32 items-center gap-2 text-chart-2"
            >
              <Lightbulb className="size-4" /> Original contribution
            </h3>
            <p>{plan.angle}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {plan.gain.type.replaceAll("_", " ")} · {plan.gain.where}
              </span>
              <References
                title="Original contribution"
                ids={plan.gain.backedBy}
                sheet={sheet}
              />
            </div>
          </section>
        </CardContent>
      </Card>
      <div className="grid gap-2">
        <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
          Introduction
        </h2>
        <p>{plan.introduction}</p>
      </div>
      <ol>
        {plan.sections.map((s, i) => (
          <li
            className="relative grid gap-1.5 pb-6 pl-10 before:absolute before:inset-y-0 before:left-3.5 before:border-l last:pb-0 last:before:hidden"
            key={i}
          >
            <span
              aria-hidden
              className="absolute top-0 left-0 grid size-7 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary ring-4 ring-background"
            >
              {i + 1}
            </span>
            <h3
              data-article-heading
              tabIndex={-1}
              className="scroll-mt-32 text-base leading-snug font-semibold tracking-tight"
            >
              <span className="sr-only">{i + 1}. </span>
              {s.heading}
            </h3>
            <p className="text-muted-foreground">{s.outcome}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <References title={s.heading} ids={s.factIds} sheet={sheet} />
              <span className="text-xs text-muted-foreground">
                {s.format.replaceAll("_", " ")}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {plan.faq.length > 0 && (
        <section className="grid gap-2 border-t pt-5">
          <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
            Reader questions
          </h2>
          <ul className="grid list-disc gap-1.5 pl-5 marker:text-chart-1">
            {plan.faq.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
