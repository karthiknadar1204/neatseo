"use client";

import {
  googleVerification,
  resourceId,
  sitemapHealth,
  type GoogleGrant,
  type GoogleVerification,
  type SitemapHealth,
  type VerificationDestination,
} from "@repo/contracts";
import { ArrowUpRight, FileCheck2, Network } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useEffectEvent,
  useState,
  useRef,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DialogDescription } from "@/components/ui/dialog";
import { Modal } from "../modal";
import { useMutation } from "../mutation";

const problems = {
  GOOGLE_FORBIDDEN:
    "Check Search Console permissions and reconnect with setup access.",
  GOOGLE_RECONNECT: "Reconnect this Google account and try again.",
  GOOGLE_LINKS_CHANGED:
    "The property or project changed. Refresh before continuing.",
  GOOGLE_QUOTA: "Google’s request limit was reached. Try again later.",
  GOOGLE_RETRY: "Google is temporarily unavailable. Try again later.",
  GOOGLE_INVALID:
    "Google could not verify this property. Check the live file and try again.",
  GITHUB_CHANGED:
    "The repository changed or the branch is protected. Review the repository before trying again.",
  GITHUB_ACCESS: "Check repository permissions in GitHub.",
  GITHUB_UNAVAILABLE:
    "GitHub is temporarily unavailable. Check the repository before trying again.",
};

