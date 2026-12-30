import {
  keywordLocations,
  matchesInvestigation,
  researchFinding,
  type InvestigationPlan,
  type InvestigationImport,
  type ResearchFinding,
  type SearchDashboard,
  type KeywordHistory,
  type OrganicResult,
  type ResearchReport,
} from "@repo/contracts";
import type { Client } from "./editorial-common";
import { CliError } from "./session";

import { normalizeFinding as normalize } from "@repo/contracts";
export { normalize };
export function reconcile(requested: string[], findings: ResearchFinding[]) {
  const returned = new Set(findings.map((f) => normalize(f.query)));
  const wanted = new Set(requested.map(normalize));
  return {
    requested: requested.length,
    received: findings.length,
    distinct: returned.size,
    duplicateRequests: requested.length - wanted.size,
    repeatedTerms: findings.length - returned.size,
    missing: requested.filter((q) => !returned.has(normalize(q))),
    unexpected: [...returned].filter((q) => !wanted.has(q)),
    failed: findings.filter((f) => f.status === "failed").map((f) => f.query),
    unresolved: findings
      .filter((f) => ["unknown", "missing", "deferred"].includes(f.status))
      .map((f) => f.query),
  };
}

export function checkReport(
  plan: InvestigationPlan,
  report: InvestigationImport,
) {
  if (!matchesInvestigation(plan, report))
    throw new CliError(
      "Report scope or dates differ from the plan. Check the project, market, source, device and period.",
    );
  if (
    plan.freshSince &&
    Date.parse(report.observedAt) < Date.parse(plan.freshSince)
  )
    throw new CliError(
      "The imported report predates the required evidence cutoff.",
    );
}
type Page<T> = { rows: T[]; total: number };
type KeywordResult = {
  country: string;
  language: string;

  receipts: {
    id: string;
    keyword: string;
    operation: string;
    status: string;
    createdAt: string;
    costMicros: number | null;
    results?: OrganicResult[];
    metricCount?: number;
    metrics?: {
      keyword: string;
      volume: number | null;
      difficulty: number | null;
      otherLanguage?: boolean;
      detectedLanguage?: string | null;
    }[];
  }[];
};
type Rank = { keyword: string; checks: KeywordHistory[] };
type Row = InvestigationPlan["sources"][number];
type NativePage = {
  run: Omit<ResearchReport, "candidates">;
  rows: ResearchReport["candidates"];
  total: number;
};
type SavedRun = Pick<
  ResearchReport,
  "id" | "shadow" | "status" | "site" | "country" | "language" | "createdAt"
> & {
  matching: Pick<ResearchReport["candidates"][number], "keyword" | "status">[];
};
function mixedSources(plan: InvestigationPlan) {
  return (
    !plan.locality &&
    plan.device === "all" &&
    plan.sources.includes("dataforseo") &&
    plan.sources.includes("search-console")
  );
}
export function bestSavedRun(plan: InvestigationPlan, runs: SavedRun[]) {
  if (!mixedSources(plan) || plan.from || plan.to) return;
  const requested = new Set(
    [plan.topic, ...plan.seeds, ...(plan.questions ?? [])].map(normalize),
  );
  const exclusions = plan.exclusions?.map(normalize);
  return runs
    .filter(
      (r) =>
        !r.shadow &&
        r.status === "completed" &&
        r.site === plan.site &&
        r.country === plan.country &&
        r.language === plan.language &&
        (!plan.freshSince ||
          Date.parse(r.createdAt) >= Date.parse(plan.freshSince)),
    )
    .flatMap((run) => {
      const matches = run.matching.filter((row) => {
        const term = normalize(row.keyword);
        return (
          requested.has(term) && !exclusions?.some((x) => term.includes(x))
        );
      });
      if (!matches.length) return [];
      const usable = matches.filter(
        (r) => r.status === "approved" || r.status === "pending",
      );
      return [{ run, matches, usable }];
    })
    .sort(
      (a, b) =>
        b.usable.length - a.usable.length ||
        b.matches.length - a.matches.length ||
        Date.parse(b.run.createdAt) - Date.parse(a.run.createdAt),
    )[0]?.run;
}
export async function nativeRecord(get: Client["get"], runId: string) {
  const page = await get<NativePage>("get_research", { id: runId, limit: 100 });
  const { run, total } = page;
  const candidates = [...page.rows];
  while (candidates.length < total) {
    const next = await get<NativePage>("get_research", {
      id: runId,
      limit: 100,
      offset: candidates.length,
    });
    if (
      !next.rows.length ||
      next.total !== total ||
      next.run.status !== run.status ||
      next.run.finishedAt !== run.finishedAt
    )
      throw new CliError(
        "This research run changed while reading it. Retry the export.",
      );
    candidates.push(...next.rows);
  }
  return { id: runId, kind: "native", run, total, rows: candidates };
}

