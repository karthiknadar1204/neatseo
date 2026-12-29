import { contextVersions } from "@repo/contracts";
import { Decision } from "./decision";
import { diffWordsWithSpace } from "diff";
import type {
  BusinessContext,
  ContextEvidence,
  ContextFact,
  ContextSearchResult,
  ContextVersion,
} from "@repo/contracts";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  FileText,
  FilterIcon,
  History,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { articleHref } from "@/app/routes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SheetTitle } from "@/components/ui/sheet";
import {
  type ContextActions,
  type ContextView,
  Empty,
  FactBadge,
  OriginLink,
  isFeedback,
  kindNames,
  navigate,
  needsReview,
  openProof,
  providerNames,
  showComparison,
  showTab,
  stamp,
  stateNames,
} from "./shared";

const filters = {
  status: "",
  source: "",
  product: "",
  market: "",
  kind: "",
  q: "",
};

export function Filter({
  name,
  label,
  items,
}: {
  name:
    | keyof typeof filters
    | "eventSource"
    | "eventStatus"
    | "eventFact"
    | "eventDocument";
  label: string;
  items: { value: string; label: string }[];
}) {
  const selected = useSearchParams().get(name) ?? "";
  if (!items.length && !selected) return null;
  const choices = [{ value: "", label }, ...items];
  if (selected && !choices.some((item) => item.value === selected))
    choices.push({ value: selected, label: "Unavailable" });
  return (
    <Select
      items={choices}
      value={selected}
      onValueChange={(value) => navigate({ [name]: value ?? "" }, "replace")}
    >
      <SelectTrigger
        aria-label={"Filter by " + name.replace(/^event/, "").toLowerCase()}
        className="max-w-full @md:max-w-48"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {choices.map(({ value, label: text }) => (
          <SelectItem key={value} value={value}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function uniqueOptions(values: (string | null)[]) {
  return [...new Set(values)].flatMap((value) =>
    value ? [{ value, label: value }] : [],
  );
}

const stageNames = {
  proposal: "Proposal",
  plan: "Planned",
  beta: "Beta access",
  release: "Public release",
  discussion: "Discussion",
} satisfies Record<NonNullable<ContextEvidence["stage"]>, string>;

function sourceDetail(item: ContextEvidence) {
  if (item.discussionId) return item.reply ? "Reply" : "Comment";
  if (item.structure) return item.structure.replaceAll("_", " ");
  if (item.provider === "notion") return "Comment";
  return item.location;
}

type Match = ContextSearchResult["matches"][number]["via"];
const matchLabels = {
  semantic: "Similar meaning",
  keyword: "Keyword match",
  both: "Keywords and meaning",
} satisfies Record<Match, string>;

function FactRows({
  facts,
  review,
  reasons,
}: {
  facts: ContextFact[];
  review?: boolean;
  reasons?: Map<string, Match>;
}) {
  return (
    <Card className="gap-0 divide-y py-0">
      {facts.map((f) => {
        const reason = reasons?.get(f.id);
        const origins = [
          ...new Set(f.evidence.map((e) => providerNames[e.provider])),
        ];
        return (
          <Button
            key={f.id}
            id={"fact-" + f.id}
            variant="ghost"
            className="!h-auto w-full min-w-0 justify-start gap-3 rounded-none px-4 py-4 text-left whitespace-normal active:translate-y-0 focus-visible:ring-inset"
            onClick={() => (review ? showComparison(f.id) : openProof(f.id))}
          >
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <FactBadge status={f.status} />
                {[
                  f.detail?.discussion
                    ? "Suggested from comments"
                    : f.kind !== "feedback" && kindNames[f.kind],
                  f.status === "approved" &&
                    (f.detail?.publicText
                      ? "Public wording approved"
                      : "Private"),
                  f.product,
                  f.market,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="my-1.5 line-clamp-3 text-sm leading-relaxed font-medium">
                {f.text}
              </span>
              <span className="block text-xs font-normal text-muted-foreground">
                {[
                  reason && matchLabels[reason],
                  ...origins,
                  stamp(f.at),
                  f.articles.length > 0 &&
                    f.articles.length +
                      " linked " +
                      (f.articles.length === 1 ? "section" : "sections"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <ChevronRight className="shrink-0 text-muted-foreground" />
          </Button>
        );
      })}
    </Card>
  );
}

type KnowledgeProps = {
  data: BusinessContext;
  path: string;
  accessLost: () => void;
};

function useKnowledgeSearch(
  { data, path, accessLost }: KnowledgeProps,
  query: string,
) {
  const [response, setResponse] = useState<
    ContextSearchResult & { key: string }
  >();
  const enabled = data.canManage && data.facts.length > 0 && !!query;
  const key = JSON.stringify([path, query, data.facts.map((f) => f.id)]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function search() {
      try {
        const result = await fetch(path + "/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          redirect: "error",
          signal,
          body: JSON.stringify({ query }),
        });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(result.status)) return accessLost();
        if (!result.ok) throw new Error();
        const payload: ContextSearchResult = await result.json();
        if (!signal.aborted) setResponse({ ...payload, key });
      } catch {
        if (!signal.aborted)
          setResponse({ key, matches: [], semanticAvailable: false });
      }
    }
    const timer = window.setTimeout(search, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, path, key, query, accessLost]);
  return enabled && response?.key === key ? response : undefined;
}

export function Knowledge(props: KnowledgeProps) {
  const { data } = props;
  const params = useSearchParams();
  const text = (params.get("q") ?? "").trim();
  const query = text.toLowerCase();
  const result = useKnowledgeSearch(props, text);
  const searching =
    data.canManage && data.facts.length > 0 && !!query && !result;
  const [expanded, setExpanded] = useState(
    !!(params.get("market") || params.get("product")),
  );
  const ranks = new Map(result?.matches.map(({ id }, i) => [id, i]));
  const reasons = new Map(result?.matches.map(({ id, via }) => [id, via]));
  const source = params.get("source");
  const matches = data.facts.filter((f) => {
    for (const key of ["product", "market", "status", "kind"] as const) {
      if (params.get(key) && params.get(key) !== f[key]) return false;
    }
    if (source && !f.evidence.some((e) => e.sourceId === source)) return false;
    if (!query || ranks.has(f.id)) return true;
    const exact = [
      f.text,
      f.product,
      f.market,
      f.language,
      f.detail?.plan,
      f.detail?.audience,
      f.detail?.publicText,
      kindNames[f.kind],
      stateNames[f.status],
      ...f.evidence.flatMap((e) => [
        e.title,
        e.text,
        e.author,
        sourceDetail(e),
        ...(e.headingPath ?? []),
        ...(e.links ?? []).map((link) => link.text),
        e.stage && stageNames[e.stage],
        providerNames[e.provider],
      ]),
    ].some((v) => v?.toLowerCase().includes(query));
    if (exact) reasons.set(f.id, "keyword");
    return exact;
  });
  if (ranks.size)
    matches.sort(
      (a, b) =>
        (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
    );
  const filtered = Object.keys(filters).some((name) => params.get(name));
  if (!data.facts.length)
    return (
      <Empty title="No knowledge yet">
        <p>
          {data.canManage
            ? "Refresh the website or choose a source to bring in information."
            : "Ask the owner to add information to the website profile."}
        </p>
        <Button variant="outline" size="sm" onClick={() => showTab("sources")}>
          View sources
        </Button>
      </Empty>
    );
  const products = uniqueOptions(data.facts.map((f) => f.product));
  const markets = uniqueOptions(data.facts.map((f) => f.market));
  const statuses = [...new Set(data.facts.map((f) => f.status))];
  const kinds = [...new Set(data.facts.map((f) => f.kind))];
  const feedback = matches.filter(isFeedback);
  const otherEntries = matches.filter((f) => !isFeedback(f));
  return (
    <div className="grid gap-4">
      <InputGroup className="w-full @lg:max-w-lg">
        <InputGroupInput
          type="search"
          maxLength={256}
          placeholder="Search by keyword or meaning"
          aria-label="Search knowledge"
          value={params.get("q") ?? ""}
          onChange={(e) => navigate({ q: e.target.value }, "replace")}
        />
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
      </InputGroup>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Filter
          name="kind"
          label="All types"
          items={kinds.map((value) => ({ value, label: kindNames[value] }))}
        />
        <Filter
          name="status"
          label="All statuses"
          items={statuses.map((value) => ({ value, label: stateNames[value] }))}
        />
        <Filter
          name="source"
          label="All sources"
          items={data.sources.map((s) => ({
            value: s.id,
            label: providerNames[s.provider] + " · " + s.title,
          }))}
        />
        {(products.length > 0 || markets.length > 0) && (
          <Button
            variant="outline"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <FilterIcon /> More filters
          </Button>
        )}
        {filtered && (
          <Button variant="ghost" onClick={() => navigate(filters, "replace")}>
            <X />
            Clear filters
          </Button>
        )}
      </div>
      {expanded && (
        <div className="flex flex-wrap gap-2">
          <Filter name="product" label="All products" items={products} />
          <Filter name="market" label="All markets" items={markets} />
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {matches.length} of {data.facts.length}{" "}
        {data.facts.length === 1 ? "entry" : "entries"}
        {searching && " · Searching for related entries…"}
        {result &&
          !result.semanticAvailable &&
          " · Keyword search only. Search by meaning is unavailable."}
      </p>
      {otherEntries.length > 0 && (
        <section className="grid gap-3">
          {feedback.length > 0 && <h2>Business information</h2>}
          <FactRows facts={otherEntries} reasons={reasons} />
        </section>
      )}
      {feedback.length > 0 && (
        <section className="grid gap-3">
          <header>
            <h2>Feedback</h2>
            <p className="mt-1 text-muted-foreground">
              Comments stay private. When enabled, AI suggests updates for you
              to review.
            </p>
          </header>
          <FactRows facts={feedback} reasons={reasons} />
        </section>
      )}
      {!matches.length && !searching && (
        <Empty title="No matching entries">
          Try another search or clear the filters.
        </Empty>
      )}
    </div>
  );
}

function SourceQuote({
  entry,
  facts,
}: {
  entry: ContextEvidence;
  facts?: ContextFact[];
}) {
  const messages =
    entry.discussionId && facts
      ? facts
          .filter(isFeedback)
          .flatMap((f) => f.evidence)
          .filter(
            (e) =>
              e.documentId === entry.documentId &&
              e.discussionId === entry.discussionId,
          )
          .sort((a, b) => (a.messageIndex ?? 0) - (b.messageIndex ?? 0))
      : [];
  if (messages.length < 2 || !messages.some((m) => m.id === entry.id))
    return (
      <blockquote className="border-l-2 border-primary/60 pl-3 leading-relaxed whitespace-pre-wrap">
        {entry.text}
      </blockquote>
    );
  return (
    <ol aria-label="Private discussion" className="grid gap-3">
      {messages.map((message) => (
        <li
          key={message.id}
          className={message.reply ? "ml-3 border-l-2 pl-3" : ""}
        >
          <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
            {sourceDetail(message)}
            {message.id === entry.id && (
              <Badge variant="outline">Selected</Badge>
            )}
          </div>
          <blockquote className="leading-relaxed whitespace-pre-wrap">
            {message.text}
          </blockquote>
        </li>
      ))}
    </ol>
  );
}

export function Evidence({
  items,
  facts,
}: {
  items: ContextEvidence[];
  facts?: ContextFact[];
}) {
  if (!items.length)
    return (
      <p className="text-muted-foreground">
        No accessible evidence for this version.
      </p>
    );
  return (
    <div className="grid gap-3">
      {items.map((e) => (
        <div
          key={e.id}
          className="grid min-w-0 gap-2 rounded-lg bg-muted/50 p-4"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span title={e.location}>
                {providerNames[e.provider]} · {sourceDetail(e)}{" "}
                {e.language && " · " + e.language}
              </span>
              {e.stage && (
                <Badge variant="outline">{stageNames[e.stage]}</Badge>
              )}
            </div>
            <h3 className="mt-1">
              <OriginLink url={e.url}>{e.title}</OriginLink>
            </h3>
            {!!e.headingPath?.length && (
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {e.headingPath.join(" › ")}
              </p>
            )}
          </div>
          <SourceQuote entry={e} facts={facts} />
          {e.surrounding && e.surrounding !== e.text && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              In context · {e.surrounding}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {!e.discussionId && e.location + " · "}Version{" "}
            {e.documentId.slice(0, 8)}
          </p>
          {!!e.links?.length && (
            <ul
              className="grid gap-1 text-xs text-primary"
              aria-label="Links in this passage"
            >
              {e.links.map((link, i) => (
                <li key={i}>
                  <OriginLink url={link.url}>
                    {link.text || link.url}
                  </OriginLink>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {[
              e.provider !== "notion" && e.author,
              e.modifiedAt && "Updated " + stamp(e.modifiedAt),
              "Imported " + stamp(e.importedAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ))}
    </div>
  );
}

export function Impact({
  articles,
  base,
}: {
  articles: ContextFact["articles"];
  base: string;
}) {
  return (
    <section className="grid gap-2.5">
      <h3>Affected articles</h3>
      {articles.length ? (
        articles.map((article, i) => (
          <div
            className="rounded-lg border p-3"
            key={[article.articleId, article.revision, i].join("-")}
          >
            <Link
              prefetch={false}
              href={articleHref(base, article.articleId)}
              className="inline-flex items-center gap-2 text-primary hover:underline"
            >
              <FileText className="size-4 shrink-0" />
              {article.title}
            </Link>
            <p className="mt-1 text-xs text-muted-foreground">
              Revision {article.revision} · {article.section}
            </p>
            <p className="mt-2 text-muted-foreground">{article.quote}</p>
          </div>
        ))
      ) : (
        <p className="text-muted-foreground">
          No linked article sections found.
        </p>
      )}
    </section>
  );
}

const relationshipLabels = {
  new: "New evidence",
  complementary: "The two statements cover different details or scopes.",
  conflicting:
    "The claims disagree for the same scope. Check which wording applies.",
  updated: "This proposal could replace an earlier statement.",
  unrelated: "This evidence covers a separate topic.",
  duplicate: "Multiple passages support the same statement.",
};

export function Version({
  version,
  children,
}: {
  version: ContextVersion;
  children?: ReactNode;
}) {
  const detail = version.detail;
  const scope = [
    detail?.product,
    detail?.plan,
    detail?.audience,
    detail?.market,
    detail?.language,
  ].filter(Boolean);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <FactBadge status={version.status} />
        {stamp(version.at)}
        {version.reviewer && <span>· {version.reviewer}</span>}
      </div>
      <p className="leading-relaxed whitespace-pre-wrap">
        {children ?? version.text}
      </p>
      {scope.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Applies to {scope.join(" · ")}
        </p>
      )}
      {(detail?.effectiveFrom || detail?.effectiveUntil) && (
        <p className="text-xs text-muted-foreground">
          {[
            detail.effectiveFrom && "From " + stamp(detail.effectiveFrom),
            detail.effectiveUntil && "Until " + stamp(detail.effectiveUntil),
            detail.timeZone && "Set in " + detail.timeZone,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {detail?.relationship && detail.relationship !== "new" && (
        <p className="text-xs text-muted-foreground">
          {relationshipLabels[detail.relationship]}
        </p>
      )}
      {detail?.reason && (
        <p className="text-sm text-muted-foreground">{detail.reason}</p>
      )}
      {detail?.publicText && (
        <div className="rounded-lg border p-3">
          <span className="text-xs text-primary">
            Public wording · {detail.route?.model}
          </span>
          <p className="mt-1">{detail.publicText}</p>
        </div>
      )}
    </div>
  );
}

function reviewable(f: ContextFact) {
  return (
    !isFeedback(f) &&
    !["withdrawn", "superseded", "provided"].includes(f.status)
  );
}

export function EvidenceDrawer({
  data,
  base,
  id,
}: ContextView & { id: string }) {
  const f = data.facts.find(
    (entry) => entry.id === id || entry.history.some((v) => v.id === id),
  );
  const heading = useRef<HTMLHeadingElement>(null);
  function close() {
    if (window.history.state?.proof === id) window.history.back();
    else navigate({ fact: "" }, "replace");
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
        finalFocus={() => document.getElementById("fact-" + id) ?? true}
        className="text-sm"
      >
        <DetailHeader>
          <SheetTitle ref={heading} tabIndex={-1}>
            {f && isFeedback(f)
              ? "Feedback and history"
              : "Evidence and history"}
          </SheetTitle>
          {f && (
            <p className="text-sm text-muted-foreground">
              {[kindNames[f.kind], f.product, f.market, f.language]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </DetailHeader>
        <DetailBody>
          {f ? (
            <>
              <Version version={f} />
              {isFeedback(f) && (
                <p className="text-muted-foreground">
                  This comment is read-only. Open the original page to respond.
                </p>
              )}
              {!isFeedback(f) && f.evidence.some((item) => item.stage) && (
                <p className="text-muted-foreground">
                  Check the original source for limits on availability before
                  approving this claim.
                </p>
              )}
              {f.kind === "example" && (
                <p className="text-muted-foreground">
                  This example illustrates style. A factual claim needs
                  independent evidence.
                </p>
              )}
              {reviewable(f) && data.canManage && (
                <Button
                  className="justify-self-start"
                  onClick={() => showComparison(f.id)}
                >
                  {f.status === "suggested"
                    ? "Review suggestion"
                    : "Review again"}
                  <ArrowRight />
                </Button>
              )}
              <section className="grid gap-2.5">
                <h3>
                  {isFeedback(f) ? "Source" : "Evidence"} · {f.evidence.length}
                </h3>
                <Evidence items={f.evidence} facts={data.facts} />
              </section>
              {!isFeedback(f) && <Impact articles={f.articles} base={base} />}
              <section className="grid gap-3 border-t pt-5">
                <h3 className="flex items-center gap-2">
                  <History className="size-4" />
                  Earlier versions
                </h3>
                {f.history.length ? (
                  f.history.map((v) => (
                    <div key={v.id} className="grid gap-3">
                      {v.id === id && (
                        <p className="font-medium text-primary">
                          Selected version
                        </p>
                      )}
                      <Version version={v} />
                      <Evidence items={v.evidence} />
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground">No earlier versions.</p>
                )}
              </section>
            </>
          ) : (
            <Empty title="Entry unavailable">
              Close this panel to view the latest project information.
            </Empty>
          )}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

export function ComparisonCards({
  previous,
  current,
  facts,
}: {
  previous?: ContextVersion;
  current: ContextVersion;
  facts?: ContextFact[];
}) {
  const changes = previous
    ? diffWordsWithSpace(previous.text, current.text, { maxEditLength: 512 })
    : undefined;
  const display = (old: boolean) =>
    changes?.map(({ value, removed, added }, i) => {
      if (old ? added : removed) return null;
      if (!added && !removed) return value;
      return old ? (
        <del key={i} className="rounded bg-rose-500/20">
          {value}
        </del>
      ) : (
        <ins key={i} className="rounded bg-emerald-500/20">
          {value}
        </ins>
      );
    });
  return (
    <div
      className={
        previous ? "grid min-w-0 gap-4 @2xl:grid-cols-2" : "grid min-w-0 gap-4"
      }
    >
      {previous && (
        <Card className="min-w-0 gap-4 p-4">
          <h3>
            {previous.status === "approved"
              ? "Approved version"
              : "Previous version"}
          </h3>
          <Version version={previous}>{display(true)}</Version>
          <Evidence items={previous.evidence} />
        </Card>
      )}
      <Card className="min-w-0 gap-4 p-4 ring-primary/35">
        <h3>
          {current.status === "suggested" || current.status === "disputed"
            ? "Suggested version"
            : "Current version"}
        </h3>
        <Version version={current}>{display(false)}</Version>
        <Evidence items={current.evidence} facts={facts} />
      </Card>
    </div>
  );
}

function Comparison({
  fact,
  data,
  base,
  actions,
}: ContextView & { fact: ContextFact; actions: ContextActions }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const related = fact.detail?.relatedId
    ? contextVersions(data).versions.get(fact.detail.relatedId)
    : undefined;
  const previous =
    related?.version ??
    fact.history.find((v) => v.status === "approved") ??
    fact.history[0];
  const articles =
    related && related.fact.id !== fact.id
      ? [...fact.articles, ...related.fact.articles]
      : fact.articles;
  useEffect(() => {
    heading.current?.focus();
    window.scrollTo({ top: 0 });
  }, [fact.id]);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <Button
        variant="ghost"
        className="justify-self-start"
        onClick={() => showTab("review")}
      >
        <ArrowLeft /> All suggestions
      </Button>
      <header>
        <h2 ref={heading} tabIndex={-1}>
          Review {kindNames[fact.kind].toLowerCase()}
        </h2>
        <p className="mt-1 text-muted-foreground">
          {fact.detail?.relationship && (
            <Badge className="mr-2 capitalize" variant="outline">
              {fact.detail.relationship}
            </Badge>
          )}
          {fact.detail?.discussion
            ? "Suggested from a private discussion. Check the thread and enter your own public wording before approving."
            : fact.detail?.uncertain
              ? "Check missing details before approving."
              : "Compare the wording, dates and audience before deciding."}
        </p>
      </header>
      <ComparisonCards current={fact} previous={previous} facts={data.facts} />
      <Impact articles={articles} base={base} />
      {fact.detail?.relatedId && !related ? (
        <Empty title="Comparison unavailable">
          Refresh and check the source permissions before you decide.
        </Empty>
      ) : (
        <Decision
          key={[
            fact.id,
            related?.version.id,
            data.route?.supplier,
            data.route?.model,
          ].join("-")}
          fact={fact}
          actions={actions}
          route={data.route}
        />
      )}
    </div>
  );
}

export function Review({
  data,
  base,
  actions,
}: ContextView & { actions: ContextActions }) {
  const compare = useSearchParams().get("compare");
  if (compare) {
    const fact = data.facts.find((f) => f.id === compare);
    const latest =
      !fact && data.facts.find((f) => f.history.some((v) => v.id === compare));
    if (latest && data.canManage)
      return (
        <Empty title="This version has changed">
          <p>
            Check the latest decision and supporting evidence before making
            another change.
          </p>
          <Button
            onClick={() =>
              reviewable(latest)
                ? showComparison(latest.id)
                : openProof(latest.id)
            }
          >
            View latest version
          </Button>
        </Empty>
      );
    if (
      fact &&
      data.canManage &&
      (fact.status === "withdrawn" || fact.status === "superseded")
    )
      return (
        <Empty title={stateNames[fact.status]}>
          <p>This statement is no longer eligible for article work.</p>
          <Button variant="outline" onClick={() => openProof(fact.id)}>
            View history
          </Button>
          <Button variant="ghost" onClick={() => showTab("review")}>
            All suggestions
          </Button>
        </Empty>
      );
    if (!fact || !reviewable(fact) || !data.canManage)
      return (
        <Empty title="Review unavailable">
          Only the owner can review an active entry.
          <Button variant="outline" onClick={() => showTab("review")}>
            All suggestions
          </Button>
        </Empty>
      );
    return <Comparison data={data} fact={fact} base={base} actions={actions} />;
  }
  const proposed = data.facts.filter(needsReview);
  if (!proposed.length)
    return (
      <Empty title="No pending suggestions">
        All caught up. Find previous decisions in Activity.
        <Button
          variant="outline"
          size="sm"
          onClick={() => showTab("knowledge")}
        >
          Browse knowledge
        </Button>
      </Empty>
    );
  return (
    <div className="grid gap-4">
      <div>
        <h2>
          {proposed.length} {proposed.length === 1 ? "item" : "items"} waiting
          for review
        </h2>
        <p className="mt-1 text-muted-foreground">
          {data.canManage
            ? "Open a suggestion to check its source, then approve, correct or reject it. You choose which wording can appear in articles."
            : "Open an entry to inspect the source. The project owner can make a decision."}
        </p>
      </div>
      <FactRows facts={proposed} review={data.canManage} />
    </div>
  );
}
