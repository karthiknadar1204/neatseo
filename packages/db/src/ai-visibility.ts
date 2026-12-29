import {
  calculateMetrics,
  comparePeriods,
  type ReportRecord,
  type SourceReport,
  type VisibilityData,
  type VisibilityQuery,
  type VisibilitySample,
} from "@repo/contracts";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";
import { retainedSources } from "./source-report";
import { visibilityGaps } from "./visibility-gaps";
import { visibilityObservations } from "./visibility-observations";
export { visibilityObservations };

export async function visibilityData(
  tx: Tx,
  scope: ProviderScope,
  timeZone: string,
  query: VisibilityQuery,
  actorId: string,
  vault: string | undefined,
): Promise<VisibilityData> {
  const { window, samples, evidence, all } = await visibilityObservations(
    tx,
    scope,
    timeZone,
    query,
  );
  const choices = new Map<string, VisibilityData["options"][number]>();
  for (const {
    target,
    market,
    track,
    kind,
    channel,
    assistant,
    search,
    supplier,
  } of all) {
    choices.set(JSON.stringify([target, market, track, kind]), {
      target,
      market,
      track,
      kind,
      channel,
      assistant,
      search,
      supplier,
    });
  }
  const options = [...choices.values()].sort(
    (a, b) =>
      Number(b.supplier === "dataforseo") -
        Number(a.supplier === "dataforseo") ||
      Number(b.channel === "app") - Number(a.channel === "app") ||
      a.channel.localeCompare(b.channel) ||
      a.assistant.localeCompare(b.assistant),
  );
  const activeOptions = new Set(
    [...samples.values()].map((s) =>
      JSON.stringify([s.target, s.market, s.track, s.kind]),
    ),
  );
  const samplesPresent = (s: VisibilityData["options"][number]) =>
    activeOptions.has(JSON.stringify([s.target, s.market, s.track, s.kind]));
  const preferred = [...options]
    .sort((a, b) => Number(!samplesPresent(a)) - Number(!samplesPresent(b)))
    .find(
      (o) =>
        (!query.target || o.target === query.target) &&
        (!query.market || o.market === query.market) &&
        (!query.track || o.track === query.track) &&
        (!query.kind || o.kind === query.kind),
    );
  const selected = preferred
    ? {
        target: preferred.target,
        market: preferred.market,
        kind: preferred.kind,
        track: preferred.track,
      }
    : null;
  const filtered = all.filter(
    (r) =>
      selected &&
      r.target === selected.target &&
      r.market === selected.market &&
      r.kind === selected.kind &&
      r.track === selected.track,
  );
  const byTarget = new Map<string, VisibilityData["channels"][number]>();
  const comparable: ReportRecord[] = [];
  const sourceSamples: VisibilitySample[] = [];
  const sourceReport: SourceReport = {
    company: filtered[0]?.company ?? "",
    citations: [],
    ownedPages: [],
  };
  const aggregate = query.sources === "apps" || query.sources === "dataforseo";
  for (const r of all) {
    if (
      !selected ||
      r.day < window.from ||
      r.market !== selected.market ||
      r.kind !== selected.kind ||
      r.track !== selected.track
    )
      continue;
    comparable.push(r);
    if (
      query.sources &&
      (query.sources === "apps"
        ? r.channel === "app"
        : query.sources === "dataforseo"
          ? r.supplier === "dataforseo"
          : r.target === selected.target)
    ) {
      if (aggregate) sourceSamples.push(samples.get(r.checkId)!);
      const retained = evidence.get(r.checkId);
      if (retained) {
        const { citations, ownedPages } = retainedSources(retained);
        sourceReport.citations.push(...citations);
        sourceReport.ownedPages.push(...ownedPages);
      }
    }
    const summary = byTarget.get(r.target) ?? {
      target: r.target,
      attempted: 0,
      observed: 0,
      usable: 0,
      named: 0,
      captured: 0,
      owned: 0,
      pending: 0,
    };
    summary.attempted++;
    summary.observed += Number(r.observed);
    summary.usable += Number(r.answered);
    summary.named += Number(r.answered && r.mentions > 0);
    summary.captured += Number(r.citations);
    summary.owned += Number(r.owned);
    summary.pending += Number(
      r.outcome === "pending" || r.excluded === "analysis_pending",
    );
    byTarget.set(r.target, summary);
  }
  const current = filtered.filter((r) => r.day >= window.from);
  const previous = filtered.filter((r) => r.day < window.from);
  const groups = new Map<string, ReportRecord[]>();
  for (const r of current) {
    const rows = groups.get(r.topicId) ?? [];
    rows.push(r);
    groups.set(r.topicId, rows);
  }
  const gaps = await visibilityGaps(
    tx,
    scope,
    actorId,
    vault,
    comparable,
    samples,
  );
  const supporting = new Set(gaps.flatMap((g) => g.checks));
  const gapSamples = comparable.flatMap((r) =>
    r.target !== selected?.target && supporting.has(r.checkId)
      ? [samples.get(r.checkId)!]
      : [],
  );
  return {
    ...window,
    options,
    selected,
    ...(query.sources && { sourceReport }),
    ...(aggregate && { sourceSamples }),
    channels: [...byTarget.values()],
    samples: current.map((r) => samples.get(r.checkId)!),
    metrics: calculateMetrics(current),
    trend: comparePeriods(previous, current),
    topics: [...groups].map(([id, rows]) => ({
      id,
      name: samples.get(rows[0]!.checkId)!.topic,
      score: calculateMetrics(rows).topicScore,
    })),
    gaps,
    ...(gapSamples.length && { gapSamples }),
  };
}
