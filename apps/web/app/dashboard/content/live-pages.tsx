"use client";

import type { ManagedPage, PageInventory, PageSource } from "@repo/contracts";
import {
  ArrowUpRight,
  FileText,
  GitPullRequest,
  LoaderCircle,
  RefreshCw,
  WandSparkles,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DiscardDialog, useDiscard } from "./discard-edits";
import { LiveRevision } from "./live-revision";
import { Comparison } from "./revision-comparison";
import { FormatTools, VisualEditor } from "./article-visual";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../modal";
import { useMutation } from "../mutation";

const errors = {
  NATIVE_ROUTE:
    "This URL could not be matched to a single, editable article file in the verified collection. Check the selected folder and page format.",
  GITHUB_UNAVAILABLE:
    "GitHub could not be reached. Refresh to check the latest status.",
  GITHUB_ACCESS: "Check your GitHub installation and repository permissions.",
  WORKFLOW_UNAVAILABLE:
    "Connect the background worker before opening a pull request.",
  CONNECTION_UNAVAILABLE:
    "Check the project’s AI provider connection in Settings before revising.",
  CONTENT_CHANGED:
    "The file or pull request has changed. Refresh and open the latest revision.",
  NATIVE_REPOSITORY: "Verify your site and GitHub connection first.",
};

type PageAction = "sync" | "read" | "revise" | "discard";

