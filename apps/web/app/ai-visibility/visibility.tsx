"use client";
import {
  can,
  projectHref,
  type VisibilityData,
  type VisibilityQuery,
  type VisibilitySample,
  type Workspace,
} from "@repo/contracts";
import { RefreshCw, Telescope } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { SectionNav } from "../dashboard/section-nav";
import { useRefresh } from "../dashboard/refresh";
import { Planner } from "./planner";
import { Choice } from "./planner-fields";
import { SearchEvidence } from "./search-evidence";
import { Evidence } from "./evidence";
import { Summary, ChannelList, Results, Decisions } from "./results";

const tabs = ["Overview", "Questions", "Competitors", "Citations"];
type Props = {
  base: string;
  path: string;
  role: Workspace["role"];
  scheduled: boolean;
  data: VisibilityData;
  query: VisibilityQuery;
  tab?: string;
};
export function Visibility({
  base,
  path,
  role,
  scheduled,
  data,
  query,
  tab,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [check, setCheck] = useState<string>();
  const selected = data.selected;
  const current = tabs.find((t) => t.toLowerCase() === tab) ?? "Overview";
  const active = data.channels.reduce((n, r) => n + r.pending, 0);
  useRefresh(active > 0, 6000);
  const reload = () => start(() => router.refresh());
  const { days = "30" } = query;
  const url = (params: VisibilityQuery, section: string) => {
    const filters = new URLSearchParams({ days, tab: section.toLowerCase() });
    for (const [key, value] of Object.entries(params))
      if (value) filters.set(key, value);
    return projectHref(base, "/ai-visibility", filters);
  };
  const go = (q: VisibilityQuery) =>
    start(() => router.replace(url(q, current), { scroll: false }));
  const select = (
    dimension: "target" | "market" | "kind" | "track",
    value: string,
  ) => {
    const options = data.options.filter((o) => o[dimension] === value);
    const same =
      options.find((o) =>
        Object.entries(selected ?? {}).every(
          ([k, v]) => k === dimension || o[k as keyof typeof o] === v,
        ),
      ) ??
      options.find(
        (o) => o.market === selected?.market && o.target === selected?.target,
      ) ??
      options.find((o) => o.target === selected?.target) ??
      options[0];
    if (same)
      go({
        target: same.target,
        market: same.market,
        kind: same.kind,
        track: same.track,
      });
  };
  const inspect = (s: VisibilitySample) => setCheck(s.checkId);
  const sample = data.samples.find((s) => s.checkId === check);
  const channels = Array.from(
    new Map(
      data.options.map((o) => [
        o.target,
        {
          value: o.target,
          label:
            o.assistant +
            " · " +
            (o.channel === "app"
              ? "App"
              : o.channel === "router"
                ? "Router"
                : "API"),
        },
      ]),
    ).values(),
  );
  const markets = Array.from(
    new Set(data.options.map((o) => o.market)),
    (value) => ({ value, label: value }),
  );
  const kinds = Array.from(
    new Set(data.options.map((o) => o.kind)),
    (value) => ({
      value,
      label: value.charAt(0).toUpperCase() + value.slice(1),
    }),
  );
  const tracks = Array.from(
    new Set(data.options.map((o) => o.track)),
    (value) => ({
      value,
      label: value === "monitoring" ? "Fixed baseline" : "Exploratory",
    }),
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            AI visibility
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            See which answers mention your brand and link to your pages.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Refresh visibility"
            disabled={pending}
            onClick={reload}
          >
            <RefreshCw className={pending ? "animate-spin" : ""} />
          </Button>
          <Planner
            path={path}
            base={base}
            role={role}
            scheduled={scheduled}
            onSaved={reload}
          />
        </div>
      </header>
      <SectionNav
        label="AI visibility views"
        links={tabs.map((label) => ({
          label,
          active: label === current,
          href: url(selected ?? query, label),
        }))}
      />
      <div className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-32">
            <Choice
              label="Period"
              value={days}
              options={["7", "30", "90"].map((value) => ({
                value,
                label: "Last " + value + " days",
              }))}
              change={(d) =>
                go({ ...selected, days: d as VisibilityQuery["days"] })
              }
            />
          </div>
          {selected && (
            <>
              <div className="min-w-0 max-w-full sm:min-w-52">
                <Choice
                  label="Channel"
                  options={channels}
                  value={selected.target}
                  change={(v) => select("target", v)}
                />
              </div>
              <Choice
                label="Market"
                options={markets}
                value={selected.market}
                change={(v) => select("market", v)}
              />
              <Choice
                label="Question type"
                options={kinds}
                value={selected.kind}
                change={(v) => select("kind", v)}
              />
              <Choice
                label="Set"
                options={tracks}
                value={selected.track}
                change={(v) => select("track", v)}
              />
            </>
          )}
          {!selected && data.options.length > 0 && (
            <Button variant="outline" onClick={() => go({})}>
              Clear filters
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {data.from} – {data.to} · {data.timeZone}
          {active > 0 && (
            <span role="status" className="ml-2 text-foreground">
              {active} in progress · Refreshing automatically
            </span>
          )}
        </p>
      </div>
      {!data.samples.length ? (
        <div className="grid justify-items-center gap-3 rounded-xl border border-dashed px-5 py-10 text-center">
          <Telescope className="size-6 text-muted-foreground" />
          <h2 className="font-medium">No samples in this view</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            {data.options.length
              ? "Choose another period or channel to see earlier checks."
              : can(role, "spend")
                ? "Select Plan a check to review suggested buyer questions and choose where to ask them. You’ll see the cost before you run it."
                : "Your workspace owner can start a check. Results appear here once a question runs."}
          </p>
        </div>
      ) : (
        <>
          {current === "Overview" && <Summary data={data} />}
          {current === "Overview" && (
            <Decisions
              data={data}
              path={path}
              base={base}
              query={{ ...selected, days }}
              owner={can(role, "spend")}
              inspect={inspect}
              reload={reload}
            />
          )}
          <Results
            key={current + JSON.stringify(selected)}
            data={data}
            section={current}
            inspect={inspect}
          />
        </>
      )}
      {current === "Overview" && (
        <>
          <ChannelList
            data={data}
            choose={(target) => select("target", target)}
          />
          <SearchEvidence
            base={base}
            path={path}
            from={data.from}
            to={data.to}
            market={selected?.market}
          />
        </>
      )}
      {sample && (
        <Evidence
          key={sample.checkId}
          base={base}
          path={path}
          sample={sample}
          role={role}
          close={() => setCheck(undefined)}
          reload={reload}
        />
      )}
    </div>
  );
}
