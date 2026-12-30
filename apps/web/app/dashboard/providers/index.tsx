"use client";

import {
  can,
  providerConnection,
  type SetupState,
  type GoogleStatus,
  type Project,
  type ProviderState,
  type Workspace,
  type WorkflowHistory,
} from "@repo/contracts";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "../modal";
import { portfolio, workspacePath } from "../paths";
import { Integrations } from "./integrations";
import { SetupConnections } from "./onboarding";
import { suppliers, usd } from "./format";
import { ModelPreferences } from "./model-settings";
import { ConnectionForm, Connections, type KeyAction } from "./connections";
import { WorkflowActivity } from "./workflows";
import styles from "../library/library.module.css";

export type Actions = {
  open: (panel: KeyAction) => void;
  save: (
    resource: string,
    method: "POST" | "PATCH",
    body: object,
    notice: string,
  ) => void;
};

const errors: Record<string, string> = {
  CONNECTION_UNAVAILABLE:
    "Select a verified key with access to the requested models.",
  STALE_CONNECTION: "This key changed. Refresh to see its current version.",
  VALIDATION_FAILED:
    "Verification failed. Your saved key is unchanged. Check the key and model permissions.",
  VAULT_UNAVAILABLE: "Encrypted key storage is unavailable.",
  REQUEST_CONFLICT:
    "This request changed. Check your recent runs before trying again.",
  PROVIDER_UNAVAILABLE: "Verify a project key for this provider.",
  INVALID_INPUT: "Check your selections and try again.",
  INVALID_MARKET: "Choose an available market for this target.",
};

export function Providers({
  workspace,
  project,
  state,
  history,
  setup = false,
  readiness,
  site,
  google,
}: {
  workspace: Workspace;
  project: Project;
  state: ProviderState;
  history: WorkflowHistory | null;
  setup?: boolean;
  readiness?: SetupState["providers"];
  site?: SetupState | null;
  google?: GoogleStatus | null;
}) {
  const router = useRouter();
  const path = workspacePath(workspace.id) + "/projects/" + project.id;
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const spend = can(workspace.role, "spend");
  const manage = can(workspace.role, "connections.manage");
  const params = useSearchParams();
  const requested = setup ? "connections" : params.get("section");
  const tabs = manage ? ["Connections", "Advanced"] : [];
  const section =
    requested === "models" && manage
      ? "Advanced"
      : (tabs.find((tab) => tab.toLowerCase() === requested) ?? tabs[0]);
  function selectTab(tab: string) {
    if (tab === section) return;
    open(null);
    const url = new URL(window.location.href);
    url.hash = "";
    if (tab === "Connections") url.searchParams.delete("section");
    else
      url.searchParams.set(
        "section",
        tab === "Advanced" ? "models" : tab.toLowerCase(),
      );
    window.history.pushState(null, "", url);
  }
  const [panel, setPanel] = useState<KeyAction | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function open(next: KeyAction | null) {
    setPanel(next);
    setError("");
    setNotice("");
  }

  const preset = panel?.type === "Add connection" ? panel.supplier : undefined;
  function request(
    resource: string,
    method: "POST" | "PATCH",
    body: object,
    notice: string,
  ) {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const response = await fetch(path + resource, {
          method,
          headers: body && { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(30000),
        });
        if (response.status === 401) return window.location.reload();
        if (response.status === 403 || response.status === 404)
          return setError(
            "Access or project details changed. Reload to continue.",
          );
        const data = await response.json();
        if (!response.ok) {
          setError(errors[data.code] ?? "Unable to complete the request.");
          router.refresh();
          return;
        }
        if (resource === "/connections" && preset) {
          const saved = providerConnection.parse(data);
          if (saved.projectId !== project.id || saved.supplier !== preset)
            throw new Error();
          setPanel(null);
          setNotice("Verifying " + suppliers[preset] + "…");
          const proof = await fetch(
            path + "/connections/" + saved.id + "/verify",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ version: saved.version }),
              redirect: "error",
              cache: "no-store",
              signal: AbortSignal.timeout(45000),
            },
          );
          if (proof.status === 401) return window.location.reload();
          if (!proof.ok) {
            setNotice("");
            setError(
              "Your key was saved but couldn’t be verified. Check your credentials and retry or replace the key.",
            );
          } else setNotice(suppliers[preset] + " verified.");
          router.refresh();
          return;
        }
        open(null);
        setNotice(notice);
        router.refresh();
      } catch {
        if (preset) {
          setPanel(null);
          setNotice("");
          router.refresh();
        }
        setError(
          "Could not confirm the request. Refresh to check the current state.",
        );
      }
    });
  }

  return (
    <>
      {!setup && (
        <div className="grid min-w-0 gap-1.5 text-sm [&>p]:text-muted-foreground">
          <h1>Connections</h1>
          {!manage ? (
            <p>Only owners and administrators can manage connections.</p>
          ) : (
            <p>
              Manage the accounts{" "}
              {project.company || project.hostname || project.name} uses for
              research, publishing and analytics.
            </p>
          )}
        </div>
      )}
      <fieldset className={styles.stack} disabled={pending} aria-busy={pending}>
        {!setup && tabs.length > 0 && (
          <div
            className={styles.tabs}
            role="group"
            aria-label="Provider settings"
          >
            {tabs.map((tab) => (
              <Button
                variant="ghost"
                className="rounded-none"
                key={tab}
                aria-pressed={tab === section}
                onClick={() => selectTab(tab)}
              >
                {tab}
              </Button>
            ))}
          </div>
        )}
        {!panel && error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {section === "Connections" && setup && readiness && (
          <SetupConnections
            path={path}
            state={state}
            readiness={readiness}
            open={open}
          />
        )}
        {section === "Connections" && !setup && (
          <Integrations
            site={site}
            google={google}
            path={path}
            base={back}
            state={state}
            open={open}
            spend={spend}
          />
        )}
        {section === "Advanced" && !setup && (
          <>
            {spend && <ModelPreferences path={path} state={state} />}
            <Connections state={state} open={open} />
            {history && (
              <WorkflowActivity path={path} state={state} history={history} />
            )}
            {spend && (
              <p className="text-sm text-muted-foreground">
                Usage for {state.usage.period} · {state.usage.spentUnits}{" "}
                requests · {usd(state.usage.spentMicros)} estimated cost
              </p>
            )}
          </>
        )}
      </fieldset>
      {panel && (
        <Modal
          confirmation={
            panel.type === "Revoke key" || panel.type === "Verify key"
          }
          title={preset ? "Connect " + suppliers[preset] : panel.type}
          close={() => open(null)}
          pending={pending}
        >
          <fieldset
            className={styles.dialog}
            disabled={pending}
            aria-busy={pending}
          >
            {pending && preset && (
              <p role="status">Saving and verifying {suppliers[preset]}…</p>
            )}
            <ConnectionForm
              action={panel}
              targets={state.targets}
              save={request}
            />
            {error && <p role="alert">{error}</p>}
          </fieldset>
        </Modal>
      )}
    </>
  );
}