function PageActions({
  item,
  reading,
  writable,
  pending,
  submit,
  focused,
}: {
  item: ManagedPage;
  reading: boolean;
  writable: boolean;
  pending: boolean;
  focused: boolean;
  submit: (action: PageAction, item: ManagedPage) => void;
}) {
  if (item.proposalId)
    return writable ? (
      <>
        <Button size="sm" disabled={pending} onClick={() => submit("read", item)}>
          {reading ? "Loading…" : "Review changes"}
        </Button>
        <Button size="sm" disabled={pending} variant="outline" onClick={() => submit("discard", item)}>
          Discard
        </Button>
      </>
    ) : <Badge variant="secondary">Awaiting review</Badge>;
  const busy = item.status === "editing" || item.status === "removing";
  const checking =
    item.rewriting ||
    (busy &&
      (item.verification?.status === "waiting" ||
        (!item.pull && item.verification?.status !== "failed")));
  return (
    <>
      {reading && (
        <span
          role="status"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <LoaderCircle className="size-3.5 animate-spin" />
          Loading the latest file from GitHub…
        </span>
      )}
      {item.pull && (
        <a
          href={item.pull}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 text-xs hover:underline"
        >
          <GitPullRequest className="size-3" /> View PR
        </a>
      )}
      {(item.rewriting ||
        (item.status === "editing" && checking && !item.verification)) && (
        <p
          role="status"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
          {item.rewriting
            ? "Revising with AI…"
            : "Reviewing the edit and testing desktop and mobile previews."}
        </p>
      )}
      {busy && (
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => submit("sync", item)}
        >
          Sync
        </Button>
      )}
      {writable &&
        !checking &&
        item.status !== "removed" &&
        item.status !== "removing" && (
          <>
            <Button
              size="sm"
              variant={focused ? "default" : "outline"}
              disabled={pending}
              onClick={() => submit("revise", item)}
            >
              <WandSparkles /> Revise with AI
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => submit("read", item)}
            >
              {focused
                ? item.status === "editing"
                  ? "Update changes"
                  : "Edit live page"
                : item.path
                  ? "Edit"
                  : "Review"}
            </Button>
          </>
        )}
      {!item.rewriting && item.verification && (
        <p
          role="status"
          className={
            item.verification.status === "failed"
              ? "w-full text-xs text-destructive"
              : "w-full text-xs text-muted-foreground"
          }
        >
          {item.verification.reason}
        </p>
      )}
    </>
  );
}
function sameAddress(a: string, b: string) {
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}
type LiveProps = {
  path: string;
  article?: { url: string; refresh: () => void };
};
export function LivePages({ path, article }: LiveProps) {
  const articleUrl = article?.url;
  const [data, set] = useState<PageInventory>();
  const [version, reload] = useState(0);
  const [failure, fail] = useState(false);
  const [folder, edit] = useState<string>();
  const [filter, search] = useState("");
  const [original, remember] = useState<PageSource>();
  const [page, open] = useState<PageSource>();
  const [revision, revise] = useState<PageSource>();
  const [discard, setDiscard] = useState<ManagedPage>();
  const [reading, setReading] = useState<string>();
  const dirty = Boolean(
    page &&
    original &&
    (["title", "description", "body"] as const).some(
      (field) => page[field].trim() !== original[field].trim(),
    ),
  );
  const [confirm, ask] = useState<"edit" | "remove">();
  const { pending, run, error, clearError } = useMutation();
  const guard = useDiscard(dirty, () => {
    clearError();
    ask(undefined);
    open(undefined);
    remember(undefined);
  });
  const updated = useEffectEvent((state: PageInventory) => {
    if (!article) return;
    const previous = data?.pages.find((p) => sameAddress(p.url, article.url));
    const item = state.pages.find((p) => sameAddress(p.url, article.url));
    if (
      previous &&
      item?.verification?.status === "verified" &&
      previous.verification?.checkedAt !== item.verification.checkedAt
    )
      article.refresh();
  });
  useEffect(() => {
    if (page || revision || pending) return;
    function refresh() {
      if (!document.hidden) reload((v) => v + 1);
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [page, revision, pending]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const response = await fetch(path, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const state: PageInventory = await response.json();
        if (controller.signal.aborted) return;
        updated(state);
        set(state);
        fail(false);
        const watching = articleUrl
          ? state.pages.filter((p) => sameAddress(p.url, articleUrl))
          : state.pages;
        if (state.checking || watching.some((p) => p.rewriting))
          timer = setTimeout(load, 5000);
        else if (
          watching.some(
            (p) => !p.proposalId && (p.status === "editing" || p.status === "removing"),
          )
        )
          timer = setTimeout(load, 30000);
      } catch {
        if (!controller.signal.aborted) fail(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, version, articleUrl]);
  function submit(
    action:
      PageAction | "inspect" | "destination" | "edit" | "remove" | "adopt",
    item?: ManagedPage,
  ) {
    if (action === "discard") {
      clearError();
      return setDiscard(item);
    }
    const read = action === "read" || action === "revise";
    setReading(read ? item?.url : undefined);
    const command =
      action === "inspect"
        ? { directory: null, planner: true }
        : action === "destination"
          ? { directory: folder?.trim() || null }
          : action === "sync" || read
            ? { url: item?.url }
            : {
                url: page?.url,
                head: page?.head,
                sha: page?.sha,
                ...(action === "edit" && {
                  title: page?.title,
                  description: page?.description,
                  body: page?.body,
                }),
              };
    run(async (send) => {
      const response = await send(
        path,
        "POST",
        {
          action: action === "inspect" ? "destination" : read ? "read" : action,
          ...command,
          ...(!read && { confirm: true }),
        },
        errors,
      );
      if (read) {
        const source: PageSource = await response.json();
        if (action === "revise" && !source.proposal) return revise(source);
        remember(source);
        open(source);
        return;
      }
      const latest: PageInventory = await response.json();
      if (action === "sync") article?.refresh();
      finish(latest);
    });
  }
  function finish(latest: PageInventory) {
    set(latest);
    setDiscard(undefined);
    open(undefined);
    remember(undefined);
    revise(undefined);
    ask(undefined);
    edit(undefined);
    reload((v) => v + 1);
  }
  function decide(item: ManagedPage, approve: boolean) {
    run(async (send) => {
      const response = await send(path, "POST", {
        action: approve ? "approve-rewrite" : "discard-rewrite",
        url: item.url,
        revision: item.proposalId,
        ...(approve && { head: page?.head, sha: page?.sha }),
        confirm: true,
      }, errors);
      finish(await response.json());
    });
  }
  function rewrite({ url, head, sha }: PageSource, feedback: string) {
    setReading(undefined);
    run(async (send) => {
      const response = await send(
        path,
        "POST",
        {
          action: "rewrite",
          url,
          head,
          sha,
          feedback,
          confirm: true,
        },
        errors,
      );
      finish(await response.json());
    });
  }
  const pages =
    data?.pages.filter((p) =>
      [p.title, p.path, p.url]
        .join(" ")
        .toLowerCase()
        .includes(filter.toLowerCase()),
    ) ?? [];
  if (!data && !failure)
    return (
      <div role="status" aria-label="Checking GitHub access">
        <Skeleton className={article ? "h-8 w-52 max-w-full" : "h-16 w-full"} />
      </div>
    );
  return (
    <>
      {article ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px]">
          {data?.pages
            .filter((p) => sameAddress(p.url, article.url))
            .map((item) => (
              <PageActions
                key={item.url}
                item={item}
                reading={pending && reading === item.url}
                pending={pending}
                submit={submit}
                writable={data.writable}
                focused
              />
            ))}
          {failure ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => reload((v) => v + 1)}
            >
              Retry page access
            </Button>
          ) : !data?.writable ? (
            <p className="text-muted-foreground">
              Editing requires GitHub write access.
            </p>
          ) : (
            !data.pages.some((p) => sameAddress(p.url, article.url)) && (
              <p className="text-muted-foreground">
                No editable file matched this URL in the connected article
                folder.
              </p>
            )
          )}
          {error && !page && !revision && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
      ) : (
        <Card className="min-w-0 gap-0 py-0">
          <Accordion>
            <AccordionItem>
              <AccordionTrigger className="min-w-0 items-center justify-start gap-3 p-4 hover:no-underline">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    Manage pages in GitHub
                    {data && (
                      <Badge variant="secondary">{data.pages.length}</Badge>
                    )}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {failure
                      ? "Could not load repository pages. Open to retry."
                      : data?.checking
                        ? "Checking repository…"
                        : data?.directory
                          ? "Review files and propose changes in " +
                            data.directory +
                            "."
                          : "Check the article folder and manage changes through pull requests."}
                  </span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="grid h-auto gap-4 border-t p-4 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-muted-foreground">
                    {failure
                      ? "Unable to load the website inventory."
                      : data?.reason}
                  </p>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Refresh live pages"
                    onClick={() => {
                      clearError();
                      reload((v) => v + 1);
                    }}
                    disabled={pending}
                  >
                    <RefreshCw />
                  </Button>
                </div>
                {data?.repository && (
                  <>
                    <div className="grid gap-2">
                      <Label htmlFor="owner-directory">Article folder</Label>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          id="owner-directory"
                          placeholder={data.directory ?? "Detect automatically"}
                          value={folder ?? data.override ?? ""}
                          onChange={(e) => edit(e.target.value)}
                          className="min-w-40 flex-1 font-mono text-xs"
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={
                            pending ||
                            folder === undefined ||
                            folder.trim() === (data.override ?? "")
                          }
                          onClick={() => submit("destination")}
                        >
                          {folder?.trim()
                            ? "Verify folder"
                            : "Use automatic detection"}
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Use a repository-relative Markdown folder. Public
                        article URLs must match its files. Clear the field to
                        restore automatic detection.
                      </p>
                    </div>
                    {!data.override && !data.directory && !folder?.trim() && (
                      <div className="flex flex-wrap items-center gap-3">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending || data.checking}
                          onClick={() => submit("inspect")}
                        >
                          Inspect with planner
                        </Button>
                        <p className="min-w-40 flex-1 text-xs text-muted-foreground">
                          Send redacted source excerpts to your project planner
                          for up to two rounds of analysis. A verified match can
                          resume approved drafts.
                        </p>
                      </div>
                    )}
                    {!data.writable && (
                      <p>
                        GitHub access is read-only. Enable pull requests to
                        manage these pages.
                      </p>
                    )}
                    {data.pages.length > 6 && (
                      <Input
                        aria-label="Search live pages"
                        placeholder="Search by title or URL"
                        value={filter}
                        onChange={(e) => search(e.target.value)}
                      />
                    )}
                    <div className="max-h-96 divide-y overflow-auto">
                      {pages.map((item) => (
                        <div
                          key={item.url}
                          className="flex flex-wrap items-center gap-2 py-3"
                        >
                          <div className="grid min-w-36 flex-1 gap-1">
                            <a
                              className="truncate hover:underline"
                              href={item.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {item.title}
                              <ArrowUpRight className="ml-1 inline size-3" />
                            </a>
                            <span className="truncate text-xs text-muted-foreground">
                              {item.path ?? new URL(item.url).pathname}
                            </span>
                          </div>
                          <Badge variant="secondary" className="capitalize">
                            {item.status}
                          </Badge>
                          <PageActions
                            item={item}
                            reading={pending && reading === item.url}
                            pending={pending}
                            submit={submit}
                            writable={data.writable}
                            focused={false}
                          />
                        </div>
                      ))}
                      {!pages.length && (
                        <p className="text-muted-foreground">
                          {filter
                            ? "No matching pages."
                            : "No tracked URLs match a verified article collection yet."}
                        </p>
                      )}
                    </div>
                  </>
                )}
                {error && !page && !revision && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </Card>
      )}
      {revision && (
        <LiveRevision
          source={revision}
          autoMerge={!!data?.autoMerge}
          error={error}
          pending={pending}
          close={() => {
            clearError();
            revise(undefined);
          }}
          submit={(feedback) => rewrite(revision, feedback)}
        />
      )}
      {discard && (
        <Modal confirmation title="Discard this revision?" pending={pending} close={() => setDiscard(undefined)}>
          <DialogDescription>
            This deletes the proposed changes to {discard.url}. GitHub stays unchanged.
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button disabled={pending} variant="outline" onClick={() => setDiscard(undefined)}>Cancel</Button>
            <Button disabled={pending} variant="destructive" onClick={() => decide(discard, false)}>Discard revision</Button>
          </div>
        </Modal>
      )}
      {page?.proposal && (
        <Modal title="Review AI revision" wide close={guard.request} pending={pending}>
          <p className="break-all text-xs text-muted-foreground">
            {page.path} · {page.sha.slice(0, 8)}
          </p>
          {page.title !== page.proposal.title ? (
            <div className="grid gap-1">
              <del className="text-destructive">{page.title}</del>
              <ins className="text-chart-3">{page.proposal.title}</ins>
            </div>
          ) : <h3 className="font-medium">{page.title}</h3>}
          <Comparison
            before={{ description: page.description, markdown: page.body }}
            after={{ description: page.proposal.description, markdown: page.proposal.body }}
          />
          <p className="text-sm text-muted-foreground">
            Approval starts editorial and preview checks using provider credits.{" "}
            {data?.autoMerge
              ? "GitHub can merge the changes automatically after checks pass."
              : "You’ll review and merge the pull request on GitHub."}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button disabled={pending} variant="outline" onClick={() => setDiscard(page)}>Discard</Button>
            <Button disabled={pending} onClick={() => decide(page, true)}>Approve and send to GitHub</Button>
          </div>
        </Modal>
      )}
      {page && !page.proposal && (
        <Modal
          title={
            page.status === "available" ? "Review live page" : "Edit live page"
          }
          wide
          close={guard.request}
          pending={pending}
        >
          <p className="break-all text-xs text-muted-foreground">
            {page.path} · {page.sha.slice(0, 8)}
          </p>
          <Label htmlFor="owner-title">Title</Label>
          <Input
            readOnly={page.status === "available"}
            id="owner-title"
            value={page.title}
            onChange={(e) => open({ ...page, title: e.target.value })}
            maxLength={200}
          />
          <Label htmlFor="owner-description">Search description</Label>
          <Textarea
            readOnly={page.status === "available"}
            id="owner-description"
            value={page.description}
            onChange={(e) => open({ ...page, description: e.target.value })}
            maxLength={320}
          />
          <Tabs
            defaultValue={page.status === "available" ? "markdown" : "visual"}
            className="min-w-0 gap-3"
          >
            <TabsList aria-label="Page content">
              {page.status !== "available" && (
                <TabsTrigger value="visual">Visual</TabsTrigger>
              )}
              <TabsTrigger value="markdown">Markdown</TabsTrigger>
            </TabsList>
            {page.status !== "available" && (
              <TabsContent value="visual" className="grid min-w-0 gap-3">
                <div className="flex min-h-8 min-w-0 items-center">
                  <FormatTools pending={pending} />
                </div>
                <div className="max-h-[55vh] overflow-y-auto rounded-lg border p-4 sm:p-6">
                  <VisualEditor
                    source={page.body}
                    change={(body) => open({ ...page, body })}
                  />
                </div>
              </TabsContent>
            )}
            <TabsContent value="markdown">
              <Textarea
                readOnly={page.status === "available"}
                id="owner-body"
                aria-label="Markdown"
                className="min-h-72 max-h-[60vh] p-4 font-mono text-sm leading-7"
                value={page.body}
                onChange={(e) => open({ ...page, body: e.target.value })}
                maxLength={200000}
              />
            </TabsContent>
          </Tabs>
          {dirty && (
            <p role="status" className="text-xs text-muted-foreground">
              Unsaved changes
            </p>
          )}
          <DiscardDialog guard={guard} pending={pending} />
          {error && !confirm && <p role="alert">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {page.status === "available" ? (
              <Button disabled={pending} onClick={() => submit("adopt")}>
                Track this page
              </Button>
            ) : (
              <>
                {page.status === "tracked" && (
                  <Button
                    disabled={pending || dirty}
                    variant="destructive"
                    onClick={() => ask("remove")}
                  >
                    Remove page
                  </Button>
                )}
                <Button
                  disabled={
                    pending ||
                    !dirty ||
                    page.body.length > 200000 ||
                    page.title.trim().length < 3 ||
                    page.body.trim().length < 100
                  }
                  onClick={() => ask("edit")}
                >
                  {page.status === "editing"
                    ? "Update pull request"
                    : "Propose changes"}
                </Button>
              </>
            )}
          </div>
          {confirm && (
            <Modal
              confirmation
              pending={pending}
              title={
                confirm === "edit"
                  ? "Submit the edit?"
                  : "Propose removing this page?"
              }
              close={() => {
                clearError();
                ask(undefined);
              }}
            >
              <DialogDescription>
                {confirm === "edit"
                  ? "Neatseo will use your project models to review the edit and check desktop and mobile previews before proposing the update on GitHub."
                  : "Neatseo will propose removing this article on GitHub."}{" "}
                The change affects {page.path} and may update the listing or
                sitemap. Your project’s merge policy applies. The website
                changes after merge.
              </DialogDescription>
              {error && <p role="alert">{error}</p>}
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => ask(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  disabled={pending}
                  variant={confirm === "remove" ? "destructive" : "default"}
                  onClick={() => submit(confirm)}
                >
                  Confirm
                </Button>
              </div>
            </Modal>
          )}
        </Modal>
      )}
    </>
  );
}
