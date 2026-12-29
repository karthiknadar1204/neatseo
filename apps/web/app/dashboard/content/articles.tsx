"use client";

import type { ArticleDashboard, ArticleInventory } from "@repo/contracts";
import {
  ArrowUpRight,
  ArrowDownWideNarrow,
  ChevronLeft,
  ChevronRight,
  FileSearch,
  FileText,
  Search,
  Settings2,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { projectHref } from "@/app/routes";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { SectionNav } from "../section-nav";
import { amount, dateLabel } from "../search/performance";
import { articleList, filters, orders, pageOf } from "./article-list-state";
import { ArticleTable, Reviews } from "./article-rows";
import { EditorialPreferences } from "./editorial-preferences";
import { LivePages } from "./live-pages";

function update(key: "q" | "status" | "sort" | "page", value: string) {
  const url = new URL(location.href);
  if (key !== "page") url.searchParams.delete("page");
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  if (key === "q") {
    window.history.replaceState(null, "", url);
    return;
  }
  window.history.pushState(null, "", url);
  if (key === "page") window.scrollTo({ top: 0, behavior: "instant" });
}

function SearchBox({ pages, value }: { pages: boolean; value: string }) {
  return (
    <InputGroup className="min-w-0 flex-1 @xl:max-w-72">
      <InputGroupInput
        aria-label={pages ? "Search website pages" : "Search articles"}
        type="search"
        placeholder={
          pages ? "Search by title or URL" : "Search articles or keywords"
        }
        value={value}
        onChange={(event) => update("q", event.target.value)}
      />
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
    </InputGroup>
  );
}

function Pagination({ page, pages }: { page: number; pages: number }) {
  if (pages <= 1) return null;
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"
    >
      <Button
        size="sm"
        variant="outline"
        aria-label="Previous page"
        disabled={page === 1}
        onClick={() => update("page", page === 2 ? "" : String(page - 1))}
      >
        <ChevronLeft /> Previous
      </Button>
      <span aria-live="polite">
        Page {page} of {pages}
      </span>
      <Button
        size="sm"
        variant="outline"
        aria-label="Next page"
        disabled={page === pages}
        onClick={() => update("page", String(page + 1))}
      >
        Next <ChevronRight />
      </Button>
    </nav>
  );
}

function ArticleLibrary({
  data,
  base,
}: {
  data: ArticleDashboard;
  base: string;
}) {
  const params = useSearchParams();
  const {
    counts,
    filter,
    order,
    query,
    items,
    approvals,
    page,
    pages,
    manual,
  } = articleList(data, params);
  return (
    <Tabs
      value={filter.value}
      onValueChange={(key) =>
        update("status", key === "all" ? "" : String(key))
      }
      className="min-w-0 gap-4"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <TabsList
          aria-label="Filter articles"
          className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto"
        >
          {filters.map((f) => (
            <TabsTrigger
              value={f.value}
              key={f.value}
              className="h-7 grow-0 px-2 text-[13px]"
            >
              {f.label}{" "}
              <span className="text-xs text-muted-foreground tabular-nums">
                {counts[f.value]}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="flex min-w-0 flex-1 basis-72 items-center justify-end gap-2">
          <SearchBox pages={false} value={params.get("q") ?? ""} />
          <Select
            items={orders}
            value={order.value}
            onValueChange={(value) =>
              value && update("sort", value === "newest" ? "" : value)
            }
          >
            <SelectTrigger size="sm" aria-label="Sort articles">
              <ArrowDownWideNarrow className="size-3.5" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {orders.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <TabsContent value={filter.value} className="grid min-w-0 gap-5">
        {approvals.length > 0 && (
          <Reviews items={approvals} base={base} editable={data.editable} />
        )}
        {items.length > 0 && (
          <ArticleTable items={items} base={base} manual={manual} />
        )}
        {!items.length && !approvals.length && (
          <Card className="items-center gap-2 px-5 py-9 text-center">
            {query ? (
              <FileSearch className="mb-2 text-muted-foreground" />
            ) : (
              <FileText className="mb-2 text-muted-foreground" />
            )}
            <h2>{query ? "No matching articles" : filter.empty}</h2>
            {query ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => update("q", "")}
              >
                Clear search
              </Button>
            ) : filter.value !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => update("status", "")}
              >
                Show all articles
              </Button>
            ) : (
              <>
                <p className="max-w-md text-sm text-muted-foreground">
                  Articles appear here when writing starts. Find upcoming topics
                  in the queue.
                </p>
                <Link
                  className={buttonVariants({
                    variant: "outline",
                    size: "sm",
                    className: "mt-2",
                  })}
                  href={projectHref(base, "/queue")}
                >
                  View queue <ChevronRight />
                </Link>
              </>
            )}
          </Card>
        )}
        <Pagination page={page} pages={pages} />
      </TabsContent>
    </Tabs>
  );
}