export function SitemapStatus({
  endpoint,
  linkId,
}: {
  endpoint: string;
  linkId: string;
}) {
  const [reading, setReading] = useState<SitemapHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { pending, run, error } = useMutation();
  useEffect(() => {
    clearGoogleProgress(endpoint);
    const controller = new AbortController();
    fetch(endpoint + "sitemap", {
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = sitemapHealth.parse(await res.json());
        if (!controller.signal.aborted) setReading(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [endpoint, linkId]);
  if (!reading)
    return (
      <p
        id="sitemap"
        className="text-[13px] text-muted-foreground"
        role="status"
      >
        {failed
          ? "Sitemap status unavailable. Check Google access and reload."
          : "Checking sitemap…"}
      </p>
    );
  const readAt =
    reading.lastReadAt &&
    new Date(reading.lastReadAt).toLocaleDateString(undefined, {
      dateStyle: "medium",
    });
  return (
    <Card id="sitemap" className="gap-2 p-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Network className="size-4" />
          <strong>Sitemap</strong>
        </div>
        <span className="text-muted-foreground">
          {readAt
            ? "Google last read this site’s sitemap on " + readAt
            : "No download recorded by Google"}
        </span>
      </div>
      <a
        className="w-fit break-all text-muted-foreground hover:underline"
        href={reading.sitemap}
        target="_blank"
        rel="noreferrer"
      >
        {reading.sitemap} <ArrowUpRight className="inline size-3.5" />
      </a>
      {(reading.errors > 0 || reading.warnings > 0) && (
        <p>
          Google reported {reading.errors}{" "}
          {reading.errors === 1 ? "error" : "errors"} and {reading.warnings}{" "}
          {reading.warnings === 1 ? "warning" : "warnings"}.
        </p>
      )}
      {reading.pending && (
        <p role="status">
          Submitted to Google. Waiting for Google to process the sitemap.
        </p>
      )}
      {reading.stale && !reading.pending && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            {readAt
              ? "Google hasn’t read this sitemap in at least 14 days."
              : "Submit the sitemap to help Google discover your pages."}
          </p>
          {reading.canSubmit ? (
            <Button variant="outline" onClick={() => setConfirm(true)}>
              Submit sitemap
            </Button>
          ) : (
            <a
              className="text-primary hover:underline"
              href="https://search.google.com/search-console/sitemaps"
              target="_blank"
              rel="noreferrer"
            >
              Read-only access · Submit in Search Console{" "}
              <ArrowUpRight className="inline size-3.5" />
            </a>
          )}
        </div>
      )}
      {confirm && (
        <Modal
          title="Submit sitemap"
          pending={pending}
          confirmation
          close={() => setConfirm(false)}
        >
          <DialogDescription className="break-all">
            Ask Google Search Console to read {reading.sitemap} again?
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={pending}
            onClick={() =>
              run(async (send) => {
                const response = await send(
                  endpoint + "sitemap",
                  "POST",
                  { linkId, sitemap: reading.sitemap },
                  problems,
                );
                setReading(sitemapHealth.parse(await response.json()));
                setConfirm(false);
              })
            }
          >
            Submit to Google
          </Button>
        </Modal>
      )}
    </Card>
  );
}

const checkInterval = 10_000;
const checkDuration = 120_000;
const progressChanged = "neatseo:google-verification";
type Progress = {
  siteUrl: string;
  grantId: string;
  status: "waiting" | "manual";
  file: string;
  started: number;
};
const storageKey = (endpoint: string) => "neatseo:verification:" + endpoint;
const validFile = (file: unknown): file is string =>
  typeof file === "string" && /^google[A-Za-z0-9_-]{1,128}\.html$/.test(file);

export function readGoogleProgress(
  saved: string | null,
  siteUrl: string,
  now: number,
) {
  try {
    if (!saved) return null;
    const entry: Progress = JSON.parse(saved);
    if (
      entry.siteUrl !== siteUrl ||
      !resourceId.safeParse(entry.grantId).success ||
      (entry.status !== "waiting" && entry.status !== "manual") ||
      !validFile(entry.file) ||
      !Number.isSafeInteger(entry.started) ||
      entry.started > now ||
      now - entry.started > 86400000
    )
      return null;
    const { grantId, status, file, started } = entry;
    return { siteUrl, grantId, status, file, started };
  } catch {
    return null;
  }
}

function loadProgress(endpoint: string, siteUrl: string) {
  try {
    return readGoogleProgress(
      sessionStorage.getItem(storageKey(endpoint)),
      siteUrl,
      Date.now(),
    );
  } catch {
    return null;
  }
}

export function clearGoogleProgress(endpoint: string) {
  try {
    sessionStorage.removeItem(storageKey(endpoint));
    window.dispatchEvent(new Event(progressChanged));
  } catch {
    return;
  }
}

function remember(endpoint: string, entry: Progress) {
  try {
    sessionStorage.setItem(storageKey(endpoint), JSON.stringify(entry));
    window.dispatchEvent(new Event(progressChanged));
  } catch {
    return;
  }
}

function subscribe(callback: () => void) {
  window.addEventListener(progressChanged, callback);
  return () => window.removeEventListener(progressChanged, callback);
}
export function useGoogleProgress(endpoint: string, siteUrl: string) {
  return useSyncExternalStore(
    subscribe,
    () => loadProgress(endpoint, siteUrl)?.status ?? null,
    () => null,
  );
}
type PropertyProps = {
  endpoint: string;
  siteUrl: string;
  accounts: GoogleGrant[];
  setupEnabled: boolean;
};
type Check = {
  grantId: string;
  result: GoogleVerification;
  started: number;
  expired: boolean;
};
export function PropertySetup(props: PropertyProps) {
  const accounts = props.accounts.filter(
    (a) =>
      props.setupEnabled &&
      a.setupAccess &&
      !a.reconnect &&
      a.services.includes("search"),
  );
  const identity = JSON.stringify([
    props.endpoint,
    props.siteUrl,
    accounts.map((a) => [a.id, a.email]),
  ]);
  return <PropertyActions key={identity} {...props} accounts={accounts} />;
}

function PropertyActions({ endpoint, siteUrl, accounts: list }: PropertyProps) {
  const router = useRouter();
  const { pending, error, run, clearError } = useMutation();
  const [check, setCheck] = useState<Check | null>(null);
  const current = useRef(false);
  const url = siteUrl.replace(/\/+$/, "") + "/";
  const result = check?.result;
  const account = list.find((a) => a.id === check?.grantId);

  const restore = useEffectEvent(() => {
    const prior = loadProgress(endpoint, siteUrl);
    if (!prior || !list.some((a) => a.id === prior.grantId)) {
      clearGoogleProgress(endpoint);
      return;
    }
    const { grantId, started, file, status } = prior;
    setCheck({
      grantId,
      started,
      expired: Date.now() - started >= checkDuration,
      result: { status, file, url: url + file, destination: null },
    });
  });
  useEffect(() => {
    current.current = true;
    const id = setTimeout(() => restore(), 0);
    return () => {
      current.current = false;
      clearTimeout(id);
    };
  }, [endpoint, siteUrl]);
  function reset() {
    clearGoogleProgress(endpoint);
    setCheck(null);
    clearError();
  }
  function start(
    grantId: string,
    started: number,
    waitingFor?: string,
    confirmation?: VerificationDestination,
  ) {
    if (!list.some((a) => a.id === grantId) || pending) return;
    run(async (send) => {
      if (confirmation && check?.result.file) {
        remember(endpoint, {
          siteUrl,
          grantId,
          started,
          status: "waiting",
          file: check.result.file,
        });
      }
      try {
        const response = await send(
          endpoint + "property",
          "POST",
          { siteUrl, grantId, waitingFor, confirmation },
          problems,
        );
        if (!current.current) return;
        const next = googleVerification.parse(await response.json());
        if (!current.current) return;
        if (
          (!next.file && next.url !== url) ||
          (next.status === "waiting" && !next.file) ||
          (next.file &&
            (!validFile(next.file) || next.url !== url + next.file)) ||
          (next.status === "review" &&
            (!next.destination ||
              !next.file ||
              next.destination.file.split("/").at(-1) !== next.file)) ||
          (waitingFor && next.file && next.file !== waitingFor)
        ) {
          reset();
          throw new Error(
            "Google’s verification file changed. Check the property again to review the current file.",
          );
        }
        if (
          (next.status === "waiting" || next.status === "manual") &&
          next.file
        ) {
          remember(endpoint, {
            siteUrl,
            grantId,
            started,
            status: next.status,
            file: next.file,
          });
        } else clearGoogleProgress(endpoint);
        setCheck({
          grantId,
          result: next,
          started,
          expired: Date.now() - started >= checkDuration,
        });
        if (next.status === "ready") router.refresh();
      } catch (cause) {
        if (!current.current) return;
        if (
          confirmation ||
          (cause instanceof Error &&
            [
              problems.GOOGLE_LINKS_CHANGED,
              problems.GOOGLE_RECONNECT,
              problems.GOOGLE_FORBIDDEN,
              problems.GITHUB_CHANGED,
            ].includes(cause.message))
        )
          reset();
        throw cause;
      }
    });
  }
  const poll = useEffectEvent(() => {
    if (check?.result.status !== "waiting" || !check.result.file || pending)
      return;
    if (Date.now() - check.started >= checkDuration) {
      setCheck({ ...check, expired: true });
      return;
    }
    start(check.grantId, check.started, check.result.file);
  });
  useEffect(() => {
    if (
      pending ||
      error ||
      !check ||
      check.result.status !== "waiting" ||
      check.expired
    )
      return;
    const timer = setTimeout(
      () => poll(),
      Math.min(
        checkInterval,
        Math.max(0, checkDuration - (Date.now() - check.started)),
      ),
    );
    return () => clearTimeout(timer);
  }, [pending, error, check]);
  return (
    <Card className="gap-2 p-4 text-[13px]">
      <div className="flex items-center gap-2">
        <FileCheck2 className="size-4" />
        <strong>Missing a Search Console property?</strong>
      </div>
      <p className="break-words text-muted-foreground">
        In{" "}
        <a
          href="https://search.google.com/search-console/welcome"
          target="_blank"
          rel="noreferrer"
          className="text-primary hover:underline"
        >
          Search Console
        </a>
        , add <span className="break-all text-foreground">{url}</span> as a
        URL-prefix property, verify ownership, then choose the property here.
      </p>
      {!check &&
        list.map((account) => (
          <Button
            className="w-fit max-w-full"
            variant="outline"
            key={account.id}
            disabled={pending}
            onClick={() => start(account.id, Date.now())}
          >
            <span className="truncate">
              Check and verify with {account.email}
            </span>
          </Button>
        ))}
      {result?.status === "waiting" && (
        <p role="status" className="break-all">
          Waiting for the file at {result.url} and confirmation from Google.{" "}
          {check?.expired || error
            ? "Check again once deployment finishes."
            : "Checking automatically for up to two minutes."}
        </p>
      )}
      {result?.status === "manual" && result.file && (
        <p className="break-all">
          Deploy a text file at {result.url} containing{" "}
          <code>google-site-verification: {result.file}</code>. Check again
          after deployment.
        </p>
      )}
      {result?.status === "manual" && !result.file && (
        <p>
          Check your website verification and reconnect Google with setup
          access.
        </p>
      )}
      {check &&
        account &&
        (result?.status === "waiting" || result?.status === "manual") && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-all text-muted-foreground">
              {account.email}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(
                  account.id,
                  Date.now(),
                  result.status === "waiting"
                    ? (result.file ?? undefined)
                    : undefined,
                )
              }
            >
              Check again
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={reset}
            >
              Stop checking
            </Button>
          </div>
        )}
      {result?.status === "ready" && (
        <p role="status">Search Console linked.</p>
      )}
      {result?.status === "review" && result.destination && check ? (
        <Modal
          title="Add a verification file"
          confirmation
          pending={pending}
          close={reset}
        >
          <DialogDescription className="break-all">
            Commit {result.destination.file} to {result.destination.repository}{" "}
            on branch {result.destination.branch} at{" "}
            {result.destination.sha.slice(0, 10)}? This can deploy your website.
            Neatseo will check {result.url} and verify ownership in Google
            Search Console with {account?.email}.
          </DialogDescription>
          <code className="break-all">
            google-site-verification: {result.file}
          </code>
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={pending}
            onClick={() =>
              start(check.grantId, Date.now(), undefined, result.destination!)
            }
          >
            Commit file and verify
          </Button>
        </Modal>
      ) : (
        error && <p role="alert">{error}</p>
      )}
    </Card>
  );
}
