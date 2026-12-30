import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileText,
  Globe,
  Link2,
  Search,
  UsersRound,
} from "lucide-react";
import {
  projectHref,
  sourceCsv,
  sourceGroups,
  type SourceGroup,
  type VisibilityData,
  type VisibilitySample,
} from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Export } from "../insights/sources/controls";
import { time } from "../dashboard/providers/format";
import { AnswerHistory } from "./results";
import { Choice } from "./planner-fields";
import { useSearchEvidence } from "./search-evidence";

type Props = {
  base: string;
  path: string;
  data: VisibilityData;
  samples: VisibilitySample[];
  inspect: (sample: VisibilitySample) => void;
};
const share = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const number = new Intl.NumberFormat("en");
const views = [
  { value: "owned", label: "Your pages" },
  { value: "pages", label: "Other pages" },
  { value: "domains", label: "Sites" },
] as const;
type View = (typeof views)[number]["value"];
const shortPage = (url: string) =>
  url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
const percentage = (n: number, total: number) =>
  total ? (n && n / total < 0.001 ? "<0.1%" : share.format(n / total)) : "—";

function Referral({ data, path, base }: Pick<Props, "data" | "path" | "base">) {
  const { from, to } = data;
  const { data: report, reload } = useSearchEvidence({ path, from, to });
  if (report === undefined) return <Skeleton className="h-9 w-24" />;
  if (!report)
    return (
      <Button
        variant="link"
        className="justify-self-start px-0"
        onClick={reload}
      >
        Retry GA4
      </Button>
    );
  const analytics = report.analytics;
  if (!analytics)
    return (
      <Link
        href={projectHref(base, "/settings/google")}
        className="inline-flex items-center gap-1 text-sm underline underline-offset-4"
      >
        Connect GA4 <ArrowUpRight className="size-3.5" />
      </Link>
    );
  return (
    <>
      <Link
        className="text-[1.75rem] font-semibold tracking-tight hover:underline"
        href={projectHref(base, "/sources", { view: "traffic", from, to })}
      >
        {analytics.days ? number.format(analytics.sessions) : "—"}
      </Link>
      <span className="text-xs text-muted-foreground">
        {analytics.days
          ? "All channels through " + analytics.through
          : "Awaiting completed days"}
        {analytics.syncFailed
          ? " · Sync failed"
          : analytics.limited
            ? " · Limited data"
            : ""}
      </span>
    </>
  );
}

function PageLink({ row }: { row: SourceGroup }) {
  if (!row.page)
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        <Globe className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{row.domain}</span>
      </span>
    );
  const display = shortPage(row.page);
  return (
    <a
      href={row.page}
      title={row.page}
      target="_blank"
      rel="noreferrer"
      className="group grid min-w-0 gap-0.5 hover:underline underline-offset-4"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">{row.title || display}</span>
        <ArrowUpRight className="size-3 shrink-0 text-muted-foreground group-hover:text-primary" />
      </span>
      {row.title && (
        <span className="truncate text-xs text-muted-foreground">
          {display}
        </span>
      )}
    </a>
  );
}

