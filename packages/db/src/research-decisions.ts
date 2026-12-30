import {
  candidateBatchSize,
  type KeywordResponse,
  type ResearchCandidate,
} from "@repo/contracts";
import { researchPolicy } from "./research-engine-policy";
import {
  backlogNeeded,
  backlogTarget,
  judgeCandidates,
  keywordEligibility,
  overlappingPage,
  priorityMatch,
  reviewablePriority,
  supportsGoal,
  topicPolicy,
  type FilterContext,
  type ResearchProfile,
  type ResearchHistory,
  ideasNeeded,
  isYoungSite,
  pageTypeRoom,
  proposalStrength,
  rejectionReason,
  researchModels,
  searchDemand,
  seedsFor,
  selectRanked,
  type JudgedCandidate,
  type SearchDecision,
} from "./research-choices";
import {
  runResearchEngine,
  type ResearchEngineResult,
} from "./research-engine";
import { ResearchInterrupted } from "./research-pause";
import { reasonOf } from "./research-engine-measurements";
import type { researchProvider } from "./research-provider";
import type { ResearchRun, ResearchResult } from "./research-schema";

type IO = ReturnType<typeof researchProvider>;
function scores(v: JudgedCandidate | null) {
  return {
    fit: v?.fit ?? null,
    evergreen: v?.evergreen ?? null,
    intent: v?.intent ?? null,
    competitor: v?.pitch ?? null,
    ...(v?.format && { format: v.format }),
  };
}

export function recommendPage(
  row: ResearchCandidate,
  verdict: JudgedCandidate | null,
  profile: ResearchProfile,
  history: ResearchHistory,
) {
  if (!verdict || (row.status !== "approved" && row.status !== "pending"))
    return row;
  const judged = { ...verdict, keyword: row.keyword };
  const { format } = judged;
  const priority = supportsGoal(judged, profile.priority)
    ? profile.priority
    : undefined;
  if (!priority && !format) return row;
  const target = overlappingPage(row.keyword, history.pages);
  const unknown = priority && (row.volume === null || row.difficulty === null);
  const reason = [
    row.reason,
    priority &&
      `Matches the selected ${priority.kind === "decision" ? "buyer decision" : priority.kind} “${priority.text}”.`,
    format === "comparison" && "Compare the options on the same terms.",
    format === "audience" && "Address this audience’s specific task.",
    format === "landing" &&
      "Show the relevant offering and the next step for visitors.",
    target && "Review the existing page before creating a new one.",
    unknown &&
      "Monthly demand or difficulty is unknown. Review before scheduling.",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    ...row,
    ...(format && { format }),
    ...(priority && { priority }),
    ...(target && { target }),
    ...((target || unknown) && {
      status: "pending" as const,
      reviewRequired: true,
    }),
    reason,
  };
}
function searchCandidate(row: SearchDecision): ResearchCandidate {
  return {
    keyword: row.keyword,
    status: row.status,
    source: "search",
    reason: row.reason,
    days: row.days,
    impressions: row.impressions,
    position: row.position,
    volume: null,
    difficulty: null,
    cluster: null,
    shortlist: null,
    rank: null,
    worth: null,
    competition: null,
    ...scores(row.verdict),
  };
}
function discovery(keyword: string): ResearchCandidate {
  return {
    keyword,
    source: "discovery",
    status: "unresolved",
    reason: "No qualification returned",
    days: null,
    impressions: null,
    position: null,
    volume: null,
    difficulty: null,
    cluster: null,
    shortlist: null,
    rank: null,
    worth: null,
    competition: null,
    ...scores(null),
  };
}
function summarize(
  engine: ResearchEngineResult,
  limits: Parameters<typeof selectRanked>[1],
  results: Map<string, KeywordResponse>,
  profile: ResearchProfile,
  history: ResearchHistory,
) {
  const candidates = new Map<string, ResearchCandidate>();
  for (const row of selectRanked(engine.ranked, limits)) {
    const index = engine.shortlist.indexOf(row.keyword);
    const snapshot = results.get("snapshot-" + (index + 1));
    const competition = row.serp
      ? {
          aiOverview: row.serp.aiOverview,
          forums: row.serp.forums,
          outdated: row.serp.old,
          results: (snapshot?.results ?? []).map(({ url, title }) => ({
            url,
            title,
          })),
        }
      : null;
    candidates.set(
      row.keyword,
      recommendPage(
        {
          ...discovery(row.keyword),
          ...scores(row),
          rank: row.rank + 1,
          shortlist: index < 0 ? null : index + 1,
          worth: row.worth,
          cluster: row.cluster,
          volume: row.volume,
          difficulty: row.kd,
          status: row.status,
          reason: row.reason,
          competition,
        },
        row,
        profile,
        history,
      ),
    );
  }
  for (const row of engine.failedJudge)
    candidates.set(row.keyword, {
      ...discovery(row.keyword),
      ...scores(row),
      status: "rejected",
      reason: rejectionReason(row) ?? "Did not qualify",
      volume: row.volume,
      difficulty: row.kd,
    });
  const measured = new Map(engine.measurements.map((m) => [m.keyword, m]));
  for (const row of [...engine.decisions].reverse()) {
    const previous = candidates.get(row.keyword);
    if (
      previous &&
      (previous.status !== "skipped" || row.result !== "unresolved")
    )
      continue;
    const raw = measured.get(row.keyword);
    const skipped = row.result === "filtered" || row.result === "kept";
    candidates.set(row.keyword, {
      ...discovery(row.keyword),
      status: skipped ? "skipped" : "unresolved",
      reason: skipped
        ? (row.reason ?? "Outside the qualification batch")
        : row.reason === "Missing judgment"
          ? "Missing qualification result"
          : "Qualification unavailable",
      volume: raw?.volume ?? null,
      difficulty: raw?.kd ?? null,
    });
  }
  return [...candidates.values()];
}

