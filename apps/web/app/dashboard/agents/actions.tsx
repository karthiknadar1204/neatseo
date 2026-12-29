"use client";

import { Check, Copy, LoaderCircle, Terminal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { projectHref } from "../../routes";
import { portfolio } from "../paths";
import { Card, CardContent } from "@/components/ui/card";
import { DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { Badge } from "@/components/ui/badge";
import { time } from "../providers/format";

function subscribe() {
  return () => {};
}

function Command({
  command,
  address = false,
}: {
  command: string;
  address?: boolean;
}) {
  const [status, setStatus] = useState<"ready" | "copied" | "failed">("ready");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("copied");
      setTimeout(() => setStatus("ready"), 2000);
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="grid gap-1">
      <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-background py-2 pr-2 pl-3">
        <Terminal
          size={15}
          className="shrink-0 text-muted-foreground"
          aria-hidden
        />
        <code className="min-w-0 flex-1 text-[13px] wrap-anywhere whitespace-pre-wrap select-all">
          {command}
        </code>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={copy}
          aria-label={
            status === "copied"
              ? "Copied"
              : address
                ? "Copy URL"
                : "Copy command"
          }
        >
          {status === "copied" ? <Check className="text-chart-3" /> : <Copy />}
        </Button>
      </div>
      <span
        role="status"
        className={status === "failed" ? "text-xs text-destructive" : "sr-only"}
      >
        {status === "failed"
          ? "Select the text and copy it manually."
          : status === "copied"
            ? "Copied."
            : ""}
      </span>
    </div>
  );
}

const clients = ["Claude Code", "Codex", "Other client"] as const;

export function Setup({
  projectId,
  website,
}: {
  projectId: string;
  website: string;
}) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);
  const [client, select] = useState<(typeof clients)[number]>("Claude Code");
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
  const server = "neatseo-" + projectId.slice(0, 8);
  const mcp = origin + "/api/mcp";
  const setup = {
    "Claude Code": {
      command:
        "claude mcp add --transport http --scope local " + server + " " + mcp,
      instructions: (
        <>
          Run this from your website repository, then sign in with{" "}
          <code>claude mcp login {server}</code>.
        </>
      ),
    },
    Codex: {
      command: "codex mcp add " + server + " --url " + mcp,
      instructions: (
        <>
          Run this in your terminal. If the browser does not open, sign in with{" "}
          <code>codex mcp login {server}</code>.
        </>
      ),
    },
    "Other client": {
      command: mcp,
      instructions: (
        <>
          Add this server URL in an MCP client that supports Streamable HTTP and
          OAuth with a local callback.
        </>
      ),
    },
  }[client];
  return (
    <Card>
      <CardContent className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere">
        <Tabs defaultValue="cli" className="min-w-0 gap-4">
          <TabsList aria-label="Connection method" className="max-w-full">
            <TabsTrigger value="cli">Neatseo CLI</TabsTrigger>
            <TabsTrigger value="rest">REST API</TabsTrigger>
            <TabsTrigger value="mcp">MCP</TabsTrigger>
          </TabsList>
          <TabsContent value="cli" className="grid min-w-0 gap-3">
            <p>Sign in from the Neatseo repository.</p>
            {origin ? (
              <Command command={"bun run neatseo login --url " + origin} />
            ) : (
              <Skeleton className="h-11" />
            )}
            <p className="text-[13px] text-muted-foreground">
              Run <code>bun run neatseo get_overview</code> to check progress
              and <code>bun run neatseo tools</code> to list available commands.
              Add <code>--scopes writer</code> at login to delegate articles or{" "}
              <code>--scopes editorial</code> to review drafts.
            </p>
          </TabsContent>
          <TabsContent value="rest" className="grid min-w-0 gap-3">
            <p>
              List the operations available to your project with a GET request.
            </p>
            {origin ? (
              <Command command={origin + "/api/v1/agent"} address />
            ) : (
              <Skeleton className="h-11" />
            )}
            <p className="text-[13px] text-muted-foreground">
              Request the <code>read</code> scope for{" "}
              <code>{origin}/api/v1</code> using OAuth with PKCE. Send the
              bearer token in the Authorization header. Use{" "}
              <code>GET /api/v1/agent/get_overview</code> to check progress.
            </p>
          </TabsContent>
          <TabsContent value="mcp" className="grid min-w-0 gap-3">
            <div
              role="group"
              aria-label="Choose an MCP client"
              className="flex flex-wrap items-center gap-1"
            >
              {clients.map((name) => (
                <Button
                  key={name}
                  aria-pressed={name === client}
                  onClick={() => select(name)}
                  size="sm"
                  variant={client === name ? "secondary" : "ghost"}
                  className={client === name ? "" : "text-muted-foreground"}
                >
                  {name}
                </Button>
              ))}
            </div>
            <p>{setup.instructions}</p>
            {origin ? (
              <Command
                key={client}
                command={setup.command}
                address={client === "Other client"}
              />
            ) : (
              <Skeleton className="h-11" />
            )}
            <p className="text-[13px] text-muted-foreground">
              Ask your agent to run <code>get_overview</code> and explain the
              next step for {website}.
            </p>
          </TabsContent>
        </Tabs>
        <p className="border-t pt-3 text-[13px] text-muted-foreground">
          Choose {website} in the browser. Access starts as read-only. Optional
          permissions can use provider credits, change automation or publish to
          GitHub.
        </p>
      </CardContent>
    </Card>
  );
}

