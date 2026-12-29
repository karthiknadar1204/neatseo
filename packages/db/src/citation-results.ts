import {
  citationPageKey,
  comparisonSettings,
  matchedInterval,
  type CitationBaseline,
  type CitationChange,
  type CitationObservation,
  type CitationPeriod,
  type CitationRelease,
  type CitationResults,
  type ReportRecord,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { citationAnswer } from "./citation-pairs";
import { citationRepeat } from "./citation-repeat";
import type { ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import type { Tx } from "./tenant";

const week = 7 * 86400000;
const period = 4 * week;
const iso = (at: number) => new Date(at).toISOString();
const percent = (rate: number) => Number((rate * 100).toFixed(10));

function exclusion(baseline: CitationBaseline, row: ReportRecord) {
  if (!row.answered || !row.answerId) return row.excluded || "No answer";
  if (!row.citations) return "Incomplete citations or unconfirmed search";
  if (row.targetUrl !== baseline.targetUrl) return "Target page changed";
  const settings = comparisonSettings(row);
  for (const key of Object.keys(settings) as (keyof typeof settings)[]) {
    if (settings[key] !== baseline.settings[key]) return key + " changed";
  }
  return null;
}

function summarize(
  from: number,
  answers: CitationObservation[],
  newPage: boolean,
): CitationPeriod {
  const weeks = new Set<number>();
  const exclusions: Record<string, number> = {};
  let eligible = 0,
    site = 0,
    page = 0;
  for (const answer of answers) {
    if (answer.reason) {
      exclusions[answer.reason] = (exclusions[answer.reason] ?? 0) + 1;
      continue;
    }
    eligible++;
    weeks.add(Math.floor((Date.parse(answer.createdAt) - from) / week));
    if (answer.site) site++;
    if (answer.page) page++;
  }
  return {
    from: iso(from),
    to: iso(from + period),
    answers,
    eligible,
    site,
    page: newPage ? null : page,
    siteRate: eligible ? percent(site / eligible) : null,
    pageRate: eligible && !newPage ? percent(page / eligible) : null,
    weeks: weeks.size,
    exclusions,
  };
}

type Measures = {
  promptId: string;
  before: CitationPeriod;
  after: CitationPeriod;
};

export function citationChange(
  periods: Measures[],
  metric: "site" | "page",
  pending: boolean,
  invalid: boolean,
): CitationChange {
  const questions = new Map<string, number>();
  let complete = true;
  for (const { promptId, before, after } of periods) {
    const a = before[metric],
      b = after[metric];
    if (a === null || b === null || !before.eligible || !after.eligible)
      continue;
    questions.set(promptId, b / after.eligible - a / before.eligible);
    if (before.weeks < 4 || after.weeks < 4) complete = false;
  }
  const differences = [...questions.keys()]
    .sort()
    .map((id) => questions.get(id)!);
  const matchedQuestions = differences.length;
  const changePoints =
    matchedQuestions && !invalid
      ? percent(differences.reduce((a, b) => a + b, 0) / matchedQuestions)
      : null;
  const interval =
    invalid || pending || !complete ? null : matchedInterval(differences);
  const status = invalid
    ? "invalid"
    : pending
      ? "pending"
      : !interval
        ? "insufficient"
        : interval[0] > 0
          ? "improved"
          : interval[1] < 0
            ? "declined"
            : "no_clear_change";
  return { changePoints, interval, matchedQuestions, status };
}

async function readings(
  tx: Tx,
  scope: ProviderScope,
  baselines: CitationBaseline[],
  release: CitationRelease,
  asOf: number,
): Promise<Measures[]> {
  const at = Date.parse(release.at);
  const target = citationPageKey(release.url);
  const recordings = new Map(
    baselines.map((baseline) => [
      baseline.promptId,
      {
        baseline,
        before: [] as CitationObservation[],
        after: [] as CitationObservation[],
        seen: new Set<string>(),
      },
    ]),
  );
  const start = baselines.every((b) => b.frozen) ? at : at - period;
  const end = Math.min(asOf, at + period);
  if (start < end)
    await reportDays(
      tx,
      scope,
      {
        from: iso(start).slice(0, 10),
        to: iso(end).slice(0, 10),
        timeZone: "UTC",
      },
      false,
      (row, { run, pages }) => {
        const record = recordings.get(row.promptId);
        if (
          !record ||
          row.track !== "monitoring" ||
          row.target !== record.baseline.target
        )
          return;
        const time = Date.parse(row.createdAt);
        if (time < start || time >= end) return;
        const id = row.answerId ?? row.checkId;
        if (record.seen.has(id)) return;
        record.seen.add(id);
        const reason = exclusion(record.baseline, row);
        const site = !reason && row.owned;
        const page =
          site &&
          !!target &&
          pages.some((url) => citationPageKey(url) === target);
        const observations = time < at ? record.before : record.after;
        observations.push({
          ...citationAnswer(row, run),
          eligible: !reason,
          reason,
          site,
          page,
        });
      },
    );
  return [...recordings.values()].map(({ baseline, before, after }) => ({
    promptId: baseline.promptId,
    before: baseline.frozen ?? summarize(at - period, before, release.created),
    after: summarize(at, after, false),
  }));
}

export async function freezeCitationBaseline(
  tx: Tx,
  scope: ProviderScope,
  baseline: CitationBaseline,
  release: CitationRelease,
): Promise<CitationBaseline> {
  if (baseline.frozen) return baseline;
  const [measurement] = await readings(
    tx,
    scope,
    [baseline],
    release,
    Date.parse(release.at),
  );
  return { ...baseline, frozen: measurement!.before };
}

async function overlap(
  tx: Tx,
  scope: ProviderScope,
  baselines: CitationBaseline[],
  release: CitationRelease,
  asOf: number,
) {
  const at = Date.parse(release.at);
  const { rows } = await tx.execute<{
    url: string;
    prompts: string[] | null;
  }>(sql`
    with edits as (
      select d.url, d.published_at as stamp, a.plan->'promptIds' as prompts
      from deployments d join actions a on (d.workspace_id,d.project_id,d.action_id)=(a.workspace_id,a.project_id,a.id)
      where d.workspace_id=${scope.workspaceId} and d.project_id=${scope.projectId}
      union all
      select context#>>'{publication,live,url}', (context#>>'{publication,live,verifiedAt}')::timestamptz, null
      from article_runs where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
    )
    select url,prompts from edits
    where stamp >= ${iso(at - period)}::timestamptz and stamp < ${iso(Math.min(asOf, at + period))}::timestamptz
      and stamp <> ${release.at}::timestamptz and url is not null
  `);
  const url = citationPageKey(release.url);
  const ids = new Set(baselines.map((b) => b.promptId));
  return rows.some(
    (r) =>
      citationPageKey(r.url) === url || r.prompts?.some((id) => ids.has(id)),
  );
}

export async function citationResults(
  tx: Tx,
  scope: ProviderScope,
  baseline: CitationBaseline,
  release: CitationRelease | null,
  cohort?: CitationBaseline[],
): Promise<CitationResults> {
  if (!release) {
    const waiting = citationChange([], "site", true, false);
    return {
      before: null,
      after: null,
      site: waiting,
      page: waiting,
      firstCitationAt: null,
      overlapping: false,
      reasons: ["Measurement starts when the change is verified live."],
      nextCheckAt: null,
      repeat: null,
      hold: null,
    };
  }
  const asOf = Date.now();
  const baselines = [
    baseline,
    ...(cohort ?? []).filter(
      (b) =>
        b.promptId !== baseline.promptId &&
        b.target === baseline.target &&
        b.assistant === baseline.assistant &&
        b.channel === baseline.channel &&
        b.market === baseline.market &&
        b.language === baseline.language &&
        b.model === baseline.model &&
        b.supplier === baseline.supplier &&
        b.search === baseline.search &&
        b.login === baseline.login,
    ),
  ];
  const pending = asOf < Date.parse(release.at) + period;
  const measures = await readings(tx, scope, baselines, release, asOf);
  const { before, after } = measures[0]!;
  const overlapping = await overlap(tx, scope, baselines, release, asOf);
  const invalid = overlapping || release.rolledBack;
  const site = citationChange(measures, "site", pending, invalid);
  const page = citationChange(measures, "page", pending, invalid);
  const reasons: string[] = [];
  if (release.rolledBack) reasons.push("The change was rolled back.");
  if (overlapping)
    reasons.push("Another publication affected this page or its questions.");
  if (pending && !invalid)
    reasons.push("The 28-day observation period is still open.");
  if (release.created)
    reasons.push("A new page has no earlier page citation rate.");
  if (
    !invalid &&
    (site.status === "insufficient" ||
      (!release.created && page.status === "insufficient"))
  )
    reasons.push(
      "A trend needs five matched questions with eligible answers in all four weeks of both periods.",
    );
  const firstCitation = after.answers.find((a) => a.page);
  const firstCitationAt = firstCitation
    ? iso(Date.parse(firstCitation.createdAt))
    : null;
  const next =
    pending && !invalid
      ? await citationRepeat(tx, scope, baseline, after.to)
      : {
          nextCheckAt: null,
          repeat: null,
          hold: invalid
            ? "Comparison interrupted."
            : "The observation period has ended.",
        };
  return {
    before,
    after,
    site,
    page,
    firstCitationAt,
    overlapping,
    reasons,
    ...next,
  };
}
