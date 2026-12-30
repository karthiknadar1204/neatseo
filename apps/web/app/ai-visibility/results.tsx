import {
  type Metric,
  type VisibilityData,
  type VisibilitySample,
} from "@repo/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MetricHelp } from "@/components/ui/metric-help";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { VisibilityChart } from "./visibility-chart";
import { channelLabel } from "./channel";
import { time } from "../dashboard/providers/format";

type Props = { data: VisibilityData };
type Inspect = { inspect: (sample: VisibilitySample) => void };
const pct = (v: number) =>
  v.toLocaleString("en", { style: "percent", maximumFractionDigits: 1 });
function rate(n: number, total: number) {
  return total ? (
    <>
      {" "}
      {pct(n / total)}{" "}
      <span className="ml-1 text-muted-foreground">
        {n}/{total}
      </span>
    </>
  ) : (
    "No eligible data"
  );
}
function RateBar({ count, total }: { count: number; total: number }) {
  if (!total)
    return <span className="text-muted-foreground">No eligible data</span>;
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span
        aria-hidden
        className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted lg:block"
      >
        <span
          className="block h-full rounded-full bg-chart-1"
          style={{ width: (count / total) * 100 + "%" }}
        />
      </span>
      <span>{rate(count, total)}</span>
    </span>
  );
}

function Measure({
  label,
  m,
  reason,
  unit,
}: {
  label: string;
  m: Metric;
  reason: string;
  unit: string;
}) {
  return (
    <Card className="min-w-0 gap-1.5 p-3 shadow-none sm:p-4">
      <span className="text-xs font-medium text-muted-foreground sm:text-[13px]">
        {label}
      </span>
      <strong className="mt-auto flex items-center gap-1 text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
        {m.value === null ? (
          <>
            <span aria-hidden>—</span>
            <MetricHelp label={label} text={reason} />
          </>
        ) : (
          pct(m.value)
        )}
      </strong>
      <span className="text-xs text-muted-foreground">
        {m.denominator
          ? m.numerator + " of " + m.denominator + " " + unit
          : "No eligible data"}
      </span>
    </Card>
  );
}

