import type { ProviderTrace, TraceSection } from "@repo/contracts";
import { Check, Copy, CornerDownRight, Search, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Reference } from "../content/reference";
import { time } from "./format";

function duration(ms: number) {
  if (ms < 1000) return ms + " ms";
  return (ms / 1000).toLocaleString("en", { maximumFractionDigits: 2 }) + " s";
}

function Section({ section }: { section: TraceSection }) {
  const [limit, setLimit] = useState(6);
  const [filter, setFilter] = useState("");
  const { title, items, kind } = section;
  const max = Math.max(1, ...items.map((item) => item.durationMs ?? 0));
  const icon = { input: Search, output: CornerDownRight, attempts: Timer }[
    kind
  ];
  const Icon = icon;
  const needle = filter.trim().toLowerCase();
  const visible = needle
    ? items.filter((row) =>
        [row.label, row.value, row.detail, row.url, row.status].some((text) =>
          text?.toLowerCase().includes(needle),
        ),
      )
    : items;
  return (
    <section className="relative min-w-0 pb-7 pl-9 last:pb-0">
      <span className="absolute top-0 left-0 grid size-6 place-items-center rounded-full bg-muted text-primary ring-4 ring-popover">
        <Icon className="size-3.5" />
      </span>
      <div className="flex min-h-6 flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {items.length > 1 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {needle && visible.length + " of "}
            {items.length}
          </span>
        )}
      </div>
      {items.length > 12 && (
        <InputGroup className="mt-3">
          <InputGroupInput
            type="search"
            aria-label={"Filter " + title}
            value={filter}
            placeholder={"Filter " + title.toLowerCase()}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(6);
            }}
          />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
        </InputGroup>
      )}
      <ol className="mt-2 divide-y rounded-lg border bg-background/40 px-3">
        {visible.slice(0, limit).map((row, i) => (
          <li className="grid gap-1 py-2.5 leading-relaxed" key={i}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              {row.status && (
                <Badge
                  variant="outline"
                  className={
                    row.status === "accepted"
                      ? "text-chart-1 capitalize"
                      : "capitalize"
                  }
                >
                  {row.status}
                </Badge>
              )}
              <span
                className={
                  kind === "input" && !row.url
                    ? "text-muted-foreground"
                    : "font-medium"
                }
              >
                {row.url ? (
                  <Reference url={row.url}>{row.label}</Reference>
                ) : (
                  row.label
                )}
              </span>
              {kind === "input" && row.value && !row.url && (
                <span>{row.value}</span>
              )}
              {row.durationMs != null && (
                <span className="ml-auto text-xs tabular-nums">
                  {duration(row.durationMs)}
                </span>
              )}
            </div>
            {row.value && (kind !== "input" || row.url) && (
              <span className="text-sm text-muted-foreground">{row.value}</span>
            )}
            {row.detail && (
              <p className="text-[13px] text-muted-foreground">{row.detail}</p>
            )}
            {row.durationMs != null && (
              <div className="mt-1 h-1 rounded-full bg-muted" aria-hidden>
                <div
                  className="h-full rounded-full bg-primary/75"
                  style={{ width: (100 * row.durationMs) / max + "%" }}
                />
              </div>
            )}
          </li>
        ))}
        {!visible.length && (
          <li className="py-3 text-muted-foreground">No matching items.</li>
        )}
      </ol>
      {limit < visible.length && (
        <Button
          variant="link"
          size="sm"
          className="mt-1 px-0"
          onClick={() => setLimit(limit + 20)}
        >
          Show {Math.min(20, visible.length - limit)} more
        </Button>
      )}
    </section>
  );
}

function Timeline({ sections }: { sections: TraceSection[] }) {
  return (
    <div className="relative before:absolute before:top-1 before:bottom-1 before:left-3 before:w-px before:bg-border">
      {sections.map((section, i) => (
        <Section key={i} section={section} />
      ))}
    </div>
  );
}

