import {
  directedBrief,
  briefDirection,
  investigationImport,
  investigationPlan,
  keywordLocations,
  keywordQuote,
  normalizeKeywords,
  researchFinding,
  resourceId,
  type InvestigationPlan,
  type ResearchDashboard,
} from "@repo/contracts";
import {
  type Client,
  type Call,
  type Fields,
  client,
  fields,
  select,
  requireValue,
  render,
  diff,
  integer,
  jsonObject,
} from "./editorial-common";
import {
  collectEvidence,
  nativeRecord,
  normalize,
  reconcile,
} from "./investigation-evidence";
import { nativeResearch, nativeResearchCommands } from "./investigation-native";
import { strategy } from "./investigation-report";
import { requiresReport, researchSources } from "./investigation-sources";
import { researchShortlist as shortlist, updateChecks, usableFinding as usable } from "@repo/contracts";
import { skills } from "./skills";
import { CliError } from "./session";

export const investigationCommands: Record<string, string> = {
  ...nativeResearchCommands,
  "skills list": "List local skill installations",
  "skills inspect": "Inspect launch-app-seo tasks and sources",
  "skills doctor":
    "Check installed modules and OpenSEO host data via --json - or --file",
  "skills install": "Install launch-app-seo for --client codex or claude-code",
  "skills update": "Update a local install, inspect changes with --dry-run",
  "skills remove": "Remove a Neatseo-managed installation",
  "research plan":
    "Save a scoped research plan with --topic, --sources and --stop-after",
  "research inspect": "get_research_notes",
  "research run": "Use --plan and optional --reports <ids> for saved evidence, or preview a native run",
  "research compare": "Compare two saved runs with --left and --right",
  "research import": "Preview a structured report, --confirm to save",
  "research export":
    "Export a saved note or --view shortlist, strategy or evidence",
  "research evidence": "Inspect a saved investigation or native research run",
  "research brief": "Select a --candidate from a --run and save a brief",
};

type Note = {
  candidates?:ReturnType<typeof shortlist>;
  id: string;
  usage?: {
    remainingMicros: number;
    usedMicros: number;
    receipts: { id: string; status: string }[];
  };
  found: boolean;
  suggestion_id: string | null;
  notes: Fields;
  updated_at: string;
};
type Scope = { projectId: string; site: string };
function id(value: unknown, field: string) {
  const result = resourceId.safeParse(value);
  if (!result.success) throw new CliError("Supply a valid " + field + " ID.");
  return result.data;
}
function list(value: unknown) {
  if (Array.isArray(value))
    return value.map((v) => requireValue(v, "a list value"));
  if (value === undefined) return [];
  return requireValue(value, "a comma-separated list")
    .split(",")
    .map((v) => requireValue(v, "a list value"));
}
function invalid(
  label: string,
  result: { issues: { path: PropertyKey[]; message: string }[] },
) {
  return new CliError(
    "Invalid " +
      label +
      ". " +
      result.issues.map((i) => i.path.join(".") + " " + i.message).join(", "),
  );
}
async function scope(get: Client["get"]) {
  const [project, site] = await Promise.all([
    get<{ id: string }>("get_project"),
    get<{ url?: string }>("get_site"),
  ]);
  if (!site.url)
    throw new CliError("Add a verified site to save an investigation.");
  return { projectId: project.id, site: site.url };
}
async function read(get: Client["get"], value: unknown) {
  const entry = await get<Note>("get_research_notes", {
    id: id(value, "saved research"),
  });
  if (!entry.found)
    throw new CliError("No research record for this project and site.");
  return entry;
}
async function save(get: Client["get"], notes: Fields, attached: Fields = {}) {
  if (JSON.stringify(notes).length > 64000)
    throw new CliError(
      "The record exceeds 64,000 characters. Narrow the results or split the report before saving.",
    );
  return get<{ id: string; reused?: boolean }>("save_research_notes", {
    confirm: true,
    notes,
    ...attached,
  });
}

function asPlan(input: unknown) {
  const parsed = investigationPlan.safeParse(input);
  if (!parsed.success)
    throw invalid("research plan or unsupported market/language", parsed.error);
  return parsed.data;
}
function asReport(input: unknown) {
  const parsed = investigationImport.safeParse(input);
  if (!parsed.success) throw invalid("research import", parsed.error);
  return parsed.data;
}

