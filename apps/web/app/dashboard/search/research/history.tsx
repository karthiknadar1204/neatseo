import type { ResearchDashboard, ResearchReport } from "@repo/contracts";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Outcome, partial, type Run } from "./outcome";
import { ProviderRequests } from "../../providers/requests";
import { MetricHelp } from "@/components/ui/metric-help";
import { Modal } from "../../modal";
import { time, usd } from "../../providers/format";
import { amount } from "../performance";

export const active = (run: Pick<ResearchReport, "status">) =>
  run.status === "queued" || run.status === "running";

export function description(run: ResearchReport) {
  const mode = run.shadow
    ? "Comparison"
    : run.scheduled
      ? "Scheduled"
      : "One-time";
  return [
    time(run.createdAt),
    mode,
    run.policy === "v2" ? "V2" : "Default",
    partial(run) ? "Partial coverage" : run.status,
  ].join(" · ");
}

export function Charge({ run }: { run: Pick<ResearchReport, "receipts"> }) {
  return <ReceiptTotal receipts={run.receipts} />;
}

function ReceiptTotal({ receipts }: { receipts: ResearchReport["receipts"] }) {
  const fresh = receipts.filter((r) => !r.cached);
  const cached = receipts.length - fresh.length;
  const total = fresh.reduce((n, row) => n + (row.costMicros ?? 0), 0);
  const unknown = fresh.filter((row) => row.costMicros === null).length;
  return (
    <span className="text-xs text-muted-foreground">
      {usd(total)} recorded · {cached} cached
      {unknown > 0 &&
        " · " + unknown + (unknown === 1 ? " unknown cost" : " unknown costs")}
    </span>
  );
}

export type Fact = [label: string, value: ReactNode, missing?: string];

