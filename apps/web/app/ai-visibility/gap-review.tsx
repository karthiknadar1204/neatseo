import {
  articleHref,
  projectHref,
  type VisibilityDecision,
  type VisibilityGap,
  type VisibilityQuery,
} from "@repo/contracts";
import { Check, ChevronRight, FilePenLine, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import {
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Reference } from "../dashboard/content/reference";
import { useMutation } from "../dashboard/mutation";
import { time, usd } from "../dashboard/providers/format";
import { Evidence, type SavedAnswer } from "./evidence";
import { gapAction, gapStage } from "./gap-labels";
import { GapEvidence } from "./gap-evidence";
import { GapOutcome } from "./gap-outcome";

const notices = {
  analyze:
    "Analysis requested. The proposal will update when the comparison is ready.",
  queue: "Change approved. You can follow its progress in the queue.",
  dismiss: "Gap dismissed.",
  monitor: "Kept for monitoring. No change was queued.",
};

function ApprovalPolicy({ gap }: { gap: VisibilityGap }) {
  if (gap.stage === "waiting" || gap.stage === "stale") {
    return (
      <p className="text-xs text-muted-foreground">
        {gap.estimate ??
          "Comparing public pages may use credits from your connected model."}{" "}
        This step only analyzes evidence.
      </p>
    );
  }
  return (
    <div className="grid gap-1 text-xs text-muted-foreground">
      <p>
        {gap.estimate ??
          "Writing or building a preview may use provider credits."}
      </p>
      <p>
        Approval queues this change.{" "}
        {gap.publishing === "merge"
          ? "After review and a successful build, GitHub may merge and publish automatically."
          : gap.publishing === "request"
            ? "After review and a successful build, someone with GitHub access must merge the pull request."
            : "Publishing requires separate permission."}
      </p>
    </div>
  );
}

function Proposal({ gap, base }: { gap: VisibilityGap; base: string }) {
  const d = gap.diagnosis;
  const url = gap.release?.url ?? gap.url;
  return (
    <div className="grid gap-5">
      <div className="grid gap-2 rounded-xl border bg-muted/25 p-4">
        <h3 className="font-medium">{gapAction(gap)}</h3>
        {d?.section && (
          <p className="text-muted-foreground">Section · {d.section}</p>
        )}
        {d?.change && <p>{d.change}</p>}
        {url && !d?.links.length && <Reference url={url}>{url}</Reference>}
        {!url && gap.action === "New article" && (
          <p className="text-xs text-muted-foreground">
            The new page will get a URL during publishing.
          </p>
        )}
        {d?.links.map((link) => (
          <div key={link.from + link.to + link.anchor} className="grid gap-2">
            <p>
              From <Reference url={link.from}>{link.from}</Reference>
            </p>
            <p>
              Link “{link.anchor}” to{" "}
              <Reference url={link.to}>{link.to}</Reference>
            </p>
          </div>
        ))}
        {gap.stage === "analyzing" && (
          <p
            className="flex items-center gap-1.5 text-muted-foreground"
            role="status"
          >
            <LoaderCircle className="size-4 animate-spin" />
            Reading pages and checking evidence…
          </p>
        )}
        {gap.blocked && (
          <p role="status" className="text-chart-4">
            {gap.blocked}
          </p>
        )}
        {gap.eligibleAt && (
          <p className="text-xs text-muted-foreground">
            Earliest start · {time(gap.eligibleAt)}
          </p>
        )}
      </div>
      <div className="grid gap-1.5">
        <h3 className="font-medium">Why this came up</h3>
        <p>{gap.reason}</p>
        {d?.omission && d.omission !== gap.reason && (
          <p className="text-muted-foreground">{d.omission}</p>
        )}
      </div>
      {d && d.proof.length > 0 && (
        <div className="grid gap-2">
          <h3 className="font-medium">Supporting evidence</h3>
          <ul className="grid list-disc gap-1.5 pl-4 text-muted-foreground">
            {d.proof.map((fact, i) => (
              <li key={i}>{fact}</li>
            ))}
          </ul>
        </div>
      )}
      {d?.expected && (
        <div className="grid gap-1">
          <h3 className="font-medium">What to check after publishing</h3>
          <p>{d.expected}</p>
        </div>
      )}
      {gap.articleId || gap.ideaId || gap.pullRequestUrl ? (
        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          {gap.articleId && (
            <Link
              href={articleHref(base, gap.articleId, "review")}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <FilePenLine />
              Review article
            </Link>
          )}
          {gap.articleId && (
            <Link
              href={articleHref(base, gap.articleId, "activity")}
              className="underline underline-offset-4"
            >
              Revisions
            </Link>
          )}
          {gap.ideaId && (
            <Link
              href={projectHref(base, "/queue", { idea: gap.ideaId })}
              className="inline-flex items-center gap-1 underline underline-offset-4"
            >
              Queue item
              <ChevronRight className="size-3.5" />
            </Link>
          )}
          {gap.pullRequestUrl && (
            <Reference url={gap.pullRequestUrl}>GitHub change</Reference>
          )}
        </div>
      ) : null}
      {d?.cost != null && (
        <p className="text-xs text-muted-foreground">
          Analysis cost · {usd(Math.round(d.cost * 1_000_000))}
        </p>
      )}
    </div>
  );
}

export default function GapReview({
  gap,
  path,
  base,
  query,
  owner,
  close,
  saved,
  reload,
}: {
  gap: VisibilityGap;
  path: string;
  base: string;
  query: VisibilityQuery;
  owner: boolean;
  close: () => void;
  saved: (message: string) => void;
  reload: () => void;
}) {
  const [answer, inspect] = useState<SavedAnswer>();
  const body = useRef<HTMLDivElement>(null);
  const { run, pending, error, clearError } = useMutation();
  const sample = gap.samples[0];
  const analysis = gap.stage === "waiting" || gap.stage === "stale";
  const review = gap.stage === "review";
  const canApprove = review && gap.action !== "No action" && !!gap.diagnosis;
  const decide = (action: VisibilityDecision["action"]) =>
    run(async (send) => {
      await send(
        path + "/reports/visibility/decisions",
        "POST",
        {
          id: gap.id,
          action,
          query,
          version: gap.version,
        } satisfies VisibilityDecision,
        {
          REQUEST_CONFLICT:
            "The evidence changed. Refresh and review the latest proposal.",
          STALE_REVISION:
            "The proposal changed. Refresh and review the latest evidence.",
          CONTENT_CHANGED:
            "The page changed. Refresh before approving this change.",
          WORKFLOW_UNAVAILABLE:
            "The analysis worker is unavailable. Retry when it reconnects.",
          CONNECTION_UNAVAILABLE:
            "Verify your model connection before running this analysis.",
        },
      );
      saved(notices[action]);
    });
  return (
    <DetailSheet
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DetailContent>
        <DetailHeader>
          <Badge variant="secondary">{gapStage(gap)}</Badge>
          <SheetTitle className="sm:text-xl">{gap.question}</SheetTitle>
          <SheetDescription>
            {sample && (
              <>
                {sample.assistant} · {sample.market} · {sample.language} ·{" "}
              </>
            )}
            {new Set(gap.samples.map((s) => s.run)).size} monitoring runs
          </SheetDescription>
        </DetailHeader>
        <Tabs
          defaultValue={gap.release ? "results" : "proposal"}
          onValueChange={() => body.current?.scrollTo(0, 0)}
          className="min-h-0 flex-1 gap-0"
        >
          <TabsList
            aria-label="Gap details"
            className="mx-5 mt-4 w-auto shrink-0 sm:mx-7"
          >
            <TabsTrigger value="proposal">Proposal</TabsTrigger>
            <TabsTrigger value="evidence">Evidence</TabsTrigger>
            <TabsTrigger value="results">Results</TabsTrigger>
          </TabsList>
          <DetailBody ref={body} className="text-sm">
            <TabsContent value="proposal">
              <Proposal gap={gap} base={base} />
            </TabsContent>
            <TabsContent value="evidence">
              <GapEvidence gap={gap} inspect={inspect} />
            </TabsContent>
            <TabsContent value="results">
              <GapOutcome
                gap={gap}
                path={path}
                owner={owner}
                inspect={inspect}
                saved={saved}
              />
            </TabsContent>
          </DetailBody>
        </Tabs>
        {(analysis || review) && (
          <SheetFooter className="max-h-[38dvh] shrink-0 gap-3 overflow-y-auto border-t bg-popover px-5 py-4 sm:px-7">
            {(analysis || canApprove) && !gap.blocked && (
              <ApprovalPolicy gap={gap} />
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}{" "}
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => {
                    clearError();
                    reload();
                  }}
                >
                  Refresh
                </Button>
              </p>
            )}
            {owner ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => decide("dismiss")}
                >
                  Dismiss
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => decide("monitor")}
                >
                  Keep monitoring
                </Button>
                {(analysis || canApprove) && (
                  <Button
                    size="sm"
                    className="grow sm:ml-auto sm:grow-0"
                    disabled={pending || !!gap.blocked}
                    onClick={() => decide(analysis ? "analyze" : "queue")}
                  >
                    {pending ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      !analysis && <Check />
                    )}
                    {analysis ? "Analyze cited pages" : "Approve change"}
                  </Button>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Only the workspace owner can make decisions about this gap.
              </p>
            )}
          </SheetFooter>
        )}
        {answer && (
          <Evidence
            key={answer.checkId}
            saved={answer}
            base={base}
            path={path}
            close={() => inspect(undefined)}
            reload={reload}
          />
        )}
      </DetailContent>
    </DetailSheet>
  );
}
