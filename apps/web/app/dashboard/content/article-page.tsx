"use client";

import {
  publicationLocked,
  type ArticleCommand,
  type ArticleDetail,
} from "@repo/contracts";
import {
  ArrowLeft,
  ArrowUpRight,
  ChartNoAxesCombined,
  BookOpen,
  Check,
  FileText,
  History,
  Link2,
  ClipboardCheck,
  Pencil,
  PanelsTopLeft,
  ListTree,
  Search,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { LivePages } from "./live-pages";
import { LiveScreenshot } from "./live-screenshot";
import { WritingProgress, PublicationProgress } from "./article-progress";
import { ReviewGuide, KeywordDetails } from "./article-guide";
import { ResearchContext } from "../../ai-visibility/research-context";
import { Outcomes } from "./article-performance";
import Link from "next/link";
import { projectHref } from "@/app/routes";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Placeholder } from "@/app/dashboard/placeholders";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { localDate, time, usd } from "../providers/format";
import { dateLabel } from "../search/performance";
import { active, modes } from "./article-controls";
import { Draft, Evidence, Plan, Receipts } from "./article-reader";
import { activityMessage } from "@repo/contracts";
import { retryTime, stepTitle } from "@repo/contracts";
import { ArticleActivity } from "./article-activity";
import { ArticleTemplate } from "./templates/article-template";
import { readyForApproval } from "./templates/style-review";
import { Reference } from "./reference";
import { ImprovementDetails } from "./improvement-plan";
import { ArticleStatus, libraryKeys, useLibraryLink } from "./article-rows";
import { Confirm } from "./controls";
import { Checks, Revisions } from "./editorial-report";
import { GitHubPublication } from "./publication";
import { updating } from "./publication-status";
import { building, WebsitePreview } from "./native-preview";
import { ArticleEditor, type Edit } from "./article-editor";
import { DiscardDialog, useDiscard } from "./discard-edits";

const sections = [
  { key: "draft", name: "Draft", icon: FileText },
  { key: "review", name: "Review", icon: ClipboardCheck },
  { key: "preview", name: "Preview", icon: PanelsTopLeft },
  { key: "performance", name: "Performance", icon: ChartNoAxesCombined },
  { key: "plan", name: "Plan", icon: ListTree },
  { key: "evidence", name: "Evidence", icon: BookOpen },
  { key: "activity", name: "Activity", icon: History },
] as const;

type Action = Exclude<
  Extract<ArticleCommand, { id: string }>,
  Edit | { build: string }
>;
type FeedbackNote = { revision: number | string; text: string };
const prompts = {
  "approve-outline": [
    "Approve outline",
    "Save this outline for writing. Generation starts separately.",
  ],
  "generate-draft": [
    "Generate draft",
    "Write the draft using the approved outline and run editorial checks. This can use your provider credits. Publication requires a separate decision.",
  ],
  reject: [
    "Request changes",
    "Keep this revision in review and record your feedback.",
  ],
  rewrite: [
    "Revise with AI",
    "Send your feedback and draft to the project’s AI provider for revision and verification. This uses provider credits and clears any previous approval. You can restore the earlier text from Activity.",
  ],
  verify: [
    "Verify draft",
    "Run editorial checks and repair supported issues. Additional AI requests can use your provider credits.",
  ],
  recover: [
    "Recover draft",
    "Reuse the saved draft and evidence. AI checks, repairs and one targeted search through your project’s DataForSEO connection may use credits. Previous revisions stay available. You’ll review the result before publication.",
  ],
  stopVerification: [
    "Stop verification",
    "Keep this revision and stop checking it. Provider requests already sent may still incur charges.",
  ],
  implement: [
    "Build preview",
    "Build and check the article in isolation. Your AI provider may receive selected website code and screenshots and use provider credits. If automatic publishing is enabled, a successful build can open a pull request or deploy your website.",
  ],
  approve: [
    "Approve draft",
    "Approve this revision. With a connected repository, Neatseo can build an isolated preview and send selected website code and screenshots to your AI provider. This may use credits. If automatic publishing is enabled, a successful build can open a pull request or deploy your website.",
  ],
  discard: [
    "Discard draft",
    "Remove this article from review and dismiss its topic. Its history stays available.",
  ],
  restore: [
    "Restore revision",
    "Save this version as a new revision. Verification and approval must be repeated.",
  ],
  resume: [
    "Resume article",
    "Continue from the last saved step. Further provider calls may use credits.",
  ],
  recheckSearch: [
    "Resume research",
    "Look up the original DataForSEO results without repeating the paid search. If found, writing resumes under your current review and publishing settings. Later steps may use provider credits.",
  ],
  cancel: [
    "Cancel article",
    "Stop this article and pause automation. Provider requests already sent may still incur charges.",
  ],
} as const;
function canRecheckSearch(article: ArticleDetail) {
  return (
    article.stage === "research" &&
    article.status === "uncertain" &&
    article.receipts.some(
      (r) => r.provider === "DataForSEO" && r.status === "uncertain",
    )
  );
}
function confirmation(
  action: Action["action"],
  article: ArticleDetail | undefined,
  hasFeedback: boolean,
): readonly [string, string] {
  if (article?.draftOnly && (action === "approve" || action === "implement"))
    return [
      prompts[action][0],
      "Build an isolated preview. Your AI provider may receive website code and screenshots and use provider credits. Publication requires a separate decision.",
    ];
  if (action === "verify" && article?.status === "parked")
    return prompts.recover;
  if (action === "cancel" && article?.stage === "verify")
    return prompts.stopVerification;
  if (action === "resume" && article && canRecheckSearch(article))
    return prompts.recheckSearch;
  if (action === "resume")
    return [
      article?.stage === "verify" ? "Resume verification" : prompts.resume[0],
      article?.status === "uncertain"
        ? "Reuse saved results to continue verification. Missing claim results will be flagged. Remaining checks and repairs may use your connected provider."
        : prompts.resume[1],
    ];
  if (action === "discard" && hasFeedback)
    return [
      prompts.discard[0],
      "This also deletes your unsent feedback. " + prompts.discard[1],
    ];
  return prompts[action];
}

