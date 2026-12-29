import {
  projectHref,
  type Metric,
  type VisibilityData,
  type VisibilityQuery,
  type VisibilitySample,
} from "@repo/contracts";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMutation } from "../dashboard/mutation";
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
function Measure({
  label,
  m,
  reason,
}: {
  label: string;
  m: Metric;
  reason: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <strong
        className={
          m.value === null
            ? "text-base font-medium"
            : "text-2xl font-semibold tracking-tight"
        }
      >
        {m.value === null ? "No eligible data" : pct(m.value)}
      </strong>
      <span className="mt-auto text-xs text-muted-foreground">
        {m.denominator ? m.numerator + " of " + m.denominator : reason}
      </span>
    </div>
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
      <Card className="grid grid-cols-2 gap-px overflow-hidden bg-border py-0 shadow-none *:bg-card lg:grid-cols-4">
        <Measure
          label="Brand mentions"
          m={m.mentionRate}
          reason="No usable answers"
        />
        <Measure
          label="Share of voice"
          m={m.shareOfVoice}
          reason="No confirmed names"
        />
        <Measure
          label="Site citations"
          m={m.ownedPage}
          reason="No complete captures"
        />
        <Measure
          label="Target page citations"
          m={m.exactPage}
          reason="Needs a target and complete capture"
        />
      </Card>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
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
      <div className="grid gap-4 border-b pb-5 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <h2 className="font-medium">Recommendation</h2>
          <p>
            {m.recommendationAmongMentions.denominator
              ? rate(
                  m.recommendationAmongMentions.numerator,
                  m.recommendationAmongMentions.denominator,
                )
              : m.eligible
                ? "No eligible data · No brand mentions"
                : "No eligible data · No usable answers"}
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
              ? "Needs five matched questions"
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
                    <Badge variant="secondary">
                      {o.channel === "app"
                        ? "App"
                        : o.channel === "api"
                          ? "API"
                          : "Router"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {c.observed}/{c.attempted}
                    {c.pending > 0 ? " · " + c.pending + " pending" : ""}
                  </TableCell>
                  <TableCell>{rate(c.named, c.usable)}</TableCell>
                  <TableCell>{rate(c.owned, c.captured)}</TableCell>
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
          : "No eligible data · No usable answers."}
      </p>
    );
  return (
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
              <TableCell>{rate(named.length, tracked.length)}</TableCell>
              <TableCell>{rate(occurrences, total)}</TableCell>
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
  );
}
function Citations({ data, inspect }: Props & Inspect) {
  const rows = data.samples.filter((s) => s.citations);
  const pages = new Map<
    string,
    { owner: string | null; checks: VisibilitySample[] }
  >();
  for (const s of rows)
    for (const { url, owner } of s.pages) {
      const item = pages.get(url) ?? { owner, checks: [] };
      item.checks.push(s);
      pages.set(url, item);
    }
  if (!pages.size)
    return (
      <p className="text-sm text-muted-foreground">
        {!rows.length
          ? "No eligible data · No complete citation captures. Individual answers may still include links."
          : "No pages were cited in the complete captures."}
      </p>
    );
  return (
    <div className="grid min-w-0 divide-y rounded-xl border">
      {[...pages]
        .sort((a, b) => b[1].checks.length - a[1].checks.length)
        .map(([url, { owner, checks }]) => (
          <div
            className="flex flex-wrap items-center justify-between gap-2 p-4"
            key={url}
          >
            <div className="grid min-w-0 flex-1 gap-1">
              <span className="text-xs text-muted-foreground">
                {owner ?? "Other source"}
              </span>
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="break-all hover:underline"
              >
                {url} <ArrowUpRight className="inline size-3" />
              </a>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => inspect(checks[0]!)}
            >
              {checks.length} of {rows.length} · Latest answer
            </Button>
          </div>
        ))}
    </div>
  );
}
export function Results({
  data,
  section,
  inspect,
}: Props & Inspect & { section: string }) {
  const [limit, more] = useState(section === "Overview" ? 4 : 15);
  return (
    <section className="grid min-w-0 gap-4 text-sm">
      {section === "Competitors" && (
        <>
          <Competitors data={data} inspect={inspect} />
          <CitedDomains data={data} inspect={inspect} />
        </>
      )}
      {section === "Citations" && <Citations data={data} inspect={inspect} />}
      {section === "Questions" && (
        <div className="grid gap-2">
          <h2 className="text-base font-medium">Mentions by topic</h2>
          <p className="text-xs text-muted-foreground">
            Each question counts equally, regardless of how often it ran.
          </p>
          {data.topics.map(({ id, name, score }) => (
            <div key={id} className="flex justify-between gap-4 border-b py-2">
              <span>{name}</span>
              <strong className="font-medium">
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
      <h2 className="text-base font-medium">
        Answer history{" "}
        <span className="text-sm font-normal text-muted-foreground">
          · {data.samples.length}{" "}
          {data.samples.length === 1 ? "sample" : "samples"}
        </span>
      </h2>
      <div className="divide-y overflow-hidden rounded-xl border">
        {data.samples.slice(0, limit).map((s) => (
          <button
            key={s.checkId}
            className="flex w-full cursor-pointer items-center gap-3 p-4 text-left transition hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset"
            onClick={() => inspect(s)}
          >
            <span className="grid min-w-0 flex-1 gap-2">
              <span className="font-medium [overflow-wrap:anywhere]">
                {s.question}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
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
                <span>
                  {time(s.createdAt)} · v{s.revision} · Sample {s.repeat}
                </span>
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
      {limit < data.samples.length && (
        <Button variant="outline" onClick={() => more(limit + 15)}>
          Show more answers
        </Button>
      )}
    </section>
  );
}
export function Decisions({
  data,
  path,
  base,
  query,
  owner,
  inspect,
  reload,
}: Props &
  Inspect & {
    path: string;
    base: string;
    query: VisibilityQuery;
    owner: boolean;
    reload: () => void;
  }) {
  const { run, error, pending } = useMutation();
  const proposals = data.gaps.filter((g) => g.status !== "rejected");
  if (!proposals.length) return null;
  function decide(id: string, action: "queue" | "dismiss") {
    run(async (send) => {
      await send(path + "/reports/visibility/decisions", "POST", {
        id,
        action,
        query,
      });
      reload();
    });
  }
  return (
    <section className="grid gap-3 text-sm">
      <h2 className="text-base font-medium">Repeated gaps</h2>
      {proposals.map((g) => (
        <Card key={g.id} className="gap-3 p-4">
          <h3 className="font-medium">
            {g.action} · {g.question}
          </h3>
          <p className="text-muted-foreground">{g.reason}</p>
          {g.url && (
            <a
              className="break-all underline"
              href={g.url}
              target="_blank"
              rel="noreferrer"
            >
              {g.url}
            </a>
          )}
          <div className="flex flex-wrap gap-2">
            {g.checks.map((id, i) => (
              <Button
                key={id}
                variant="outline"
                size="sm"
                onClick={() =>
                  inspect(data.samples.find((r) => r.checkId === id)!)
                }
              >
                Answer {i + 1}
              </Button>
            ))}
            {g.status ? (
              <Link
                className="self-center underline"
                href={projectHref(base, "/queue")}
              >
                Queue · {g.status}
              </Link>
            ) : (
              owner &&
              g.action !== "No action" && (
                <>
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => decide(g.id, "queue")}
                  >
                    Queue for review
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => decide(g.id, "dismiss")}
                  >
                    Dismiss
                  </Button>
                </>
              )
            )}
          </div>
        </Card>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
