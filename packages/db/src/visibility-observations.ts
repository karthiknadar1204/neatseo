import {
  dashboardPeriod,
  ownsSourcePage,
  sourceDomain,
  type VisibilityQuery,
  type VisibilitySample,
} from "@repo/contracts";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";
import type { Site } from "./inventory";
import type { retainedSources } from "./source-report";
import { reportDays } from "./report-records";
import { citationPairs } from "./citation-pairs";
import { reviewFor } from "./citation-store";

function period(timeZone: string, days: number) {
  const { to } = dashboardPeriod(timeZone, new Date());
  const earlier = (offset: number) =>
    new Date(Date.parse(to) - offset * 86400000).toISOString().slice(0, 10);
  return {
    timeZone,
    to,
    from: earlier(days - 1),
    previousFrom: earlier(days * 2 - 1),
    previousTo: earlier(days),
  };
}

export async function visibilityObservations(
  tx: Tx,
  scope: ProviderScope,
  timeZone: string,
  query: VisibilityQuery,
  comparisonId?: string,
) {
  const window = period(timeZone, Number(query.days ?? 30));
  const samples = new Map<string, VisibilitySample>();
  const evidence = new Map<string, Parameters<typeof retainedSources>[0]>();
  const sets = await reportDays(
    tx,
    scope,
    comparisonId ? { groupIds: [comparisonId], timeZone } : window,
    false,
    (r, { run, topic, hits, pages, entities, sources }) => {
      if (!comparisonId && r.day < window.from) return;
      const [company, ...others] = entities;
      const domains = new Set(company?.domains?.map(sourceDomain));
      const confirmed = hits.filter(
        (h) => r.answered && !h.review && h.kind !== "domain",
      );
      if (sources?.length && r.answered) {
        evidence.set(r.checkId, {
          row: r,
          sources,
          entities,
          names: confirmed.map((h) => h.name),
        });
      }
      const {
        checkId,
        question,
        createdAt,
        promptId,
        revision,
        kind,
        track,
        target,
        assistant,
        channel,
        market,
        language,
        outcome,
        excluded,
        answered,
        mentions,
        citations,
        owned,
        exact,
        targetUrl,
        analysisRevision,
        search,
        recommended,
        model,
        supplier,
        repeat,
        topicId,
      } = r;
      samples.set(checkId, {
        checkId,
        question,
        createdAt,
        promptId,
        revision,
        kind,
        track,
        target,
        assistant,
        channel,
        market,
        language,
        outcome,
        excluded,
        answered,
        mentions,
        citations,
        owned,
        exact,
        targetUrl,
        analysisRevision,
        search,
        recommended,
        model,
        supplier,
        repeat,
        topicId,
        company: r.company,
        run,
        topic: topic || question,
        ambiguous: hits.filter((h) => h.review).length,
        competitors: r.rivals.map((name) => ({
          name,
          occurrences: confirmed.filter((h) => h.name === name).length,
        })),
        pages: citations
          ? [...new Set(pages)].flatMap((url) => {
              const parsed = URL.parse(url);
              if (!parsed || !["http:", "https:"].includes(parsed.protocol))
                return [];
              const domain = sourceDomain(parsed.hostname);
              const rival = others.find(
                (e) =>
                  r.rivals.includes(e.name) &&
                  e.domains?.some(
                    (d) =>
                      domain === sourceDomain(d) ||
                      domain.endsWith("." + sourceDomain(d)),
                  ),
              );
              const owner = ownsSourcePage(
                url,
                domains,
                company?.excludedPages ?? [],
              )
                ? r.company
                : (rival?.name ?? null);
              return [{ url, domain, owner }];
            })
          : [],
      });
    },
    query.sources ? window.from : undefined,
  );
  const all = sets.flatMap((d) => d.records).reverse();
  return { window, samples, evidence, all };
}

export async function recentReviews(tx: Tx, scope: ProviderScope, site: Site) {
  const { all, samples } = await visibilityObservations(
    tx,
    scope,
    site.timeZone || "UTC",
    { days: "90" },
  );
  return citationPairs(all, samples).map((pair) =>
    reviewFor(scope, site.url, pair),
  );
}
