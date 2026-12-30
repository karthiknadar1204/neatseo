"use client";

import {
  mePath,
  type CurrentUser,
  type Project,
  type SetupState,
  type Workspace,
} from "@repo/contracts";
import { ChevronRight, GitBranch, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SignOut } from "../google-sign-in";
import { projectHref, websiteList } from "../routes";
import { Modal } from "./modal";
import { useMutation } from "./mutation";
import { distinguishNames, workspacePath } from "./paths";

export function IntegrationPage({
  base,
  name,
  children,
}: {
  base: string;
  name: "GitHub" | "Google";
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-5">
      <nav
        aria-label="Integration"
        className="flex items-center gap-1.5 text-sm text-muted-foreground"
      >
        <Link
          prefetch={false}
          className="hover:text-foreground"
          href={projectHref(base, "/settings/connections")}
        >
          Connections
        </Link>
        <ChevronRight className="size-3.5" />
        <Link
          prefetch={false}
          aria-current="page"
          className="text-foreground"
          href={projectHref(base, "/settings/" + name.toLowerCase())}
        >
          {name}
        </Link>
      </nav>
      {children}
    </div>
  );
}

function Removal({
  title,
  identity,
  path,
  redirect,
  owned,
  children,
}: {
  title: string;
  identity: string;
  path: string;
  redirect: string;
  owned?: string[];
  children: ReactNode;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const { run, error, pending, clearError } = useMutation();
  return (
    <Card className="grid min-w-0 gap-4 p-5 ring-destructive/25">
      <div className="grid gap-1.5">
        <h2 className="font-medium">{title}</h2>
        <div className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">
          {children}
        </div>
      </div>
      <Button
        className="justify-self-start"
        variant="destructive"
        onClick={() => {
          clearError();
          setConfirm("");
        }}
      >
        <Trash2 />
        {title}
      </Button>
      {confirm !== null && (
        <Modal
          confirmation
          pending={pending}
          title={title + "?"}
          close={() => setConfirm(null)}
        >
          <div className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">
            {children}
          </div>
          <Label htmlFor="confirm-removal" className="block wrap-anywhere">
            Type <strong>{identity}</strong> to confirm. This cannot be undone.
          </Label>
          <Input
            id="confirm-removal"
            value={confirm}
            autoComplete="off"
            spellCheck={false}
            disabled={pending}
            onChange={(e) => setConfirm(e.currentTarget.value)}
          />
          {error && (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || confirm !== identity}
              onClick={() =>
                run(async (send) => {
                  await send(
                    path,
                    "DELETE",
                    { confirm, owned },
                    {
                      CONFIRMATION_CHANGED:
                        "The details changed. Refresh the page and review them again.",
                    },
                  );
                  window.location.replace(redirect);
                })
              }
            >
              {pending ? "Deleting…" : title}
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}

export function AccountSettings({
  user,
  workspaces,
}: {
  user: CurrentUser;
  workspaces: Workspace[];
}) {
  const owned = workspaces.filter((item) => item.role === "owner");
  return (
    <div className="grid min-w-0 gap-6">
      <h1>Account</h1>
      <div className="flex min-w-0 flex-wrap items-center gap-4 rounded-xl bg-muted/60 p-5">
        <span
          aria-hidden
          className="grid size-11 place-items-center rounded-full bg-primary/10 text-lg font-semibold text-primary"
        >
          {(user.name || user.email).slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
          <h2 className="font-medium">{user.name}</h2>
          <p className="text-sm text-muted-foreground">{user.email}</p>
        </div>
        <SignOut />
      </div>
      <section className="grid gap-3">
        <h2 className="font-medium">Your workspaces</h2>
        <div className="divide-y border-y">
          {distinguishNames(workspaces).map((item) => (
            <Link
              key={item.id}
              prefetch={false}
              href={websiteList(item.id)}
              className="flex min-w-0 items-center gap-3 py-4 text-sm hover:text-primary"
            >
              <span className="flex-1 wrap-anywhere">{item.name}</span>
              <Badge variant="outline" className="capitalize">
                {item.role}
              </Badge>
              <ChevronRight className="size-4 text-muted-foreground" />
            </Link>
          ))}
        </div>
      </section>
      <Removal
        title="Delete account"
        identity={user.email}
        path={mePath}
        redirect="/"
        owned={owned.map((item) => item.id)}
      >
        This removes your Neatseo account, all websites in the workspaces you
        own ({owned.map((item) => item.name).join(", ")}) and your access to
        other workspaces. Transfer ownership of any shared workspace you want to
        keep. Your Google account and GitHub files stay intact.
      </Removal>
    </div>
  );
}

export function WebsiteRemoval({
  workspace,
  project,
  base,
  site,
}: {
  workspace: Workspace;
  project: Project;
  base: string;
  site: SetupState | null;
}) {
  const identity = project.hostname || project.name;
  return (
    <div className="grid min-w-0 gap-5">
      <header className="grid min-w-0 gap-1">
        <h1>Danger zone</h1>
        <p className="text-sm text-muted-foreground wrap-anywhere">
          Changes here affect everyone working on {identity}.
        </p>
      </header>
      {site?.repository && (
        <Card className="grid min-w-0 gap-3 p-5">
          <h2 className="font-medium">Disconnect GitHub</h2>
          <p className="text-sm text-muted-foreground wrap-anywhere">
            Stop publishing to {site.repository.fullName} while keeping the
            website and its history in Neatseo.
          </p>
          <Link
            prefetch={false}
            className={buttonVariants({
              variant: "outline",
              className: "justify-self-start",
            })}
            href={projectHref(base, "/settings/github")}
          >
            <GitBranch />
            Manage repository
          </Link>
        </Card>
      )}
      <Removal
        title="Delete website"
        identity={identity}
        path={workspacePath(workspace.id) + "/projects/" + project.id}
        redirect={websiteList(workspace.id)}
      >
        Permanently remove {identity}, including drafts, rankings, analytics and
        saved website keys. Published pages and GitHub files stay in place.
        Workspace activity history is retained.
      </Removal>
    </div>
  );
}
