import type {
  Improvement,
  ImprovementReport,
  PublishingSettings,
} from "@repo/contracts";
import { ChevronRight, ListPlus, RefreshCw } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "@/app/dashboard/placeholders";
import { CitationGaps } from "@/app/ai-visibility/citation-gaps";
import { Modal } from "../modal";
import { time } from "../providers/format";
import { Confirm } from "./controls";
import { ImprovementPlan, improvements } from "./improvement-plan";

type Props = {
  path: string;
  base: string;
  canManage: boolean;
  automatic: boolean;
  publishing: PublishingSettings["mode"] | undefined;
  queue: (request: Pick<Improvement, "id" | "fingerprint">) => void;
  pending: boolean;
  error: string;
  clear: () => void;
  refresh: () => void;
};

export default function Improvements({
  path,
  base,
  canManage,
  automatic,
  publishing,
  queue,
  pending,
  error,
  clear,
  refresh,
}: Props) {
  const target = useSearchParams().get("target");
  const [report, setReport] = useState<ImprovementReport | null>();
  const [selected, select] = useState<Improvement | null>(null);
  const [confirm, ask] = useState(false);
  const [revision, update] = useState(0);
  const reload = () => update((v) => v + 1);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch(path + "/content/improvements", {
      signal,
      cache: "no-store",
      redirect: "error",
    })
      .then(async (result) => {
        const data: ImprovementReport | null = result.ok
          ? await result.json()
          : null;
        if (signal.aborted) return;
        setReport(data);
        if (!revision)
          select(data?.items.find((i) => i.url === target) ?? null);
      })
      .catch(() => {
        if (!signal.aborted) setReport(null);
      });
    return () => controller.abort();
  }, [path, target, revision]);
  useEffect(() => {
    if (!report?.gaps?.some((g) => g.stage === "analyzing")) return;
    const timer = setInterval(() => {
      if (!document.hidden) update((v) => v + 1);
    }, 6000);
    return () => clearInterval(timer);
  }, [report]);
  if (report === undefined)
    return <Placeholder shape="rows" label="Loading improvements" />;
  if (!report)
    return (
      <p role="alert">
        Could not load improvements.{" "}
        <Button variant="link" onClick={refresh}>
          Try again
        </Button>
      </p>
    );
  const {
    pages,
    articles,
    searchDays,
    scannedAt,
    items,
    notes,
    active,
    slots,
  } = report;
  function close() {
    clear();
    select(null);
    ask(false);
  }
  return (
    <div className="grid min-w-0 gap-4">
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Page improvements</h2>
          <span className="text-[13px] text-muted-foreground">
            {active} active · {slots} {slots === 1 ? "slot" : "slots"} open
          </span>
        </div>
        <p className="text-[13px] text-muted-foreground">
          {pages} scanned pages · {articles} articles · {searchDays} days of
          Search Console data
          {scannedAt && " · Scanned " + time(scannedAt)}
        </p>
      </header>
      {report.gaps && (
        <CitationGaps
          base={base}
          path={path}
          query={{}}
          gaps={report.gaps}
          owner={canManage}
          reload={reload}
        />
      )}
      {target && !items.some((i) => i.url === target) && (
        <p
          role="status"
          className="text-sm text-muted-foreground wrap-anywhere"
        >
          No matching improvement for {target}. The queue checks the latest
          scan, search history and update limits before offering a change.
        </p>
      )}
      {notes.length > 0 && (
        <ul className="grid gap-1 text-muted-foreground wrap-anywhere">
          {notes.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {!!report.gaps?.length && items.length > 0 && (
        <h2 className="mt-3 text-base font-medium">Other page improvements</h2>
      )}
      {items.length ? (
        <Card className="min-w-0 py-0">
          <ol aria-label="Page improvements by priority" className="divide-y">
            {items.map((item, index) => (
              <li key={item.id}>
                <Button
                  variant="ghost"
                  className="group grid h-auto w-full grid-cols-[auto_minmax(0,1fr)_auto] gap-3 rounded-none px-3 py-4 text-left whitespace-normal sm:gap-5 sm:px-5"
                  onClick={() => {
                    clear();
                    select(item);
                  }}
                >
                  <span className="grid size-8 place-content-center rounded-lg bg-muted text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <span className="grid min-w-0 gap-1.5 wrap-anywhere">
                    <span className="flex flex-wrap items-center gap-2 text-[15px]">
                      {item.title}
                      <Badge variant="secondary">
                        {item.contextCorrection
                          ? "Check business facts"
                          : improvements[item.kind]}
                      </Badge>
                    </span>
                    {item.kind === "differentiate" &&
                      item.related.length > 0 && (
                        <span className="text-[13px] font-normal">
                          Competes with{" "}
                          {item.related
                            .map((page) => page.title || page.url)
                            .join(" · ")}
                        </span>
                      )}
                    <span className="text-[13px] font-normal text-muted-foreground">
                      {item.contextCorrection
                        ? item.reason
                        : (item.evidence[0] ?? item.reason)}
                    </span>
                    {item.blocked && (
                      <span className="text-xs font-normal text-chart-4">
                        {item.blocked}
                      </span>
                    )}
                  </span>
                  <ChevronRight className="text-muted-foreground group-hover:text-foreground" />
                </Button>
              </li>
            ))}
          </ol>
        </Card>
      ) : report.gaps?.length ? null : (
        <Card className="items-center gap-2 px-5 py-9 text-center">
          <h3>No improvements suggested</h3>
          <p className="max-w-md text-muted-foreground">
            New scans and Search Console data can reveal declining pages,
            competing search results and missing internal links.
          </p>
        </Card>
      )}
      {selected && (
        <Modal title={selected.title} close={close} pending={pending} wide>
          <ImprovementPlan item={selected} />
          {selected.blocked ? (
            <p className="text-chart-4">{selected.blocked}</p>
          ) : (
            canManage && (
              <Button disabled={pending} onClick={() => ask(true)}>
                <ListPlus />
                Add to queue
              </Button>
            )
          )}
          {!confirm && error && (
            <div className="grid gap-2">
              <p role="alert">{error}</p>
              <Button
                variant="outline"
                onClick={() => {
                  close();
                  refresh();
                }}
              >
                <RefreshCw />
                Refresh improvements
              </Button>
            </div>
          )}
          {confirm && canManage && !selected.blocked && (
            <Confirm
              title="Queue improvement"
              command={{ id: selected.id, fingerprint: selected.fingerprint }}
              detail={[
                "Approve an update to " +
                  selected.title +
                  " and the changes shown in this plan.",
                automatic
                  ? "Scheduling can start this work automatically and use DataForSEO and AI credits."
                  : "The update will wait for a manual start or automatic scheduling.",
                publishing === "merge"
                  ? "After approval and a successful build, GitHub may merge and deploy these changes automatically."
                  : publishing === "request"
                    ? "After approval and a successful build, Neatseo opens a pull request for review."
                    : "GitHub publication requires a separate action.",
              ].join(" ")}
              close={() => ask(false)}
              pending={pending}
              error={error}
              submit={queue}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