export function Summary({ data }: Props) {
  const { metrics: m, trend: t } = data;
  const excluded = t.excludedPrevious + t.excludedCurrent;
  const pending = data.samples.filter((s) => s.outcome === "pending").length;
  return (
    <section
      aria-label="Visibility measurements"
      className="grid gap-4 text-sm tabular-nums"
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:gap-4">
        <Measure
          label="Brand mentions"
          m={m.mentionRate}
          unit={m.mentionRate.denominator === 1 ? "answer" : "answers"}
          reason="Brand mentions appear once a check returns an answer that can be analysed."
        />
        <Measure
          label="Share of voice"
          m={m.shareOfVoice}
          unit={m.shareOfVoice.denominator === 1 ? "mention" : "mentions"}
          reason="Share of voice compares mentions of your brand with all tracked brands. No tracked brand was identified."
        />
        <Measure
          label="Site citations"
          m={m.ownedPage}
          unit={m.ownedPage.denominator === 1 ? "answer" : "answers"}
          reason="This channel has no answers with a complete list of citations. Try a different channel or period."
        />
        <Measure
          label="Target page citations"
          m={m.exactPage}
          unit={m.exactPage.denominator === 1 ? "answer" : "answers"}
          reason="An answer needs both a target page on its question and a complete list of citations."
        />
      </div>
      <div className="grid min-w-0 gap-4 rounded-xl border bg-card">
        <VisibilityChart data={data} />
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 border-t px-4 py-3 text-xs text-muted-foreground sm:px-5">
          <span>
            Observed{" "}
            <strong className="text-foreground">
              {rate(m.collection.numerator, m.scheduled)}
            </strong>
          </span>
          <span>
            {pending > 0 && <>{pending} pending · </>}
            {m.scheduled - m.collection.numerator - pending} missing ·{" "}
            {m.eligible} usable
          </span>
          <span>
            Complete citations{" "}
            <strong className="text-foreground">
              {rate(m.citationCoverage.numerator, m.eligible)}
            </strong>
          </span>
          {m.overview.denominator > 0 && (
            <span>
              Overview present{" "}
              {rate(m.overview.numerator, m.overview.denominator)}
            </span>
          )}
        </div>
      </div>
      <div className="grid gap-5 border-b py-2 pb-5 sm:grid-cols-2 sm:gap-8">
        <div className="grid content-start gap-1">
          <h2 className="font-medium">Recommendation</h2>
          <p>
            {m.recommendationAmongMentions.denominator
              ? rate(
                  m.recommendationAmongMentions.numerator,
                  m.recommendationAmongMentions.denominator,
                )
              : m.eligible
                ? "No brand mentions to assess"
                : "No usable answers to assess"}
          </p>
          {m.judgmentCoverage.denominator > 0 && (
            <p className="text-xs text-muted-foreground">
              Assessed{" "}
              {rate(
                m.judgmentCoverage.numerator,
                m.judgmentCoverage.denominator,
              )}{" "}
              · {m.judgmentCoverage.denominator - m.judgmentCoverage.numerator}{" "}
              unknown
            </p>
          )}
        </div>
        <div className="grid content-start gap-1">
          <h2 className="font-medium">Mention trend</h2>
          <p>
            {t.insufficient
              ? "Check the same five questions in both periods to compare."
              : `${t.changePoints} pp · 95% interval ${t.interval?.join(" to ")} pp`}
          </p>
          <p className="text-xs text-muted-foreground">
            Compared with {data.previousFrom} – {data.previousTo} ·{" "}
            {t.matchedQuestions} matched questions · {excluded} excluded samples
            {excluded > 0
              ? " (" +
                Object.entries(t.reasons)
                  .map(([key, n]) => key + " " + n)
                  .join(", ") +
                ")"
              : ""}
          </p>
        </div>
      </div>
    </section>
  );
}
export function ChannelList({
  data,
  choose,
}: Props & { choose: (target: string) => void }) {
  if (!data.channels.length) return null;
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="font-medium">Channels in this market</h2>
      <div className="min-w-0 overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              {["Channel", "Observed", "Mentions", "Site citations"].map(
                (h) => (
                  <TableHead key={h}>{h}</TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.channels.map((c) => {
              const o = data.options.find((o) => o.target === c.target)!;
              return (
                <TableRow
                  key={c.target}
                  data-state={
                    c.target === data.selected?.target ? "selected" : undefined
                  }
                >
                  <TableCell>
                    <Button
                      variant="link"
                      size="sm"
                      className="px-0"
                      onClick={() => choose(c.target)}
                    >
                      {o.assistant} <ChevronRight />
                    </Button>{" "}
                    <Badge variant="secondary">{channelLabel(o)}</Badge>
                  </TableCell>
                  <TableCell>
                    {c.observed}/{c.attempted}
                    {c.pending > 0 ? " · " + c.pending + " pending" : ""}
                  </TableCell>
                  <TableCell>
                    <RateBar count={c.named} total={c.usable} />
                  </TableCell>
                  <TableCell>
                    <RateBar count={c.owned} total={c.captured} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
export function state(s: VisibilitySample) {
  if (s.outcome === "no_overview") return "No AI Overview";
  if (s.excluded === "analysis_pending") return "Analysis pending";
  if (s.excluded === "analysis_failed") return "Analysis failed";
  if (s.outcome === "pending") return "Collecting";
  if (s.outcome === "unknown_submission")
    return "Awaiting provider confirmation";
  if (!s.answered)
    return "No answer · " + (s.excluded ?? s.outcome).replaceAll("_", " ");
  if (s.mentions) return "Brand mentioned";
  if (s.ambiguous) return "Needs review";
  if (s.competitors.some((c) => c.occurrences)) return "Competitor only";
  return "No tracked brand named";
}
function CitedDomains({ data, inspect }: Props & Inspect) {
  const complete = data.samples.filter((s) => s.citations);
  const domains = new Map<string, VisibilitySample[]>();
  for (const row of complete) {
    for (const domain of new Set(
      row.pages.filter((p) => !p.owner).map((p) => p.domain),
    )) {
      const results = domains.get(domain) ?? [];
      results.push(row);
      domains.set(domain, results);
    }
  }
  if (!domains.size) return null;
  return (
    <div className="grid gap-2">
      <h2 className="text-base font-medium">Other sites cited</h2>
      <p className="text-muted-foreground">
        Review the linked answers before adding a competitor. Some sites are
        publishers.
      </p>
      <div className="divide-y rounded-xl border">
        {[...domains]
          .sort((a, b) => b[1].length - a[1].length)
          .slice(0, 10)
          .map(([domain, rows]) => (
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
              key={domain}
            >
              <span className="break-all">{domain}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => inspect(rows[0]!)}
              >
                {rows.length} of {complete.length} · View answer{" "}
                <ChevronRight />
              </Button>
            </div>
          ))}
      </div>
    </div>
  );
}
function Competitors({ data, inspect }: Props & Inspect) {
  const rows = data.samples.filter((s) => s.answered);
  const rivals = new Set(rows.flatMap((s) => s.competitors.map((c) => c.name)));
  if (!rivals.size)
    return (
      <p className="text-sm text-muted-foreground">
        {rows.length
          ? "No competitors were tracked in this sample. Use Plan a check → Brand & competitors to confirm competitors for future checks."
          : "No usable answers to assess."}
      </p>
    );
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow>
            {[
              "Competitor",
              "Mention rate",
              "Share of voice",
              "Named without us",
            ].map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...rivals].map((name) => {
            const tracked = rows.filter((r) =>
              r.competitors.some((c) => c.name === name),
            );
            const named = tracked.filter((r) =>
              r.competitors.some((c) => c.name === name && c.occurrences > 0),
            );
            const wins = named.filter((r) => !r.mentions);
            const occurrences = named.reduce(
              (n, r) =>
                n + r.competitors.find((c) => c.name === name)!.occurrences,
              0,
            );
            const total = tracked.reduce(
              (n, r) =>
                n +
                r.mentions +
                r.competitors.reduce((m, c) => m + c.occurrences, 0),
              0,
            );
            return (
              <TableRow key={name}>
                <TableCell>{name}</TableCell>
                <TableCell>
                  <RateBar count={named.length} total={tracked.length} />
                </TableCell>
                <TableCell>
                  <RateBar count={occurrences} total={total} />
                </TableCell>
                <TableCell>
                  {wins[0] ? (
                    <Button
                      size="sm"
                      variant="link"
                      onClick={() => inspect(wins[0]!)}
                    >
                      {wins.length} · View latest
                    </Button>
                  ) : (
                    0
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
export function Results({
  data,
  section,
  inspect,
}: Props & Inspect & { section: string }) {
  return (
    <section className="grid min-w-0 gap-6 text-sm">
      {section === "Competitors" && (
        <>
          <Competitors data={data} inspect={inspect} />
          <CitedDomains data={data} inspect={inspect} />
        </>
      )}
      {section === "Questions" && (
        <div className="grid gap-2">
          <h2 className="text-base font-medium">Mentions by topic</h2>
          <p className="text-xs text-muted-foreground">
            Each question counts equally, regardless of how often it ran.
          </p>
          {data.topics.map(({ id, name, score }) => (
            <div
              key={id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b py-2"
            >
              <span>{name}</span>
              <strong className="text-sm font-medium tabular-nums">
                {score.value === null
                  ? "No eligible data"
                  : pct(score.value) +
                    " · " +
                    score.denominator +
                    (score.denominator === 1 ? " question" : " questions") +
                    " · " +
                    data.samples.filter(
                      (s) => s.topicId === id && s.answered && s.mentions > 0,
                    ).length +
                    "/" +
                    data.samples.filter((s) => s.topicId === id && s.answered)
                      .length +
                    " answers"}
              </strong>
            </div>
          ))}
        </div>
      )}
      <AnswerHistory
        samples={data.samples}
        inspect={inspect}
        initial={section === "Overview" ? 4 : 15}
      />
    </section>
  );
}
export function AnswerHistory({
  samples,
  inspect,
  initial,
}: Inspect & { samples: VisibilitySample[]; initial: number }) {
  const [limit, more] = useState(initial);
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="text-base font-medium">
        Answer history{" "}
        <span className="text-sm font-normal text-muted-foreground">
          · {samples.length} {samples.length === 1 ? "sample" : "samples"}
        </span>
      </h2>
      <div className="divide-y overflow-hidden rounded-xl border">
        {samples.slice(0, limit).map((s) => (
          <button
            key={s.checkId}
            className="flex w-full cursor-pointer items-center gap-3 p-4 text-left transition hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset"
            onClick={() => inspect(s)}
          >
            <span className="grid min-w-0 flex-1 gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-x-5">
              <span className="font-medium [overflow-wrap:anywhere] md:col-start-1">
                {s.question}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground md:col-start-1 md:row-start-2">
                <span>
                  {s.assistant} · {time(s.createdAt)} · v{s.revision} · Sample{" "}
                  {s.repeat}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground md:col-start-2 md:row-span-2 md:row-start-1 md:grid md:justify-items-end">
                <Badge variant={s.mentions ? "default" : "secondary"}>
                  {state(s)}
                </Badge>
                {s.answered && (
                  <span>
                    {!s.citations
                      ? "Citation capture incomplete"
                      : s.exact
                        ? "Target page cited"
                        : s.owned
                          ? "Site cited"
                          : "Site not cited"}
                  </span>
                )}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
      {limit < samples.length && (
        <Button variant="outline" onClick={() => more(limit + 15)}>
          Show more answers
        </Button>
      )}
    </section>
  );
}
