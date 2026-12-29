"use client";

import {
  keywordMarketCode,
  projectHref,
  searchEvidence,
  type GoogleSearchEvidence,
} from "@repo/contracts";
import { ArrowRight, FileSearch, Globe, UsersRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

type Props = {
  base: string;
  path: string;
  from: string;
  to: string;
  market?: string;
};
type Overviews = GoogleSearchEvidence["overviews"];
const amounts = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const percents = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const outcomes = {
  cited: "Site cited",
  missed: "Other sources",
  absent: "No Overview",
  failed: "Check failed",
  unknown: "Unknown",
};

function TermDetails({ terms }: { terms: Overviews }) {
  return (
    <DetailSheet>
      <SheetTrigger render={<Button size="xs" variant="outline" />}>
        View terms
        <ArrowRight />
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Google AI Overviews</SheetTitle>
          <SheetDescription>
            The latest confirmed result for each term, market and language.
            Times are UTC. Failed attempts leave earlier observations intact.
          </SheetDescription>
        </DetailHeader>
        <DetailBody>
          <p>
            {terms.cited} of {terms.shown} Overviews cited the site.{" "}
            {terms.failedAttempts} failed attempts. Unchecked terms and
            incomplete captures have no effect on either rate.
          </p>
          <ul className="divide-y">
            {terms.latest.map((t) => (
              <li
                key={JSON.stringify([t.country, t.language, t.keyword])}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium">{t.keyword}</p>
                  <p className="text-xs text-muted-foreground">
                    {t.country} · {t.language} ·{" "}
                    {t.checkedAt.slice(0, 16).replace("T", " ")}
                  </p>
                </div>
                <Badge
                  variant={t.outcome === "cited" ? "default" : "secondary"}
                >
                  {outcomes[t.outcome]}
                </Badge>
              </li>
            ))}
          </ul>
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

const stat = "text-2xl font-medium tracking-tight text-foreground tabular-nums";
const linkClass = buttonVariants({
  variant: "link",
  size: "xs",
  className: "h-auto px-0",
});
function Results({
  base,
  from,
  to,
  market,
  results,
}: { results: GoogleSearchEvidence } & Omit<Props, "path">) {
  const { overviews: terms, search, analytics } = results;
  const keywordCountry = market && keywordMarketCode(market);
  const rankings = projectHref(base, "/analytics", {
    section: "keywords",
    from,
    to,
    ...(keywordCountry ? { keywordCountry } : {}),
  });
  return (
    <Card className="grid grid-cols-1 gap-0 divide-y p-0 text-sm leading-relaxed text-muted-foreground xl:grid-cols-3 xl:divide-x xl:divide-y-0">
      <div className="grid content-start gap-2 p-5">
        <h3 className="flex items-center gap-2 font-medium text-foreground">
          <Globe className="size-4" />
          Google AI Overviews
        </h3>
        {!terms.tracked ? (
          <p>
            Track keywords in Rankings to see how often Google shows an Overview
            and cites your site{market ? " in this market" : ""}.
          </p>
        ) : (
          <>
            {terms.citationRate !== null ? (
              <p>
                <span className={stat}>
                  {percents.format(terms.citationRate)}
                </span>{" "}
                cited your site ({terms.cited} of {terms.shown})
              </p>
            ) : (
              <p>
                {terms.absent
                  ? "No Overviews appeared in confirmed checks."
                  : "No confirmed checks in this period."}
              </p>
            )}
            {terms.appearanceRate !== null && (
              <p>
                Appearance rate {percents.format(terms.appearanceRate)} ·{" "}
                {terms.shown} shown · {terms.absent} absent
              </p>
            )}
            <p className="text-xs">
              {terms.tracked} tracked · {terms.failed} failed · {terms.unknown}{" "}
              unknown
            </p>
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {terms.latest.length > 0 && <TermDetails terms={terms} />}
          <Link className={linkClass} href={rankings}>
            Rankings
            <ArrowRight />
          </Link>
        </div>
      </div>
      <div className="grid content-start gap-2 p-5">
        <h3 className="flex items-center gap-2 font-medium text-foreground">
          <FileSearch className="size-4" />
          Google AI search
        </h3>
        {search && search.impressions !== null ? (
          <>
            <p>
              <span className={stat}>{amounts.format(search.impressions)}</span>{" "}
              impressions
            </p>
            <p>
              {amounts.format(search.clicks!)} clicks ·{" "}
              {search.ctr === null
                ? "CTR needs impressions"
                : percents.format(search.ctr) + " CTR"}
            </p>
            <p className="text-xs">
              Included in overall Search Console totals. Reported through{" "}
              {search.through}
              {search.preliminary ? " · Preliminary" : ""}.
            </p>
          </>
        ) : (
          <p>
            {search
              ? "Search Console has no AI performance data for these dates. Coverage depends on Google and the latest import."
              : "Connect Search Console to measure impressions and clicks from Google’s AI features."}
          </p>
        )}
        {search?.syncFailed && <p>The last Search Console sync failed.</p>}
        <Link
          className={linkClass + " justify-self-start"}
          href={projectHref(base, "/analytics", { from, to })}
        >
          Search Console
          <ArrowRight />
        </Link>
      </div>
      <div className="grid min-w-0 content-start gap-2 p-5">
        <h3 className="flex items-center gap-2 font-medium text-foreground">
          <UsersRound className="size-4" />
          AI referrals in GA4
        </h3>
        {!analytics?.days ? (
          <p>
            {analytics
              ? "No session data for these dates. GA4 imports completed days."
              : "Connect a matching GA4 web stream to see visits and key events from identifiable AI sources."}
          </p>
        ) : (
          <>
            <p>
              <span className={stat}>{amounts.format(analytics.sessions)}</span>{" "}
              sessions · {amounts.format(analytics.keyEvents)} key events
            </p>
            {!!analytics.pages.length && (
              <ul className="divide-y text-xs">
                {analytics.pages.map((r) => (
                  <li
                    className="flex justify-between gap-2 py-1.5"
                    key={JSON.stringify([r.source, r.page])}
                  >
                    <span className="min-w-0 wrap-anywhere">
                      {r.source} · {r.page}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {amounts.format(r.sessions)} visits
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs">
              Through {analytics.through}. Visits with missing sources stay
              unattributed.
              {analytics.limited ? " Google limited this report." : ""}
            </p>
          </>
        )}
        {analytics?.syncFailed && <p>The last GA4 sync failed.</p>}
        <Link
          className={linkClass + " justify-self-start"}
          href={projectHref(base, "/sources", { view: "traffic", from, to })}
        >
          Traffic
          <ArrowRight />
        </Link>
      </div>
    </Card>
  );
}

export function useSearchEvidence({
  path,
  from,
  to,
  market,
}: Omit<Props, "base">) {
  const query = new URLSearchParams({ from, to });
  if (market) query.set("market", market);
  const url = path + "/google/visibility?" + query;
  const [response, setResponse] = useState<{
    url: string;
    data: GoogleSearchEvidence | null;
  }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const res = await fetch(url, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) return null;
      return searchEvidence.parse(await res.json());
    }
    void load()
      .catch(() => null)
      .then((data) => {
        if (!controller.signal.aborted) setResponse({ url, data });
      });
    return () => controller.abort();
  }, [url, retry]);
  return {
    data: response?.url === url ? response.data : undefined,
    reload: () => {
      setResponse(undefined);
      setRetry((x) => x + 1);
    },
  };
}

export function SearchEvidence({ base, path, from, to, market }: Props) {
  const { data, reload } = useSearchEvidence({ path, from, to, market });
  return (
    <section
      aria-label="Google visibility and referrals"
      className="grid gap-3"
    >
      <div>
        <h2 className="font-medium">Search and referrals</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Keyword checks are samples. Search Console and GA4 measure the whole
          site across all markets.
        </p>
      </div>
      {data === undefined ? (
        <Skeleton
          className="h-44 w-full"
          role="status"
          aria-label="Loading search and referral data"
        />
      ) : data ? (
        <Results
          results={data}
          base={base}
          from={from}
          to={to}
          market={market}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
          Search and referral data couldn’t load.
          <Button variant="outline" size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
    </section>
  );
}
