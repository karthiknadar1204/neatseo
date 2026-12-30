"use client";
import {
  can,
  projectHref,
  type VisibilityData,
  type VisibilityQuery,
  type VisibilitySample,
  type Workspace,
} from "@repo/contracts";
import { RefreshCw, Telescope, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { dateLabel } from "../dashboard/search/search-format";
import { SectionNav } from "../dashboard/section-nav";
import { useRefresh } from "../dashboard/refresh";
import { Citations } from "./citations";
import { trackLabels } from "./planner-fields";
import { channelProvider } from "./channel";
import { Planner } from "./planner";
import { Choice } from "./planner-fields";
import { SearchEvidence } from "./search-evidence";
import { Evidence } from "./evidence";
import { Summary, ChannelList, Results } from "./results";
import { CitationGaps } from "./citation-gaps";

function channelOption(option: VisibilityData["options"][number]) {
  return {
    value: option.target,
    label: option.assistant,
    detail:
      option.supplier === "dataforseo"
        ? channelProvider(option)
        : channelProvider(option) + " · History",
  };
}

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
  const [showFilters, toggleFilters] = useState(false);
  const citations = current === "Citations";
  const groups = [
    {
      value: "all-dataforseo",
      label: "All DataForSEO channels",
      source: "dataforseo" as const,
      options: data.options.filter((o) => o.supplier === "dataforseo"),
    },
    {
      value: "all-apps",
      label: "All assistant apps",
      source: "apps" as const,
      options: data.options.filter((o) => o.channel === "app"),
    },
  ].filter((group) => group.options.length > 0);
  const group = groups.find((g) => g.source === query.sources);
  const defaultGroup = groups.find((g) =>
    g.options.some(
      (o) =>
        o.market === selected?.market &&
        o.kind === selected.kind &&
        o.track === selected.track,
    ),
  );
  const defaultSource = query.target
    ? "selected"
    : (defaultGroup?.source ?? "selected");
  const samples = data.sourceSamples ?? data.samples;
  const active = data.channels.reduce((n, r) => n + r.pending, 0);
  useRefresh(
    active > 0 || data.gaps.some((g) => g.stage === "analyzing"),
    6000,
  );
  const reload = () => start(() => router.refresh());
  const { days = "30" } = query;
  const url = (params: VisibilityQuery, section: string) => {
    const filters = new URLSearchParams({ days, tab: section.toLowerCase() });
    for (const [key, value] of Object.entries(params))
      if (value) filters.set(key, value);
    if (section !== "Citations") filters.delete("sources");
    return projectHref(base, "/ai-visibility", filters);
  };
  const go = (q: VisibilityQuery) =>
    start(() => router.replace(url(q, current), { scroll: false }));
  const select = (
    dimension: "target" | "market" | "kind" | "track",
    value: string,
  ) => {
    const next =
      dimension === "target" ? groups.find((g) => g.value === value) : group;
    const options = (next?.options ?? data.options).filter(
      (o) => (dimension === "target" && next) || o[dimension] === value,
    );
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
        sources: citations ? (next?.source ?? "selected") : undefined,
        target: same.target,
        market: same.market,
        kind: same.kind,
        track: same.track,
      });
  };
  const inspect = (s: VisibilitySample) => setCheck(s.checkId);
  const sample =
    samples.find((s) => s.checkId === check) ??
    data.gapSamples?.find((s) => s.checkId === check);
  const channels = Array.from(
    new Map(data.options.map((o) => [o.target, channelOption(o)])).values(),
  );
  if (citations)
    channels.unshift(
      ...groups.map(({ value, label }) => ({ value, label, detail: "" })),
    );
  const dimensions = group?.options ?? data.options;
  const markets = Array.from(
    new Set(dimensions.map((o) => o.market)),
    (value) => ({ value, label: value }),
  );
  const kinds = Array.from(new Set(dimensions.map((o) => o.kind)), (value) => ({
    value,
    label: value.charAt(0).toUpperCase() + value.slice(1),
  }));
  const tracks = Array.from(
    new Set(dimensions.map((o) => o.track)),
    (value) => ({
      value,
      label: trackLabels[value],
    }),
  );
  const last = samples[0];
  const questions = new Set(samples.map((s) => s.promptId)).size;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1>AI visibility</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {last ? (
              <>
                {questions} {questions === 1 ? "question" : "questions"} · Last
                checked{" "}
                {new Date(last.createdAt).toLocaleDateString("en-GB", {
                  timeZone: data.timeZone,
                  day: "numeric",
                  month: "short",
                })}
              </>
            ) : (
              "See which answers mention your brand and link to your pages."
            )}
            {active > 0 && (
              <span role="status" className="ml-2 text-primary">
                {active} in progress
              </span>
            )}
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
            <RefreshCw className={pending ? "motion-safe:animate-spin" : ""} />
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
          href: url(
            {
              ...selected,
              sources:
                label === "Citations"
                  ? (query.sources ?? defaultSource)
                  : undefined,
            },
            label,
          ),
        }))}
      />
      <div className="grid min-w-0 gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <h2
              className={
                current === "Overview" && selected
                  ? "sr-only"
                  : "text-lg font-semibold tracking-tight"
              }
            >
              {citations ? "Cited sources" : current}
            </h2>
            {current === "Overview" && selected && (
              <p className="text-sm font-medium">
                {selected.market} ·{" "}
                {kinds.find((k) => k.value === selected.kind)?.label} ·{" "}
                {tracks.find((t) => t.value === selected.track)?.label}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {dateLabel(data.from)} – {dateLabel(data.to)} · {data.timeZone}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {selected && (
              <Choice
                compact
                label="Channel"
                options={channels}
                value={group?.value ?? selected.target}
                change={(v) => select("target", v)}
              />
            )}
            <Choice
              compact
              label="Period"
              value={days}
              options={["7", "30", "90"].map((value) => ({
                value,
                label: "Last " + value + " days",
              }))}
              change={(d) =>
                go({
                  ...selected,
                  sources: query.sources,
                  days: d as VisibilityQuery["days"],
                })
              }
            />
            {selected && (
              <Button
                variant="outline"
                aria-expanded={showFilters}
                onClick={() => toggleFilters(!showFilters)}
              >
                <SlidersHorizontal />
                Filters
              </Button>
            )}
            {!selected && data.options.length > 0 && (
              <Button variant="outline" onClick={() => go({})}>
                Clear filters
              </Button>
            )}
          </div>
        </div>
        {selected &&
          (showFilters ? (
            <div className="grid min-w-0 gap-3 rounded-lg border bg-muted/40 p-3 sm:grid-cols-3">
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
            </div>
          ) : (
            current !== "Overview" && (
              <p className="text-xs text-muted-foreground">
                {selected.market} ·{" "}
                {kinds.find((k) => k.value === selected.kind)?.label} ·{" "}
                {tracks.find((t) => t.value === selected.track)?.label}
              </p>
            )
          ))}
      </div>
      {!samples.length ? (
        <div className="grid justify-items-center gap-2 rounded-xl border bg-card px-5 py-16 text-center">
          <Telescope className="mb-2 size-7 text-primary" />
          <h2 className="font-medium">No samples in this view</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            {data.options.length
              ? "Choose another period or channel to see earlier checks."
              : can(role, "spend")
                ? "Set up monitoring to track your brand each week, or plan a single check with your own questions."
                : "Your workspace owner can start a check. Results appear here once a question runs."}
          </p>
        </div>
      ) : citations ? (
        <Citations
          key={JSON.stringify(query)}
          data={data}
          samples={samples}
          inspect={inspect}
          base={base}
          path={path}
        />
      ) : (
        <>
          {current === "Overview" && <Summary data={data} />}
          {current === "Overview" && (
            <CitationGaps
              key={JSON.stringify(query)}
              gaps={data.gaps}
              path={path}
              base={base}
              query={{ ...selected, days }}
              owner={can(role, "spend")}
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
