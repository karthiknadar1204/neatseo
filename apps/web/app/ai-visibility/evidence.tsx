"use client";
import {
  analysisHistory,
  can,
  checkDetail,
  extractSources,
  projectHref,
  type AnalysisHistory,
  type CheckDetail,
  type MentionReview,
  type VisibilitySample,
  type Workspace,
} from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import { SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useMutation } from "../dashboard/mutation";
import {
  AnswerText,
  CaptureDetails,
  Sources,
} from "../dashboard/checks/evidence";
import { Mentions } from "../dashboard/checks/mentions";
import { time, usd } from "../dashboard/providers/format";
import { channelProvider, isModelResponse, visibilityRoute } from "./channel";
import { state } from "./results";

type Props = {
  sample: VisibilitySample;
  path: string;
  base: string;
  role: Workspace["role"];
  close: () => void;
  reload: () => void;
};
type Details = { check: CheckDetail; history?: AnalysisHistory };
export function Evidence({
  path,
  base,
  sample: s,
  role,
  close,
  reload,
}: Props) {
  const [details, setDetails] = useState<Details>();
  const [failed, setFailed] = useState(false);
  const [queued, setQueued] = useState<number>();
  const [attempt, refresh] = useState(0);
  const mutation = useMutation();
  const { checkId, analysisRevision, outcome } = s;
  useEffect(() => {
    const controller = new AbortController();
    const load = async (url: string) => {
      const response = await fetch(path + url, {
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) throw Error("Unavailable");
      return response.json();
    };
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      const check = checkDetail.parse(await load("/checks/" + checkId));
      const history = check.answer
        ? analysisHistory.parse(
            await load("/answers/" + check.answer.id + "/analysis"),
          )
        : undefined;
      if (controller.signal.aborted) return;
      setDetails({ check, history });
      if (
        history?.pending ||
        history?.versions[0]?.assessment === "pending" ||
        check.outcome === "pending"
      )
        timer = setTimeout(() => refresh((n) => n + 1), 4000);
    }
    update().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [checkId, path, attempt, analysisRevision, outcome]);
  const version = details?.history?.versions[0];
  const assessment = details?.history?.quote;
  const answer = details?.check.answer;
  const busy =
    mutation.pending ||
    details?.history?.pending ||
    version?.assessment === "pending";
  function analyze(review?: MentionReview, wholeRun = false) {
    if (!answer) return;
    setQueued(undefined);
    mutation.run(async (send) => {
      const result = await send(
        path + "/answers/" + answer.id + "/reanalyze",
        "POST",
        {
          requestKey: crypto.randomUUID(),
          scope: wholeRun ? "comparison" : "answer",
          review,
        },
      );
      if (wholeRun) setQueued((await result.json()).queued);
      refresh((n) => n + 1);
      reload();
    });
  }
  function assess() {
    if (!answer || !version || !assessment) return;
    mutation.run(async (send) => {
      await send(path + "/answers/" + answer.id + "/assess", "POST", {
        requestKey: crypto.randomUUID(),
        revision: version.revision,
        proof: assessment.proof,
      });
      refresh((n) => n + 1);
      reload();
    });
  }
  return (
    <DetailSheet
      defaultOpen
      onOpenChange={(open) => {
        if (!open) {
          close();
          if (attempt) reload();
        }
      }}
    >
      <DetailContent>
        <DetailHeader>
          <SheetTitle>{s.question}</SheetTitle>
          <SheetDescription>
            {s.assistant} · {channelProvider(s)} · {s.market} ·{" "}
            {time(s.createdAt)}
          </SheetDescription>
        </DetailHeader>
        <DetailBody className="grid min-w-0 grid-cols-1 content-start gap-4 text-sm [overflow-wrap:anywhere]">
          {failed ? (
            <Button
              variant="outline"
              onClick={() => {
                setFailed(false);
                refresh((n) => n + 1);
              }}
            >
              Retry loading evidence
            </Button>
          ) : !details ? (
            <Skeleton className="h-64" />
          ) : (
            <>
              <p className="font-medium">
                {state(s)} ·{" "}
                {details.check.costMicros === null
                  ? "Cost pending"
                  : usd(details.check.costMicros)}
              </p>
              {details.check.error && (
                <p role="status" className="rounded-lg border p-3">
                  {details.check.error === "DATAFORSEO_40101"
                    ? "The search engine returned an internal error. This sample is excluded from citation and mention rates."
                    : details.check.error.replaceAll("_", " ")}
                </p>
              )}
              <Tabs
                defaultValue={answer ? "answer" : "details"}
                className="min-w-0 gap-4"
              >
                <TabsList className="max-w-full">
                  {answer && (
                    <>
                      <TabsTrigger value="answer">Answer</TabsTrigger>
                      <TabsTrigger value="sources">Sources</TabsTrigger>
                      <TabsTrigger value="analysis">Review</TabsTrigger>
                    </>
                  )}
                  <TabsTrigger value="details">Run details</TabsTrigger>
                </TabsList>
                {answer && (
                  <>
                    <TabsContent value="answer">
                      <AnswerText
                        answer={answer}
                        mentions={version?.mentions ?? []}
                      />
                    </TabsContent>
                    <TabsContent value="sources" className="grid gap-3">
                      {!s.citations && (
                        <p className="text-muted-foreground">
                          {s.search && details.check.capture?.searchRan !== true
                            ? "Search was not confirmed."
                            : "Citation capture is incomplete."}{" "}
                          The links below are excluded from rates.
                        </p>
                      )}
                      <Sources
                        evidence={
                          version ??
                          extractSources(answer, details.check.capture)
                        }
                      />
                    </TabsContent>
                    <TabsContent value="analysis" className="grid gap-4">
                      {version ? (
                        <>
                          <p>
                            Analysis v{version.revision} · {version.rule}
                          </p>
                          <Mentions
                            version={version}
                            text={answer.text}
                            busy={!!busy}
                            review={
                              can(role, "prompts.manage") ? analyze : null
                            }
                          />
                          <p>
                            Assessment ·{" "}
                            {version.assessment === "none"
                              ? "Not requested"
                              : version.assessment}{" "}
                            {version.costMicros !== null &&
                              usd(version.costMicros)}
                          </p>
                          {assessment &&
                            version.assessment === "none" &&
                            version.mentions.some(
                              (m) => !m.review && m.kind !== "domain",
                            ) &&
                            can(role, "spend") && (
                              <div className="grid justify-items-start gap-2">
                                <p>
                                  {assessment.model} can assess recommendation
                                  and tone for this answer only.
                                </p>
                                <Button
                                  variant="outline"
                                  disabled={busy}
                                  onClick={assess}
                                >
                                  Assess once · up to{" "}
                                  {usd(assessment.unitMicros)}
                                </Button>
                              </div>
                            )}
                        </>
                      ) : (
                        <p>No saved analysis yet.</p>
                      )}
                      {can(role, "prompts.manage") && (
                        <div className="grid justify-items-start gap-2 border-t pt-4">
                          <p className="text-muted-foreground">
                            Apply current brand names and matching rules to
                            saved answers. This runs locally without buying new
                            checks.
                          </p>
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => analyze()}
                          >
                            Reanalyze saved answer
                          </Button>
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => analyze(undefined, true)}
                          >
                            Reanalyze this run
                          </Button>
                          {queued !== undefined && (
                            <p role="status">
                              Queued {queued} saved{" "}
                              {queued === 1 ? "answer" : "answers"} for
                              reanalysis.
                            </p>
                          )}
                        </div>
                      )}
                      {details.history?.pending && (
                        <p role="status">Analyzing the saved answer…</p>
                      )}
                      {mutation.error && <p role="alert">{mutation.error}</p>}
                    </TabsContent>
                  </>
                )}
                <TabsContent value="details" className="grid min-w-0 gap-4">
                  <div>
                    <h3 className="mb-1 font-medium">Requested</h3>
                    <p>
                      {visibilityRoute(details.check.route)} ·{" "}
                      {details.check.route.model}
                    </p>
                    <p>
                      {s.language} · {s.market} · Web search{" "}
                      {s.search ? "on" : "off"}
                    </p>
                    <p>
                      Question v{s.revision} · Repeat {s.repeat} ·{" "}
                      {isModelResponse(s) ? "Estimate" : "Maximum"}{" "}
                      {usd(details.check.maximumMicros)}
                    </p>
                    {isModelResponse(s) && (
                      <p className="text-xs text-muted-foreground">
                        The market is a search preference. The response does not
                        confirm a location.
                      </p>
                    )}
                  </div>
                  <h3 className="font-medium">Observed</h3>
                  <CaptureDetails check={details.check} />
                  {details.check.receiptId && (
                    <div className="grid gap-1">
                      <p>Provider reference · {details.check.receiptId}</p>
                      {role === "owner" && details.check.finishedAt && (
                        <a
                          className="underline"
                          target="_blank"
                          rel="noopener noreferrer"
                          href={path + "/checks/" + checkId + "/receipt"}
                        >
                          Open provider receipt
                        </a>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Run {s.run} · Sample {s.checkId}
                  </p>
                </TabsContent>
              </Tabs>
            </>
          )}
          <div className="flex flex-wrap gap-4 border-t pt-4 text-xs">
            {s.targetUrl && (
              <a
                className="underline"
                href={s.targetUrl}
                target="_blank"
                rel="noreferrer"
              >
                Intended page <ArrowUpRight className="inline size-3" />
              </a>
            )}
            <Link
              href={projectHref(base, "/sources", { view: "traffic" })}
              className="underline"
            >
              Measured visits
            </Link>
          </div>
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