function assertScope(value: Fields, project: Scope) {
  if (value.site !== project.site || value.projectId !== project.projectId)
    throw new CliError(
      "Select the project and exact site recorded on this item.",
    );
}
export function planOptions(
  params: Fields,
  project: Scope,
  defaults: ResearchDashboard["readiness"],
) {
  const {
    market,
    sources,
    competitor,
    seed,
    question,
    dryRun,
    confirm,
    ...rest
  } = params;
  if (rest.projectId !== undefined || rest.site !== undefined)
    assertScope(rest, project);
  const active = String(market ?? rest.country ?? defaults.country)
    .trim()
    .toLowerCase();
  const location = Object.entries(keywordLocations).find(([code, data]) =>
    [code, data.label, data.country].some(
      (value) => value.toLowerCase() === active,
    ),
  );
  if (!location)
    throw new CliError(
      "Unsupported market. Choose " +
        Object.keys(keywordLocations).join(", ") +
        ".",
    );
  const [country, config] = location;
  const language =
    rest.language ??
    (country === defaults.country ? defaults.language : config.languages[0]);
  for (const key of [
    "limit",
    "depth",
    "queryLimit",
    "pageLimit",
    "costMicros",
    "credits",
  ]) {
    if (rest[key] !== undefined) rest[key] = integer(rest[key], "--" + key);
  }
  for (const key of ["sections", "examples", "exclusions"]) {
    if (rest[key] !== undefined) rest[key] = list(rest[key]);
  }
  const plan = asPlan({
    kind: "neatseo.plan.v1",
    savedOnly: false,
    device: "all",
    stopAfter: "brief",
    authority: "recommend",
    limit: 40,
    pageLimit: 100,
    depth: 10,
    queryLimit: 5,
    ...rest,
    ...project,
    country,
    language,
    seeds: list(seed ?? rest.seeds),
    competitors: list(competitor ?? rest.competitors),
    questions: list(question ?? rest.questions),
    sources: researchSources(sources),
  });
  if (plan.seeds.length > plan.queryLimit)
    throw new CliError("Too many seeds for this plan's query limit.");
  return plan;
}

async function makePlan(get: Client["get"], v: Fields) {
  const [project, summary] = await Promise.all([
    scope(get),
    get<ResearchDashboard>("get_research"),
  ]);
  const plan = planOptions(v, project, summary.readiness);
  const preview = {
    plan,
    available: {
      inventoryPages: summary.readiness.pages,
      tracked: summary.readiness.tracked,
      searchDays: summary.readiness.searchDays,
      nativeBlockers: summary.readiness.blockers,
      recentRuns: summary.runs.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        status: r.status,
      })),
    },
    newCalls: [],
    costMicros: 0,
    decision:
      plan.authority === "eligible"
        ? "A brief can select the first ready candidate. Attaching it to an idea requires confirmation."
        : plan.authority === "policy"
          ? "Published actions follow the existing project policy. Selecting a brief is explicit."
          : "Select a candidate before creating a brief. Reviewing a plan does not authorize writing.",
    unresolved: ["audience", "goal", "template", "target"].filter(
      (k) => !plan[k as keyof InvestigationPlan],
    ),
    notes: [
      "A run uses saved evidence.",
      plan.savedOnly
        ? "Fresh lookups are disabled."
        : plan.sources.includes("dataforseo")
          ? "Fresh DataForSEO lookups require an explicit quote."
          : "",
      plan.sources.includes("openseo")
        ? "Use research import for OpenSEO reports and attach the saved IDs with --reports."
        : "",
    ].filter(Boolean).join(" "),
  };
  if (v.dryRun) return preview;
  const saved = await save(get, plan);
  return {
    ...saved,
    ...preview,
    next: planNext(plan, saved.id),
  };
}

