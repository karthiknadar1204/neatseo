"use client";

import type { ArticleDashboard } from "@repo/contracts";
import {
  ChevronDown,
  ChevronRight,
  GitPullRequest,
  PenLine,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { Publishing } from "./controls";

const approval = {
  manual: {
    label: "Manual review",
    detail: "Read and approve each draft before the website build starts.",
    icon: PenLine,
    tone: "text-chart-4",
  },
  automatic: {
    label: "Automatic approval",
    detail: "Approve drafts automatically once they pass editorial checks.",
    icon: Zap,
    tone: "text-chart-3",
  },
};

const delivery = {
  manual: "You open each pull request.",
  request: "Neatseo opens a pull request. You merge it.",
  merge:
    "Neatseo opens a pull request and merges it after GitHub checks pass.",
};

export function PublishingMode({
  path,
  data,
  refresh,
}: {
  path: string;
  data: ArticleDashboard;
  refresh: () => void;
}) {
  const [github, showGithub] = useState(false);
  const [notice, setNotice] = useState("");
  const { run, pending, error, clearError } = useMutation();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!data.editable || data.review == null) return null;
  const mode = data.review ? "manual" : "automatic";
  const current = approval[mode];
  const waiting = data.articles.filter(
    (a) => a.status === "completed" && a.review === "ready" && !a.superseded,
  ).length;
  function choose(value: keyof typeof approval) {
    if (pending || value === mode) return;
    run(async (send) => {
      const review = value === "manual";
      await send(path.replace(/\/content$/, "/setup"), "PATCH", { review });
      setNotice(
        review
          ? "New drafts will wait for your approval."
          : waiting
            ? "Automatic approval is on. " +
              (waiting === 1
                ? "One draft still needs"
                : waiting + " drafts still need") +
              " your approval."
            : "Drafts that pass editorial checks will be approved automatically.",
      );
      refresh();
    });
  }

  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) {
            clearError();
            setNotice("");
          }
        }}
      >
        <DropdownMenuTrigger
          render={<Button variant="outline" />}
          disabled={pending}
          aria-label={"Publishing mode, " + current.label}
        >
          <current.icon className={current.tone} />
          {current.label}
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          aria-label="Publishing mode"
          className="w-80 max-w-[calc(100vw-1.5rem)] p-1.5"
        >
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            Editorial approval
          </p>
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={choose}
            aria-label="Editorial approval"
          >
            {Object.entries(approval).map(([key, option]) => (
              <DropdownMenuRadioItem
                value={key}
                key={key}
                closeOnClick
                className="cursor-pointer items-start gap-2.5 py-2"
              >
                <option.icon
                  className={"mt-0.5 size-4 shrink-0 " + option.tone}
                />
                <span className="grid gap-0.5">
                  <span className="font-medium">{option.label}</span>
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    {key === "automatic" && data.publishing?.mode === "merge"
                      ? "After editorial and GitHub checks, drafts can go live without your approval."
                      : option.detail}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="cursor-pointer items-start gap-2.5 p-2"
            onClick={() => showGithub(true)}
          >
            <GitPullRequest className="mt-0.5" />
            <span className="grid flex-1 gap-0.5">
              <span className="font-medium">GitHub publishing</span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {data.publishing?.mergeIdeaIds?.length
                  ? "Only selected scheduled articles can merge automatically."
                  : data.publishing
                    ? delivery[data.publishing.mode]
                    : "Connect a repository with write access."}
              </span>
            </span>
            <ChevronRight className="mt-0.5 text-muted-foreground" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {!github && (notice || error) && (
        <div className="fixed right-4 bottom-4 z-50 flex max-w-[min(22rem,calc(100vw-2rem))] items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-sm shadow-lg">
          <p role={error ? "alert" : "status"}>{error || notice}</p>
          {error && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Dismiss error"
              onClick={clearError}
            >
              <X />
            </Button>
          )}
        </div>
      )}
      {github && (
        <Modal
          title="GitHub publishing"
          pending={pending}
          close={() => {
            clearError();
            showGithub(false);
          }}
        >
          <Publishing
            key={JSON.stringify(data.publishing)}
            settings={data.publishing}
            pending={pending}
            error={error}
            save={(command) =>
              run(async (send) => {
                await send(path + "/articles", "POST", command, {
                  NATIVE_REPOSITORY:
                    "Check the repository connection and GitHub write permissions.",
                  CONTENT_CHANGED:
                    "The repository changed. Refresh the page and try again.",
                });
                showGithub(false);
                setNotice("Publishing settings saved.");
                refresh();
              })
            }
          />
        </Modal>
      )}
    </>
  );
}
