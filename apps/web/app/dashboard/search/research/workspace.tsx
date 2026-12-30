import {
  keywordCountry,
  type ResearchDashboard,
  type ResearchCandidate,
  type ResearchReport,
} from "@repo/contracts";
import { ChevronRight, Globe2, History, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { projectHref } from "../../../routes";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Choice, marketName } from "../keywords/market";
import { amount } from "../performance";
import css from "../readings.module.css";
import { Controls } from "./controls";
import { PriorityBadge } from "../../content/priority";
import { Outcome } from "./outcome";
import { ResearchContext } from "../../../ai-visibility/research-context";
import { clearResearch, selectRun } from "./location";
import { Evidence, statuses } from "./evidence";
import {
  active,
  Charge,
  description,
  Readiness,
  RunDetails,
  RunStatus,
} from "./history";

type Props = {
  path: string;
  base: string;
  data: ResearchDashboard;
  refresh: () => void;
};

const rankings = {
  rank: "After competition",
  shortlist: "Before competition",
};
type Ranking = keyof typeof rankings;

function Candidates({ run }: { run: ResearchReport }) {
  const params = useSearchParams();
  const [filter, find] = useState(params.get("researchQuery") ?? "");
  const ranking =
    (Object.keys(rankings) as Ranking[]).find(
      (key) => params.get("ranking") === key,
    ) ?? "rank";
  const [limit, show] = useState(50);
  const [selected, inspect] = useState<ResearchCandidate | null>(null);
  const candidates = run.candidates;
  const counts = new Map<string, number>();
  for (const row of candidates)
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  const options = [
    { value: "all", label: "All decisions · " + amount(candidates.length) },
    ...Object.entries(statuses)
      .filter(([status]) => counts.has(status))
      .map(([status, label]) => ({
        value: status,
        label: label + " · " + counts.get(status),
      })),
  ];
  const decision =
    options.find((o) => o.value === params.get("decision"))?.value ?? "all";
  function update(
    key: "ranking" | "decision" | "researchQuery",
    value: string,
  ) {
    const url = new URL(window.location.href);
    url.searchParams.set("run", run.id);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(null, "", url);
    show(50);
  }
  const needle = filter.trim().toLowerCase();
  const rows = candidates.filter(
    (c) =>
      (decision === "all" || c.status === decision) &&
      [c.keyword, c.cluster, c.reason, c.priority?.text].some((text) =>
        text?.toLowerCase().includes(needle),
      ),
  );
  rows.sort(
    (a, b) =>
      (a[ranking] ?? Number.MAX_SAFE_INTEGER) -
      (b[ranking] ?? Number.MAX_SAFE_INTEGER),
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <h3>{run.shadow ? "Projected decisions" : "Original decisions"}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative mr-auto min-w-0 grow basis-60 max-sm:min-w-full">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Filter research"
            placeholder="Search keywords, topics or reasons"
            value={filter}
            className="pl-9"
            onChange={(e) => {
              find(e.target.value);
              update("researchQuery", e.target.value);
            }}
          />
        </div>
        <Choice
          title="Research order"
          value={ranking}
          options={(Object.keys(rankings) as Ranking[]).map((value) => ({
            value,
            label: rankings[value],
          }))}
          choose={(value) => update("ranking", value)}
        />
        <Choice
          value={decision}
          title="Decision"
          options={options}
          choose={(value) => update("decision", value === "all" ? "" : value)}
        />
      </div>
      {rows.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          No matching keywords.
        </p>
      ) : (
        <div className="min-w-0 overflow-hidden rounded-xl border">
          <Table
            aria-label="Research decisions"
            className={css.readings + " text-right tabular-nums"}
          >
            <TableHeader>
              <TableRow>
                <TableHead>Keyword</TableHead>
                {["Volume", "Difficulty", "Order"].map((label) => (
                  <TableHead key={label} className="text-right">
                    {label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, limit).map((c, i) => (
                <TableRow key={i}>
                  <TableCell className="w-full text-left">
                    <Button
                      variant="ghost"
                      aria-label={c.keyword}
                      onClick={() => inspect(c)}
                      className="h-auto w-full justify-between px-0 text-left whitespace-normal hover:bg-transparent"
                    >
                      <span className="grid gap-1.5 wrap-anywhere">
                        <span className="font-medium hover:text-primary hover:underline">
                          {c.keyword}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted-foreground">
                          <Badge
                            variant={
                              c.status === "approved" ? "secondary" : "outline"
                            }
                          >
                            {c.reviewRequired
                              ? "Needs approval"
                              : statuses[c.status]}
                          </Badge>
                          {c.priority && <PriorityBadge />}
                          {c.source === "search" ? "Search Console" : c.cluster}
                        </span>
                      </span>
                      <ChevronRight className="text-muted-foreground" />
                    </Button>
                  </TableCell>
                  <TableCell data-label="Volume">
                    {c.reviewRequired && c.volume === null
                      ? "Unknown"
                      : amount(c.volume)}
                  </TableCell>
                  <TableCell data-label="Difficulty">
                    {c.reviewRequired && c.difficulty === null
                      ? "Unknown"
                      : amount(c.difficulty)}
                  </TableCell>
                  <TableCell data-label="Order">{amount(c[ranking])}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {rows.length > limit && (
        <Button
          variant="outline"
          className="w-fit"
          onClick={() => show(limit + 50)}
        >
          Show more
        </Button>
      )}
      {selected && (
        <Evidence
          candidate={selected}
          shadow={run.shadow}
          close={() => inspect(null)}
        />
      )}
    </div>
  );
}

export function Workspace({ path, base, data, refresh }: Props) {
  const params = useSearchParams();
  const selected = params.get("run");
  const details = params.get("report") === "details";
  const [readinessOpen, open] = useState(false);
  const [notice, notify] = useState("");
  const { readiness, schedule, runs } = data;
  const run =
    selected === null && !details
      ? runs[0]
      : runs.find((row) => row.id === selected);
  const query = new URLSearchParams(params);
  if (!run && (details || selected !== null)) {
    clearResearch(query);
    return (
      <div className="grid justify-items-start gap-4">
        <p role="alert">This research run is unavailable in this project.</p>
        <Link
          href={projectHref(base, "/queue", query)}
          className={buttonVariants({ variant: "outline" })}
        >
          Back to research
        </Link>
      </div>
    );
  }
  if (details && run) {
    query.delete("report");
    query.delete("trace");
    return (
      <RunDetails
        path={data.canManage ? path : null}
        refresh={refresh}
        run={run}
        base={base}
        back={projectHref(base, "/queue", query)}
      />
    );
  }
  if (run) {
    query.set("run", run.id);
    query.set("report", "details");
  }
  const busy = runs.find(active);
  const ready = !readiness.blockers.length;
  const country = keywordCountry.safeParse(readiness.country);
  const market = country.success
    ? marketName({ country: country.data, language: readiness.language })
    : readiness.country + " · " + readiness.language;

  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <h2>Topic research</h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Globe2 className="size-3.5" aria-hidden />
                {market}
              </span>
              <span>
                {readiness.inventory} of {readiness.backlog} ideas
              </span>
              {data.canManage && (
                <Button
                  variant="link"
                  className="h-auto px-0 text-[13px]"
                  onClick={() => open(true)}
                >
                  {ready ? "Ready for research" : "Check setup"}{" "}
                  <ChevronRight />
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data.canManage && (
              <Controls
                path={path}
                schedule={schedule}
                canRun={ready && !busy}
                canCompare={!readiness.comparisonBlockers.length && !busy}
                saved={(message) => {
                  notify(message);
                  selectRun(null);
                  refresh();
                }}
              />
            )}
            <Button
              size="icon"
              variant="ghost"
              aria-label="Refresh research"
              onClick={refresh}
            >
              <RefreshCw />
            </Button>
          </div>
        </div>
        {!ready && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {readiness.blockers[0]}
            {data.canManage && (
              <Link
                className="text-primary hover:underline"
                href={projectHref(base, "/settings")}
              >
                Project settings
              </Link>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {busy && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-lg bg-primary/5 px-3 py-2 text-sm"
          >
            <RunStatus run={busy} />
            {busy.step ?? "Preparing research"}
            {busy.id !== run?.id && (
              <Button variant="link" onClick={() => selectRun(busy.id)}>
                View progress
              </Button>
            )}
          </div>
        )}
      </div>
      {run ? (
        <>
          <section className="grid min-w-0 grid-cols-1 gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Choice
                  title="Research run"
                  value={run.id}
                  options={runs.map((row) => ({
                    value: row.id,
                    label: description(row),
                  }))}
                  choose={selectRun}
                />
                {!active(run) && <RunStatus run={run} />}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Charge run={run} />
                {data.canManage && run.receipts.length > 0 && (
                  <Link
                    prefetch={false}
                    href={
                      projectHref(base, "/queue", query) + "#provider-activity"
                    }
                    className={buttonVariants({ size: "sm", variant: "ghost" })}
                  >
                    View traces
                  </Link>
                )}
                <Link
                  prefetch={false}
                  href={projectHref(base, "/queue", query)}
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  <History /> Run details
                </Link>
              </div>
            </div>
            {run.shadow && (
              <p className="text-sm">
                Comparison only. The results below did not change your ideas.
              </p>
            )}
            <Outcome
              run={run}
              base={base}
              path={data.canManage ? path : null}
              refresh={refresh}
            />
            {!!run.visibility?.length && (
              <ResearchContext
                insights={run.visibility}
                path={path.replace(/\/research$/, "")}
                base={base}
              />
            )}
          </section>
          {run.candidates.length > 0 && <Candidates key={run.id} run={run} />}
        </>
      ) : (
        <Card className="grid justify-items-center gap-2 px-5 py-12 text-center shadow-none">
          <Search aria-hidden className="mb-2 size-6 text-primary" />
          <h3>Find topics your buyers search for</h3>
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
            Research uses your pages and Google searches to compare demand and
            competition. The first run will show which topics made the queue and
            why.
          </p>
        </Card>
      )}
      {readinessOpen && <Readiness data={data} close={() => open(false)} />}
    </>
  );
}