async function reviewUnmeasured(
  run: ResearchRun,
  io: IO,
  engine: ResearchEngineResult,
  context: FilterContext,
  candidates: ResearchCandidate[],
  history: ResearchHistory,
) {
  const { profile } = run.input;
  const { priority } = profile;
  if (
    !priority ||
    engine.metrics.batches >= researchPolicy[run.request.policy].batches
  )
    return;
  const active = candidates.filter(
    (c) => c.status === "approved" || c.status === "pending",
  );
  const policy = {
    ...context,
    existingTexts: [...context.existingTexts, ...active.map((c) => c.keyword)],
  };
  const decisions = new Map(candidates.map((c) => [c.keyword, c]));
  const possible = reviewablePriority(engine.measurements, policy).filter(
    (m) => decisions.get(m.keyword)?.status === "skipped",
  );
  const focus = (row: { keyword: string }) =>
    Number(priorityMatch(row.keyword, priority));
  const batch = possible
    .sort((a, b) => focus(b) - focus(a))
    .slice(0, candidateBatchSize(priority));
  if (!batch.length) return;
  const votes = await judgeCandidates(
    profile,
    batch,
    io.model,
    "judge-priority",
  ).catch((error) => {
    engine.metrics.judgeError = reasonOf(error);
    return [];
  });
  if (!votes.length) return;
  engine.metrics.batches++;
  engine.metrics.judged += votes.length;
  for (const [index, verdict] of votes.entries()) {
    const { keyword, volume, kd } = batch[index]!;
    if (
      !verdict.goalMatch ||
      rejectionReason(verdict) ||
      keywordEligibility(keyword, { ...policy, format: verdict.format })
    )
      continue;
    const row = decisions.get(keyword)!;
    Object.assign(
      row,
      recommendPage(
        {
          ...row,
          volume,
          difficulty: kd,
          ...scores(verdict),
          status: "pending",
          reason: "Qualified for owner review.",
        },
        verdict,
        profile,
        history,
      ),
    );
    policy.existingTexts.push(keyword);
  }
}
type Outcome = {
  status: "skipped" | "completed";
  reason: string | null;
  result: ResearchResult | null;
};

function reserveDestinations(rows: ResearchCandidate[], used: Set<string>) {
  for (const row of rows) {
    if (!row.target || (row.status !== "approved" && row.status !== "pending"))
      continue;
    if (used.has(row.target)) {
      row.status = "skipped";
      row.reason = "Another idea is already updating this page.";
      delete row.reviewRequired;
    } else used.add(row.target);
  }
}