async function importReport(get: Client["get"], v: Fields) {
  const { confirm, dryRun, ...body } = v;
  const project = await scope(get);
  if (!Object.keys(body).length)
    return {
      required: {
        kind: "neatseo.import.v1",
        ...project,
        source: "openseo, dataforseo, public or import",
        reportId: "original run or report ID",
        country: "country code",
        language: "language code",
        device: "all, desktop or mobile",
        usage: "research or public",
        observedAt: "ISO date/time with offset",
        requested: ["original query"],
        findings: [
          {
            query: "original wording",
            source: "same provider",
            status:
              "estimated, observed, reported, inferred, missing, unknown, failed, excluded or deferred",
            observedAt: "ISO date/time with offset",
            reference: "source row ID",
          },
        ],
      },
      optional: ["from", "to", "locality", "credits", "costMicros"],
      findingFields: [
        "url",
        "position",
        "difficulty",
        "volume",
        "clicks",
        "impressions",
        "cluster",
        "intent",
        "section",
        "detail",
      ],
      next: "Preview with --file <report.json>. Repeat with --confirm to save.",
    };
  const report = asReport(body);
  assertScope(report, project);
  if (Date.parse(report.observedAt) > Date.now())
    throw new CliError("The observation time is in the future.");
  const details = {
    report,
    coverage: reconcile(report.requested, report.findings),
  };
  if (confirm !== true || dryRun) return { ...details, saved: false };
  return { ...(await save(get, report)), ...details };
}

async function lookup(
  get: Client["get"],
  plan: InvestigationPlan,
  planId: string,
  v: Fields,
) {
  if (
    plan.savedOnly ||
    !plan.sources.includes("dataforseo") ||
    plan.locality ||
    plan.device !== "all" ||
    plan.from ||
    plan.to ||
    plan.stopAfter === "plan"
  )
    throw new CliError(
      "This plan cannot purchase current national DataForSEO results.",
    );
  const seeds = normalizeKeywords(
    plan.seeds.length ? plan.seeds : [plan.topic],
  );
  if (
    !seeds.length ||
    seeds.length > Math.min(plan.queryLimit, 5) ||
    seeds.length !== (plan.seeds.length || 1)
  )
    throw new CliError(
      "Use 1–5 distinct valid seeds within the selected query limit.",
    );
  if (!["terms", "serp"].includes(String(v.lookup)))
    throw new CliError("Choose --lookup terms or --lookup serp.");
  const terms = v.lookup === "terms";
  if (!terms && seeds.length !== 1)
    throw new CliError("A SERP lookup requires one selected query.");
  const operation = terms ? "keyword_ideas" : "check_serp";
  const params = {
    planId,
    country: plan.country,
    language: plan.language,
    ...(terms
      ? { seeds, limit: plan.limit }
      : { keyword: seeds[0], top: plan.depth }),
  };
  if (v.dryRun) return { operation, params, newCalls: [], costMicros: null };
  let confirm: Fields | undefined;
  if (v.confirm === true) {
    const approval = jsonObject(v.approval);
    const record = jsonObject(approval.confirm);
    if (
      approval.plan !== planId ||
      approval.lookup !== v.lookup ||
      !Array.isArray(record.quotes) ||
      !record.quotes.length
    )
      throw new CliError("Review the current plan's quote first.");
    const quotes = record.quotes.map((q) => keywordQuote.safeParse(q));
    if (quotes.some((q) => !q.success || q.data?.planId !== planId))
      throw new CliError("Invalid provider quote.");
    const cost = quotes.reduce((n, q) => n + (q.data?.costMicros ?? 0), 0);
    if (record.costMicros !== cost || cost < 0 || cost > (plan.costMicros ?? 0))
      throw new CliError(
        "Quote exceeds the plan's DataForSEO allowance or has changed.",
      );
    confirm = record;
  } else if (v.approval)
    throw new CliError("Approving a provider quote requires --confirm.");
  const result = await get<{
    confirm?: unknown;
    costMicros: number;
    receiptIds: string[];
    status: string;
    usage: { remainingMicros: number };
  }>(operation, { ...params, confirm });
  if (result.confirm) {
    const withinLimit = result.costMicros <= result.usage.remainingMicros;
    return {
      status: "preview",
      costMicros: result.costMicros,
      usage: result.usage,
      withinLimit,
      ...(withinLimit && {
        approval: { plan: planId, lookup: v.lookup, confirm: result.confirm },
      }),
      next: withinLimit
        ? "Supply the approval object via --json and repeat with --confirm only after reviewing the cost."
        : "The quote exceeds the remaining allowance. Use saved evidence or create a narrower plan.",
    };
  }
  return {
    ...result,
    next:
      "neatseo research run --plan " +
      planId +
      " --receipts " +
      result.receiptIds.join(","),
  };
}
async function run(get: Client["get"], v: Fields) {
  if (!v.plan) {
    select(v, ["id", "policy", "shadow", "ignoreDead", "confirm", "dryRun"]);
    const policy = v.policy ?? "default";
    if (
      !["default", "v2"].includes(String(policy)) ||
      (!v.shadow && v.ignoreDead)
    )
      throw new CliError(
        "Choose default or v2. --ignore-dead requires --shadow.",
      );
    if (v.confirm && !v.dryRun && !v.id)
      throw new CliError(
        "Provide the reviewed --id for an authorized native run.",
      );
    const request = {
      id: id(v.id ?? crypto.randomUUID(), "run"),
      policy,
      shadow: v.shadow ?? false,
      ignoreDead: v.ignoreDead ?? false,
    };
    if (v.confirm !== true || v.dryRun) {
      const { readiness } = await get<ResearchDashboard>("get_research");
      return {
        request,
        readiness,
        costMicros: null,
        impact: request.shadow
          ? "Paid comparison only. The queue stays unchanged."
          : "Paid AI and DataForSEO research can add ideas to the queue.",
        next:
          "Review provider usage, then repeat with --id " +
          request.id +
          " --confirm.",
      };
    }
    return get("run_research", { ...request, confirm: true });
  }
  select(v, [
    "plan",
    "reports",
    "receipts",
    "nativeRun",
    "confirm",
    "dryRun",
    "lookup",
    "approval",
  ]);
  const record = await read(get, v.plan);
  const plan = asPlan(record.notes);
  assertScope(plan, await scope(get));
  if (plan.stopAfter === "plan")
    throw new CliError(
      "This request stops at the plan. Save a new plan to continue.",
    );
  if (v.lookup) {
    if (v.reports || v.receipts || v.nativeRun)
      throw new CliError(
        "Inspect saved evidence separately before requesting a lookup.",
      );
    return lookup(get, plan, record.id, v);
  }
  if (v.approval) throw new CliError("Specify --lookup with a provider quote.");
  const reportIds = [...new Set(list(v.reports))];
  const receipts = [...new Set(list(v.receipts))].map((item) =>
    id(item, "receipt"),
  );
  if (reportIds.length > 10 || receipts.length > 5)
    throw new CliError("Use at most ten reports and five receipts per run.");
  if (!reportIds.length && requiresReport(plan.sources))
    throw new CliError(
      planNext(plan, record.id),
      6,
      "RESEARCH_REPORT_REQUIRED",
    );
  const reports = await Promise.all(
    reportIds.map(async (r) => asReport((await read(get, r)).notes)),
  );
  const evidence = await collectEvidence(
    get,
    plan,
    reports,
    receipts,
    v.nativeRun ? id(v.nativeRun, "native run") : undefined,
  );
  const usage = reports.every((r) => r.usage === "public")
    ? "public"
    : "research";
  const notes = {
    kind: "neatseo.run.v1",
    plan,
    planId: record.id,
    usage,
    reportIds,
    receipts,
    ...evidence,
  };
  const candidates = shortlist(plan, evidence.findings, usage === "public");
  if (v.dryRun) return { ...notes, candidates, saved: false };
  const saved = await save(get, notes);
  return {
    ...saved,
    ...notes,
    candidates,
    next:
      plan.stopAfter === "evidence" || usage === "research"
        ? "neatseo research export " + saved.id + " --view evidence"
        : evidence.findings.some(usable)
          ? "neatseo research brief --run " +
            saved.id +
            (plan.authority === "eligible" &&
            candidates.some((row) => row.ready)
              ? ""
              : " --candidate <query>")
          : "Refine the plan or attach a compatible report.",
  };
}

