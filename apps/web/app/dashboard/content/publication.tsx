import type {
  ArticleCommand,
  ArticleDetail,
  Publication,
  PublicationAction,
} from "@repo/contracts";
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  CircleX,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { setupPath } from "../../start/paths";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { time, usd } from "../providers/format";
import { LiveStatus } from "./live-publication";
import { publicationLabels } from "@repo/contracts";
import { updating, watching } from "./publication-status";

type Command = Extract<ArticleCommand, { build: string }>;
const actions = {
  "verify-live": ["Check live page", RefreshCw],
  publish: ["Create pull request", GitPullRequest],
  "refresh-pr": ["Refresh status", RefreshCw],
  "retry-pr": ["Retry", RotateCcw],
  "close-pr": ["Close pull request", GitPullRequestClosed],
  "merge-pr": ["Merge pull request", GitMerge],
  "rollback-pr": ["Create revert request", Undo2],
  "stop-auto-merge": ["Stop auto-merge", CircleDashed],
} as const satisfies Record<PublicationAction, [string, typeof GitMerge]>;

function explanation(pr: Publication) {
  if (pr.reason) return pr.reason;
  if (pr.status === "merged")
    return "GitHub merged the article into the default branch.";
  if (pr.status === "rolled-back")
    return "GitHub merged the revert. Deployment still needs verification.";
  if (pr.status === "closed")
    return pr.rollbackOf
      ? "The revert was closed. The original change remains in the repository."
      : "The pull request was closed without merging this revision.";
  if (pr.status === "empty") return "The request contained no article changes.";
  if (pr.status === "ready" && !pr.autoMerge)
    return "Review the changes before merging.";
  return pr.step;
}

const checkStyle = {
  passed: [CheckCircle2, "text-chart-3"],
  pending: [CircleDashed, "text-chart-4"],
  failed: [CircleX, "text-destructive"],
  skipped: [CircleDashed, "text-muted-foreground"],
} as const;

function LinkOut({
  href,
  children,
}: {
  href: string | null;
  children: React.ReactNode;
}) {
  if (!href || !/^https:\/\//i.test(href)) return <span>{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-w-0 items-center gap-1 hover:underline underline-offset-4"
    >
      <span className="min-w-0">{children}</span>
      <ArrowUpRight className="size-3.5 shrink-0" />
    </a>
  );
}

