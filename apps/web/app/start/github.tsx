"use client";

import {
  setupGithubChoices,
  type SetupGithubChoices,
  type SetupRepositoryOption,
  type SetupState,
  type SetupSummary,
} from "@repo/contracts";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Ellipsis,
  GitBranch,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Modal } from "../dashboard/modal";
import { useMutation } from "../dashboard/mutation";
import { Inspection, InspectionResult, inspectionSummary } from "./inspection";
import { projectHref } from "../routes";
import { projectAPI, setupPath } from "./paths";
import Link from "next/link";

const errors: Record<string, string> = {
  GITHUB_UNAVAILABLE: "GitHub is unavailable. Please try again.",
  GITHUB_ACCESS:
    "GitHub access expired or changed. Reconnect to update your repositories.",
  GITHUB_CHANGED:
    "The repository changed. Refresh the list and select it again.",
  GITHUB_EMPTY: "This repository needs a commit before it can be connected.",
  SETUP_CHANGED:
    "The repository changed in another session. Refresh setup and try again.",
  GITHUB_IN_USE: "This repository is connected to a different site.",
};
export const githubStatus = {
  disabled:
    "The GitHub App is unavailable. Ask your administrator to configure it.",
  missing: "Choose a repository",
  queued:
    "Inspection queued. It will resume when the workflow service is available.",
  checking: "Inspecting the repository and preparing a preview…",
  mismatch:
    "This repository does not match the website. Choose another repository or update access in GitHub.",
  ready: "Connected with write access",
  read_only:
    "Read-only access. In GitHub, grant write access to Contents and Pull requests, then recheck.",
  revoked: "Repository access was revoked. Reconnect GitHub to continue.",
  changed:
    "The repository has changed since the last check. Recheck the repository to verify access and build the latest revision.",
  unknown:
    "Recheck GitHub access and confirm where the repository stores articles.",
};
const notices: Record<string, string> = {
  error: "GitHub authorization was cancelled or expired. Try connecting again.",
  expired:
    "The GitHub link expired or belongs to another session. Connect GitHub again.",
  empty: "No repositories were authorized. Check the installation permissions.",
  pending: "Your organization needs to approve access first.",
  installed: "GitHub App installed.",
  connected: "GitHub account connected.",
};

export function markSelection(
  site: SetupSummary,
  reason: "created" | "connect",
) {
  try {
    sessionStorage.setItem(projectAPI(site) + "/setup/github", reason);
  } catch {
    return;
  }
}

function autoSelect(path: string, result: string | undefined) {
  try {
    const intent = sessionStorage.getItem(path);
    sessionStorage.removeItem(path);
    return intent === "created"
      ? !result
      : intent === "connect" &&
          (result === "connected" || result === "installed");
  } catch {
    return false;
  }
}

export async function openGithub(
  site: SetupSummary,
  send: (
    path: string,
    method: "POST",
    body: object,
    errors: Record<string, string>,
  ) => Promise<Response>,
  install: boolean,
  handoff?: string,
  settings?: boolean,
) {
  const response = await send(
    projectAPI(site) + "/setup/github/begin",
    "POST",
    { install, handoff, settings },
    errors,
  ).catch((cause: unknown) => {
    if (
      !handoff ||
      !(cause instanceof Error) ||
      cause.message !== errors.GITHUB_ACCESS
    )
      throw cause;
    window.location.replace(setupPath(site, "github") + "&github=expired");
  });
  if (!response) return;
  const target = new URL((await response.json()).url);
  if (target.origin !== "https://github.com")
    throw new Error("Could not open GitHub.");
  if (!settings) markSelection(site, "connect");
  if (handoff) window.location.replace(target.href);
  else window.location.assign(target.href);
}

