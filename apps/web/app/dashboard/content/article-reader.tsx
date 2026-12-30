import { stepTitle } from "@repo/contracts";
import type {
  ArticleDetail,
  ArticleDraft,
  ArticleVisual,
  EvidenceSheet,
  EvidenceUnread,
} from "@repo/contracts";
import type { ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ProviderRequests } from "../providers/requests";
import { time, usd } from "../providers/format";
import { Facts } from "../search/research/history";
import { supportingPassages } from "./article-evidence";
import { Reference } from "./reference";

export { Evidence } from "./article-evidence";
export { Plan } from "./article-plan";

function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="min-w-0 border-t pt-3">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <div className="mt-3 grid min-w-0 gap-3">{children}</div>
    </details>
  );
}

export function Support({
  ids,
  sheet,
}: {
  ids: string[];
  sheet: EvidenceSheet | null;
}) {
  if (!sheet || !ids.length) return null;
  const rows = supportingPassages(ids, sheet);
  if (!rows.length) return null;
  return (
    <Details title={"Supporting facts · " + rows.length}>
      {rows.map((f) => (
        <div className="grid gap-1" key={f.id}>
          <p>
            <Badge variant="secondary">{f.id}</Badge> {f.claim}
          </p>
          {f.quote && (
            <blockquote className="border-l-2 pl-3 text-muted-foreground">
              {f.quote}
            </blockquote>
          )}
          <Reference url={f.url} />
        </div>
      ))}
    </Details>
  );
}

function Illustration({
  item,
  sheet,
}: {
  item: ArticleVisual;
  sheet: EvidenceSheet | null;
}) {
  return (
    <figure className="grid gap-2.5 text-[13px]">
      <picture>
        <img
          className="max-h-[50vh] w-full rounded-xl bg-muted/40 object-contain"
          alt={item.alt}
          src={
            "data:image/svg+xml;charset=utf-8," + encodeURIComponent(item.svg)
          }
        />
      </picture>
      {item.caption && (
        <figcaption className="text-muted-foreground">
          {item.caption}
        </figcaption>
      )}
      <Details
        title={item.kind === "fallback" ? "Fallback cover" : "Image details"}
      >
        <p>Alternative text · {item.alt}</p>
        <Support ids={item.factIds} sheet={sheet} />
      </Details>
    </figure>
  );
}

export function Draft({
  draft,
  sheet,
}: {
  draft: ArticleDraft;
  sheet: EvidenceSheet | null;
}) {
  const { markdown, figures, cover, citations, warnings } = draft;
  return (
    <article className="mx-auto grid w-full max-w-[43rem] min-w-0 gap-7">
      {warnings.length > 0 && (
        <Details title={"Drafting notes (" + warnings.length + ")"}>
          {warnings.map((text, i) => (
            <p className="text-sm text-muted-foreground" key={i}>
              {text}
            </p>
          ))}
        </Details>
      )}
      {cover && <Illustration item={cover} sheet={sheet} />}
      <div className="grid min-w-0 grid-cols-1 gap-5 text-base leading-[1.78] tracking-[-0.005em] wrap-anywhere [&_p]:text-pretty text-foreground/90 sm:text-[17px] [&_h2]:text-foreground [&_h3]:text-foreground [&_blockquote]:border-l-2 [&_blockquote]:border-primary/60 [&_blockquote]:pl-5 [&_blockquote]:text-muted-foreground [&_code]:whitespace-pre-wrap [&_h2]:mt-6 [&_h2]:text-[1.5rem] [&_h2]:leading-tight [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-balance [&_h3]:mt-3 [&_h3]:text-xl [&_h3]:leading-snug [&_li]:ps-1 [&_li]:marker:text-muted-foreground [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_ul]:list-disc [&_ul]:pl-6">
        <Markdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          disallowedElements={["img", "input"]}
          components={{
            h1: () => null,
            a: ({ href, children }) =>
              href ? <Reference url={href}>{children}</Reference> : children,
            h2: ({ children }) => (
              <>
                <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
                  {children}
                </h2>
                {figures
                  .filter((f) => f.heading === children)
                  .map((item, i) => (
                    <Illustration key={i} item={item} sheet={sheet} />
                  ))}
              </>
            ),
            table: ({ children }) => (
              <Table className="min-w-96 [&_td]:whitespace-normal [&_th]:whitespace-normal">
                {children}
              </Table>
            ),
            thead: ({ children }) => <TableHeader>{children}</TableHeader>,
            tbody: ({ children }) => <TableBody>{children}</TableBody>,
            th: ({ children }) => <TableHead>{children}</TableHead>,
            tr: ({ children }) => <TableRow>{children}</TableRow>,
            td: ({ children }) => <TableCell>{children}</TableCell>,
          }}
        >
          {markdown}
        </Markdown>
      </div>
      {citations.length > 0 && (
        <section className="grid gap-4 border-t pt-5">
          <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
            Links and citations
          </h2>
          {citations.map((c, i) => (
            <div className="grid gap-2" key={i}>
              <p className="text-xs text-muted-foreground">
                {c.internal ? "Internal link" : "Citation"} · {c.section}
              </p>
              <Reference url={c.url}>{c.title || c.url}</Reference>
              <Support ids={c.factIds} sheet={sheet} />
            </div>
          ))}
        </section>
      )}
    </article>
  );
}

function Unread({ rows }: { rows: EvidenceUnread[] }) {
  if (!rows.length) return null;
  return (
    <Details title={"Pages unavailable · " + rows.length}>
      {rows.map((r, i) => (
        <div key={i}>
          <Reference url={r.url}>{r.url}</Reference>
          <p className="text-muted-foreground">
            {r.reason} · {r.why}
          </p>
        </div>
      ))}
    </Details>
  );
}

export function Receipts({
  article,
  tracePath,
  initialFilter,
}: {
  initialFilter: string;
  article: ArticleDetail;
  tracePath: string | null;
}) {
  return (
    <section className="grid gap-4">
      <Facts
        rows={[
          ["Started", time(article.createdAt)],
          ["Updated", time(article.updatedAt)],
          [
            "Recorded cost",
            article.receipts.length ? usd(article.costMicros) : "—",
          ],
        ]}
      />
      {!article.evidence && <Unread rows={article.unread} />}
      {article.receipts.length === 0 ? (
        <p className="text-muted-foreground">No provider receipts yet.</p>
      ) : (
        <ProviderRequests
          path={tracePath}
          initialFilter={initialFilter}
          receipts={article.receipts.map((r) => ({
            ...r,
            key: r.step,
            label: stepTitle(r.step),
            cached: false,
          }))}
        />
      )}
    </section>
  );
}