function Checks({ checks }: { checks: Publication["checks"] }) {
  if (!checks.length) return null;
  const failures = checks.filter((c) => c.status === "failed").length;
  const pending = checks.filter((c) => c.status === "pending").length;
  const passed = checks.filter((c) => c.status === "passed").length;
  return (
    <details className="group border-t pt-3" open={failures > 0}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2">
        <ChevronDown className="size-3.5 -rotate-90 transition-transform group-open:rotate-0" />
        <span className="font-medium">GitHub checks</span>
        <span className="text-muted-foreground">
          {passed} of {checks.length} passed
        </span>
        {failures > 0 && (
          <span className="text-destructive">{failures} failed</span>
        )}
        {pending > 0 && <span className="text-chart-4">{pending} pending</span>}
      </summary>
      <ul className="mt-3 grid gap-2" aria-label="GitHub checks">
        {checks.map(({ name, url, status }, i) => {
          const [Icon, color] = checkStyle[status];
          return (
            <li key={name + i} className="flex min-w-0 items-center gap-2">
              <Icon className={"size-4 shrink-0 " + color} />
              <LinkOut href={url}>{name}</LinkOut>
              <span className="ml-auto text-xs text-muted-foreground capitalize">
                {status}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function prompt(command: Command, repository: string) {
  switch (command.action) {
    case "verify-live":
      return "Check the deployed page and Google indexing. A verified page adds the keyword to your tracked list and can submit a valid sitemap with your existing Google permissions. This does not start a paid schedule.";
    case "publish":
      return (
        "Push the verified files to a new branch in " +
        repository +
        " and open a pull request. Neatseo may update this branch to fix failed checks and use your provider credits."
      );
    case "close-pr":
      return "Close this request without merging. Its commits remain on the branch.";
    case "merge-pr":
      return (
        "Merge commit " +
        command.head?.slice(0, 8) +
        " into the default branch of " +
        repository +
        ". This may deploy the website."
      );
    case "rollback-pr":
      return "Open a new pull request to undo the merged changes. Review the revert on GitHub before merging it.";
    case "retry-pr":
      return "Check GitHub for existing work and resume from the last saved step. Repairs may update the branch and use provider credits.";
    case "stop-auto-merge":
      return "Require a manual merge for this pull request. An existing merge on GitHub cannot be undone here.";
    case "refresh-pr":
      return "Check GitHub now. If the branch needs an update, Neatseo may push repairs and use provider credits.";
  }
}

export function GitHubPublication({
  article,
  base,
  path,
  owner,
  reload,
}: {
  article: ArticleDetail;
  base: string;
  path: string;
  owner: boolean;
  reload: () => void;
}) {
  const params = useSearchParams();
  const { run, pending, error, clearError } = useMutation();
  const [command, confirm] = useState<Command | null>(null);
  const { implementation: build, publication: pr } = article;
  const available = owner ? (article.publicationActions ?? []) : [];
  const githubActions = available.filter(
    (a) => a !== "verify-live" || !article.live,
  );
  const repository = build?.repository ?? "the connected repository";
  const site = {
    workspaceId: params.get("workspace") ?? "",
    projectId: params.get("project") ?? "",
  };
  if (!pr && build?.status !== "ready") return null;
  if (!pr && !available.includes("publish")) {
    if (!owner || article.review !== "approved" || article.superseded)
      return null;
    return (
      <p className="text-sm text-muted-foreground">
        Check GitHub write access before creating a pull request.{" "}
        <Link
          href={setupPath(site, "github")}
          className="underline underline-offset-4"
        >
          Repository settings
        </Link>
      </p>
    );
  }
  function dismiss() {
    clearError();
    confirm(null);
  }
  function send(value: Command) {
    run(async (write) => {
      await write(path, "POST", value, {
        WORKFLOW_UNAVAILABLE:
          "The publishing worker is unavailable. Try again when it reconnects.",
        NATIVE_REPOSITORY:
          "Check the repository connection and GitHub App permissions in website setup.",
        CONTENT_CHANGED:
          "The revision or pull request changed. Refresh and review the current commit before continuing.",
      });
      confirm(null);
      reload();
    });
  }
  function choose(action: PublicationAction) {
    clearError();
    const version = { id: article.id, updatedAt: article.updatedAt };
    if (action === "publish" && build) {
      confirm({ ...version, action, build: build.id, autoMerge: false });
    } else if (action !== "publish" && pr) {
      const request = {
        ...version,
        action,
        build: pr.build,
        publication: pr.id,
        head: pr.headSha,
      };
      if (action === "refresh-pr" && pr.monitoring) send(request);
      else confirm(request);
    }
  }
  const stale =
    command &&
    (command.updatedAt !== article.updatedAt ||
      !available.includes(command.action));
  const hash = pr?.mergeSha ?? pr?.headSha;
  const Icon = !pr
    ? GitPullRequest
    : updating(pr.status)
      ? LoaderCircle
      : pr.status === "merged" || pr.status === "rolled-back"
        ? GitMerge
        : pr.status === "closed"
          ? GitPullRequestClosed
          : GitPullRequest;
  const github = (
    <section
      aria-label="GitHub publication"
      className="grid min-w-0 gap-3 rounded-xl border bg-muted/20 p-4 text-[13px] wrap-anywhere"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <Icon
            className={
              "mt-0.5 size-4 shrink-0 " +
              (updating(pr?.status) ? "animate-spin" : "text-muted-foreground")
            }
          />
          <div className="grid min-w-0 gap-1">
            <h3
              className="flex flex-wrap items-center gap-2 text-sm font-medium"
              aria-live="polite"
            >
              {pr ? publicationLabels[pr.status] : "Ready for GitHub"}
              {pr?.number && (
                <LinkOut href={pr.url}>
                  {pr.rollbackOf ? "Revert " : ""}#{pr.number}
                </LinkOut>
              )}
            </h3>
            <p className="text-muted-foreground">
              {pr
                ? explanation(pr)
                : repository +
                  " · " +
                  build?.files.length +
                  (build?.files.length === 1 ? " file" : " files")}
            </p>
          </div>
        </div>
        {githubActions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {githubActions.map((action) => {
              const [label, ActionIcon] = actions[action];
              const primary = action === "publish" || action === "merge-pr";
              return (
                <Button
                  key={action}
                  variant={primary ? "default" : "outline"}
                  size="sm"
                  disabled={pending}
                  onClick={() => choose(action)}
                >
                  <ActionIcon
                    className={
                      pending && !command && action === "refresh-pr"
                        ? "animate-spin"
                        : ""
                    }
                  />
                  {label}
                </Button>
              );
            })}
          </div>
        )}
      </div>
      {pr && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <GitBranch className="size-3.5 shrink-0" />
              <span>
                {repository}
                {pr.branch && " · " + pr.branch}
              </span>
            </span>
            {hash && <code title={hash}>{hash.slice(0, 8)}</code>}
            {(watching(pr.status) || available.includes("stop-auto-merge")) && (
              <span>
                {pr.autoMerge ? "Auto-merge enabled" : "Manual merge"}
              </span>
            )}
            {pr.rollbackOf && (
              <LinkOut href={pr.rollbackOf.url}>
                Original request #{pr.rollbackOf.number}
              </LinkOut>
            )}
            {pr.checkedAt && (
              <time dateTime={pr.checkedAt}>Checked {time(pr.checkedAt)}</time>
            )}
            {pr.updates > 0 && <span>Branch updates · {pr.updates}</span>}
            {pr.rebuilds > 0 && <span>Rebuilds · {pr.rebuilds}</span>}
            {pr.repairs > 0 && <span>Repairs · {pr.repairs}</span>}
            {pr.costMicros > 0 && <span>{usd(pr.costMicros)} recorded</span>}
          </div>
          {available.includes("refresh-pr") && pr.monitoring && (
            <p className="text-xs text-muted-foreground">
              Refresh runs the next scheduled check now. Branch repairs may use
              provider credits.
            </p>
          )}
          <Checks checks={pr.checks} />
        </>
      )}
      {error && !command && <p role="alert">{error}</p>}
      {command && (
        <Modal
          confirmation
          title={actions[command.action][0]}
          pending={pending}
          close={dismiss}
        >
          {pr && (
            <p className="text-sm wrap-anywhere">
              {repository}
              {pr.number && " #" + pr.number}
            </p>
          )}
          <DialogDescription>
            {prompt(command, repository)}
            {(command.action === "retry-pr" ||
              command.action === "refresh-pr") &&
              pr?.autoMerge &&
              " Auto-merge is enabled. This may deploy the website."}
          </DialogDescription>
          {command.action === "publish" && (
            <Label className="items-start gap-3 leading-5">
              <Checkbox
                className="mt-0.5"
                checked={command.autoMerge}
                disabled={pending}
                onCheckedChange={(autoMerge) =>
                  confirm({ ...command, autoMerge })
                }
              />
              <span>
                Merge automatically when GitHub permits
                <span className="block text-xs font-normal text-muted-foreground">
                  {command.autoMerge
                    ? "This can deploy the article without another confirmation. Failures also present on the original branch may be ignored."
                    : "You choose when to merge this pull request."}
                </span>
              </span>
            </Label>
          )}
          {stale && (
            <p role="alert">
              This request changed. Close and review its latest status.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={pending} onClick={dismiss}>
              Cancel
            </Button>
            <Button
              variant={
                command.action === "close-pr" ? "destructive" : "default"
              }
              disabled={pending || !!stale}
              onClick={() => send(command)}
            >
              {pending ? "Saving…" : actions[command.action][0]}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
  return (
    <>
      {article.live && (
        <LiveStatus live={article.live} base={base}>
          {available.includes("verify-live") && (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => choose("verify-live")}
            >
              <RefreshCw />
              {actions["verify-live"][0]}
            </Button>
          )}
        </LiveStatus>
      )}
      {github}
    </>
  );
}
