"use client";

import type { BusinessContext, ContextCommand } from "@repo/contracts";
import {
  BookOpen,
  History,
  LayoutDashboard,
  ListChecks,
  LockKeyhole,
  Plug,
  RefreshCw,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { Overview } from "./overview";
import { Activity, Trace } from "./activity";
import { Statement } from "./decision";
import { EvidenceDrawer, Knowledge, Review } from "./knowledge";
import { Sources } from "./sources";
import { navigate, needsReview, showTab, providerNames } from "./shared";

const sections = [
  ["overview", "Overview", LayoutDashboard],
  ["sources", "Sources", Plug],
  ["review", "Review", ListChecks],
  ["knowledge", "Knowledge", BookOpen],
  ["activity", "Activity", History],
] as const;

const privateSections = {
  overview: "Business context is private",
  sources: "Sources are private",
  review: "Review decisions are private",
  knowledge: "Saved information is private",
  activity: "Context history is private",
};

const notices = {
  statement: "Statement submitted for review.",
  processing: "AI permission updated.",
  refresh: "Updated from the latest saved website data.",
  review: "Review decision saved.",
  cancel: "Connection cancelled.",
  connect: "Links added. Neatseo will check for changes hourly.",
  sync: "Sync requested.",
  pause: "Source paused.",
  resume: "Source resumed.",
  disconnect: "Source disconnected.",
} satisfies Record<ContextCommand["action"], string>;

type Processing = Extract<ContextCommand, { action: "processing" }>;

function matchesPermission(
  data: BusinessContext,
  { id, route, discussions }: Processing,
) {
  const source = data.sources.find((s) => s.id === id);
  return (
    !!source &&
    data.canManage &&
    !!source.discussions === !!discussions &&
    source.ai?.supplier === route?.supplier &&
    source.ai?.model === route?.model
  );
}

function Loading() {
  return (
    <div
      className="grid gap-5"
      role="status"
      aria-label="Loading business context"
    >
      <Skeleton className="h-10 w-full max-w-md" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-5 w-1/3" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

export function BusinessContextPage({
  path,
  base,
  project,
  account,
}: {
  path: string;
  base: string;
  project: string;
  account: string;
}) {
  const params = useSearchParams();
  const tab =
    sections.find(([key]) => key === params.get("tab"))?.[0] ?? "overview";
  const [data, setData] = useState<BusinessContext | null>(null);
  const [reload, retry] = useState(true);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [partialImport, setPartialImport] = useState("");
  const [operation, setOperation] = useState<ContextCommand["action"]>();
  const [sourceAction, setSourceAction] =
    useState<
      Extract<
        ContextCommand,
        { action: "sync" | "pause" | "resume" | "disconnect" }
      >
    >();
  const [checking, check] = useState<Processing>();
  const { run, error, pending, clearError } = useMutation();
  const accessLost = useCallback(() => {
    setData(null);
    check(undefined);
    setFailure("Sign in with an account that has access to this project.");
  }, []);
  const syncing = data?.sources.some(
    (s) =>
      s.status === "syncing" ||
      s.analysis?.status === "running" ||
      s.analysis?.status === "waiting",
  );
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let loading = false;
    async function load() {
      if (loading || signal.aborted) return;
      loading = true;
      try {
        const response = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          accessLost();
          return;
        }
        if (!response.ok) throw new Error();
        const next: BusinessContext = await response.json();
        if (!signal.aborted) {
          setData(next);
          setFailure("");
          if (sourceAction && error) {
            const source = next.sources.find((s) => s.id === sourceAction.id);
            if (
              source &&
              ((sourceAction.action === "pause" &&
                source.status === "paused") ||
                (sourceAction.action === "resume" &&
                  source.status !== "paused" &&
                  source.status !== "reconnect"))
            ) {
              clearError();
              setNotice(notices[sourceAction.action]);
            }
          }
          if (checking) {
            check(undefined);
            if (matchesPermission(next, checking))
              setNotice(notices.processing);
            else
              setFailure(
                "The saved AI permission differs from your request. Review the current source and model before trying again.",
              );
          }
        }
      } catch {
        if (!signal.aborted)
          setFailure(
            checking
              ? "Couldn’t confirm the saved AI permission. Try again to check the current setting."
              : "Couldn’t load the latest business context. Check your connection and try again.",
          );
      } finally {
        loading = false;
        if (!signal.aborted) retry(false);
      }
    }
    if (reload || error || checking) void load();
    const timer = syncing
      ? window.setInterval(() => {
          if (!document.hidden) void load();
        }, 5000)
      : undefined;
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener("focus", load);
      window.clearInterval(timer);
      controller.abort();
    };
  }, [
    path,
    pending,
    syncing,
    reload,
    error,
    checking,
    accessLost,
    sourceAction,
    clearError,
  ]);

  function submit(command: ContextCommand, done?: () => void) {
    if (pending || checking) return;
    if (
      command.action === "processing" &&
      data &&
      matchesPermission(data, command)
    ) {
      done?.();
      return;
    }
    setOperation(command.action);
    setSourceAction(
      command.action === "pause" ||
        command.action === "resume" ||
        command.action === "sync"
        ? command
        : undefined,
    );
    setNotice("");
    run(async (send) => {
      let next: BusinessContext;
      try {
        const response = await send(path, "POST", command, {
          CONTEXT_CHANGED:
            command.action === "connect"
              ? "The link, content or access changed. Preview your selection again before saving."
              : "This selection changed. Review the latest version before saving again.",
          CONTEXT_CONSENT_REQUIRED:
            "Review the latest AI permissions for this source.",
          CONTEXT_PREVIEW_EXPIRED:
            "This connection expired. Cancel and connect again.",
          CONTEXT_UNAVAILABLE:
            "This source is unavailable. Check its access and try again.",
        });
        next = await response.json();
      } catch (cause) {
        if (command.action !== "processing") throw cause;
        check(command);
        done?.();
        return;
      }
      if (
        command.action === "review" &&
        new URL(location.href).searchParams.get("compare") === command.id
      ) {
        const updated = next.facts.find((f) =>
          f.history.some((version) => version.id === command.id),
        );
        if (updated) navigate({ compare: updated.id }, "replace");
      }
      setData(next);
      setFailure("");
      if (command.action === "connect" && next.skipped) {
        const requested = command.items.length;
        setPartialImport(
          `Saved ${requested - next.skipped} of ${requested} ${providerNames[command.provider]} ${requested === 1 ? "location" : "locations"}. ${next.skipped} skipped. Check access and preview the missing links again.`,
        );
      } else {
        if (command.action === "connect") setPartialImport("");
        setNotice(notices[command.action]);
      }
      done?.();
    });
  }
  const errorSource =
    error &&
    tab === "sources" &&
    data?.canManage &&
    data.sources.some((s) => s.id === sourceAction?.id)
      ? sourceAction?.id
      : undefined;
  const actions = {
    path,
    errorSource,
    pending: pending || !!checking,
    error,
    clear: clearError,
    submit,
  };
  const proposed = data?.facts.filter(needsReview).length;
  return (
    <div className="@container grid min-w-0 grid-cols-1 gap-5 text-sm wrap-anywhere">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Business context</h1>
          <p className="mt-1 text-muted-foreground">
            {data && !data.canManage ? (
              <>
                The workspace owner manages the information used in articles for{" "}
                {project}.
              </>
            ) : (
              <>
                Connect sources and review what Neatseo can use in articles for{" "}
                {project}.
              </>
            )}
          </p>
        </div>
        {data?.canManage && (
          <Button
            variant="outline"
            disabled={actions.pending}
            onClick={() => submit({ action: "refresh" })}
          >
            <RefreshCw
              className={
                pending && operation === "refresh" ? "animate-spin" : ""
              }
            />
            Refresh website
          </Button>
        )}
      </header>
      <p
        className="pointer-events-none fixed bottom-5 left-1/2 z-50 max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg bg-popover px-4 py-2 text-center text-sm text-primary shadow-md ring-1 ring-border empty:hidden"
        role="status"
      >
        {checking && !failure ? "Checking saved AI permission…" : notice}
      </p>
      {data?.canManage && tab === "sources" && partialImport && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-chart-4/30 bg-chart-4/5 px-4 py-3"
        >
          <span>{partialImport}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPartialImport("")}
          >
            Dismiss
          </Button>
        </div>
      )}
      {(failure || (error && !errorSource)) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-chart-4/30 bg-chart-4/5 px-4 py-3"
        >
          <span>{failure || error}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              clearError();
              setFailure("");
              retry(true);
            }}
          >
            {failure ? "Try again" : "Reload context"}
          </Button>
        </div>
      )}
      {!data && !failure && <Loading />}
      {data && (
        <>
          <Tabs
            value={tab}
            onValueChange={(value) => {
              clearError();
              showTab(String(value));
            }}
            className="min-w-0 gap-5"
          >
            <div className="overflow-x-auto border-b">
              <TabsList
                aria-label="Business context"
                variant="line"
                className="w-full justify-between gap-0 px-0 pb-1 group-data-horizontal/tabs:h-14 @lg:w-fit @lg:gap-2 @lg:group-data-horizontal/tabs:h-10"
              >
                {sections.map(([key, title, Icon]) => (
                  <TabsTrigger
                    value={key}
                    key={key}
                    className="flex-none flex-col px-0 text-[11px] data-active:after:bg-primary @sm:px-1 @sm:text-xs @lg:flex-row @lg:px-2 @lg:text-sm"
                    aria-label={title}
                    aria-description={
                      key === "review" && proposed
                        ? proposed + " pending"
                        : undefined
                    }
                  >
                    <Icon className="size-4 @lg:hidden" />
                    {title}
                    {key === "review" && !!proposed && (
                      <span className="hidden rounded-md bg-chart-4/10 px-1.5 text-xs tabular-nums text-chart-4 @lg:inline">
                        {proposed} pending
                      </span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            {!data.canManage ? (
              <TabsContent
                key={tab}
                value={tab}
                className="grid justify-items-center gap-2 rounded-xl bg-muted/50 px-5 py-10 text-center"
              >
                <LockKeyhole
                  aria-hidden
                  className="mb-1 size-5 text-muted-foreground"
                />
                <h2>{privateSections[tab]}</h2>
                <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                  Only the owner can see private sources, review suggestions and
                  open the context history.
                </p>
              </TabsContent>
            ) : (
              <>
                <TabsContent value="overview">
                  <Overview data={data} base={base} />
                </TabsContent>
                <TabsContent value="sources">
                  <Sources
                    data={data}
                    project={project}
                    account={account}
                    actions={actions}
                  />
                </TabsContent>
                <TabsContent value="knowledge">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2>Saved information</h2>
                      <p className="mt-1 max-w-prose text-muted-foreground">
                        Search business facts and check where each came from,
                        who reviewed it and how it can be used.
                      </p>
                    </div>
                    <Statement actions={actions} />
                  </div>
                  <Knowledge data={data} path={path} accessLost={accessLost} />
                </TabsContent>
                <TabsContent value="review">
                  <Review data={data} base={base} actions={actions} />
                </TabsContent>
                <TabsContent value="activity">
                  <Activity data={data} />
                </TabsContent>
              </>
            )}
          </Tabs>
          {data.canManage && params.has("trace") && !params.has("fact") && (
            <Trace
              data={data}
              base={base}
              id={params.get("trace") ?? ""}
              actions={actions}
            />
          )}
          {data.canManage && params.has("fact") && (
            <EvidenceDrawer
              data={data}
              base={base}
              id={params.get("fact") ?? ""}
            />
          )}
        </>
      )}
    </div>
  );
}