function runData(entry: Note) {
  if (
    entry.notes.kind !== "neatseo.run.v1" ||
    !Array.isArray(entry.notes.findings)
  )
    throw new CliError("Select a saved investigation run.");
  const plan = asPlan(entry.notes.plan);
  const findings = entry.notes.findings.map((f) => {
    const parsed = researchFinding.safeParse(f);
    if (!parsed.success) throw new CliError("Invalid saved observation.");
    return parsed.data;
  });
  return { plan, findings };
}

export function compareTerms<T>(
  left: T[],
  right: T[],
  queryOf: (row: T) => string,
) {
  const byTerm = new Map<string, { left: T[]; right: T[] }>();
  for (const [side, rows] of [
    ["left", left],
    ["right", right],
  ] as const)
    for (const row of rows) {
      const key = normalize(queryOf(row));
      const pair = byTerm.get(key) ?? { left: [], right: [] };
      pair[side].push(row);
      byTerm.set(key, pair);
    }
  return [...byTerm].map(([query, pair]) => ({ query, ...pair }));
}

async function compare(get: Client["get"], v: Fields) {
  select(v, ["left", "right"]);
  const leftId = id(v.left, "left research run");
  const rightId = id(v.right, "right research run");
  const [left, right] = await Promise.all([
    findNote(get, leftId),
    findNote(get, rightId),
  ]);
  if (!left && !right) {
    const [a, b] = await Promise.all([
      nativeRecord(get, leftId),
      nativeRecord(get, rightId),
    ]);
    if (a.run.country !== b.run.country || a.run.language !== b.run.language)
      throw new CliError("Compare runs for the same market and language.");
    return {
      left: leftId,
      right: rightId,
      runs: { left: a.run, right: b.run },
      rows: compareTerms(a.rows, b.rows, (row) => row.keyword),
    };
  }
  if (!left || !right)
    throw new CliError(
      "Choose two native research runs or two saved investigations from this project.",
    );
  const a = runData(left),
    b = runData(right);
  if (
    ["projectId", "site", "country", "language", "device", "locality"].some(
      (k) =>
        a.plan[k as keyof InvestigationPlan] !==
        b.plan[k as keyof InvestigationPlan],
    )
  )
    throw new CliError(
      "Compare the same project, market, locality, language and device.",
    );
  return {
    left: left.id,
    right: right.id,
    rows: compareTerms(a.findings, b.findings, (row) => row.query),
    warnings: [left.notes.warnings, right.notes.warnings],
  };
}

