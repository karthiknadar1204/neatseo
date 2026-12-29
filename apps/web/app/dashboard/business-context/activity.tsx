import {
  contextEvents,
  contextTrace,
  supplierLabels,
  type BusinessContext,
  type ContextEvent,
  type ContextSource,
} from "@repo/contracts";
import { ChevronRight, FilterIcon, RefreshCw, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { usd } from "../providers/format";
import { ComparisonCards, Filter, Impact } from "./knowledge";
import {
  Empty,
  OriginIcon,
  navigate,
  needsReview,
  openProof,
  providerNames,
  showTab,
  stamp,
  type ContextActions,
  type ContextView,
} from "./shared";

const reset = {
  eventSource: "",
  eventFact: "",
  eventDocument: "",
  eventStatus: "",
  from: "",
  to: "",
};

function Summary({ data }: { data: BusinessContext }) {
  const last = data.sources
    .map((s) => s.succeededAt)
    .filter((s) => s !== null)
    .sort()
    .at(-1);
  const counts = [
    ["Sources", data.sources.length],
    ["Saved passages", data.sources.reduce((n, s) => n + s.count, 0)],
    ["Facts", data.facts.filter((f) => f.kind === "fact").length],
    [
      "Updates",
      data.facts.filter((f) => f.detail?.relationship === "updated").length,
    ],
    [
      "Duplicates",
      data.facts.filter((f) => f.detail?.relationship === "duplicate").length,
    ],
    ["Disputed", data.facts.filter((f) => f.status === "disputed").length],
    ["Awaiting review", data.facts.filter(needsReview).length],
    [
      "Articles affected",
      new Set(data.facts.flatMap((f) => f.articles.map((a) => a.articleId)))
        .size,
    ],
  ];
  return (
    <div className="mb-5 grid gap-3">
      <header>
        <h2>Context history</h2>
        <p className="mt-1 text-muted-foreground">
          See when sources synced and what changed. Open an event for details.
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {last
            ? "Last successful sync · " + stamp(last)
            : "No successful sync yet"}
        </p>
      </header>
      <Accordion>
        <AccordionItem className="rounded-lg border px-3">
          <AccordionTrigger>Project totals</AccordionTrigger>
          <AccordionContent className="pt-2">
            <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4 @xl:grid-cols-4 @5xl:grid-cols-8">
              {counts.map(([label, count]) => (
                <div
                  key={label}
                  className="flex flex-col-reverse justify-end gap-1"
                >
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-xl font-medium tabular-nums">{count}</dd>
                </div>
              ))}
            </dl>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}

function HistoryFilters({ data }: { data: BusinessContext }) {
  const params = useSearchParams();
  const filtered = Object.keys(reset).some((k) => params.get(k));
  const [expanded, setExpanded] = useState(filtered);
  const documents = new Map(
    data.activity.flatMap((e) =>
      e.documentId && e.status === "imported"
        ? [[e.documentId, e.title + " · " + stamp(e.at)] as const]
        : [],
    ),
  );
  const statuses = new Set(
    data.activity.flatMap((e) => (e.status ? [e.status] : [])),
  );
  return (
    <div className="mb-4 grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Filter
          name="eventSource"
          label="All sources"
          items={data.sources.map((s) => ({
            value: s.id,
            label: providerNames[s.provider] + " · " + s.title,
          }))}
        />
        <Filter
          name="eventStatus"
          label="All statuses"
          items={[...statuses].map((value) => ({
            value,
            label: value.replaceAll("_", " "),
          }))}
        />
        <Button
          variant="outline"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <FilterIcon />
          More filters
        </Button>
        {filtered && (
          <Button variant="ghost" onClick={() => navigate(reset, "replace")}>
            <X />
            Clear filters
          </Button>
        )}
      </div>
      {expanded && (
        <div className="flex flex-wrap items-end gap-2">
          <Label className="grid max-w-full gap-1.5">
            Document
            <Filter
              name="eventDocument"
              label="All documents"
              items={[...documents].map(([value, label]) => ({ value, label }))}
            />
          </Label>
          <Label className="grid max-w-full gap-1.5">
            Fact
            <Filter
              name="eventFact"
              label="All facts"
              items={data.facts.map((f) => ({
                value: f.id,
                label: f.text.slice(0, 100),
              }))}
            />
          </Label>
          {(["from", "to"] as const).map((key) => (
            <Label key={key} className="grid min-w-0 gap-1.5">
              {key === "from" ? "From (UTC)" : "To (UTC)"}
              <Input
                type="date"
                value={params.get(key) ?? ""}
                onChange={(e) => navigate({ [key]: e.target.value }, "replace")}
              />
            </Label>
          ))}
        </div>
      )}
    </div>
  );
}

function Entries({
  items,
  sources,
}: {
  items: ContextEvent[];
  sources: ContextSource[];
}) {
  const origins = new Map(
    sources.map((source) => [source.id, providerNames[source.provider]]),
  );
  return (
    <ol className="divide-y border-y">
      {items.map((event) => (
        <li key={event.id}>
          <Button
            id={"event-" + event.id}
            variant="ghost"
            className="!h-auto w-full min-w-0 justify-start gap-3 rounded-none px-2 py-3 text-left whitespace-normal focus-visible:ring-inset"
            onClick={() => navigate({ trace: event.id }, "push")}
          >
            <span className="min-w-0 flex-1">
              <span className="block line-clamp-2 font-medium">
                {event.title}
              </span>
              {event.detail && (
                <span className="mt-1 line-clamp-2 text-[13px] font-normal leading-relaxed text-muted-foreground">
                  {event.detail}
                </span>
              )}
              <time
                dateTime={event.at}
                className="mt-1.5 block text-xs font-normal text-muted-foreground"
              >
                {[
                  event.sourceId && origins.get(event.sourceId),
                  stamp(event.at),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </time>
            </span>
            <ChevronRight className="shrink-0 text-muted-foreground" />
          </Button>
        </li>
      ))}
    </ol>
  );
}

export function Activity({
  data,
  compact,
}: {
  data: BusinessContext;
  compact?: boolean;
}) {
  const params = useSearchParams();
  const [limit, show] = useState(20);
  if (!data.activity.length)
    return (
      <Empty title="No activity yet">
        <p>Imports and review decisions will appear here.</p>
        <Button size="sm" variant="outline" onClick={() => showTab("sources")}>
          View sources
        </Button>
      </Empty>
    );
  if (compact)
    return <Entries items={data.activity.slice(0, 4)} sources={data.sources} />;
  const entries = contextEvents(data, {
    from: params.get("from") || undefined,
    to: params.get("to") || undefined,
    sourceId: params.get("eventSource") || undefined,
    status: params.get("eventStatus") || undefined,
    documentId: params.get("eventDocument") || undefined,
    factId: params.get("eventFact") || undefined,
  });
  return (
    <div className="grid min-w-0 grid-cols-1">
      <Summary data={data} />
      <HistoryFilters data={data} />
      <p className="mb-2 text-xs text-muted-foreground" aria-live="polite">
        {entries.length} of {data.activity.length} events
      </p>
      {entries.length ? (
        <Entries items={entries.slice(0, limit)} sources={data.sources} />
      ) : (
        <Empty title="No matching events">
          Change the dates or clear your filters.
        </Empty>
      )}
      {entries.length > limit && (
        <Button
          variant="outline"
          className="mt-4 justify-self-center"
          onClick={() => show(limit + 20)}
        >
          Show more events
        </Button>
      )}
    </div>
  );
}

function SourceTrace({
  source,
  actions,
}: {
  source: ContextSource;
  actions: ContextActions;
}) {
  const analysis = source.analysis;
  const receipts = analysis?.receipts ?? [];
  const canRetry =
    (source.status === "partial" ||
      source.status === "retry" ||
      analysis?.status === "failed") &&
    analysis?.status !== "unresolved" &&
    !source.retryUntil;
  return (
    <section className="grid min-w-0 gap-3">
      <header>
        <h3 className="flex items-center gap-2">
          <OriginIcon provider={source.provider} />
          {source.title}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {providerNames[source.provider]} · {source.status}
        </p>
      </header>
      <dl className="grid grid-cols-2 gap-3 text-[13px]">
        <div>
          <dt className="text-muted-foreground">Last successful sync</dt>
          <dd>{stamp(source.succeededAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Last attempt</dt>
          <dd>{stamp(source.attemptedAt)}</dd>
        </div>
        {source.nextAt && (
          <div>
            <dt className="text-muted-foreground">
              {source.status === "retry" || source.status === "partial"
                ? "Next retry"
                : "Next check"}
            </dt>
            <dd>{stamp(source.nextAt)}</dd>
          </div>
        )}
        {source.requests != null && (
          <div>
            <dt className="text-muted-foreground">Composio requests</dt>
            <dd>{source.requests}</dd>
          </div>
        )}
      </dl>
      {source.error && <p className="text-sm text-chart-4">{source.error}</p>}
      {analysis && (
        <div className="grid gap-2">
          <h4>Extraction · {analysis.status}</h4>
          <p className="text-xs text-muted-foreground">
            {receipts.length} recorded attempts · {analysis.pending} remaining
          </p>
          {analysis.status === "unresolved" && (
            <p className="text-chart-4">
              The provider has not confirmed this request. Automatic retries are
              on hold to prevent duplicate charges.
            </p>
          )}
          {receipts.map((r) => (
            <div
              key={r.id}
              className="grid gap-1 rounded-lg border p-3 text-xs text-muted-foreground"
            >
              <p className="font-medium text-foreground">
                {supplierLabels[r.supplier]} · {r.model}
              </p>
              <p>
                {stamp(r.at)} · {r.status} · {r.count} passages ·{" "}
                {r.costMicros === null ? "Cost unknown" : usd(r.costMicros)}
              </p>
              <p>Rules · {r.rules}</p>
              <p>Receipt · {r.id}</p>
              {r.responseId && <p>Response · {r.responseId}</p>}
              {r.reason && <p className="text-chart-4">{r.reason}</p>}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {canRetry && (
          <Button
            size="sm"
            disabled={actions.pending}
            onClick={() => actions.submit({ action: "sync", id: source.id })}
          >
            <RefreshCw />
            {source.ai ? "Retry with AI (may incur charges)" : "Retry sync"}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            navigate({ tab: "sources", trace: "", location: source.id }, "push")
          }
        >
          {source.status === "reconnect"
            ? "Reconnect in Sources"
            : "View source"}
          <ChevronRight />
        </Button>
      </div>
    </section>
  );
}

export function Trace({
  data,
  base,
  id,
  actions,
}: ContextView & { id: string; actions: ContextActions }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const event = data.activity.find((e) => e.id === id);
  const trace = event && contextTrace(data, event);
  function close() {
    if (window.history.state?.trace === id) window.history.back();
    else navigate({ trace: "" }, "replace");
  }
  return (
    <DetailSheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DetailContent
        initialFocus={heading}
        finalFocus={() => document.getElementById("event-" + id) ?? true}
        className="text-sm"
      >
        <DetailHeader>
          <SheetTitle ref={heading} tabIndex={-1}>
            Activity details
          </SheetTitle>
          {event && (
            <SheetDescription>
              {stamp(event.at)} · {event.title}
            </SheetDescription>
          )}
        </DetailHeader>
        <DetailBody className="@container">
          {trace ? (
            <>
              <p>{trace.event.detail}</p>
              {trace.version && (
                <ComparisonCards
                  previous={trace.previous}
                  current={trace.version}
                />
              )}
              {trace.factIds.length > 0 && (
                <section className="grid min-w-0 gap-1">
                  <h3>Linked evidence</h3>
                  {trace.factIds.map((fid) => (
                    <Button
                      variant="ghost"
                      key={fid}
                      className="w-full min-w-0 justify-between"
                      onClick={() => openProof(trace.event.factId ?? fid)}
                    >
                      <span className="truncate">
                        {data.facts.find((f) => f.id === fid)?.text}
                      </span>
                      <ChevronRight />
                    </Button>
                  ))}
                </section>
              )}
              <Impact articles={trace.articles} base={base} />
              {trace.sources.map((s) => (
                <SourceTrace source={s} actions={actions} key={s.id} />
              ))}
              {actions.error && (
                <p role="alert" className="text-chart-4">
                  {actions.error}
                </p>
              )}
            </>
          ) : (
            <Empty title="Event unavailable">
              Close this panel to see the history you can access.
            </Empty>
          )}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
