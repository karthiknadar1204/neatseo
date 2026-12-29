import { useState } from "react";
import { searchArticleReport, type ArticlePerformance } from "@repo/contracts";
import { ChartNoAxesCombined } from "lucide-react";
import Link from "next/link";
import { projectHref } from "@/app/routes";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "../modal";
import {
  amount,
  dateLabel,
  DailyTable,
  livePath,
  rate,
  useLive,
} from "../search/performance";
import { ArticleMilestones } from "../search/article-milestones";
import { ArticleStats } from "../search/records";
import { portion } from "./outcome-metrics";

function positions(current: number, previous: number) {
  const delta = previous - current;
  return delta
    ? (delta > 0 ? "Up " : "Down ") + amount(Math.abs(delta))
    : "No change";
}

function KeywordRank({ report }: { report: ArticlePerformance }) {
  const { current, best, previous } = report.history.ranking;
  const dates = new Intl.DateTimeFormat("en-US", {
    timeZone: report.timeZone,
    dateStyle: "medium",
  });
  const movement =
    current?.position != null && previous?.position != null
      ? positions(current.position, previous.position) + " since prior check"
      : null;
  return (
    <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-[13px]">
      <span className="text-muted-foreground">
        DataForSEO rank · {report.country} · {report.language}
      </span>
      {current ? (
        <span className="tabular-nums">
          {current.position !== null
            ? "#" + current.position
            : current.depth
              ? "Outside top " + current.depth
              : "No match"}
          {" on "}
          {dates.format(Date.parse(current.checkedAt))}
          {movement && " · " + movement}
          {best &&
            " · Best #" +
              best.position +
              " on " +
              dates.format(Date.parse(best.checkedAt))}
        </span>
      ) : (
        <span>No checks since publication</span>
      )}
    </div>
  );
}

export function ArticleHistory({
  report,
  path,
  owner,
  base,
}: {
  report: ArticlePerformance;
  path: string;
  owner: boolean;
  base: string;
}) {
  const [show, expand] = useState(false);
  const { history, keyword } = report;
  const { search, from, to, connected } = history;
  const endpoint =
    livePath(path + "/google/search", {}, report.url) + "&from=" + from;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: report.timeZone,
  }).format(Date.parse(report.asOf));
  const read = owner && connected && from < today;
  const direct = useLive(read ? endpoint : null, searchArticleReport);
  const days = direct?.days.length ? direct.days : search.daily;
  const term = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  const target = (query: { query: string }) =>
    query.query.toLowerCase().trim().replace(/\s+/g, " ") === term;
  const directQuery = direct?.queries.find(target);
  const query = directQuery ?? search.queries.find(target);
  const partial = direct
    ? direct.from > from
    : search.days > 0 &&
      search.days < 1 + (Date.parse(to) - Date.parse(from)) / 86400000;
  const traffic = direct?.days.length ? direct : search;
  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">Search milestones</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Google Search Console ·{" "}
            {report.newPage
              ? "Since publication"
              : "From the day after the update"}
            {partial && " · Partial history"}
            {direct === null && " · Live data unavailable"}
            {!direct && search.days > 0 && " · Saved through " + dateLabel(to)}
          </p>
        </div>
        {(owner || search.daily.length > 0) && (
          <Button size="sm" variant="outline" onClick={() => expand(true)}>
            <ChartNoAxesCombined /> Search Console history
          </Button>
        )}
      </div>
      {!connected ? (
        <p className="text-sm text-muted-foreground">
          Connect Search Console to see when this page first appears in search.
        </p>
      ) : read && direct === undefined && !days.length ? (
        <p role="status">Checking this page with Google…</p>
      ) : (
        <ArticleMilestones days={days} traffic={traffic} />
      )}
      <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-[13px]">
        <div className="grid gap-1">
          <span className="text-muted-foreground">
            Target query ·{" "}
            <span className="font-medium text-foreground">{keyword}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            {amount(report.volume)} monthly searches · Difficulty{" "}
            {amount(report.difficulty)} ·{" "}
            {report.tracked ? "Tracked" : "Untracked"}
          </span>
        </div>
        {query ? (
          <span className="tabular-nums">
            {amount(query.clicks)} clicks · {amount(query.impressions)}{" "}
            impressions · {rate(portion(query.clicks, query.impressions))} CTR ·
            Avg. position {amount(query.position)}
            {!directQuery && direct && " · Saved report"}
          </span>
        ) : (
          <span>No matching query reported</span>
        )}
      </div>
      <KeywordRank report={report} />
      {show && (
        <Modal
          title="Search Console history"
          wide
          pending={false}
          close={() => expand(false)}
        >
          <p className="text-xs text-muted-foreground">{report.url}</p>
          {direct ? (
            <ArticleStats stats={direct} keyword={keyword} />
          ) : read && direct === undefined ? (
            <p role="status">Reading this page from Search Console…</p>
          ) : (
            <>
              {owner && (
                <p role="alert">
                  Live article data is unavailable.{" "}
                  {connected
                    ? "Check again when Google has reported full days."
                    : "Connect Search Console to see page history."}
                </p>
              )}
              {owner && !connected && (
                <Link
                  href={projectHref(base, "/settings/google")}
                  className={buttonVariants({
                    variant: "outline",
                    className: "justify-self-start",
                  })}
                >
                  Connect Search Console
                </Link>
              )}
              {search.daily.length > 0 && (
                <>
                  <h3 className="font-medium">Saved page history</h3>
                  <DailyTable days={search.daily} />
                </>
              )}
            </>
          )}
        </Modal>
      )}
    </Card>
  );
}
