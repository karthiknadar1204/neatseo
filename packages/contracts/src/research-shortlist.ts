import { demandScore } from "./content";
import type { InvestigationPlan, ResearchFinding, DirectedBrief } from "./research-brief";

export function normalizeFinding(value:string) {
 return value.normalize("NFKC").toLowerCase().trim().split(/\s+/u).join(" ");
}

export function pendingUpdateChecks(brief: DirectedBrief) {
 return brief.target || brief.recommendation === "improve" || brief.recommendation === "repair"
  ? updateChecks.filter(key=>!brief.checks?.[key]?.trim()) : [];
}

export const updateChecks = [
  "measuredChange",
  "searchResults",
  "intent",
  "competingAnswers",
  "missingContent",
  "staleFacts",
  "preserve",
  "dependentLinks",
  "knownQueries",
  "nextAction",
  "originalData",
  "firsthandProof",
  "urlDecision",
  "validation",
  "reviewOwner",
];

export function usableFinding(row: ResearchFinding) {
  return ["observed", "reported", "estimated", "inferred"].includes(row.status);
}

function companyHost(input: string) {
  return (
    URL.parse(input.includes("://") ? input : "https://" + input)?.hostname ??
    ""
  ).toLowerCase();
}

function candidate(
  plan: InvestigationPlan,
  group: ResearchFinding[],
  publicUse: boolean,
) {
  const evidence = group.filter(usableFinding);
  const latest = evidence
    .filter((row) => row.volume != null && row.status !== "inferred")
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
  const volume = latest?.volume ?? null;
  const difficulty = latest?.difficulty ?? null;
  const estimatedPriority =
    volume === null ? null : demandScore({ volume, difficulty });
  const pages = [
    ...new Set(evidence.flatMap((row) => (row.url ? [row.url] : []))),
  ];
  const origin = new URL(plan.site).origin;
  const owned = pages.filter((url) => new URL(url).origin === origin);
  const external = pages.filter((url) => new URL(url).origin !== origin);
  const competitors = external.filter((url) =>
    plan.competitors?.some((term) => {
      const host = companyHost(term),
        actual = companyHost(url);
      return host && (actual === host || actual.endsWith("." + host));
    }),
  );
  const target = plan.target ?? (owned.length === 1 ? owned[0] : undefined);
  const demand =
    (volume ?? 0) > 0 ||
    evidence.some(
      (row) => row.source === "search-console" && (row.impressions ?? 0) > 0,
    );
  const hints = group
    .filter((row) => !usableFinding(row))
    .map((row) => ({ status: row.status, detail: row.detail }));
  const uncertain = hints.some((h) =>
    ["excluded", "deferred"].includes(h.status),
  );
  const decision = (() => {
    if (uncertain)
      return {
        action: "observe",
        reason:
          "A saved decision excluded or deferred this query. Review it first.",
      };
    if (!publicUse || !evidence.length)
      return { action: "gather", reason: "Public evidence is missing." };
    if (owned.length > 1 || (target && owned.some((url) => url !== target)))
      return {
        action: "consolidate",
        reason:
          "Review competing destinations. No page will be redirected or removed.",
      };
    if (!demand)
      return {
        action: "gather",
        reason: "No positive demand measurement is available.",
      };
    if (!external.length)
      return {
        action: "gather",
        reason: "Inspect the competing answers before deciding what to change.",
      };
    if (target)
      return {
        action: "improve",
        reason:
          "An existing destination covers the query. Check the gap before changing it.",
      };
    return {
      action: "create",
      reason:
        "No matching destination appeared in this sample. Check the full site before adding a URL.",
    };
  })();
  const ready = ["create", "improve"].includes(decision.action);
  return {
    query: group[0]!.query,
    cluster: [
      ...new Set(evidence.flatMap((row) => (row.cluster ? [row.cluster] : []))),
    ],
    intent: [
      ...new Set(evidence.flatMap((row) => (row.intent ? [row.intent] : []))),
    ],
    ...decision,
    ready,
    target,
    owned,
    competitors,
    external,
    hints,
    volume,
    difficulty,
    estimatedPriority,
    difficultyFallback: volume !== null && difficulty === null,
    metricSource: latest?.reference,
    references: [...new Set(evidence.map((row) => row.reference))],
    revisit: ready
      ? "Reconsider if the intent, demand or existing destination changes."
      : "Refresh missing observations and resolve blockers before writing.",
    measure:
      "Compare the same query and destination in the same market, device and time window after indexing.",
  };
}

export function researchShortlist(
  plan: InvestigationPlan,
  findings: ResearchFinding[],
  publicUse: boolean,
) {
  const groups = new Map<string, ResearchFinding[]>();
  for (const row of findings) {
    const key = normalizeFinding(row.query);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  let index = 0;
  return [...groups.values()]
    .map((rows) => candidate(plan, rows, publicUse))
    .sort(
      (a, b) =>
        Number(b.ready) - Number(a.ready) ||
        (b.estimatedPriority ?? -1) - (a.estimatedPriority ?? -1) ||
        a.query.localeCompare(b.query),
    )
    .map((row) => ({ ...row, priority: row.ready ? ++index : null }));
}
