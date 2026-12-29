"use client";

import {
  keywordCountry,
  type DiscoveryCommand,
  type DiscoveryDashboard,
} from "@repo/contracts";
import { History as HistoryIcon, RefreshCw } from "lucide-react";
import Link from "next/link";
import { projectHref } from "../../../routes";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "@/app/dashboard/placeholders";
import { Confirm } from "../../content/controls";
import { useMutation } from "../../mutation";
import { marketName } from "../keywords/market";
import { Activity, History, type Confirmation, type Panel } from "./shared";
import { Trends } from "./trends";

type Props = { path: string; base: string };

export default function Discovery({ path, base }: Props) {
  const [data, setData] = useState<DiscoveryDashboard>();
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const [version, update] = useState(0);
  const { run, pending, error, clearError } = useMutation();
  const [confirmation, confirm] = useState<Confirmation>();
  const selected = useSearchParams().get("trend");
  function select(id: string | null) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("trend", id);
    else url.searchParams.delete("trend");
    window.history.replaceState(null, "", url);
    clearError();
  }
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setData(undefined);
          setFailed(true);
          return;
        }
        if (!response.ok) throw new Error();
        const result: DiscoveryDashboard = await response.json();
        if (signal.aborted) return;
        setData(result);
        setFailed(false);
        setNow(Date.now());
        timer = setTimeout(load, result.active ? 4000 : 60000);
      } catch {
        if (signal.aborted) return;
        setFailed(true);
        timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, version, pending]);

  function submit(command: DiscoveryCommand) {
    run(async (send) => {
      const response = await send(path, "POST", command, {
        DISCOVERY_CHANGED:
          "This record changed. Refresh and check the latest version.",
        DISCOVERY_DUPLICATE: "This idea is already in the queue.",
        DISCOVERY_NOT_READY:
          "Finish the project setup before starting this search.",
        DISCOVERY_BUSY: "A search is already in progress.",
        DISCOVERY_COOLDOWN:
          "This search ran recently. Wait for the next available time.",
        WORKFLOW_UNAVAILABLE:
          "Background jobs are unavailable. Try again later.",
      });
      const next: DiscoveryDashboard = await response.json();
      setData(next);
      setNow(Date.now());
      setFailed(false);
      confirm(undefined);
      if (command.action === "dismiss") select(null);
    });
  }

  const retry = (
    <Button variant="link" onClick={() => update((v) => v + 1)}>
      <RefreshCw />
      Retry
    </Button>
  );
  if (!data)
    return failed ? (
      <p role="alert">Unable to load trends. {retry}</p>
    ) : (
      <Placeholder shape="rows" label="Loading trends" />
    );
  const country = keywordCountry.safeParse(data.country);
  const market = country.success
    ? marketName({ country: country.data, language: data.language })
    : [data.country, data.language].join(" · ");
  const writable = data.canManage && !!data.site && !failed;
  const panel: Panel = {
    base,
    data,
    now,
    selected,
    pending,
    open: select,
    close: () => select(null),
    confirm,
    writable,
    searchReady:
      writable && data.canSearch && !data.blockers.length && !data.active,
  };
  const jobs = data.active ? [data.active, ...data.history] : data.history;
  const latest = jobs[0];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {market} · On demand
          {!data.canManage && " · View only"}
        </span>
        {jobs.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => select("activity")}
          >
            <HistoryIcon />
            Activity and costs
          </Button>
        )}
      </div>
      {failed && (
        <p role="alert">
          Couldn’t refresh trends. Showing the last saved results. {retry}
        </p>
      )}
      {data.canManage &&
        (!data.site || !data.canSearch || data.blockers.length > 0) && (
          <div className="grid gap-1 border-l-2 pl-4 text-sm">
            {data.blockers.map((blocker) => (
              <p key={blocker}>{blocker}</p>
            ))}
            {!data.site ? (
              <Link
                href={projectHref(base, "/settings")}
                className="text-primary hover:underline"
              >
                Verify website
              </Link>
            ) : (
              !data.canSearch && (
                <Link
                  href={projectHref(base, "/settings/connections")}
                  className="text-primary hover:underline"
                >
                  Connect a model with web search
                </Link>
              )
            )}
          </div>
        )}
      {latest && (
        <Card className="p-4">
          <Activity job={latest} />
        </Card>
      )}
      <Trends {...panel} />
      {selected === "activity" && <History jobs={jobs} close={panel.close} />}
      {confirmation && (
        <Confirm
          {...confirmation}
          submit={submit}
          error={error}
          pending={pending}
          close={() => {
            confirm(undefined);
            clearError();
          }}
        />
      )}
    </>
  );
}
