import type { ResearchDashboard, ResearchReport } from "@repo/contracts";
import { Info } from "lucide-react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { projectHref } from "../../../routes";
import { amount } from "../performance";
import { ResumeResearch } from "./controls";

export type Run = ResearchDashboard["runs"][number];

function limits(run: ResearchReport) {
  if (run.status !== "completed") return [];
  const gaps: string[] = [];
  const { discovery, reason, candidates, shortlist } = run;
  if (discovery && reason) gaps.push(reason);
  if (discovery?.stopped && !reason?.includes(discovery.stopped))
    gaps.push(discovery.stopped);
  if (discovery && discovery.difficultyAsked > discovery.difficultyRecovered)
    gaps.push(
      `Difficulty was available for ${amount(discovery.difficultyRecovered)} of ${amount(discovery.difficultyAsked)} follow-up checks.`,
    );
  const unresolved = candidates.filter((c) => c.status === "unresolved").length;
  if (unresolved)
    gaps.push(
      `${amount(unresolved)} ${unresolved === 1 ? "keyword needs" : "keywords need"} further qualification.`,
    );
  const snapshots = candidates.filter(
    (c) => c.competition && c.shortlist !== null,
  ).length;
  if (snapshots < shortlist.length)
    gaps.push(
      `Competition data was available for ${amount(snapshots)} of ${amount(shortlist.length)} shortlisted keywords.`,
    );
  return gaps;
}

export function partial(run: ResearchReport) {
  return limits(run).length > 0;
}

export function Outcome({
  run,
  base,
  path,
  refresh,
}: {
  run: Run;
  base: string;
  path: string | null;
  refresh: () => void;
}) {
  const gaps = limits(run);
  const approved = run.candidates.filter((c) => c.status === "approved").length;
  const pending = run.candidates.filter((c) => c.status === "pending").length;
  const recorded =
    run.status === "completed" ||
    (run.status === "failed" && run.candidates.length > 0);
  const notes =
    run.reason && !gaps.includes(run.reason) ? [run.reason, ...gaps] : gaps;

  return (
    <>
      {notes.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2.5 text-[13px] leading-5 text-muted-foreground"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <p>{notes.join(" ")}</p>
        </div>
      )}
      {path && run.canResume && run.status === "failed" && run.finishedAt && (
        <ResumeResearch
          key={run.id + run.finishedAt}
          path={path + "/" + run.id + "/resume"}
          finishedAt={run.finishedAt}
          refresh={refresh}
        />
      )}
      {recorded && (
        <Card className="grid min-w-0 grid-cols-1 gap-4 px-4 tabular-nums xl:grid-cols-[3fr_2fr] xl:gap-6 xl:px-6">
          <dl className="grid grid-cols-3 content-center gap-2.5 border-b pb-4 xl:border-r xl:border-b-0 xl:pr-6 xl:pb-0">
            {(
              [
                ["Keyword measurements", run.measured],
                ["Passed scoring", run.passed],
                ["Ranking shortlist", run.shortlist.length],
              ] as const
            ).map(([name, value]) => (
              <div key={name} className="flex min-w-0 flex-col gap-1.5">
                <dt className="text-xs font-medium text-muted-foreground">
                  {name}
                </dt>
                <dd className="mt-auto text-xl font-semibold tracking-tight sm:text-[1.75rem]">
                  {amount(value)}
                </dd>
              </div>
            ))}
          </dl>
          <Table
            aria-label="Topics from this run"
            className="text-right text-[13px]"
          >
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-7 pl-0 text-xs whitespace-normal text-muted-foreground">
                  This run
                </TableHead>
                <TableHead className="h-7 text-right text-xs text-muted-foreground">
                  Approved
                </TableHead>
                <TableHead className="h-7 pr-0 text-right text-xs text-muted-foreground">
                  Reserve
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="hover:bg-transparent">
                <TableCell className="pl-0 text-left whitespace-normal">
                  {run.shadow ? "Projected" : "Initially"}
                </TableCell>
                <TableCell>{amount(approved)}</TableCell>
                <TableCell className="pr-0">{amount(pending)}</TableCell>
              </TableRow>
              {run.queue && (
                <TableRow className="font-medium hover:bg-transparent">
                  <TableCell className="pb-0 pl-0 text-left whitespace-normal">
                    <Link
                      href={projectHref(base, "/queue")}
                      className="text-chart-1 hover:underline"
                    >
                      In queue now
                    </Link>
                  </TableCell>
                  <TableCell className="pb-0">
                    {amount(run.queue.approved)}
                  </TableCell>
                  <TableCell className="pr-0 pb-0">
                    {amount(run.queue.pending)}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}