const sources = {
  repo: "GitHub repository",
  bfs: "Website scan",
  sitemap: "Sitemap",
};
function WebsitePages({
  inventory,
}: {
  inventory: ArticleInventory | null | undefined;
}) {
  const params = useSearchParams();
  const value = params.get("q") ?? "";
  const query = value.trim().toLowerCase();
  if (!inventory)
    return (
      <Card className="p-5 text-sm text-muted-foreground">
        Discovered pages will appear here after the first website scan.
      </Card>
    );
  const matches = inventory.pages.filter(
    (p) =>
      !query || [p.title, p.url].some((s) => s.toLowerCase().includes(query)),
  );
  const { page, pages, items } = pageOf(matches, params.get("page"));
  return (
    <section className="grid min-w-0 gap-4" aria-label="Discovered pages">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2>
            {amount(matches.length)} {matches.length === 1 ? "page" : "pages"}{" "}
            {query ? "found" : "discovered"}
          </h2>
          <span className="text-xs text-muted-foreground">
            {sources[inventory.source]} · {dateLabel(inventory.at)}
            {inventory.truncated && " · Partial scan"}
          </span>
        </div>
        <SearchBox pages value={value} />
      </div>
      {items.length ? (
        <div className="overflow-hidden rounded-xl border">
          <Table aria-label="Website pages" className="table-fixed">
            <TableHeader className="bg-muted/40 text-xs text-muted-foreground">
              <TableRow>
                <TableHead className="pl-4">Website page</TableHead>
                <TableHead className="w-28">Type</TableHead>
                <TableHead className="w-36 pr-4 text-right @max-lg:hidden">
                  Published
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((p) => (
                <TableRow key={p.url}>
                  <TableCell className="p-4 whitespace-normal">
                    {p.exact ? (
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium wrap-anywhere hover:text-chart-1"
                      >
                        {p.title}{" "}
                        <ArrowUpRight className="inline size-3.5 text-muted-foreground" />
                      </a>
                    ) : (
                      <span className="font-medium wrap-anywhere">
                        {p.title}
                      </span>
                    )}
                    <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">
                      {!p.exact && "Inferred path · "}
                      {new URL(p.url).pathname}
                    </p>
                    {p.published && (
                      <span className="text-xs text-muted-foreground @lg:hidden">
                        {dateLabel(p.published)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-[13px] text-muted-foreground capitalize">
                    {p.kind}
                  </TableCell>
                  <TableCell className="pr-4 text-right text-[13px] text-muted-foreground @max-lg:hidden">
                    {p.published ? dateLabel(p.published) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="py-4 text-sm text-muted-foreground">
          {query
            ? "No pages match this search."
            : "No additional pages were found outside your Neatseo publications."}
        </p>
      )}
      <Pagination page={page} pages={pages} />
    </section>
  );
}

export function Articles({
  data,
  base,
  settings,
  path,
  refresh,
}: {
  data: ArticleDashboard;
  base: string;
  settings: () => void;
  path: string;
  refresh: () => void;
}) {
  const pages = useSearchParams().get("section") === "pages";
  return (
    <div className="@container grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b [&>nav]:border-b-0">
        <SectionNav
          label="Article views"
          links={[
            {
              label: "Neatseo articles",
              href: projectHref(base, "/articles"),
              active: !pages,
            },
            {
              label: "Website pages",
              href: projectHref(base, "/articles", { section: "pages" }),
              active: pages,
            },
          ]}
        />
        {data.editable && !pages && (
          <div className="flex items-center gap-1">
            <EditorialPreferences path={path} refresh={refresh} />
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground @max-xl:size-8"
              title="Writing settings"
              onClick={settings}
            >
              <Settings2 />{" "}
              <span className="@max-xl:sr-only">Writing settings</span>
            </Button>
          </div>
        )}
      </div>
      {pages ? (
        <>
          {data.editable && (
            <LivePages path={path.replace(/\/content$/, "/owner")} />
          )}
          <WebsitePages inventory={data.inventory} />
        </>
      ) : (
        <ArticleLibrary data={data} base={base} />
      )}
    </div>
  );
}