export function Facts({ rows }: { rows: Fact[] }) {
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm tabular-nums sm:grid-cols-3">
      {rows.map(([name, value, missing]) => (
        <div key={name}>
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="mt-1 font-medium">
            {missing && (value == null || value === "—") ? (
              <span className="flex items-center text-muted-foreground">
                — <MetricHelp label={name} text={missing} />
              </span>
            ) : (
              (value ?? "—")
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function RunStatus({
  run,
}: {
  run: ResearchReport | Pick<ResearchReport, "status">;
}) {
  if ("candidates" in run && partial(run))
    return (
      <Badge
        role="status"
        variant="outline"
        className="border-chart-4/30 text-chart-4"
      >
        <CircleAlert /> Completed with partial coverage
      </Badge>
    );
  return (
    <Badge
      role="status"
      className="capitalize"
      variant={run.status === "failed" ? "destructive" : "secondary"}
    >
      {active(run) ? (
        <LoaderCircle className="animate-spin" />
      ) : run.status === "completed" ? (
        <CheckCircle2 />
      ) : (
        <CircleAlert />
      )}
      {run.status}
    </Badge>
  );
}

export function ProviderActivity({
  run,
  tracePath,
}: {
  run: Pick<ResearchReport, "receipts">;
  tracePath: string | null;
}) {
  const providers = [...new Set(run.receipts.map((row) => row.provider))];
  return (
    <section
      id="provider-activity"
      className="grid min-w-0 scroll-mt-28 gap-5 border-t pt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Provider activity</h2>
        <Charge run={run} />
      </div>
      {providers.length > 1 && (
        <Facts
          rows={providers.map((provider) => [
            provider,
            <ReceiptTotal
              key={provider}
              receipts={run.receipts.filter((row) => row.provider === provider)}
            />,
          ])}
        />
      )}
      {!run.receipts.length ? (
        <p className="text-sm text-muted-foreground">No requests recorded.</p>
      ) : (
        <ProviderRequests
          receipts={run.receipts}
          path={tracePath}
          initialFilter=""
        />
      )}
    </section>
  );
}

export function RunDetails({
  run,
  base,
  back,
  path,
  refresh,
}: {
  path: string | null;
  refresh: () => void;
  run: Run;
  base: string;
  back: string;
}) {
  return (
    <article className="grid min-w-0 grid-cols-1 gap-7 wrap-anywhere">
      <header className="grid justify-items-start gap-3">
        <Link
          prefetch={false}
          href={back}
          className={buttonVariants({
            variant: "ghost",
            size: "sm",
            className: "-ml-2 text-muted-foreground",
          })}
        >
          <ArrowLeft /> Back to research
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1>
            {run.shadow
              ? "Research comparison"
              : run.scheduled
                ? "Scheduled research"
                : "One-time research"}
          </h1>
          <RunStatus run={run} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>
            {run.country} · {run.language} ·{" "}
            {run.policy === "v2" ? "V2" : "Default"}
          </span>
          <span>Started {time(run.createdAt)}</span>
          {run.finishedAt && <span>Finished {time(run.finishedAt)}</span>}
        </div>
        {active(run) && run.step && (
          <p role="status" className="text-sm">
            {run.step}
          </p>
        )}
        {run.shadow && (
          <p className="text-sm text-muted-foreground">
            This comparison left the project’s ideas unchanged.
            {run.ignoreDead && " It retried previously unproductive searches."}
          </p>
        )}
      </header>
      <Outcome run={run} base={base} path={path} refresh={refresh} />
      <section className="grid gap-4">
        <h2>How the search narrowed</h2>
        <Facts
          rows={[
            ["Market", run.country + " · " + run.language],
            [
              "Search Console days",
              run.shadow ? "Skipped" : amount(run.searchDays),
            ],
            [
              "Search Console slots",
              run.shadow ? "Skipped" : amount(run.searchRoom),
            ],
          ]}
        />
        {run.discovery && (
          <>
            <Facts
              rows={[
                ["AI suggestions", amount(run.discovery.proposed)],
                ["Suggestions with data", amount(run.discovery.measured)],
                ["Initial searches", amount(run.discovery.seeds)],
                ["Wider searches", amount(run.discovery.wider)],
                [
                  "Extra scores from follow-up checks",
                  amount(run.discovery.difficultyRecovered) +
                    " / " +
                    amount(run.discovery.difficultyAsked),
                ],
                [
                  "Keyword measurements, including repeats",
                  amount(run.measured),
                ],
                ["AI reviews", amount(run.discovery.judged)],
              ]}
            />
            {run.discovery.thin && (
              <p className="text-sm text-muted-foreground">
                Few terms met the initial demand and difficulty criteria.
              </p>
            )}
          </>
        )}
      </section>
      {run.shortlist.length > 0 && (
        <section className="grid gap-3 border-t pt-6">
          <h2>Before competition analysis</h2>
          <ol className="list-decimal gap-8 space-y-2 pl-5 text-sm marker:text-muted-foreground sm:columns-2">
            {run.shortlist.map((keyword, i) => (
              <li key={i} className="break-inside-avoid pl-1">
                {keyword}
              </li>
            ))}
          </ol>
        </section>
      )}
      {run.deadSeeds.length > 0 && (
        <section className="grid gap-3 border-t pt-6">
          <h2>Unproductive searches</h2>
          <ul className="flex flex-wrap gap-2">
            {run.deadSeeds.map((seed, i) => (
              <li key={i}>
                <Badge variant="secondary" className="h-auto whitespace-normal">
                  {seed}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ProviderActivity
        run={run}
        tracePath={path && path + "/" + run.id + "/trace"}
      />
    </article>
  );
}

export function Readiness({
  data,
  close,
}: {
  data: ResearchDashboard;
  close: () => void;
}) {
  const { readiness: r, schedule } = data;
  return (
    <Modal title="Research readiness" close={close} pending={false}>
      <div className="grid gap-2">
        <h3>{r.blockers.length ? "Setup required" : "Ready for research"}</h3>
        {r.blockers.map((reason, i) => (
          <p key={i}>{reason}</p>
        ))}
        {r.blockers.length > 0 && !r.comparisonBlockers.length && (
          <p>One-time comparisons are available.</p>
        )}
      </div>
      <Facts
        rows={[
          ["Scanned pages", amount(r.pages)],
          ["Search Console days", amount(r.searchDays)],
          ["Tracked keywords", amount(r.tracked)],
          ["Measured", amount(r.measured)],
          ["Previous refusals", amount(r.rejected)],
          ["Articles per week", amount(schedule.articlesPerWeek)],
          ["Approved ideas", amount(r.approved) + " / " + amount(r.target)],
          ["Total ideas", amount(r.inventory) + " / " + amount(r.backlog)],
          ["Ideas needed", amount(Math.max(0, r.backlog - r.inventory))],
        ]}
      />
      <div className="grid gap-1 border-t pt-4">
        <h3>Schedule {schedule.enabled ? "on" : "off"}</h3>
        {schedule.enabled && schedule.nextAt && (
          <p>Next check · {time(schedule.nextAt)}</p>
        )}
        {r.backoffUntil && (
          <p>Wider searches paused until {time(r.backoffUntil)}.</p>
        )}
        <p>
          Research checks existing ideas, published pages and Search Console
          demand before buying more keyword data.
        </p>
      </div>
    </Modal>
  );
}
