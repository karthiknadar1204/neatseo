import { evidencePassages } from "@repo/contracts";
import type { ArticleDetail, EvidenceSheet } from "@repo/contracts";
import { BookText, Search } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { time } from "../providers/format";
import { dateLabel } from "../search/performance";
import { Reference } from "./reference";

export function supportingPassages(ids: string[], sheet: EvidenceSheet) {
  return [
    ...evidencePassages(sheet.facts).filter((fact) => ids.includes(fact.id)),
    ...sheet.site.pages
      .filter((p) => ids.includes("S" + p.n))
      .map((p) => ({
        id: "S" + p.n,
        claim: p.title || p.url,
        url: p.url,
        quote: p.says.join(" · ") || p.snippet,
        kind: "Website",
        date: null,
      })),
  ];
}

export function Passages({
  rows,
}: {
  rows: ReturnType<typeof supportingPassages>;
}) {
  return (
    <ul className="divide-y">
      {rows.map((fact) => (
        <li className="grid gap-3 py-5 first:pt-0 last:pb-0" key={fact.id}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">{fact.id}</Badge>
            <Reference url={fact.url} />
            {[fact.kind.replaceAll("_", " "), fact.date && dateLabel(fact.date)]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <p className="text-[15px] leading-relaxed font-medium text-pretty">
            {fact.claim}
          </p>
          {fact.quote && (
            <blockquote className="rounded-r-lg border-l-2 border-chart-1/40 bg-muted/50 px-4 py-3 text-[13px] leading-6 text-muted-foreground">
              {fact.quote}
            </blockquote>
          )}
        </li>
      ))}
    </ul>
  );
}

const pageSize = 6;

function VerifiedPassages({ sheet }: { sheet: EvidenceSheet }) {
  const passages = evidencePassages(sheet.facts);
  const [query, search] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const term = query.trim().toLowerCase();
  const facts = term
    ? passages.filter((f) =>
        [f.id, f.quote, f.claim, f.kind, f.url]
          .join(" ")
          .toLowerCase()
          .includes(term),
      )
    : passages;
  return (
    <div className="grid gap-4">
      <InputGroup>
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label="Search evidence"
          placeholder="Search facts, quotes or sources"
          value={query}
          onChange={(event) => {
            search(event.target.value);
            setLimit(pageSize);
          }}
        />
      </InputGroup>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2>Verified passages</h2>
        <span aria-live="polite" className="text-xs text-muted-foreground">
          {Math.min(limit, facts.length)} of {facts.length}{" "}
          {term ? "matching passages" : "passages"} · {sheet.facts.length}{" "}
          distinct facts
        </span>
      </div>
      {facts.length ? (
        <Passages rows={facts.slice(0, limit)} />
      ) : (
        <p className="text-muted-foreground">
          {term
            ? "No passages match this search."
            : "No verified passages yet."}
        </p>
      )}
      {facts.length > limit && (
        <Button
          className="justify-self-center"
          variant="outline"
          onClick={() => setLimit(limit + pageSize)}
        >
          Show more passages ({facts.length - limit} remaining)
        </Button>
      )}
    </div>
  );
}

function WritingGuide({
  writing,
}: {
  writing: NonNullable<ArticleDetail["writing"]>;
}) {
  return (
    <DetailSheet>
      <SheetTrigger render={<Button variant="outline" size="sm" />}>
        <BookText />
        Writing guidance
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Writing guidance</SheetTitle>
          <SheetDescription>
            {writing.repositorySha
              ? "Repository revision " + writing.repositorySha.slice(0, 12)
              : "Style references for this draft"}
          </SheetDescription>
        </DetailHeader>
        <DetailBody>
          {writing.houseRules && (
            <section className="grid gap-2">
              <h3>House rules</h3>
              <p className="whitespace-pre-wrap">{writing.houseRules}</p>
            </section>
          )}
          {writing.voice && (
            <section className="grid gap-2">
              <h3>Voice</h3>
              <p>{writing.voice}</p>
            </section>
          )}
          {writing.skills?.map((rule) => (
            <section key={rule.path} className="grid gap-2 border-t pt-4">
              <h3>{rule.path}</h3>
              <p className="whitespace-pre-wrap">{rule.text}</p>
            </section>
          ))}
          {writing.examples?.map((example) => (
            <section key={example.url} className="grid gap-2 border-t pt-4">
              <h3>
                <Reference url={example.url}>
                  {example.title || example.url}
                </Reference>
              </h3>
              {example.reason && (
                <p className="text-muted-foreground">{example.reason}</p>
              )}
              <p className="whitespace-pre-wrap">{example.text}</p>
            </section>
          ))}
          {writing.siteCopy && (
            <section className="grid gap-2 border-t pt-4">
              <h3>Website copy</h3>
              <p className="whitespace-pre-wrap">{writing.siteCopy}</p>
            </section>
          )}
          {!writing.examples?.length && !writing.siteCopy && (
            <p className="text-muted-foreground">
              No site writing sample was recorded for this run.
            </p>
          )}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

function SourcePages({ sheet }: { sheet: EvidenceSheet }) {
  return (
    <div className="grid gap-5">
      <section className="grid gap-3">
        <h2>Source pages ({sheet.sources.length})</h2>
        {sheet.sources.length === 0 && (
          <p className="text-muted-foreground">No source pages recorded yet.</p>
        )}
        {sheet.sources.map((r, i) => (
          <div key={i} className="grid gap-1">
            <Reference url={r.url}>{r.title || r.host}</Reference>
            <p className="text-xs text-muted-foreground">
              {[
                r.type,
                r.date && dateLabel(r.date),
                r.wordCount > 0 && r.wordCount.toLocaleString() + " words",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        ))}
      </section>
      {sheet.unread.length > 0 && (
        <section className="grid gap-3 border-t pt-5">
          <h2>Pages unavailable ({sheet.unread.length})</h2>
          {sheet.unread.map((r, i) => (
            <div key={i}>
              <Reference url={r.url}>{r.url}</Reference>
              <p className="text-muted-foreground">
                {r.reason} · {r.why}
              </p>
            </div>
          ))}
        </section>
      )}
      {!!sheet.rejected?.length && (
        <section className="grid gap-3 border-t pt-5">
          <h2>Excluded passages ({sheet.rejected.length})</h2>
          {sheet.rejected.map((r, i) => (
            <div key={i} className="grid gap-1">
              <span className="font-medium">{r.reason}</span>
              <blockquote className="border-l-2 pl-3 text-muted-foreground">
                {r.quote}
              </blockquote>
              <Reference url={r.url} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function SearchResults({ sheet }: { sheet: EvidenceSheet }) {
  return (
    <div className="grid gap-5">
      {sheet.organic.length > 0 && (
        <section className="grid gap-2">
          <h2>Search results for “{sheet.keyword}”</h2>
          {sheet.organic.map((r, i) => (
            <div className="flex items-baseline gap-3" key={i}>
              <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">
                {r.position}
              </span>
              <Reference url={r.url}>{r.title || r.domain}</Reference>
            </div>
          ))}
        </section>
      )}
      {sheet.peopleAlsoAsk.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h2>People also ask</h2>
          {sheet.peopleAlsoAsk.map((q, i) => (
            <p key={i}>{q}</p>
          ))}
        </section>
      )}
      {sheet.relatedSearches.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h2>Related searches</h2>
          <ul className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {sheet.relatedSearches.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </section>
      )}
      {sheet.coverage.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h2>Competitor coverage</h2>
          {sheet.coverage.map((item, i) => (
            <div key={i} className="flex items-baseline justify-between gap-3">
              <span>{item.topic}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {item.sources} {item.sources === 1 ? "source" : "sources"}
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function SiteEvidence({ site }: { site: EvidenceSheet["site"] }) {
  return (
    <div className="grid gap-5">
      <section className="grid gap-2">
        <h2>{site.name}</h2>
        <p>{site.about}</p>
        {site.alreadyRanks && (
          <Reference url={site.alreadyRanks.url}>
            Ranking at position {site.alreadyRanks.position}
          </Reference>
        )}
        {site.ownerFacts.map((s, i) => (
          <p key={i}>{s}</p>
        ))}
      </section>
      {site.pages.map((p, i) => (
        <section key={i} className="grid gap-1 border-t pt-4">
          <h3>
            <Badge variant="secondary">S{p.n}</Badge>{" "}
            <Reference url={p.url}>{p.title || p.url}</Reference>
          </h3>
          <p className="text-muted-foreground">{p.why}</p>
          {p.says.map((s, j) => (
            <p key={j}>{s}</p>
          ))}
        </section>
      ))}
      {site.queries.length > 0 && (
        <section className="grid gap-3 border-t pt-4">
          <h2>Search Console queries</h2>
          {site.queries.map((q, i) => (
            <div
              key={i}
              className="flex flex-wrap items-baseline justify-between gap-x-3"
            >
              <span>{q.query}</span>
              <span className="text-xs text-muted-foreground">
                {q.impressions.toLocaleString()} impressions · Position{" "}
                {q.position}
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export function Evidence({
  sheet,
  writing,
}: {
  sheet: EvidenceSheet;
  writing?: ArticleDetail["writing"];
}) {
  const hasSearch = [
    sheet.organic,
    sheet.peopleAlsoAsk,
    sheet.relatedSearches,
    sheet.coverage,
  ].some((items) => items.length > 0);
  return (
    <section className="grid min-w-0 gap-5 leading-relaxed wrap-anywhere">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 basis-60 gap-1.5">
          {sheet.intent && (
            <p>
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                Search intent
              </span>
              {sheet.intent}
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Retrieved {time(sheet.retrievedAt)}
            {sheet.revalidatedAt && " · Rechecked " + time(sheet.revalidatedAt)}
            {sheet.medianWords > 0 &&
              " · Median length " +
                sheet.medianWords.toLocaleString() +
                " words"}
          </p>
        </div>
        {writing && <WritingGuide writing={writing} />}
      </div>
      <Tabs defaultValue="facts" className="min-w-0 gap-5">
        <div className="overflow-x-auto">
          <TabsList
            aria-label="Evidence type"
            className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto"
          >
            <TabsTrigger value="facts">Facts</TabsTrigger>
            <TabsTrigger value="sources">Sources</TabsTrigger>
            {hasSearch && <TabsTrigger value="search">Search</TabsTrigger>}
            <TabsTrigger value="website">Website</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="facts" keepMounted>
          <VerifiedPassages sheet={sheet} />
        </TabsContent>
        <TabsContent value="sources">
          <SourcePages sheet={sheet} />
        </TabsContent>
        {hasSearch && (
          <TabsContent value="search">
            <SearchResults sheet={sheet} />
          </TabsContent>
        )}
        <TabsContent value="website">
          <SiteEvidence site={sheet.site} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