async function brief(get: Client["get"], v: Fields) {
  const { run, candidate, idea, expected, confirm, dryRun, ...changes } = v;
  const record = await read(get, run);
  const { plan, findings } = runData(record);
  if (plan.stopAfter === "plan" || plan.stopAfter === "evidence")
    throw new CliError("This investigation stops before creating a brief.");
  if (record.notes.usage !== "public")
    throw new CliError(
      "Research-only material cannot be sent to an article. Select public material.",
    );
  const candidates = record.candidates;
  if (!candidates) throw new CliError("Refresh the research run with a compatible Neatseo API before creating a brief.");
  const automatic = candidate === undefined && plan.authority === "eligible";
  const selected = automatic ? candidates.find((row) => row.ready) : undefined;
  if (automatic && !selected)
    throw new CliError(
      "No eligible candidate. Inspect the shortlist and resolve the evidence gaps first.",
    );
  const keyword = requireValue(
    candidate ?? selected?.query,
    "--candidate <query>",
  );
  const rows = findings.filter(
    (f) => normalize(f.query) === normalize(keyword) && usable(f),
  );
  if (!rows.length)
    throw new CliError(
      "No usable evidence for this candidate. Inspect the saved run.",
    );
  for (const key of [
    "sections",
    "examples",
    "openQuestions",
    "internalLinks",
  ]) {
    if (changes[key] !== undefined) changes[key] = list(changes[key]);
  }
  const direction = briefDirection.safeParse(changes);
  if (!direction.success) throw invalid("brief directions", direction.error);
  const {
    projectId,
    site,
    country,
    language,
    topic,
    target,
    template,
    audience,
    goal,
    competitors,
    sections,
    exclusions,
    examples,
    voice,
    constraints,
    stopAfter,
  } = plan;
  const parsed = directedBrief.safeParse({
    kind: "neatseo.brief.v1",
    projectId,
    site,
    country,
    language,
    topic,
    keyword: rows[0]!.query,
    title: keyword,
    runId: record.id,
    target,
    template,
    audience,
    goal,
    competitors,
    sections,
    exclusions,
    examples,
    voice,
    constraints,
    stopAfter,
    evidence: rows.slice(0, 15),
    ...(selected && {
      recommendation: selected.action,
      target: selected.target,
    }),
    ...direction.data,
  });
  if (!parsed.success) throw invalid("brief", parsed.error);
  const notes = parsed.data;
  const warnings =
    rows.length > 15
      ? [
          "Only the first 15 observations are included. Inspect the complete run.",
        ]
      : [];
  const missing = Object.keys(briefDirection.shape).filter(
    (k) =>
      !Object.hasOwn(notes, k) || notes[k as keyof typeof notes] === undefined,
  );
  const evaluation = candidates.find(
    (row) => normalize(row.query) === normalize(keyword),
  );
  const pendingChecks =
    notes.target ||
    notes.recommendation === "improve" ||
    evaluation?.action === "improve"
      ? updateChecks.filter((check) => !notes.checks?.[check])
      : [];
  const preview = {
    brief: notes,
    automatic,
    warnings,
    missing,
    evaluation,
    pendingChecks,
  };
  if (!idea) {
    if (expected !== undefined)
      throw new CliError("--expected requires --idea.");
    if (dryRun) return preview;
    return { ...(await save(get, notes)), ...preview };
  }
  if (
    notes.recommendation &&
    !["create", "improve"].includes(notes.recommendation) &&
    !(notes.recommendation === "repair" && notes.target)
  )
    throw new CliError(
      "Choose create, improve, or repair with an explicit same-site destination.",
    );
  if (["plan", "evidence", "brief"].includes(stopAfter))
    throw new CliError(
      "Your stopping point prevents attachment to a queue item. Save the brief without --idea.",
    );
  const suggestion_id = id(idea, "idea");
  const prior = await get<Note>("get_research_notes", { suggestion_id });
  const before = prior.found ? prior.notes : {};
  if (dryRun || confirm !== true)
    return {
      ...preview,
      diff: diff(render(before), render(notes)),
      expected: prior.updated_at ?? null,
      next: "Review the diff and add --confirm. For replacements supply --expected <updated_at>.",
    };
  if (prior.found && expected !== prior.updated_at)
    throw new CliError(
      "Review the latest note and supply --expected <updated_at>.",
    );
  return {
    ...(await save(get, notes, { suggestion_id, expected: expected ?? null })),
    ...preview,
  };
}