function TraceDetails({ data }: { data: ProviderTrace }) {
  const [copy, setCopy] = useState<"copied" | "error">();
  const content = data.sections.filter((s) => s.kind !== "attempts");
  const attempts = data.sections.filter((s) => s.kind === "attempts");
  const metrics = [
    { label: "Input tokens", value: data.inputTokens },
    { label: "Output tokens", value: data.outputTokens },
    { label: "Model web searches", value: data.searchCalls },
  ].filter((item) => item.value !== null);
  return (
    <>
      {(data.startedAt || data.durationMs !== null) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
          {data.startedAt && (
            <span>
              {data.cached ? "Originally requested " : "Started "}
              {time(data.startedAt)}
            </span>
          )}
          {data.durationMs !== null && (
            <span className="inline-flex items-center gap-1.5">
              <Timer className="size-3.5" />
              {duration(data.durationMs)}
            </span>
          )}
        </div>
      )}
      {data.unavailable && (
        <p
          role="status"
          className="rounded-lg border p-3 text-muted-foreground"
        >
          {data.unavailable}
        </p>
      )}
      <Tabs
        defaultValue={content.length ? "trace" : "usage"}
        className="min-w-0 gap-5"
      >
        {!!content.length && (
          <TabsList aria-label="Request details">
            <TabsTrigger value="trace">Trace</TabsTrigger>
            <TabsTrigger value="usage">Usage &amp; attempts</TabsTrigger>
          </TabsList>
        )}
        <TabsContent value="trace">
          <Timeline sections={content} />
        </TabsContent>
        <TabsContent value="usage" className="grid min-w-0 gap-5">
          {metrics.length > 0 && (
            <div className="grid gap-3">
              <dl className="flex flex-wrap gap-x-7 gap-y-3">
                {metrics.map((metric) => (
                  <div key={metric.label}>
                    <dt className="text-xs text-muted-foreground">
                      {metric.label}
                    </dt>
                    <dd className="text-xl font-medium tabular-nums">
                      {metric.value?.toLocaleString("en")}
                    </dd>
                  </div>
                ))}
              </dl>
              {data.searchCalls === 0 && (
                <p className="text-muted-foreground">
                  This model request ran without a built-in web search. Separate
                  search providers have their own requests and costs.
                </p>
              )}
            </div>
          )}
          {attempts.length > 0 && <Timeline sections={attempts} />}
          {data.cached && <p>Reused a saved result. No new provider charge.</p>}
          {!attempts.length && !metrics.length && !data.cached && (
            <p className="text-muted-foreground">
              No additional usage or attempt details were saved.
            </p>
          )}
        </TabsContent>
      </Tabs>
      <div className="flex items-center justify-between gap-4 border-t pt-4 text-xs text-muted-foreground">
        <div className="grid min-w-0 gap-1">
          <span>Request ID</span>
          <code className="select-all">{data.receipt}</code>
          {copy === "error" && (
            <span role="alert">Select the ID to copy it manually.</span>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={
            copy === "copied" ? "Request ID copied" : "Copy request ID"
          }
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(data.receipt);
              setCopy("copied");
            } catch {
              setCopy("error");
            }
          }}
        >
          {copy === "copied" ? <Check /> : <Copy />}
        </Button>
      </div>
    </>
  );
}

export function RequestTrace({ url }: { url: string }) {
  const [version, retry] = useState(0);
  const [data, setData] = useState<ProviderTrace | string>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(url, {
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
        });
        if ([401, 403, 404].includes(res.status))
          return setData(
            "This request is unavailable for your account in this project.",
          );
        if (!res.ok) throw new Error();
        const trace: ProviderTrace = await res.json();
        if (!controller.signal.aborted) setData(trace);
      } catch {
        if (!controller.signal.aborted)
          setData("Unable to load this saved trace.");
      }
    }
    void load();
    return () => controller.abort();
  }, [url, version]);
  if (typeof data === "string")
    return (
      <div role="alert" className="grid justify-items-start gap-3">
        {data}
        <Button
          variant="outline"
          onClick={() => {
            setData(undefined);
            retry((v) => v + 1);
          }}
        >
          Reload trace
        </Button>
      </div>
    );
  if (!data)
    return (
      <div
        role="status"
        aria-label="Loading request trace"
        className="grid gap-5"
      >
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-28" />
        <Skeleton className="h-48" />
      </div>
    );
  return <TraceDetails data={data} />;
}