export async function decideResearch(
  run: ResearchRun,
  io: IO,
): Promise<Outcome> {
  const { input, request, createdAt: now } = run;
  const { profile, history, stats, articlesPerWeek } = input;
  const search = request.shadow
    ? { decisions: [], days: 0, room: 0 }
    : await searchDemand(
        profile,
        history,
        now,
        stats,
        io.model,
        input.visibility,
      );
  const demand = search.decisions.map((row) =>
    recommendPage(searchCandidate(row), row.verdict, profile, history),
  );
  const used = new Set(
    history.topics.flatMap((row) => (row.target ? [row.target] : [])),
  );
  reserveDestinations(demand, used);
  const added = demand.filter(
    (c) => c.status === "approved" || c.status === "pending",
  );
  const approved = added.filter((c) => c.status === "approved");
  const result: ResearchResult = {
    candidates: demand,
    searchDays: search.days,
    searchRoom: search.room,
    engine: null,
    measured: 0,
    passed: 0,
    shortlist: [],
    deadSeeds: [],
  };
  if (added.length) await io.saveDemand(result);
  const needed = backlogNeeded(
    stats.total + added.filter((c) => !c.reviewRequired).length,
    backlogTarget(articlesPerWeek),
  );
  const visibleNeeded = ideasNeeded(
    stats.approved + approved.length,
    articlesPerWeek,
  );
  if (!needed)
    return {
      status: added.length ? "completed" : "skipped",
      reason: "The idea backlog is full.",
      result,
    };
  const effective = {
    ...history,
    approved: [...history.approved, ...approved.map((c) => c.keyword)],
    topics: [
      ...history.topics,
      ...added.map((c) => ({ keyword: c.keyword, title: null })),
    ],
  };
  const dead = new Set(request.shadow && request.ignoreDead ? [] : input.dead);
  const young = isYoungSite(input.projectCreated, +now);
  const seeds = seedsFor(profile, effective, dead, young);
  if (!seeds.seeds.length && !seeds.skippedDead)
    return {
      status: added.length ? "completed" : "skipped",
      reason: "The profile supplied no usable research topics.",
      result: added.length ? result : null,
    };
  const domain = await io
    .purchase("domain", { operation: "domain", keywords: [], limit: 100 })
    .catch((error) => {
      if (error instanceof ResearchInterrupted) throw error;
      return null;
    });
  const recent = [
    ...added.map((c) => ({ keyword: c.keyword, createdAt: now.toISOString() })),
    ...input.recent,
  ].slice(0, 10);
  const rating = domain?.response.strength?.rating;
  const strength = proposalStrength(
    rating,
    input.lastRating,
    input.indexedCount,
  );
  const context = {
    kdCeiling: strength.kdCeiling,
    languageCode: profile.language,
    ...topicPolicy(profile, effective),
    visibility: input.visibility,
    pageTypeRoom: pageTypeRoom(recent),
  };
  const open = young ? input.open : [];
  const engine = await runResearchEngine(
    {
      ...seeds,
      dead,
      needed,
      visibleNeeded,
      indexedCount: input.indexedCount,
      backoff: input.backoff,
      v2: request.policy === "v2",
      shadow: request.shadow,
      now,
      context,
      openPillar: input.pillar,
      activeTopics: young ? open : null,
    },
    {
      ...researchModels(
        {
          profile,
          history: effective,
          dead,
          open,
          strength,
          visibility: input.visibility,
        },
        io.model,
      ),
      purchase: io.purchase,
    },
  );
  const candidates = summarize(
    engine,
    { needed, visibleNeeded, young, open, policy: context },
    io.results,
    profile,
    effective,
  );
  await reviewUnmeasured(run, io, engine, context, candidates, effective);
  reserveDestinations(candidates, used);
  const { metrics } = engine;
  const notices = [
    rating == null &&
      (input.lastRating != null
        ? "The domain refresh failed. The last known rating was used."
        : "Domain strength was unavailable. The most conservative difficulty limit was used."),
    metrics.modelFirst.error &&
      "The initial model suggestions could not be evaluated in full.",
    (metrics.failures.length > 0 || metrics.wider.failures.length > 0) &&
      "Some keyword searches were unavailable.",
    metrics.proposeError && "Wider research could not finish.",
    metrics.judgeError && "Some qualification results were unavailable.",
    metrics.kdRecovery.error && "Some difficulty scores remain unknown.",
    metrics.serp.failures.length > 0 &&
      "Some ranking snapshots were unavailable.",
    metrics.widerSkipped,
  ].filter(Boolean);
  return {
    status: "completed",
    reason: notices.join(" ") || null,
    result: {
      ...result,
      engine,
      measured: engine.measurements.filter(
        (m) => m.volume !== null || m.kd !== null,
      ).length,
      passed: engine.passed.length,
      shortlist: engine.shortlist,
      deadSeeds: engine.deadSeeds.map((d) => d.seed),
      candidates: [...result.candidates, ...candidates],
    },
  };
}