export async function collectEvidence(
  get: Client["get"],
  plan: InvestigationPlan,
  reports: InvestigationImport[],
  receipts: string[],
  nativeRun?: string,
) {
  const warnings: string[] = [];
  const excluded: { query: string; reason: string }[] = [];
  const evidence: ResearchFinding[] = [];
  const coverage: Record<string, unknown> = {};
  const usable = new Set(plan.sources);
  const requested = [
    ...new Set([plan.topic, ...plan.seeds, ...(plan.questions ?? [])]),
  ];
  const seeds = requested.map(normalize);
  const relevant = (query: string) =>
    seeds.some((seed) => normalize(query).includes(seed));
  const market = { country: plan.country, language: plan.language };
  const exactScope = !!plan.locality || plan.device !== "all";
  const omit = (query: string, reason: string) =>
    excluded.push({ query, reason });
  function add(row: ResearchFinding) {
    const parsed = researchFinding.safeParse(row);
    if (!parsed.success)
      return omit(row.query, "Invalid or incomplete observation");
    if (
      (plan.from || plan.to) &&
      row.source === "dataforseo" &&
      !reports.some((report) => report.findings.includes(row))
    ) {
      const day = row.observedAt.slice(0, 10);
      if ((plan.from && day < plan.from) || (plan.to && day > plan.to))
        return omit(row.query, "Outside the requested period");
    }
    if (
      plan.freshSince &&
      Date.parse(row.observedAt) < Date.parse(plan.freshSince)
    )
      return omit(row.query, "Before the requested cutoff");
    if (
      plan.exclusions?.some((x) => normalize(row.query).includes(normalize(x)))
    )
      return omit(row.query, "Excluded by the plan");
    if (
      row.url &&
      plan.siteSection &&
      new URL(row.url).origin === new URL(plan.site).origin &&
      !new URL(row.url).pathname.startsWith(plan.siteSection)
    )
      return omit(row.query, "Outside the requested section");
    if (
      evidence.some(
        (f) =>
          f.query === row.query &&
          f.url === row.url &&
          f.reference === row.reference &&
          f.source === row.source &&
          f.observedAt === row.observedAt,
      )
    )
      return omit(row.query, "Duplicate observation");
    if (
      !evidence.some((f) => normalize(f.query) === normalize(row.query)) &&
      new Set(evidence.map((f) => normalize(f.query))).size >= plan.limit
    )
      return omit(row.query, "Candidate limit");
    evidence.push(parsed.data);
  }
  const seenReports = new Set<string>();
  for (const report of reports) {
    checkReport(plan, report);
    const key = report.source + "/" + report.reportId;
    if (seenReports.has(key))
      throw new CliError(
        "This provider report is already in the investigation.",
      );
    seenReports.add(key);
    for (const row of report.findings) add(row);
    coverage[report.source + "/" + report.reportId] = {
      ...reconcile(report.requested, report.findings),
      observedAt: report.observedAt,
      credits: report.credits,
      costMicros: report.costMicros,
      usage: report.usage,
    };
  }
  if (reports.length)
    coverage.importedUsage = {
      reports: reports.length,
      recordedCostMicros: reports.reduce(
        (sum, r) => sum + (r.costMicros ?? 0),
        0,
      ),
      unreportedCosts: reports.filter((r) => r.costMicros === undefined).length,
      recordedOpenSeoCredits: reports
        .filter((r) => r.source === "openseo")
        .reduce((sum, r) => sum + (r.credits ?? 0), 0),
      unreportedOpenSeoCredits: reports.filter(
        (r) => r.source === "openseo" && r.credits === undefined,
      ).length,
      scope:
        "Prior reports only. Importing saved results consumes no new credits.",
    };
  const attempt = async (source: Row, read: () => Promise<void>) => {
    if (!usable.has(source)) return;
    try {
      await read();
    } catch (error) {
      warnings.push(
        source +
          " unavailable. " +
          (error instanceof CliError
            ? error.message
            : "Check access and try again."),
      );
    }
  };
  async function readNative(id: string, automatic: boolean) {
    if (!mixedSources(plan))
      throw new CliError(
        "Mixed native evidence requires DataForSEO and Search Console in an unrestricted device and country scope.",
      );
    const { run, rows, total } = await nativeRecord(get, id);
    if (
      run.site !== plan.site ||
      run.country !== plan.country ||
      run.language !== plan.language
    )
      throw new CliError("The native run used a different site or market.");
    coverage.native = {
      id: run.id,
      selection: automatic ? "Matching saved terms" : "Selected by ID",
      observedAt: run.createdAt,
      status: run.status,
      total,
      received: rows.length,
      receipts: run.receipts.map(({ id, status, costMicros, cached }) => ({
        id,
        status,
        costMicros,
        cached,
      })),
    };
    for (const row of rows) {
      if (
        automatic
          ? !seeds.includes(normalize(row.keyword))
          : !relevant(row.keyword)
      )
        continue;
      const common = {
        query: row.keyword,
        observedAt: run.createdAt,
        reference: run.id,
      };
      add({
        ...common,
        status: ["approved", "pending"].includes(row.status)
          ? "estimated"
          : row.status === "rejected"
            ? "excluded"
            : "deferred",
        source: row.source === "search" ? "search-console" : "dataforseo",
        intent: row.intent ?? undefined,
        cluster: row.cluster ?? undefined,
        difficulty: row.difficulty,
        volume: row.volume,
        position: row.position,
        impressions: row.impressions,
        url: row.target,
        detail: row.reason || undefined,
      });
      for (const result of row.competition?.results.slice(0, plan.depth) ??
        []) {
        if (result.url)
          add({
            ...common,
            status: "observed",
            source: "dataforseo",
            url: result.url,
            detail: result.title || undefined,
          });
      }
    }
  }
  if (nativeRun) await readNative(nativeRun, false);
  else if (
    mixedSources(plan) &&
    !plan.from &&
    !plan.to &&
    !receipts.length &&
    !reports.length
  )
    await attempt("dataforseo", async () => {
      const { runs } = await get<{ runs: SavedRun[] }>("get_research", {
        terms: requested,
      });
      const selected = bestSavedRun(plan, runs);
      if (selected) await readNative(selected.id, true);
      else coverage.native = { checked: runs.length, matching: 0 };
    });
  if (receipts.length) {
    if (!usable.has("dataforseo") || exactScope)
      throw new CliError(
        "Receipt lookup requires country-wide DataForSEO with device all.",
      );
    const data = await get<KeywordResult>("get_keyword_results", {
      ...market,
      receiptIds: receipts,
      limit: plan.limit,
    });
    if (data.country !== plan.country || data.language !== plan.language)
      throw new CliError("Receipt market changed.");
    for (const row of data.receipts) {
      coverage[row.id] = {
        status: row.status,
        costMicros: row.costMicros,
        observedAt: row.createdAt,
        metricCount: row.metricCount,
        returned: row.metrics?.length,
        truncated:
          row.metricCount !== undefined &&
          row.metricCount > (row.metrics?.length ?? 0),
      };
      if (!seeds.includes(normalize(row.keyword)))
        throw new CliError("A receipt belongs to a different query.");
      if (row.status !== "complete")
        warnings.push(
          "Receipt " +
            row.id +
            " is " +
            row.status +
            ". Inspect before buying again.",
        );
      for (const item of row.results?.slice(0, plan.depth) ?? [])
        if (item.url)
          add({
            query: row.keyword,
            url: item.url,
            position: item.position,
            status: "observed",
            source: "dataforseo",
            reference: row.id,
            observedAt: row.createdAt,
            detail: item.title || undefined,
          });
      for (const metric of row.metrics ?? []) {
        if (
          metric.otherLanguage ||
          (metric.detectedLanguage && metric.detectedLanguage !== plan.language)
        ) {
          omit(metric.keyword, "Different language");
          continue;
        }
        add({
          query: metric.keyword,
          volume: metric.volume,
          difficulty: metric.difficulty,
          status:
            metric.volume === null && metric.difficulty === null
              ? "unknown"
              : "estimated",
          source: "dataforseo",
          reference: row.id,
          observedAt: row.createdAt,
        });
      }
    }
  }
  if (plan.locality)
    warnings.push(
      "Locality-specific demand requires a matching imported report. National metrics are excluded.",
    );
  if (
    !plan.locality &&
    (usable.has("search-console") || usable.has("analytics"))
  ) {
    await attempt(
      usable.has("search-console") ? "search-console" : "analytics",
      async () => {
        const { rows, total, report, analytics } = await get<
          Page<SearchDashboard["report"]["pairs"][number]> &
            Pick<SearchDashboard, "analytics" | "report">
        >("get_search_performance", {
          section: "pairs",
          country: keywordLocations[plan.country].country,
          device: plan.device === "all" ? undefined : plan.device.toUpperCase(),
          from: plan.from,
          to: plan.to,
          limit: 100,
        });
        if (usable.has("analytics"))
          coverage.analytics = analytics
            ? {
                days: analytics.days,
                organicSessions: analytics.organicSessions,
                lastSyncedAt: analytics.lastSyncedAt,
                status: analytics.status,
                scope: "Property totals only",
              }
            : null;
        if (!usable.has("search-console")) return;
        coverage.search = {
          from: report.from,
          to: report.to,
          status: report.link?.status ?? "disconnected",
          reportedDays: report.reportedDays,
          total,
          received: rows.length,
          truncated: report.truncated || total > rows.length,
        };
        if (!report.link?.lastSyncedAt || !rows.length)
          warnings.push(
            report.link
              ? "No disclosed query and page pairs for this period."
              : "Search Console is disconnected.",
          );
        if (!report.link?.lastSyncedAt) return;
        for (const row of rows)
          if (relevant(row.query) || row.page === plan.target)
            add({
              query: row.query,
              url: row.page,
              source: "search-console",
              status: "observed",
              reference: report.from + "/" + report.to,
              observedAt: report.link.lastSyncedAt,
              position: row.current.position,
              impressions: row.current.impressions,
              clicks: row.current.clicks,
            });
      },
    );
  }
  if (!exactScope)
    await attempt("dataforseo", async () => {
      const { rows } = await get<{ rows: Rank[] }>("get_rankings", market);
      coverage.rankings = { tracked: rows.length };
      for (const row of rows) {
        if (!relevant(row.keyword)) continue;
        const last = [...row.checks].reverse().find((check) => {
          const date = check.checkedAt.slice(0, 10);
          return (
            (!plan.from || date >= plan.from) && (!plan.to || date <= plan.to)
          );
        });
        if (last)
          add({
            query: row.keyword,
            url: last.url ?? undefined,
            reference: row.keyword,
            status: last.position === null ? "unknown" : "observed",
            position: last.position,
            source: "dataforseo",
            observedAt: last.checkedAt,
          });
      }
    });
  await attempt("inventory", async () => {
    const { rows, total, scannedAt, truncated } = await get<
      Page<{ title: string; url: string; h1: string }> & {
        scannedAt: string | null;
        truncated: boolean;
      }
    >("get_pages", { limit: plan.pageLimit });
    coverage.inventory = {
      scannedAt,
      total,
      received: rows.length,
      truncated: truncated || rows.length < total,
    };
    if (!scannedAt) return;
    for (const row of rows) {
      const content = [row.h1, row.title, row.url].filter(Boolean).join(" ");
      const query = requested.find((phrase) =>
        normalize(content).includes(normalize(phrase)),
      );
      if (query || row.url === plan.target)
        add({
          query: query ?? plan.topic,
          url: row.url,
          status: "observed",
          source: "inventory",
          reference: row.url.slice(0, 200),
          observedAt: scannedAt,
          detail: row.h1 || row.title || undefined,
        });
    }
  });
  await attempt("context", async () => {
    const { selected, excluded } = await get<{
      selected: { id: string; proofCount: number; validUntil?: string }[];
      excluded: Page<{ reason: string }>;
    }>("preview_context_evidence", {
      topic: plan.topic,
      ...market,
      limit: plan.limit,
    });
    coverage.context = {
      matched: selected.length,
      versions: selected.map(({ id, proofCount, validUntil }) => ({
        id,
        proofCount,
        validUntil,
      })),
      excluded: excluded.total,
      reasons: [...new Set(excluded.rows.map((row) => row.reason))],
      scope: "Authorized facts are selected again at writing time.",
    };
  });
  await attempt("visibility", async () => {
    const { rows, total } = await get<
      Page<{ id: string; question: string; stage: string }>
    >("get_citation_gaps", { limit: plan.limit });
    coverage.visibility = {
      total,
      related: rows
        .filter((r) => relevant(r.question))
        .map((r) => ({ id: r.id, stage: r.stage })),
      scope: "Review comparable samples before acting.",
    };
  });
  for (const source of ["openseo", "public", "import"] as const) {
    if (usable.has(source) && !reports.some((r) => r.source === source))
      warnings.push(
        "Supply a compatible " +
          source +
          " report with research import. No substitute was purchased.",
      );
  }
  if (!evidence.length)
    warnings.push(
      "No matching evidence. Inspect the coverage, revise your terms or supply a compatible report.",
    );
  const summary = reconcile(requested, evidence);
  return { findings: evidence, coverage, warnings, excluded, summary };
}