function nativeView(
  result: Awaited<ReturnType<typeof nativeRecord>>,
  view: string,
  owner: string | null,
  days: number,
) {
  const { run, rows: candidates } = result;
  if (view === "shortlist") {
    const rows = run.shortlist.flatMap((query) =>
      candidates.filter((row) => normalize(row.keyword) === normalize(query)),
    );
    return { ...result, total: rows.length, rows };
  }
  if (view !== "strategy") return result;
  let rank = 0;
  const decisions = [...candidates]
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
    .map((row) => {
      const ready = !run.shadow && row.status === "approved";
      return {
        query: row.keyword,
        ready,
        priority: ready ? ++rank : null,
        target: row.target,
        action: row.target ? "improve" : "create",
        reason: run.shadow
          ? "Comparison only. Review this candidate before promotion."
          : row.reason,
        measure:
          "Compare search results for the same destination, market and period.",
      };
    });
  return {
    ...result,
    strategy: strategy(decisions, owner, run.createdAt, days),
  };
}

async function findNote(get: Client["get"], runId: string) {
  let note: Note | undefined;
  try {
    note = await get<Note>("get_research_notes", { id: runId });
  } catch (error) {
    if (
      !(error instanceof CliError) ||
      !["INSUFFICIENT_SCOPE", "SITE_UNVERIFIED"].includes(error.code)
    )
      throw error;
  }
  return note?.found ? note : undefined;
}

function planNext(plan: InvestigationPlan, id: string) {
  if (plan.stopAfter === "plan")
    return "This plan stops here. Save a new plan to continue.";
  const run = "neatseo research run --plan " + id;
  if (!requiresReport(plan.sources)) return run;
  const sources = plan.sources.map((s) => s === "openseo" ? "OpenSEO" : s);
  return "Import a matching " + sources.join(" or ") +
    " report with neatseo research import, then run " + run + " --reports <report-id>.";
}

