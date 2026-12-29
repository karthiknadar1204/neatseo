import {
  citationPageKey,
  comparisonSettings,
  type CitationAnswer,
  type CitationBaseline,
  type ReportRecord,
  type VisibilitySample,
} from "@repo/contracts";

export type CitationPair = {
  key: string;
  signals: ("mention" | "citation" | "wrong-page")[];
  competitors: string[];
  rows: VisibilitySample[];
  baseline: CitationBaseline;
};

export function citationAnswer(r: ReportRecord, run: string): CitationAnswer {
  const { observationId, checkId, answerId, analysisRevision, createdAt } = r;
  return { observationId, checkId, answerId, analysisRevision, createdAt, run };
}

type Entry = { row: ReportRecord; sample: VisibilitySample };

function finding(key: string, entries: Entry[]): CitationPair | null {
  const rows = entries.map((e) => e.sample);
  if (rows.some((s) => !s.answered || s.ambiguous)) return null;
  const first = entries[0]!.row;
  const mentions = first.rivals.filter((name) =>
    rows.every(
      (s) =>
        !s.mentions &&
        s.competitors.some((c) => c.name === name && c.occurrences > 0),
    ),
  );
  const cited = first.rivals.filter((name) =>
    rows.every(
      (s) => s.citations && !s.owned && s.pages.some((p) => p.owner === name),
    ),
  );
  const target = first.targetUrl && citationPageKey(first.targetUrl);
  const wrong =
    target &&
    rows.every(
      (s) =>
        s.citations &&
        s.owned &&
        !s.exact &&
        !s.pages.some((p) => citationPageKey(p.url) === target),
    );
  const signals: CitationPair["signals"] = [];
  if (mentions.length) signals.push("mention");
  if (cited.length) signals.push("citation");
  if (wrong) signals.push("wrong-page");
  if (!signals.length) return null;
  const {
    promptId,
    revision,
    question,
    targetUrl,
    market,
    language,
    assistant,
    search,
    supplier,
    model,
    login,
    channel,
  } = first;
  return {
    key,
    rows,
    signals,
    competitors: [...new Set([...mentions, ...cited])],
    baseline: {
      promptId,
      revision,
      target: first.target,
      targetUrl,
      market,
      language,
      question,
      assistant,
      search,
      supplier,
      model,
      login,
      channel,
      runs: [...new Set(rows.map((s) => s.run))],
      settings: comparisonSettings(first),
      observations: entries.map(({ row, sample }) =>
        citationAnswer(row, sample.run),
      ),
    },
  };
}

export function citationPairs(
  rows: ReportRecord[],
  samples: Map<string, VisibilitySample>,
): CitationPair[] {
  const comparisons = new Map<string, Map<string, Entry[]>>();
  const seen = new Set<string>();
  const settingsByRun = new Map<string, string | null>();
  const runKey = (r: ReportRecord, run: string) =>
    JSON.stringify([r.promptId, r.target, r.market, run]);
  const ordered = [...rows].sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.checkId.localeCompare(a.checkId),
  );
  for (const row of ordered) {
    const sample = samples.get(row.checkId);
    if (row.track !== "monitoring" || !sample?.run || seen.has(row.checkId))
      continue;
    seen.add(row.checkId);
    const key = JSON.stringify([row.promptId, comparisonSettings(row)]);
    const group = runKey(row, sample.run);
    const changed =
      settingsByRun.has(group) && settingsByRun.get(group) !== key;
    settingsByRun.set(
      group,
      changed || !row.answered || !row.answerId || row.analysisRevision === null
        ? null
        : key,
    );
    const runs = comparisons.get(key) ?? new Map<string, Entry[]>();
    if (runs.size === 2 && !runs.has(sample.run)) continue;
    const entries = runs.get(sample.run) ?? [];
    entries.push({ row, sample });
    runs.set(sample.run, entries);
    comparisons.set(key, runs);
  }
  const pairs: CitationPair[] = [];
  for (const [key, runs] of comparisons) {
    if (runs.size < 2) continue;
    const entries = [...runs.values()].flat();
    if (
      entries.some(
        ({ row, sample }) => settingsByRun.get(runKey(row, sample.run)) !== key,
      )
    )
      continue;
    const pair = finding(key, entries);
    if (pair) pairs.push(pair);
  }
  return pairs;
}