export function GithubProjects({
  sites,
  handoff,
}: {
  sites: (SetupSummary & { workspace?: string })[];
  handoff: string;
}) {
  const { pending, error, run } = useMutation();
  return (
    <section
      className="grid min-w-0 gap-2"
      aria-label="Connect an existing website"
    >
      {sites.map((site) => (
        <Button
          key={site.projectId}
          variant="outline"
          className="h-auto w-full min-w-0 justify-between px-4 py-3 text-left"
          disabled={pending}
          onClick={() => run((send) => openGithub(site, send, false, handoff))}
        >
          <span className="min-w-0 flex-1">
            <strong className="block truncate">{site.name}</strong>
            <span className="block truncate text-xs text-muted-foreground">
              {site.workspace} · {site.url}
            </span>
          </span>
          <ArrowUpRight />
        </Button>
      ))}
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function Instructions({ existing }: { existing: boolean }) {
  return (
    <div className="grid gap-3 text-sm">
      <h2 className="text-base font-medium">
        {existing
          ? "Share another repository"
          : "Give Neatseo access to your website"}
      </h2>
      <ol className="grid list-decimal gap-2 pl-5 leading-relaxed text-muted-foreground">
        <li>Choose the GitHub account or organization that owns the site.</li>
        <li>
          Select{" "}
          <strong className="font-medium text-foreground">
            Only select repositories
          </strong>{" "}
          and add the repository that deploys this website.
          {existing
            ? " Keep any other websites you already connected selected."
            : ""}
        </li>
        <li>
          Confirm access on GitHub. Neatseo checks the website files and builds
          a sandbox preview before publishing can start.
        </li>
      </ol>
    </div>
  );
}

export function Github({
  site,
  result,
  settings,
}: {
  site: SetupState;
  result?: string;
  settings?: boolean;
}) {
  const router = useRouter();
  const setup = projectAPI(site) + "/setup";
  const path = setup + "/github";
  const [reviewing, setReviewing] = useState(false);
  const { pending, error, run } = useMutation();
  const [choices, setChoices] = useState<SetupGithubChoices | null>(null);
  const [changing, setChanging] = useState(false);
  const [confirm, setConfirm] = useState<
    SetupRepositoryOption | "disconnect" | null
  >(null);
  const repository = site.repository;
  const [typed, setTyped] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const loaded = useRef(site.github === "checking");
  function refreshRepositories() {
    setChoices(null);
    setRefreshVersion((version) => version + 1);
    refresh();
  }
  const options =
    choices?.options.filter(
      (option) =>
        site.github === "changed" ||
        option.repositoryId !== repository?.repositoryId,
    ) ?? [];
  function connect(install: boolean) {
    run((send) => openGithub(site, send, install, undefined, settings));
  }
  function refresh() {
    if (result)
      router.replace(
        settings
          ? projectHref(setupPath(site), "/settings/github")
          : setupPath(site, "github"),
        { scroll: false },
      );
    router.refresh();
  }
  function recheck() {
    run(async (send) => {
      const response = await send(path + "/recheck", "POST", {}, errors);
      const state: SetupState = await response.json();
      if (state.github === "checking") setReviewing(true);
      else refreshRepositories();
    });
  }
  function update(option: SetupRepositoryOption | null) {
    run(async (send) => {
      try {
        await send(
          path,
          option ? "POST" : "DELETE",
          option ?? { confirm: typed, repositoryId: repository?.repositoryId },
          errors,
        );
      } catch (cause) {
        setChoices(null);
        router.refresh();
        throw cause;
      }
      setConfirm(null);
      setChanging(false);
      setChoices(null);
      refresh();
    });
  }
  const disabled = site.github === "disabled";
  const checking =
    reviewing || site.github === "checking" || site.github === "queued";
  const authorized = result === "connected" || result === "installed";
  const choose =
    !disabled &&
    !checking &&
    (!repository ||
      changing ||
      authorized ||
      ["mismatch", "revoked"].includes(site.github));
  const review = site.repositoryReview;
  const inspection =
    repository &&
    !checking &&
    !["disabled", "queued", "revoked", "changed"].includes(site.github)
      ? review?.inspection
      : null;
  const building = review?.inspection?.preview?.status === "pending";
  const finishReview = useEffectEvent(() => {
    setReviewing(false);
    refresh();
  });
  useEffect(() => {
    if (!checking) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function progress() {
      if (signal.aborted) return;
      const response = await fetch(setup, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      }).catch(() => null);
      const state: SetupState | null = response?.ok
        ? await response.json().catch(() => null)
        : null;
      if (signal.aborted) return;
      if (
        (state &&
          ((state.github !== "checking" && state.github !== "queued") ||
            state.github !== site.github ||
            (state.repositoryReview?.inspection?.preview?.status ===
              "pending") !==
              building)) ||
        (response && [401, 403, 404].includes(response.status))
      )
        return finishReview();
      timer = setTimeout(progress, 3000);
    }
    timer = setTimeout(progress, 3000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [checking, setup, site.github, building]);
  const populate = useEffectEvent((signal: AbortSignal) => {
    const fresh =
      loaded.current ||
      refreshVersion > 0 ||
      (!authorized && site.github === "revoked");
    const automatic =
      !fresh &&
      !settings &&
      site.verified &&
      !repository &&
      !site.reconnect &&
      site.github === "missing" &&
      autoSelect(path, result);
    loaded.current = true;
    setChoices(null);
    run(async (send) => {
      const query = fresh ? "?refresh=1" : automatic ? "?match=1" : "";
      const data = await fetch(path + query, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(automatic ? 45000 : 25000),
        ]),
      })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok)
            throw new Error(
              errors[data.code] ??
                "Could not retrieve repositories. Try reconnecting GitHub.",
            );
          return setupGithubChoices.parse(data);
        })
        .catch((cause: unknown) => {
          if (!signal.aborted) throw cause;
        });
      if (signal.aborted || !data) return;
      setChoices(data);
      const match =
        data.options.length === 1
          ? data.options[0]
          : data.options.find(
              (option) => option.repositoryId === data.matchedRepositoryId,
            );
      if (automatic && match) {
        await send(path + "?automatic=1", "POST", match, errors);
        refresh();
      }
    });
  });
  useEffect(() => {
    if (!choose) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => populate(controller.signal), 0);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [
    path,
    choose,
    result,
    site.verified,
    site.github,
    repository?.installationId,
    repository?.sha,
    repository?.repositoryId,
    repository?.fullName,
    refreshVersion,
  ]);

  const existing = choices?.login;
  const firstInstall = !existing && !repository && !site.reconnect;
  const notice =
    authorized && (repository || !choices || site.reconnect)
      ? null
      : authorized && !existing
        ? "expired"
        : result;
  return (
    <div className="grid min-w-0 gap-4">
      {notice && Object.hasOwn(notices, notice) && (
        <p role="status" className="text-muted-foreground">
          {notices[notice]}
        </p>
      )}
      {repository && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border p-4">
          <span className="grid min-w-0 gap-1 wrap-anywhere">
            <strong>{repository.fullName}</strong>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <GitBranch size={14} />
              {site.github === "changed" && "Last checked · "}
              {repository.branch} · {repository.sha.slice(0, 7)}
            </span>
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={pending}
              aria-label="Repository options"
              title="Repository options"
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {!disabled && !checking && !choose && (
                <DropdownMenuItem onClick={() => setChanging(true)}>
                  Change repository
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  setTyped("");
                  setConfirm("disconnect");
                }}
              >
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {site.reconnect && !repository && (
        <p className="text-sm">
          Previously connected to <strong>{site.reconnect}</strong>
        </p>
      )}
      {checking &&
        repository &&
        choices?.options.some(
          (o) => o.repositoryId === repository.repositoryId,
        ) && (
          <p className="text-sm text-muted-foreground">
            {choices.matchedRepositoryId === repository.repositoryId
              ? "Only this repository matched the files on your website."
              : "GitHub returned one available repository for this website."}
          </p>
        )}
      {checking && (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <LoaderCircle className="size-4 shrink-0 animate-spin" />
          {site.github === "queued"
            ? githubStatus.queued
            : building
              ? "Website matched. Building the sandbox preview…"
              : "Comparing website files, routes and components…"}
        </p>
      )}
      {!checking && inspection && (
        <InspectionResult site={site} inspection={inspection} />
      )}
      {!checking &&
        site.github !== "missing" &&
        (!inspection ||
          site.github === "read_only" ||
          (site.github === "unknown" && !inspectionSummary(site))) && (
          <p role="status" className="text-sm text-muted-foreground">
            {site.github === "unknown"
              ? (inspectionSummary(site) ?? githubStatus.unknown)
              : githubStatus[site.github]}
          </p>
        )}
      {site.github === "unknown" &&
        site.verified &&
        inspection?.preview?.status === "complete" && (
          <Link
            className="text-sm text-chart-1 hover:underline"
            prefetch={false}
            href={projectHref(setupPath(site), "/articles")}
          >
            Check the article folder in Live pages →
          </Link>
        )}
      {repository && !disabled && !checking && (
        <div className="flex flex-wrap gap-2">
          {inspection && (
            <Inspection
              site={site}
              inspection={inspection}
              pending={pending}
              recheck={recheck}
            />
          )}
          <Button
            disabled={pending}
            variant={site.github === "changed" ? "default" : "outline"}
            size="sm"
            onClick={recheck}
          >
            <RefreshCw /> Recheck repository
          </Button>
          {site.github === "read_only" && (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => connect(true)}
            >
              Manage installation
              <ArrowUpRight />
            </Button>
          )}
        </div>
      )}
      {!site.verified && !disabled && (
        <Link
          href={
            settings
              ? projectHref(setupPath(site), "/settings")
              : setupPath(site, "website")
          }
          className="text-sm text-chart-1 hover:underline"
        >
          Verify website ownership to run a sandbox build →
        </Link>
      )}
      {choose && (
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          {pending && (
            <span
              className="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <LoaderCircle size={16} className="animate-spin" />
              Checking GitHub…
            </span>
          )}
          {!pending &&
            !repository &&
            existing &&
            options.length === 0 &&
            result !== "empty" && (
              <p className="text-sm text-muted-foreground">
                No available repositories for {existing}. Check your write
                access and the repositories shared with the app.
              </p>
            )}
          {!pending && !options.length && !repository && (
            <Instructions existing={!!existing || !!site.reconnect} />
          )}
          {!pending && options.length > 0 && (
            <section
              className="grid min-w-0 gap-2"
              aria-label="Available repositories"
            >
              <h2 className="text-base font-medium">
                {repository
                  ? "Choose a replacement"
                  : options.length > 1
                    ? "Which repository deploys this website?"
                    : "Connect this repository"}
              </h2>
              <p className="text-sm text-muted-foreground">
                {existing && (
                  <>
                    Signed in as <strong>{existing}</strong>.{" "}
                  </>
                )}
                {options.length > 1 &&
                  "Choose the website source so Neatseo can check it against the live site."}
                {repository &&
                  " Changing repositories will stop publishing until you activate again."}
              </p>
              <ul className="grid min-w-0 max-h-72 gap-2 overflow-y-auto p-1">
                {options.map((option) => (
                  <li
                    key={option.installationId + "-" + option.repositoryId}
                    className="min-w-0"
                  >
                    <Button
                      variant="outline"
                      className="h-auto w-full justify-start gap-3 px-3 py-3 text-left whitespace-normal"
                      onClick={() =>
                        repository &&
                        option.repositoryId !== repository.repositoryId
                          ? setConfirm(option)
                          : update(option)
                      }
                    >
                      <BookOpen />
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {option.fullName}
                      </span>
                      <ChevronRight />
                    </Button>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Missing a repository? Update access on GitHub and keep any
                repositories used by other websites selected.
              </p>
            </section>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={
                firstInstall || (!options.length && existing)
                  ? "default"
                  : "outline"
              }
              onClick={() => connect(true)}
            >
              {firstInstall ? "Connect GitHub" : "Manage installation"}{" "}
              <ArrowUpRight />
            </Button>
            <Button
              variant={firstInstall || existing ? "outline" : "default"}
              onClick={() => connect(false)}
            >
              {firstInstall ? "Already installed?" : "Reconnect GitHub"}{" "}
              <ArrowUpRight />
            </Button>
            <Button
              variant="ghost"
              onClick={refreshRepositories}
              aria-label="Refresh repositories"
            >
              <RefreshCw />
            </Button>
            {repository && (changing || authorized) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setChanging(false);
                  if (result) refresh();
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </fieldset>
      )}
      {!confirm && error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {confirm && (
        <Modal
          title={
            confirm === "disconnect"
              ? "Disconnect GitHub?"
              : "Change repository?"
          }
          confirmation
          pending={pending}
          close={() => setConfirm(null)}
        >
          {confirm === "disconnect" ? (
            <p>
              Disconnect {repository?.fullName} from this website and stop
              publishing. Files, installation access and other projects will
              stay unchanged.
            </p>
          ) : (
            <p className="wrap-anywhere">
              Replace <strong>{repository?.fullName}</strong> with{" "}
              <strong>{confirm.fullName}</strong>? This will stop publishing
              until the new repository passes inspection and you activate again.
            </p>
          )}
          {confirm === "disconnect" && (
            <div className="grid gap-2">
              <Label
                htmlFor="disconnect-repository"
                className="block wrap-anywhere"
              >
                Type <strong>{repository?.fullName}</strong> to confirm.
              </Label>
              <Input
                id="disconnect-repository"
                autoComplete="off"
                spellCheck={false}
                disabled={pending}
                value={typed}
                onChange={(e) => setTyped(e.currentTarget.value)}
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          <Button
            variant="destructive"
            disabled={
              pending ||
              (confirm === "disconnect" &&
                typed.trim().toLowerCase() !==
                  repository?.fullName.toLowerCase())
            }
            onClick={() => update(confirm === "disconnect" ? null : confirm)}
          >
            {confirm === "disconnect"
              ? "Disconnect repository"
              : "Change repository"}
          </Button>
        </Modal>
      )}
    </div>
  );
}