export function Revoke({
  id,
  workspaceId,
  projectId,
  name,
}: {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
}) {
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const [open, setOpen] = useState(false);
  function revoke() {
    run(async (send) => {
      await send("/api/v1/agents/revoke", "POST", {
        workspaceId,
        projectId,
        id,
      });
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Revoke
      </Button>
      {open && (
        <Modal
          confirmation
          title="Revoke access?"
          pending={pending}
          close={() => setOpen(false)}
        >
          <DialogDescription className="wrap-anywhere">
            <bdi className="text-foreground">{name}</bdi> will lose access to
            this project immediately. Reconnect to grant access again.
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button variant="destructive" disabled={pending} onClick={revoke}>
              {pending && <LoaderCircle className="motion-safe:animate-spin" />}
              Revoke access
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

export type HistoryPage = {
  activity: {
    id: string;
    clientName: string;
    transport: string;
    operation: string;
    status: number;
    createdAt: string;
  }[];
  next: string | null;
};

export function History({
  scope,
  initial,
}: {
  scope: { projectId: string; workspaceId: string };
  initial: HistoryPage;
}) {
  const [{ activity, next }, setHistory] = useState(initial);
  const [receipt, setReceipt] = useState<string | null>(null);
  const { run, pending, error } = useMutation();
  if (!activity.length) return null;
  function older(before: string) {
    run(async () => {
      const response = await fetch(
        "/api/v1/agents/history?" + new URLSearchParams({ ...scope, before }),
        { redirect: "error", cache: "no-store" },
      );
      if (!response.ok)
        throw new Error(
          "Could not load older operations. Refresh and try again.",
        );
      const page: HistoryPage = await response.json();
      setHistory({
        activity: [...activity, ...page.activity],
        next: page.next,
      });
    });
  }
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Operation history</h2>
        <Link
          className="text-[13px] font-medium hover:underline"
          prefetch={false}
          href={projectHref(
            portfolio(scope.workspaceId) + "&project=" + scope.projectId,
            "/dashboard",
            { section: "activity" },
          )}
        >
          View website activity ↗
        </Link>
      </div>
      <p className="text-[13px] text-muted-foreground">
        HTTP status describes the request. Check website activity for writing,
        review and publishing outcomes.
      </p>
      <Card className="gap-0 divide-y py-0">
        {activity.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-[13px]"
          >
            <Badge variant="outline">{item.transport}</Badge>
            <code className="min-w-0 text-xs wrap-anywhere">
              {item.operation}
            </code>
            <bdi className="min-w-0 text-muted-foreground wrap-anywhere">
              {item.clientName}
            </bdi>
            <div className="ml-auto flex flex-wrap items-center gap-3">
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground"
                aria-controls={
                  receipt === item.id ? "receipt-" + item.id : undefined
                }
                aria-expanded={receipt === item.id}
                onClick={() => setReceipt(receipt === item.id ? null : item.id)}
              >
                Receipt
              </Button>
              <time
                dateTime={item.createdAt}
                className="text-xs text-muted-foreground"
              >
                {time(item.createdAt)}
              </time>
              <Badge variant={item.status >= 400 ? "destructive" : "outline"}>
                HTTP {item.status}
              </Badge>
            </div>
            {receipt === item.id && (
              <code
                id={"receipt-" + item.id}
                className="basis-full text-xs text-muted-foreground select-all wrap-anywhere"
              >
                {item.id}
              </code>
            )}
          </div>
        ))}
      </Card>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {next && (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-center"
          disabled={pending}
          onClick={() => older(next)}
        >
          {pending ? "Loading…" : "Load older operations"}
        </Button>
      )}
    </section>
  );
}
