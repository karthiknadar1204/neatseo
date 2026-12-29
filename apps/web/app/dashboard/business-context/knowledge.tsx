import type {
  BusinessContext,
  ContextEvidence,
  ContextFact,
  ContextVersion,
} from "@repo/contracts";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  FileText,
  History,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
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

function Filter({
  name,
  label,
  items,
}: {
  name: keyof typeof filters;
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
        aria-label={"Filter by " + name}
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
  if (item.structure) return item.structure.replaceAll("_", " ");
  if (item.provider === "notion") return "Comment";
  if (item.provider === "slack") return "Message";
  return item.location;
}

function FactRows({
  facts,
  review,
}: {
  facts: ContextFact[];
  review?: boolean;
}) {
  return (
    <Card className="gap-0 divide-y py-0">
      {facts.map((f) => {
        const origins = [
          ...new Set(f.evidence.map((e) => providerNames[e.provider])),
        ];
        const stages = [
          ...new Set(
            f.evidence.flatMap((e) => (e.stage ? [stageNames[e.stage]] : [])),
          ),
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
                  f.kind !== "feedback" && kindNames[f.kind],
                  f.product,
                  f.market,
                  f.language,
                  ...stages,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="my-1.5 line-clamp-3 text-sm leading-relaxed font-medium">
                {f.text}
              </span>
              <span className="block text-xs font-normal text-muted-foreground">
                {[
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

export function Knowledge({ data }: { data: BusinessContext }) {
  const params = useSearchParams();
  const query = (params.get("q") ?? "").trim().toLowerCase();
  const source = params.get("source");
  const matches = data.facts.filter((f) => {
    for (const key of ["product", "market", "status", "kind"] as const) {
      if (params.get(key) && params.get(key) !== f[key]) return false;
    }
    if (source && !f.evidence.some((e) => e.sourceId === source)) return false;
    return (
      !query ||
      [
        f.text,
        f.product,
        f.market,
        f.language,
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
      ].some((v) => v?.toLowerCase().includes(query))
    );
  });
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
  const choices = Object.entries(stateNames).map(([value, label]) => ({
    value,
    label,
  }));
  const feedback = matches.filter(isFeedback);
  const otherEntries = matches.filter((f) => !isFeedback(f));
  return (
    <div className="grid gap-4">
      <InputGroup className="w-full @lg:max-w-lg">
        <InputGroupInput
          type="search"
          placeholder="Search entries and evidence"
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
          name="product"
          label="All products"
          items={uniqueOptions(data.facts.map((f) => f.product))}
        />
        <Filter
          name="market"
          label="All markets"
          items={uniqueOptions(data.facts.map((f) => f.market))}
        />
        <Filter
          name="kind"
          label="All types"
          items={Object.entries(kindNames).map(([value, label]) => ({
            value,
            label,
          }))}
        />
        <Filter name="status" label="All statuses" items={choices} />
        <Filter
          name="source"
          label="All sources"
          items={data.sources.map((s) => ({
            value: s.id,
            label: providerNames[s.provider] + " · " + s.title,
          }))}
        />
        {filtered && (
          <Button variant="ghost" onClick={() => navigate(filters, "replace")}>
            <X />
            Clear filters
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {matches.length} of {data.facts.length}{" "}
        {data.facts.length === 1 ? "entry" : "entries"}
      </p>
      {feedback.length > 0 && (
        <section className="grid gap-3">
          <header>
            <h2>Feedback</h2>
            <p className="mt-1 text-muted-foreground">
              Comments are read-only. They stay separate from factual claims and
              never enter the review queue.
            </p>
          </header>
          <FactRows facts={feedback} />
        </section>
      )}
      {otherEntries.length > 0 && (
        <section className="grid gap-3">
          {feedback.length > 0 && <h2>Business information</h2>}
          <FactRows facts={otherEntries} />
        </section>
      )}
      {!matches.length && (
        <Empty title="No matching entries">
          Try another search or clear the filters.
        </Empty>
      )}
    </div>
  );
}

function Evidence({ items }: { items: ContextEvidence[] }) {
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
                {providerNames[e.provider]} · {sourceDetail(e)}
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
          <blockquote className="border-l-2 border-primary/60 pl-3 leading-relaxed whitespace-pre-wrap">
            {e.text}
          </blockquote>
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
              e.provider !== "slack" && e.provider !== "notion" && e.author,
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

function Impact({ fact, base }: { fact: ContextFact; base: string }) {
  return (
    <section className="grid gap-2.5">
      <h3>Affected articles</h3>
      {fact.articles.length ? (
        fact.articles.map((article, i) => (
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

function Version({ version }: { version: ContextVersion }) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <FactBadge status={version.status} />
        {stamp(version.at)}
        {version.reviewer && <span>· {version.reviewer}</span>}
      </div>
      <p className="leading-relaxed whitespace-pre-wrap">{version.text}</p>
    </div>
  );
}

function reviewable(f: ContextFact) {
  return (
    !isFeedback(f) &&
    (f.status === "suggested" ||
      f.status === "approved" ||
      f.status === "rejected")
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
              {f.evidence.some((item) => item.stage) && (
                <p className="text-muted-foreground">
                  Slack labels describe the message. Check the full thread for
                  limits on availability before approving a claim.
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
                <Evidence items={f.evidence} />
              </section>
              {!isFeedback(f) && <Impact fact={f} base={base} />}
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

function Comparison({
  fact,
  base,
  actions,
}: {
  fact: ContextFact;
  base: string;
  actions: ContextActions;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = fact.history[0];
  useEffect(() => {
    heading.current?.focus();
    window.scrollTo({ top: 0 });
  }, [fact.id]);
  function decide(decision: "approve" | "reject") {
    actions.submit({ action: "review", decision, id: fact.id });
  }
  return (
    <div className="grid gap-5">
      <Button
        variant="ghost"
        className="justify-self-start"
        onClick={() => showTab("review")}
      >
        <ArrowLeft />
        All suggestions
      </Button>
      <div>
        <h2 ref={heading} tabIndex={-1}>
          Review {kindNames[fact.kind].toLowerCase()}
        </h2>
        <p className="mt-1 text-muted-foreground">
          Review the source and article references before deciding.
        </p>
      </div>
      <div className="grid gap-4 @2xl:grid-cols-2">
        <Card className="p-4">
          <h3>Previous version</h3>
          {previous ? (
            <>
              <Version version={previous} />
              <Evidence items={previous.evidence} />
            </>
          ) : (
            <p className="text-muted-foreground">
              New entry. No previous version to compare.
            </p>
          )}
        </Card>
        <Card className="p-4 ring-primary/35">
          <h3>
            {fact.status === "suggested"
              ? "Suggested version"
              : "Current version"}
          </h3>
          <Version version={fact} />
          <Evidence items={fact.evidence} />
        </Card>
      </div>
      <Impact fact={fact} base={base} />
      <div className="grid gap-3 border-t pt-4">
        <p className="max-w-prose leading-relaxed text-muted-foreground">
          This decision only updates business context. Drafts, published pages
          and writing settings stay unchanged. You can revisit it in Knowledge.
        </p>
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          {fact.status !== "suggested" && (
            <span className="mr-2">
              {stateNames[fact.status]} · {stamp(fact.at)}
            </span>
          )}
          {fact.status !== "approved" && (
            <Button
              disabled={actions.pending}
              onClick={() => decide("approve")}
            >
              <Check />
              Approve
            </Button>
          )}
          {fact.status !== "rejected" && (
            <Button
              variant="outline"
              disabled={actions.pending}
              onClick={() => decide("reject")}
            >
              <X />
              Reject
            </Button>
          )}
          <Button variant="ghost" onClick={() => openProof(fact.id)}>
            View history
          </Button>
        </div>
      </div>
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
    if (!fact || !reviewable(fact) || !data.canManage)
      return (
        <Empty title="Review unavailable">
          Only the owner can review an active entry.
          <Button variant="outline" onClick={() => showTab("review")}>
            All suggestions
          </Button>
        </Empty>
      );
    return <Comparison fact={fact} base={base} actions={actions} />;
  }
  const proposed = data.facts.filter(needsReview);
  if (!proposed.length)
    return (
      <Empty title="No pending suggestions">
        New suggestions will appear here when sources change.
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
        <h2>Suggested entries</h2>
        <p className="mt-1 text-muted-foreground">
          {data.canManage
            ? "Choose an entry to compare versions and check which articles reference it."
            : "Open an entry to inspect the source. The project owner can make a decision."}
        </p>
      </div>
      <FactRows facts={proposed} review={data.canManage} />
    </div>
  );
}