function resumeSaved(note: Note, v: Fields) {
  select(v, ["id", "run", "plan", "dryRun"]);
  const value = note.notes;
  const base = { ...note, newCalls: [], saved: false };
  switch (value.kind) {
    case "neatseo.plan.v1": {
      const plan = asPlan(value);
      const ids = note.usage?.receipts.map((r) => r.id) ?? [];
      const pending =
        note.usage?.receipts.filter((r) => r.status !== "complete") ?? [];
      const next = planNext(plan, note.id);
      return {
        ...base,
        pending,
        next: plan.stopAfter === "plan" || requiresReport(plan.sources)
          ? next
          : next + (ids.length ? " --receipts " + ids.join(",") : "") + " --dry-run",
      };
    }
    case "neatseo.run.v1": {
      const { plan, findings } = runData(note);
      const candidates = note.candidates ?? shortlist(plan, findings, value.usage === "public");
      const canBrief =
        value.usage === "public" &&
        plan.stopAfter !== "evidence" &&
        findings.some(usable);
      return {
        ...base,
        candidates,
        next: canBrief
          ? "neatseo research brief --run " +
            note.id +
            (plan.authority === "eligible" && candidates.some((c) => c.ready)
              ? ""
              : " --candidate <query>") +
            " --dry-run"
          : "neatseo research export " + note.id + " --view evidence",
      };
    }
    case "neatseo.import.v1":
      return {
        ...base,
        next:
          "neatseo research run --plan <compatible-plan-id> --reports " +
          note.id +
          " --dry-run",
      };
    case "neatseo.brief.v1":
      return {
        ...base,
        next: "neatseo articles create --brief " + note.id + " --expected " + note.updated_at + " --outline-only --dry-run",
      };
    default:
      throw new CliError("Choose a research plan, report, run or brief.");
  }
}

async function inspect(get: Client["get"], runId: string, v: Fields) {
  const view =
    v.view ??
    (v.days === undefined && v.owner === undefined ? "record" : "strategy");
  if (
    typeof view !== "string" ||
    !["record", "shortlist", "strategy", "evidence"].includes(view)
  )
    throw new CliError("Use --view strategy, shortlist or evidence.");
  if (view !== "strategy" && (v.owner !== undefined || v.days !== undefined))
    throw new CliError(
      "--days and --owner are available on the strategy view.",
    );
  const days = integer(v.days ?? 60, "days");
  if (days < 3 || days > 365)
    throw new CliError("Choose a strategy length from 3 to 365 days.");
  const owner = v.owner === undefined ? null : requireValue(v.owner, "--owner");
  const note = await findNote(get, runId);
  if (!note)
    return nativeView(await nativeRecord(get, runId), view, owner, days);
  if (view === "record") return note;
  const { plan, findings } = runData(note);
  const base = {
    id: note.id,
    plan,
    usage: note.notes.usage,
    warnings: note.notes.warnings,
    excluded: note.notes.excluded,
  };
  if (view === "evidence")
    return { ...base, coverage: note.notes.coverage, findings, rows: findings };
  const rows = note.candidates ?? shortlist(plan, findings, note.notes.usage === "public");
  const report = {
    ...base,
    rows,
    ranking:
      "Only ready proposals are numbered. Demand score uses volume divided by (1 + difficulty / 20), using 50 for missing difficulty. Missing volume stays unknown.",
  };
  if (view === "shortlist") return report;
  return { ...report, strategy: strategy(rows, owner, note.updated_at, days) };
}

export async function investigation(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
): Promise<unknown> {
  if (path[0] === "skills") return skills(path, flags, input);
  const v = fields(flags, input);
  const api = client(call, v);
  if (path[0] === "research" && path[1] === "resume") {
    const ids = [...path.slice(2), v.plan, v.id, v.run].filter(
      (x) => x !== undefined,
    );
    if (ids.length !== 1)
      throw new CliError("Select a single research record ID.");
    const record = await findNote(api.get, id(ids[0], "research record"));
    if (record) return resumeSaved(record, v);
  }
  if (
    Object.hasOwn(
      nativeResearchCommands,
      path[0] === "serp" ? "serp" : path.slice(0, 2).join(" "),
    )
  )
    return nativeResearch(path, v, api);
  const { get } = api;
  const [, action, arg] = path;
  if (
    path.length > 3 ||
    (arg && !["inspect", "evidence", "export"].includes(action ?? ""))
  )
    throw new CliError("Check the research command arguments.");
  switch (action) {
    case "plan":
      return makePlan(get, v);
    case "import":
      return importReport(get, v);
    case "run":
      return run(get, v);
    case "brief":
      return brief(get, v);
    case "compare":
      return compare(get, v);
    case "inspect":
    case "export":
    case "evidence": {
      select(v, [
        "id",
        "run",
        "plan",
        ...(action === "export" ? ["view", "days", "owner"] : []),
      ]);
      const ids = [arg, v.id, v.run, v.plan].filter(
        (value) => value !== undefined,
      );
      if (ids.length !== 1)
        throw new CliError("Select a single research record ID.");
      return inspect(get, id(ids[0], "research record"), v);
    }
    default:
      throw new CliError("Choose a supported research command.");
  }
}