type Props = {
  id: string;
  path: string;
  base: string;
  editable: boolean;
  errors: Record<string, string>;
};

function CopyLink() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 2500);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <Button
      size="sm"
      variant="outline"
      aria-live="polite"
      onClick={async () => {
        try {
          const url = new URL(location.href);
          for (const key of libraryKeys) url.searchParams.delete(key);
          await navigator.clipboard.writeText(url.href);
          setMessage("Copied");
        } catch {
          setMessage("Copy the address in your browser");
        }
      }}
    >
      {message === "Copied" ? <Check /> : <Link2 />}
      <span className={message ? "" : "max-sm:sr-only"}>
        {message || "Copy link"}
      </span>
    </Button>
  );
}

function DraftFeedback({
  data,
  confirm,
  note,
  setNote,
}: {
  data: ArticleDetail;
  confirm: ((action: Action) => void) | null;
  note: FeedbackNote | undefined;
  setNote: (note: FeedbackNote | undefined) => void;
}) {
  const revision = data.revision ?? data.updatedAt;
  const feedback = note?.text ?? "";
  const [expanded, setExpanded] = useState<unknown[]>(() =>
    feedback ? ["feedback"] : [],
  );
  if (note && (!confirm || note.revision !== revision)) {
    return (
      <section className="mb-6 grid gap-3 rounded-lg border p-4 text-sm">
        <h3 className="font-medium">
          {note.revision === revision
            ? "Unsent feedback"
            : "Unsent feedback from an earlier revision"}
        </h3>
        <p className="whitespace-pre-wrap wrap-anywhere">{feedback}</p>
        <div className="flex flex-wrap gap-2">
          {confirm && (
            <Button
              size="sm"
              onClick={() => {
                setNote({ revision, text: feedback });
                setExpanded(["feedback"]);
              }}
            >
              Use on this revision
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setNote(undefined)}
          >
            Discard feedback
          </Button>
        </div>
      </section>
    );
  }
  if (!confirm) return null;
  return (
    <Accordion
      className="mb-6 border-b"
      value={expanded}
      onValueChange={setExpanded}
    >
      <AccordionItem value="feedback">
        <AccordionTrigger>
          <span className="flex items-center gap-2">
            <WandSparkles size={16} />
            Revise with AI
          </span>
        </AccordionTrigger>
        <AccordionContent className="grid gap-3">
          <Label htmlFor="editorial-feedback">What should change?</Label>
          <Textarea
            id="editorial-feedback"
            maxLength={2000}
            rows={4}
            placeholder="For example, shorten the introduction and explain when each option is useful."
            value={feedback}
            onChange={(event) =>
              setNote(
                event.target.value
                  ? { revision, text: event.target.value }
                  : undefined,
              )
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              The revised draft goes through verification and waits for your
              approval.
            </p>
            <Button
              size="sm"
              disabled={!feedback.trim()}
              onClick={() =>
                confirm({
                  action: "rewrite",
                  id: data.id,
                  updatedAt: data.updatedAt,
                  feedback: feedback.trim(),
                })
              }
            >
              Revise with AI
            </Button>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

function Review({
  data,
  note,
  setNote,
  base,
  path,
  editable,
  reload,
  confirm,
  edit,
}: {
  note: FeedbackNote | undefined;
  setNote: (note: FeedbackNote | undefined) => void;
  edit: () => void;
  reload: () => void;
  path: string;
  data: ArticleDetail;
  base: string;
  editable: boolean;
  confirm: (action: Action) => void;
}) {
  const params = useSearchParams();
  const { id, status, taskId, reason, nextAt, draft, plan, evidence } = data;
  const { implementation } = data;
  const awaitingOutline =
    status === "paused" &&
    !!plan &&
    !!data.outlineReview &&
    !data.outlineReview.releasedAt;
  const inProgress = building(implementation);
  const approved = data.review === "approved" && !data.superseded;
  const ready = readyForApproval(data);
  const showPreview =
    approved ||
    !!implementation ||
    !!data.publication ||
    !!data.destinationProposal;
  const verifying = data.stage === "verify";
  const parkedReview =
    status === "parked" && verifying && data.review === "blocked";
  const blockers = data.editorial?.revisions
    .at(-1)
    ?.report?.issues.filter((issue) => issue.severity === "block").length;
  const recheckSearch = canRecheckSearch(data);
  const reconcile =
    recheckSearch ||
    (verifying &&
      status === "uncertain" &&
      data.review === "checking" &&
      data.receipts.some((r) => r.status === "uncertain"));
  const retry = retryTime(data);
  const message = activityMessage(reason);
  const interrupted = status === "failed" || status === "uncertain";
  const failedDeployment =
    data.live?.deployment === "failure" || data.live?.status === "failed";
  const canChange =
    editable &&
    !inProgress &&
    !publicationLocked(data.publication?.status) &&
    status === "completed" &&
    !!draft &&
    !!plan &&
    !data.superseded &&
    data.review !== "discarded";
  const build =
    approved && canChange && !data.destinationProposal
      ? () => confirm({ action: "implement", id, updatedAt: data.updatedAt })
      : null;
  const visible = sections.filter(({ key }) =>
    key === "performance" ? !!data.live : key !== "preview" || showPreview,
  );
  const available = visible.filter(({ key }) =>
    key === "review"
      ? !!draft
      : key === "activity" ||
        key === "preview" ||
        key === "performance" ||
        data[key],
  );
  const published = data.live?.status === "live" && !!data.live.verifiedAt;
  const tab =
    available.find((s) => s.key === params.get("tab"))?.key ??
    (published && !failedDeployment
      ? "performance"
      : (approved && implementation) || data.publication
        ? "preview"
        : available[0]!.key);
  useEffect(() => {
    if (tab !== "performance" || params.has("tab")) return;
    const url = new URL(location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState(null, "", url);
  }, [params, tab]);
  const [receiptFilter, showReceipts] = useState("");
  const [providers, setProviders] = useState<unknown[]>([]);
  useEffect(() => {
    if (tab !== "activity") return;
    function openActivity() {
      if (
        location.hash !== "#provider-activity" &&
        !new URLSearchParams(location.search).has("trace")
      )
        return;
      setProviders(["providers"]);
      requestAnimationFrame(() =>
        document.getElementById("provider-activity")?.scrollIntoView(),
      );
    }
    openActivity();
    window.addEventListener("hashchange", openActivity);
    return () => window.removeEventListener("hashchange", openActivity);
  }, [tab]);
  const panel = useRef<HTMLDivElement>(null);
  const offsets = useRef(new Map<string, number>());
  const title = data.live?.editedTitle || data.title || data.keyword;
  const { preview } = data;
  const modified = data.live?.editedAt ?? preview?.modified ?? data.updatedAt;
  const github = (
    <GitHubPublication
      article={data}
      base={base}
      path={path}
      owner={editable}
      reload={reload}
    />
  );
  function change(value: string) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.delete("trace");
    url.searchParams.set("tab", value);
    offsets.current.set(tab, window.scrollY);
    window.history.pushState(null, "", url);
    requestAnimationFrame(() =>
      window.scrollTo({
        top: offsets.current.get(value) ?? 0,
        behavior: "instant",
      }),
    );
  }
  return (
    <>
      <header
        className={
          published
            ? "grid min-w-0 items-center gap-6 md:grid-cols-[minmax(0,1fr)_35%]"
            : "min-w-0"
        }
      >
        <div className="grid min-w-0 gap-3">
          <div
            aria-live="polite"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground"
          >
            <ArticleStatus article={data} />
            {editable && (
              <ArticleTemplate
                article={data}
                base={base}
                path={path.replace(/\/articles$/, "/templates")}
                reload={reload}
              />
            )}
            {data.improvement && <ImprovementDetails item={data.improvement} />}
            {!published && implementation && tab !== "preview" && (
              <Button
                variant="link"
                size="xs"
                className="h-auto px-0"
                onClick={() => change("preview")}
              >
                <PanelsTopLeft />{" "}
                {inProgress ? "Building preview" : "Website preview"}
              </Button>
            )}
            {!published && data.revision && (
              <span>Revision {data.revision}</span>
            )}
            {!published && data.score != null && (
              <Button
                size="xs"
                variant="link"
                className="h-auto px-0"
                onClick={() => change("review")}
              >
                Score {data.score}/100
              </Button>
            )}
          </div>
          <h1 className="max-w-[40ch] text-[clamp(1.6rem,3vw,2.15rem)] leading-[1.2] font-semibold tracking-[-0.035em] text-balance wrap-anywhere">
            {title}
          </h1>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground">
            {title !== data.keyword && (
              <span className="inline-flex min-w-0 items-center gap-1.5 wrap-anywhere">
                <Search size={14} className="shrink-0" />
                {data.keyword}
              </span>
            )}
            {!published && preview && (
              <span>
                {preview.words.toLocaleString("en")} words · {preview.minutes}{" "}
                min read
              </span>
            )}
            {published && data.live ? (
              <time dateTime={data.live.publishedAt ?? data.live.verifiedAt!}>
                Published{" "}
                {dateLabel(data.live.publishedAt ?? data.live.verifiedAt!)}
              </time>
            ) : (
              <time title={time(modified)} dateTime={modified}>
                Updated {dateLabel(modified)}
              </time>
            )}
            {published && data.live?.editedAt && (
              <time
                dateTime={data.live.editedAt}
                title={time(data.live.editedAt)}
              >
                Updated {dateLabel(data.live.editedAt)}
              </time>
            )}
          </div>
          {published && data.live && editable && !data.superseded && (
            <LivePages
              path={path.replace(/\/content\/articles$/, "/owner")}
              article={{ url: data.live.url, refresh: reload }}
            />
          )}
        </div>
        {published && (
          <LiveScreenshot
            key={data.live?.editedAt}
            path={path}
            article={data}
          />
        )}
      </header>
      {parkedReview && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-chart-4/25 bg-chart-4/5 p-4">
          <div className="grid min-w-0 flex-1 basis-60 gap-1">
            <p className="font-medium">
              Draft parked after editorial checks
              {!!blockers &&
                ` · ${blockers} ${blockers === 1 ? "issue" : "issues"} to resolve`}
            </p>
            <p className="text-sm text-muted-foreground">
              {data.canRecover
                ? "Neatseo can repair the saved draft and check it again. You’ll review the result before publication."
                : "The draft needs corrections. Review the flagged passages and check the topic’s status in the queue."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {tab !== "review" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => change("review")}
              >
                View checks
              </Button>
            )}
            {editable && data.canRecover ? (
              <Button
                size="sm"
                onClick={() =>
                  confirm({ action: "verify", id, updatedAt: data.updatedAt })
                }
              >
                <WandSparkles /> Recover draft
              </Button>
            ) : (
              <Link
                href={projectHref(base, "/queue")}
                className={buttonVariants({ size: "sm", variant: "outline" })}
              >
                View queue
              </Link>
            )}
          </div>
        </div>
      )}
      {(active(data) ||
        (!parkedReview &&
          reason &&
          !(
            (tab === "review" || tab === "draft") &&
            status === "completed" &&
            data.review === "blocked" &&
            data.editorial?.revisions.at(-1)?.report
          ))) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-4">
          {(active(data) || status === "parked") && (
            <WritingProgress article={data} />
          )}
          <div className="grid min-w-0 flex-1 basis-60 gap-1">
            {active(data) && (
              <p className="font-medium">
                {retry && status === "queued"
                  ? "Automatic retry scheduled"
                  : verifying && interrupted
                    ? "Verification interrupted"
                    : stepTitle(data.step)}
              </p>
            )}
            {message && <p className="text-muted-foreground">{message}</p>}
            {status === "uncertain" && !reconcile && (
              <p>
                Check your provider’s usage before starting another run. This
                request will not be repeated automatically.
              </p>
            )}
            {!editable && (interrupted || status === "paused") && (
              <p>Ask the project owner to check this run.</p>
            )}
            {recheckSearch && (
              <p>
                Check for saved DataForSEO results. This won’t repeat the paid
                search.
              </p>
            )}
            {verifying && reconcile && (
              <p>
                Recheck saved results to continue. Requests with unconfirmed
                usage will not be sent again.
              </p>
            )}
            {(retry || taskId) && nextAt && (
              <p>
                {taskId
                  ? "Task expires"
                  : status === "queued"
                    ? "Next retry"
                    : "Next check"}{" "}
                ·{" "}
                <time dateTime={nextAt}>
                  {localDate(nextAt, data.timeZone)}
                </time>
              </p>
            )}
            {taskId && (
              <p>Continue the waiting task in your CLI or MCP client.</p>
            )}
          </div>
          {(status === "parked" ||
            status === "cancelled" ||
            status === "paused") && (
            <Link
              href={projectHref(base, "/queue")}
              className={buttonVariants({ size: "sm", variant: "outline" })}
            >
              View queue
            </Link>
          )}
          {editable &&
            !awaitingOutline &&
            (interrupted || status === "paused") && (
              <Link
                href={projectHref(base, "/settings/connections")}
                className={buttonVariants({ size: "sm", variant: "outline" })}
              >
                Check providers
              </Link>
            )}
          {active(data) && editable && (
            <div className="flex flex-wrap gap-2">
              {awaitingOutline && (
                <>
                  {tab !== "plan" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => change("plan")}
                    >
                      Review outline
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() =>
                      confirm({
                        action: data.outlineReview?.approvedAt
                          ? "generate-draft"
                          : "approve-outline",
                        id,
                        updatedAt: data.updatedAt,
                      })
                    }
                  >
                    {data.outlineReview?.approvedAt
                      ? "Generate draft"
                      : "Approve outline"}
                  </Button>
                </>
              )}
              {!awaitingOutline &&
                (status === "failed" || status === "paused" || reconcile) && (
                  <Button
                    size="sm"
                    onClick={() => confirm({ action: "resume", id })}
                  >
                    {reconcile
                      ? "Recheck saved results"
                      : verifying
                        ? "Resume verification"
                        : "Resume article"}
                  </Button>
                )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => confirm({ action: "cancel", id })}
              >
                {verifying ? "Stop verification" : "Cancel article"}
              </Button>
            </div>
          )}
        </div>
      )}
      <Tabs value={tab} onValueChange={change} className="min-w-0 gap-6">
        <div className="z-9 flex min-w-0 flex-wrap items-center justify-between gap-x-2 border-b bg-background sticky top-0">
          <TabsList
            aria-label="Article details"
            variant="line"
            className="w-full max-w-full min-w-0 justify-start gap-3 overflow-x-auto px-0 group-data-horizontal/tabs:h-12 sm:w-auto lg:gap-4"
          >
            {visible.map(({ key, name, icon: Icon }) => (
              <TabsTrigger
                key={key}
                value={key}
                disabled={!available.some((s) => s.key === key)}
                className="min-w-fit flex-none px-0.5 text-[13px] group-data-horizontal/tabs:after:bottom-[-3px] group-data-[variant=line]/tabs-list:after:bg-chart-1 sm:px-1 sm:text-sm"
              >
                <Icon className="hidden sm:block" />
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
          {canChange && (
            <div className="ml-auto flex flex-wrap justify-end gap-2 py-2">
              {!approved && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  title="Discard draft"
                  aria-label="Discard draft"
                  onClick={() =>
                    confirm({
                      action: "discard",
                      id,
                      updatedAt: data.updatedAt,
                    })
                  }
                >
                  <Trash2 />
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={edit}>
                <Pencil /> Edit draft
              </Button>
              {build && !implementation && tab !== "preview" && (
                <Button size="sm" onClick={build}>
                  <PanelsTopLeft /> Build preview
                </Button>
              )}
              {!approved && (!ready || tab === "review") && (
                <Button
                  size="sm"
                  variant={ready ? "outline" : "default"}
                  onClick={() =>
                    confirm({
                      action: "verify",
                      id,
                      updatedAt: data.updatedAt,
                    })
                  }
                >
                  <ClipboardCheck />
                  {ready ? "Recheck" : "Verify draft"}
                </Button>
              )}
              {ready && (
                <Button
                  size="sm"
                  onClick={() =>
                    confirm({
                      action: "approve",
                      id,
                      updatedAt: data.updatedAt,
                    })
                  }
                >
                  <Check /> Approve draft
                </Button>
              )}
            </div>
          )}
        </div>
        {published &&
          data.live?.editedAt &&
          ["draft", "review", "preview"].includes(tab) && (
            <p className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
              This {tab} reflects the original publication.{" "}
              <Reference url={data.live.url}>
                Read the updated article
              </Reference>
            </p>
          )}
        {showPreview && (
          <TabsContent value="preview" className="grid min-w-0 gap-5">
            {tab === "preview" && (
              <>
                <PublicationProgress article={data} />
                {github}
                {data.destinationProposal && (
                  <Card
                    className="grid min-w-0 gap-2 p-4"
                    aria-label="Publishing destination"
                  >
                    <h2 className="text-base font-medium">
                      Proposed publishing setup
                    </h2>
                    <p className="text-sm text-muted-foreground wrap-anywhere">
                      {data.destinationProposal}
                    </p>
                    <Link
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className: "mt-1 w-fit",
                      })}
                      href={projectHref(base, "/settings/github")}
                    >
                      GitHub settings <ArrowUpRight />
                    </Link>
                  </Card>
                )}
                {(implementation || !data.destinationProposal) && (
                  <WebsitePreview
                    key={implementation?.id}
                    preview={implementation}
                    previousRequest={!!data.publication}
                    base={path + "/" + id + "/implementation"}
                    build={build}
                  />
                )}
              </>
            )}
          </TabsContent>
        )}
        {data.live && (
          <TabsContent value="performance" className="min-w-0">
            {tab === "performance" &&
              (data.live.verifiedAt ? (
                <div className="grid min-w-0 gap-6">
                  <Outcomes
                    key={id}
                    path={path}
                    id={id}
                    base={base}
                    owner={editable}
                    rationale={plan?.angle || data.focus?.rationale || null}
                  />
                  {github}
                </div>
              ) : (
                <section className="grid justify-items-start gap-2 rounded-xl border p-5">
                  <h2 className="font-medium">
                    {failedDeployment
                      ? "Publication needs attention"
                      : "Awaiting live verification"}
                  </h2>
                  <p className="text-muted-foreground">
                    Performance tracking starts when the public page matches
                    this article.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => change("preview")}
                  >
                    View deployment
                  </Button>
                </section>
              ))}
          </TabsContent>
        )}
        {tab !== "preview" && tab !== "performance" && (
          <div className="grid min-w-0 items-start gap-8 min-[1180px]:grid-cols-[minmax(0,1fr)_18rem] min-[1300px]:gap-12">
            <div className="@container min-w-0" ref={panel}>
              <TabsContent value="draft">
                {tab === "draft" && draft && (
                  <>
                    <ReviewGuide article={data} open={change} />
                    <Draft draft={draft} sheet={evidence} />
                  </>
                )}
              </TabsContent>
              <TabsContent value="review">
                {tab === "review" && (
                  <>
                    <ReviewGuide article={data} open={change} reviewing />
                    <DraftFeedback
                      key={data.revision ?? data.updatedAt}
                      data={data}
                      confirm={canChange ? confirm : null}
                      note={note}
                      setNote={setNote}
                    />
                    <Checks data={data} confirm={canChange ? confirm : null} />
                  </>
                )}
              </TabsContent>
              <TabsContent value="plan">
                {tab === "plan" && plan && (
                  <Plan plan={plan} sheet={evidence} />
                )}
              </TabsContent>
              <TabsContent value="evidence">
                {tab === "evidence" && evidence && (
                  <Evidence sheet={evidence} writing={data.writing} />
                )}
              </TabsContent>
              <TabsContent value="activity">
                {tab === "activity" && (
                  <>
                    <ArticleActivity
                      article={data}
                      open={change}
                      showReceipts={showReceipts}
                    />
                    <Revisions
                      data={data}
                      restore={canChange ? confirm : null}
                    />
                    <Accordion
                      value={providers}
                      onValueChange={(items) => {
                        setProviders(items);
                        if (
                          !items.length &&
                          location.hash === "#provider-activity"
                        ) {
                          const url = new URL(location.href);
                          url.hash = "";
                          window.history.replaceState(null, "", url);
                        }
                      }}
                    >
                      <AccordionItem
                        id="provider-activity"
                        value="providers"
                        className="scroll-mt-32"
                      >
                        <AccordionTrigger>
                          Provider activity · {data.receipts.length}
                        </AccordionTrigger>
                        <AccordionContent>
                          <div className="grid gap-1 pb-4 text-xs text-muted-foreground wrap-anywhere">
                            <p>Article run · {id}</p>
                            <p>Last step · {stepTitle(data.step)}</p>
                            {taskId && <p>Agent task · {taskId}</p>}
                            {reason && reason !== message && <p>{reason}</p>}
                          </div>
                          <Receipts
                            key={receiptFilter}
                            initialFilter={receiptFilter}
                            article={data}
                            tracePath={
                              editable ? path + "/" + id + "/trace" : null
                            }
                          />
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  </>
                )}
              </TabsContent>
            </div>
            <aside className="grid min-w-0 gap-6 text-[13px] min-[1180px]:sticky min-[1180px]:top-28 min-[1180px]:max-h-[calc(100dvh-8rem)] min-[1180px]:overflow-y-auto min-[1180px]:border-l min-[1180px]:pl-6 min-[1180px]:pr-1">
              {(tab === "draft" || tab === "plan") && (
                <Outline key={tab} panel={panel} />
              )}
              <KeywordDetails article={data} />
              {!!data.focus?.visibility?.length && (
                <ResearchContext
                  insights={data.focus.visibility}
                  path={path.replace(/\/content\/articles$/, "")}
                  base={base}
                />
              )}
              <section
                className="order-last grid gap-3 border-t pt-4"
                aria-label="Article details"
              >
                <h2 className="text-sm font-medium tracking-tight">
                  Article details
                </h2>
                <dl className="grid gap-2.5">
                  {[
                    ["Type", data.target ? "Page update" : "New article"],
                    [
                      "Writing mode",
                      modes.find((m) => m.value === data.mode)?.label,
                    ],
                    ["Research facts", data.facts],
                    ["Sources", data.sources],
                    [
                      "Recorded cost",
                      data.receipts.length ? usd(data.costMicros) : "—",
                    ],
                  ].map(([key, value]) => (
                    <div className="flex justify-between gap-3" key={key}>
                      <dt className="text-muted-foreground">{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              {plan && preview && (
                <section
                  className="grid min-w-0 gap-2 border-t pt-4"
                  aria-label="Search preview"
                >
                  <h2 className="text-sm font-medium">Search preview</h2>
                  <p className="break-all text-xs text-muted-foreground">
                    {preview.url}
                  </p>
                  <p className="text-base leading-snug font-medium tracking-tight text-chart-1">
                    {plan.title}
                  </p>
                  <p className="text-muted-foreground">{preview.excerpt}</p>
                  <p className="break-words">
                    By{" "}
                    {preview.author.url ? (
                      <Reference url={preview.author.url}>
                        {preview.author.name}
                      </Reference>
                    ) : (
                      preview.author.name
                    )}
                  </p>
                  <details className="min-w-0 border-t pt-3">
                    <summary className="cursor-pointer text-sm font-medium">
                      Structured data
                    </summary>
                    <p className="mt-2 text-muted-foreground">
                      Preview only. Dates reflect the first draft and latest
                      revision. The website sets the publication date.
                    </p>
                    <pre className="mt-3 overflow-x-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {JSON.stringify(preview.schema, null, 2)}
                    </pre>
                  </details>
                </section>
              )}
            </aside>
          </div>
        )}
      </Tabs>
    </>
  );
}

function Outline({ panel }: { panel: React.RefObject<HTMLDivElement | null> }) {
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const [selected, select] = useState<HTMLElement>();
  useEffect(() => {
    if (!panel.current) return;
    const nodes = Array.from(
      panel.current.querySelectorAll<HTMLElement>("[data-article-heading]"),
    );
    const reversed = [...nodes].reverse();
    const observer = new IntersectionObserver(
      () => {
        setHeadings(nodes);
        select(
          reversed.find((node) => node.getBoundingClientRect().top <= 152),
        );
      },
      { rootMargin: "-150px 0px 0px", threshold: [0, 1] },
    );
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [panel]);
  if (!headings.length) return null;
  return (
    <nav aria-label="On this page" className="hidden gap-3 min-[1180px]:grid">
      <h2 className="text-sm font-medium tracking-tight">On this page</h2>
      <div className="flex flex-col">
        {headings.map((node, i) => (
          <button
            key={i}
            type="button"
            className="border-l-2 py-1.5 pl-3 text-left leading-5 wrap-anywhere text-muted-foreground hover:text-foreground aria-[current=location]:border-chart-1 aria-[current=location]:font-medium aria-[current=location]:text-primary"
            aria-current={node === selected ? "location" : undefined}
            onClick={() => {
              node.scrollIntoView({ block: "start" });
              node.focus({ preventScroll: true });
            }}
          >
            {node.textContent}
          </button>
        ))}
      </div>
      <Separator className="mt-2" />
    </nav>
  );
}

function sameArticle(destination: string) {
  const next = new URL(destination);
  const current = new URL(location.href);
  return (
    next.origin === current.origin &&
    next.pathname === current.pathname &&
    ["workspace", "project", "article"].every(
      (key) => next.searchParams.get(key) === current.searchParams.get(key),
    )
  );
}

export default function ArticlePage({
  id,
  path,
  base,
  editable,
  errors,
}: Props) {
  const libraryLink = useLibraryLink();
  const [article, setArticle] = useState<ArticleDetail>();
  const [note, setNote] = useState<FeedbackNote>();
  const hasFeedback = Boolean(note?.text.trim());
  const [failed, fail] = useState(false);
  const [version, refresh] = useState(0);
  const [editing, edit] = useState<ArticleDetail>();
  const [command, confirm] = useState<Action | null>(null);
  const prompt = command && confirmation(command.action, article, hasFeedback);
  const { run, pending, error, clearError } = useMutation();
  const guard = useDiscard(
    hasFeedback && !editing,
    () => setNote(undefined),
    sameArticle,
  );
  useEffect(() => {
    if (editing || command || pending || hasFeedback) return;
    function revalidate() {
      if (document.hidden) return;
      refresh((current) => current + 1);
    }
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);
    return () => {
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [editing, command, pending, hasFeedback]);
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const poll = () => {
      if (!document.hidden) void load();
    };
    async function load() {
      try {
        const result = await fetch(path + "/" + id, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (signal.aborted) return;
        if (!result.ok) {
          if ([401, 403, 404, 409].includes(result.status)) {
            setArticle(undefined);
            fail(true);
            return;
          }
          throw new Error();
        }
        const detail: ArticleDetail = await result.json();
        if (signal.aborted) return;
        setArticle(detail);
        fail(false);
        if (
          active(detail) ||
          building(detail.implementation) ||
          detail.live?.status === "pending" ||
          detail.live?.status === "checking" ||
          detail.publication?.monitoring
        )
          timer = setTimeout(
            poll,
            detail.live?.status === "checking" ||
              updating(detail.publicationStatus) ||
              building(detail.implementation) ||
              ["running", "queued", "waiting"].includes(detail.status)
              ? 4000
              : detail.publication
                ? 15000
                : 60000,
          );
      } catch {
        if (signal.aborted) return;
        fail(true);
        timer = setTimeout(poll, 15000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, path, version, pending]);
  function submit(value: Action | Edit) {
    run(async (send) => {
      await send(path, "POST", value, {
        ...errors,
        NATIVE_REPOSITORY:
          "Connect the GitHub repository for this website and recheck it before building the preview.",
        NATIVE_ROUTE:
          "The proposed article address conflicts with an existing route or cannot be confirmed. Recheck the repository in website settings.",
        CONTENT_CHANGED:
          "This draft changed. Reload the latest revision before trying again.",
        INVALID_INPUT:
          "Check your links and article structure. Use a single title, safe links and Markdown without raw HTML or JSX.",
      });
      if (
        value.action === "implement" ||
        value.action === "approve" ||
        value.action === "edit"
      ) {
        const url = new URL(location.href);
        url.searchParams.set(
          "tab",
          value.action === "edit" ? "draft" : "preview",
        );
        window.history.replaceState(null, "", url);
      }
      confirm(null);
      edit(undefined);
      if (value.action === "rewrite" || value.action === "discard")
        setNote(undefined);
      setArticle(undefined);
      refresh((v) => v + 1);
      window.scrollTo({ top: 0 });
    });
  }
  const live = article?.live?.status === "live";
  const address = article?.live
    ? live
      ? article.live.url
      : null
    : article?.target;
  if (editing)
    return (
      <ArticleEditor
        data={editing}
        hasFeedback={hasFeedback}
        error={error}
        pending={pending}
        submit={submit}
        close={() => {
          clearError();
          edit(undefined);
          window.scrollTo({ top: 0 });
        }}
      />
    );
  return (
    <div data-article-review className="grid min-w-0 grid-cols-1 gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          prefetch={false}
          href={libraryLink(projectHref(base, "/articles"))}
          className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={15} />
          Back to articles
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {address && /^https?:\/\//i.test(address) && (
            <a
              href={address}
              rel="noopener noreferrer"
              target="_blank"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <span className="max-sm:sr-only">
                {live ? "View live page" : "View current page"}
              </span>
              <ArrowUpRight />
            </a>
          )}
          {article && <CopyLink />}
        </div>
      </div>
      {failed && (
        <p role="alert">
          {article
            ? "Refresh failed. Showing the last saved version."
            : "This article is unavailable."}{" "}
          <Button variant="link" onClick={() => refresh((v) => v + 1)}>
            Retry
          </Button>
        </p>
      )}
      {article ? (
        <Review
          data={article}
          note={note}
          setNote={setNote}
          base={base}
          reload={() => refresh((v) => v + 1)}
          path={path}
          editable={editable}
          confirm={confirm}
          edit={() => {
            clearError();
            edit(article);
            window.scrollTo({ top: 0 });
          }}
        />
      ) : (
        !failed && <Placeholder shape="article" label="Loading article" />
      )}
      <DiscardDialog guard={guard} pending={pending} />
      {command && prompt && (
        <Confirm
          title={prompt[0]}
          detail={prompt[1]}
          command={command}
          pending={pending}
          error={error}
          submit={submit}
          close={() => {
            clearError();
            confirm(null);
          }}
        />
      )}
    </div>
  );
}