function CitationList({
  groups,
  samples,
  inspect,
  total,
  sites,
}: { groups: SourceGroup[]; total: number; sites: boolean } & Pick<
  Props,
  "samples" | "inspect"
>) {
  const [expanded, expand] = useState<string>();
  const [limit, more] = useState(20);
  const answers = useMemo(
    () => new Map(samples.map((s) => [s.checkId, s])),
    [samples],
  );
  return (
    <>
      <div className="min-w-0 overflow-hidden rounded-xl border">
        <Table className="table-fixed text-sm tabular-nums">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{sites ? "Site" : "Page"}</TableHead>
              <TableHead className="hidden w-28 md:table-cell">
                {sites ? "Pages" : "Questions"}
              </TableHead>
              <TableHead className="w-[4.8rem] text-right sm:w-28">
                Cited in
              </TableHead>
              <TableHead className="hidden w-32 text-right sm:table-cell">
                {sites ? "Citation share" : "Mentions you"}
              </TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Show answers</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.slice(0, limit).map((row) => {
              const open = expanded === row.key;
              const entries = [
                ...new Set(row.citations.map((c) => c.checkId)),
              ].flatMap((id) => answers.get(id) ?? []);
              const first = entries[0];
              const expandRow = () => expand(open ? undefined : row.key);
              return (
                <Fragment key={row.key}>
                  <TableRow data-state={open ? "selected" : undefined}>
                    <TableCell className="overflow-hidden py-3 font-medium">
                      {sites ? (
                        <button
                          className="flex w-full cursor-pointer items-center overflow-hidden hover:underline"
                          onClick={expandRow}
                          aria-expanded={open}
                        >
                          <PageLink row={row} />
                        </button>
                      ) : (
                        <PageLink row={row} />
                      )}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {sites ? row.pages : row.questions}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="link"
                        className="h-7 px-0 text-foreground"
                        disabled={!first}
                        aria-label={"Latest answer for " + row.key}
                        onClick={() => first && inspect(first)}
                      >
                        {row.answers}
                        <span className="hidden sm:inline">
                          {row.answers === 1 ? "answer" : "answers"}
                        </span>
                      </Button>
                    </TableCell>
                    <TableCell className="hidden text-right sm:table-cell">
                      {sites ? (
                        <span className="grid justify-items-end gap-1">
                          {percentage(row.citations.length, total)}
                          {total > 0 && (
                            <span
                              aria-hidden
                              className="flex h-1 w-16 overflow-hidden rounded-full bg-muted"
                            >
                              <span
                                className="rounded-full bg-chart-1"
                                style={{
                                  width:
                                    (row.citations.length / total) * 100 + "%",
                                }}
                              />
                            </span>
                          )}
                        </span>
                      ) : (
                        row.mentioned + " / " + row.answers
                      )}
                    </TableCell>
                    <TableCell className="px-0 text-right">
                      <Button
                        size="icon-sm"
                        aria-label={
                          (open ? "Hide" : "Show") + " answers for " + row.key
                        }
                        aria-expanded={open}
                        variant="ghost"
                        onClick={expandRow}
                      >
                        {open ? <ChevronDown /> : <ChevronRight />}
                      </Button>
                    </TableCell>
                  </TableRow>
                  {open && (
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell colSpan={5} className="whitespace-normal p-4">
                        <div className="grid min-w-0 grid-cols-1 gap-3">
                          {sites &&
                            sourceGroups(row.citations, { view: "pages" }).map(
                              (page) => <PageLink key={page.key} row={page} />,
                            )}
                          <div className="divide-y">
                            {entries.map((s) => (
                              <button
                                key={s.checkId}
                                onClick={() => inspect(s)}
                                className="grid w-full cursor-pointer gap-1 py-3 text-left hover:text-primary"
                              >
                                <span className="text-xs text-muted-foreground">
                                  {s.assistant} · {time(s.createdAt)} ·{" "}
                                  {s.mentions ? "Mentions you" : "No mention"}
                                </span>
                                <span className="break-words whitespace-normal">
                                  {s.question}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {limit < groups.length && (
        <Button variant="outline" onClick={() => more(limit + 20)}>
          Show more
        </Button>
      )}
    </>
  );
}

export function Citations({ data, samples, base, path, inspect }: Props) {
  const citations = data.sourceReport?.citations ?? [];
  const owned = citations.filter((c) => c.owned);
  const external = citations.filter((c) => !c.owned);
  const complete = samples.filter((s) => s.citations);
  const counts = {
    owned: new Set(owned.map((c) => c.page)).size,
    pages: new Set(external.map((c) => c.page)).size,
    domains: new Set(citations.map((c) => c.domain)).size,
  };
  const [view, select] = useState<View>(counts.owned ? "owned" : "pages");
  const [term, search] = useState("");
  const [filter, filterBy] = useState("all");
  const [sort, order] = useState("most");
  const list = view === "pages" ? external : citations;
  const groups = sourceGroups(
    filter === "rivals"
      ? list.filter((c) => c.rivals.length || c.rivalDomains.length)
      : list,
    {
      view,
      q: term,
      presence:
        filter === "missing"
          ? "missed"
          : filter === "mentioned"
            ? "mentioned"
            : undefined,
    },
  );
  if (sort === "recent")
    groups.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  const card =
    "grid min-w-0 content-start gap-1.5 p-4 tabular-nums shadow-none";
  const label =
    "inline-flex items-center gap-2 text-[13px] font-medium text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0";
  const usable = samples.filter((s) => s.answered).length;
  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-6 text-sm"
      aria-label="Citation report"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className={card}>
          <h3 className={label}>
            <Link2 />
            Your share of citations
          </h3>
          <span className="text-[1.75rem] font-semibold tracking-tight">
            {percentage(owned.length, citations.length)}
          </span>
          <span className="text-xs text-muted-foreground">
            {citations.length
              ? owned.length + " of " + citations.length + " page citations"
              : "No citations to compare"}
          </span>
        </Card>
        <Card className={card}>
          <h3 className={label}>
            <FileText />
            Your pages cited
          </h3>
          <span className="text-[1.75rem] font-semibold tracking-tight">
            {complete.length ? counts.owned : "—"}
          </span>
          <span className="text-xs text-muted-foreground">
            {usable
              ? complete.length +
                " of " +
                usable +
                " answers with complete sources"
              : "No usable answers yet"}
          </span>
        </Card>
        <Card className={card}>
          <h3 className={label}>
            <UsersRound />
            Visits from AI assistants
          </h3>
          <Referral data={data} base={base} path={path} />
        </Card>
      </div>
      {citations.length ? (
        <Tabs
          value={view}
          onValueChange={(v) => {
            select(v as View);
            filterBy("all");
            search("");
          }}
          className="min-w-0 gap-4"
        >
          <div className="overflow-x-auto border-b pb-px">
            <TabsList
              variant="line"
              aria-label="Cited pages and sites"
              className="gap-3 p-0 sm:gap-5"
            >
              {views.map((v) => (
                <TabsTrigger
                  className="px-0 pb-2 text-xs data-active:after:bottom-0! sm:text-sm"
                  value={v.value}
                  key={v.value}
                >
                  {v.label}
                  <span className="text-xs text-muted-foreground">
                    {counts[v.value]}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent
            key={view}
            value={view}
            className="grid min-w-0 grid-cols-1 gap-3"
          >
            {counts[view] > 0 && (
              <div className="flex min-w-0 flex-wrap gap-2">
                <div className="relative min-w-0 grow basis-60">
                  <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="Search citations"
                    className="pl-9"
                    placeholder="Search pages, domains or questions"
                    value={term}
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
                <Choice
                  compact
                  label="Brand presence"
                  value={filter}
                  change={filterBy}
                  options={[
                    { value: "all", label: "All answers" },
                    { value: "mentioned", label: "Mentions you" },
                    { value: "missing", label: "Without you" },
                    { value: "rivals", label: "Competitors" },
                  ]}
                />
                <Choice
                  compact
                  label="Sort citations"
                  value={sort}
                  change={order}
                  options={[
                    { value: "most", label: "Most cited" },
                    { value: "recent", label: "Most recent" },
                  ]}
                />
                {!!groups.length && (
                  <Export csv={sourceCsv(groups)} view={view} />
                )}
              </div>
            )}
            {groups.length ? (
              <CitationList
                key={[view, term, filter, sort].join(":")}
                groups={groups}
                total={citations.length}
                sites={view === "domains"}
                samples={samples}
                inspect={inspect}
              />
            ) : (
              <div className="py-8 text-center text-muted-foreground">
                {counts[view]
                  ? "No results. Try a different search or filter."
                  : "No links to your pages in this sample."}
              </div>
            )}
          </TabsContent>
        </Tabs>
      ) : (
        <p className="border-y py-6 text-muted-foreground">
          {complete.length
            ? "No pages were cited in the complete captures."
            : "No complete citations yet. Open a check below to see what the provider returned."}
        </p>
      )}
      <AnswerHistory samples={samples} inspect={inspect} initial={4} />
    </section>
  );
}
