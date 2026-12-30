import {
  availableChannels,
  canRunManualQuote,
  planFor,
  recommendChannels,
  checkSettings,
  checkInput,
  visibilityQuery,
  calculateMetrics,
  type ReportRecord,
  type VisibilityQuery,
} from "@repo/contracts";
import {
  checkService,
  libraryService,
  spendingService,
  reportService,
  WorkspaceError,
} from "@repo/db";
import { z } from "zod";
import {
  operation,
  mutation,
  destructiveMutation,
  none,
  byId,
  scope,
  page,
  slice,
  type AgentContext,
} from "./agent-definition";

function store(c: AgentContext) {
  return spendingService(...scope(c), c.vaultKey);
}
function checks(c: AgentContext) {
  return checkService(...scope(c), c.vaultKey);
}
const choices = z.strictObject({
  setId: z.uuid().optional(),
  repeatCheckId: z.uuid().optional(),
  markets: z.array(z.string().trim().min(1).max(120)).min(1).max(8).optional(),
  repeats: z.int().min(1).max(13).optional(),
  channels: z
    .union([
      z.literal("all"),
      z.array(z.string().min(1).max(100)).min(1).max(100),
    ])
    .optional(),
});
async function prepare(c: AgentContext, v: z.output<typeof choices>) {
  if (v.repeatCheckId) {
    if (v.setId || v.channels || v.markets || v.repeats)
      throw new WorkspaceError(400, "INVALID_INPUT");
    const { question, estimate } = await store(c).repeatQuestion(v.repeatCheckId);
    if (estimate.planned !== 1 || estimate.eligible !== 1 || !canRunManualQuote(estimate))
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    const { plan } = estimate;
    return {
      summary: {
        repeatCheckId: v.repeatCheckId,
        question,
        questions: 1,
        setId: plan.setId,
        setVersion: estimate.setVersion,
        markets: plan.markets,
        language: plan.language,
        repeats: plan.repeats,
        planned: estimate.planned,
        channels: estimate.targets.map((target) => ({...target, selected: true, requested: true})),
        cost: estimate.cost,
        currency: estimate.currency,
      },
      plan,
    };
  }
  if (!v.setId) throw new WorkspaceError(400, "INVALID_INPUT");
  const [set, access, settings] = await Promise.all([
    libraryService(...scope(c)).getSet(v.setId),
    store(c).get(),
    checks(c).settings(),
  ]);
  const languages = new Set(set.questions.map((q) => q.language));
  const language = set.questions[0]?.language;
  if (!language || languages.size !== 1)
    throw new WorkspaceError(400, "INVALID_INPUT");
  const markets = v.markets ?? [...new Set(set.questions.map((q) => q.market))];
  const options = availableChannels(
    access,
    checkSettings.parse(settings),
    set,
    language,
    {},
  );
  const recommended = recommendChannels(set.id, language, markets, options);
  const ids = v.channels === "all" || !v.channels ? recommended : v.channels;
  if (!ids.every((id) => options.some((o) => o.target.id === id)))
    throw new WorkspaceError(400, "INVALID_INPUT");
  const channels = options.map(({ target: t, markets: allowed, reason }) => ({
    id: t.id,
    assistant: t.assistant,
    channel: t.channel,
    supplier: t.supplier,
    model: t.model,
    search: t.search,
    login: t.login,
    markets: allowed,
    languages: t.languages,
    requested: v.channels === "all" || ids.includes(t.id),
    selected:
      ids.includes(t.id) &&
      !reason &&
      markets.every((m) => allowed.includes(m)),
    blocked:
      reason ??
      (markets.every((m) => allowed.includes(m)) ? null : "Market unsupported"),
  }));
  const chosen = options.filter((o) =>
    channels.some((t) => t.id === o.target.id && t.selected),
  );
  const repeats = v.repeats ?? 1;
  const result = planFor(set.id, language, markets, repeats, chosen);
  const summary = {
    channels,
    markets,
    language,
    questions: set.count,
    setId: set.id,
    setVersion: set.version,
    repeats,
    planned: chosen.length * set.count * markets.length * repeats,
  };
  return { summary, plan: result.success ? result.data : null };
}
const runFilters = z.strictObject({
  ...byId.shape,
  market: visibilityQuery.shape.market,
  target: visibilityQuery.shape.target,
  kind: visibilityQuery.shape.kind,
  track: visibilityQuery.shape.track,
  question: z.string().min(1).max(2048).optional(),
  setVersion: z.int().positive().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
async function comparison(c: AgentContext, v: z.output<typeof runFilters>) {
  const service = checks(c);
  if (v.from && v.to && v.from > v.to)
    throw new WorkspaceError(400, "INVALID_INPUT");
  const records = await service.comparison(v.id);
  const first = records[0];
  if (!first) throw new WorkspaceError(404, "NOT_FOUND");
  const [progress, { samples, all, timeZone }] = await Promise.all([
    service.progress(first.id),
    reportService(...scope(c), c.vaultKey).visibilityRun(first.comparisonId),
  ]);
  const byCheck = new Map(all.map((record) => [record.checkId, record]));
  const groups = new Map<string, ReportRecord[]>();
  const rows = records.flatMap(
    ({ instructions: _i, receiptId: _r, quoteId: _q, ...item }) => {
      const measured = byCheck.get(item.id);
      if (
        (v.market && item.market !== v.market) ||
        (v.target && measured?.target !== v.target) ||
        (v.track && measured?.track !== v.track) ||
        (v.kind && measured?.kind !== v.kind) ||
        (v.question &&
          item.promptId !== v.question &&
          item.question !== v.question) ||
        (v.setVersion && v.setVersion !== item.setVersion) ||
        (v.from && (!measured || measured.day < v.from)) ||
        (v.to && (!measured || measured.day > v.to))
      )
        return [];
      if (measured) {
        const key = JSON.stringify([
          measured.target,
          measured.market,
          measured.kind,
          measured.track,
        ]);
        const group = groups.get(key) ?? [];
        group.push(measured);
        groups.set(key, group);
      }
      return [{ ...item, assessment: samples.get(item.id) ?? null }];
    },
  );
  const channels = [...groups.values()].map((group) => {
    const { target, assistant, market, kind, track } = group[0]!;
    return {
      target,
      assistant,
      market,
      kind,
      track,
      metrics: calculateMetrics(group),
    };
  });
  return {
    run: first.comparisonId,
    progress,
    timeZone,
    matched: rows.length,
    channels,
    rows,
  };
}
async function outcomes(c: AgentContext, query: VisibilityQuery) {
  return reportService(...scope(c), c.vaultKey).visibility(query);
}
export const visibilityOperations = [
  operation(
    "get_visibility_quote",
    "Inspect the cost, coverage and expiry of one AI visibility quote.",
    byId,
    "checks",
    async (c, { id }) => {
      const {
        connectionMask: _m,
        connectionVersion: _v,
        targetConnections: _t,
        ...quote
      } = await store(c).quote(id);
      return quote;
    },
  ),
  operation(
    "get_visibility_runs",
    "List monitoring comparisons with exact IDs, most recent first.",
    page,
    "read",
    async (c, v) => {
      const grouped = new Map<
        string,
        {
          run: string;
          createdAt: string;
          checks: number;
          channels: Set<string>;
        }
      >();
      for (const row of await checks(c).list()) {
        const run = row.comparisonId;
        const group = grouped.get(run) ?? {
          run,
          createdAt: row.createdAt,
          checks: 0,
          channels: new Set<string>(),
        };
        group.checks++;
        group.channels.add(row.route.assistant);
        grouped.set(run, group);
      }
      return slice(
        [...grouped.values()].map((r) => ({ ...r, channels: [...r.channels] })),
        v,
      );
    },
  ),
  operation(
    "get_visibility_questions",
    "Read an immutable question set with its original wording, market and language.",
    byId,
    "read",
    (c, { id }) => libraryService(...scope(c)).getSet(id),
  ),
  operation(
    "get_visibility_channels",
    "Inspect supported monitoring channels, modes, prices and markets. Supply setId to check exact compatibility.",
    choices,
    "read",
    async (c, v) => {
      if (v.setId || v.repeatCheckId) return (await prepare(c, v)).summary;
      const targets = await store(c).targets();
      return { channels: targets.filter((t) => t.supplier === "dataforseo") };
    },
  ),
  mutation(
    "plan_visibility",
    "Save a short-lived quote for a setId or supply only repeatCheckId to repeat one original question on its exact channel and market. No runs, charges or schedules.",
    choices,
    "checks",
    async (c, v) => {
      const { summary, plan } = await prepare(c, v);
      if (!plan)
        return {
          ...summary,
          quote: null,
          reason:
            "No eligible combination. Review the channel and market requirements.",
        };
      const {
        connectionMask: _m,
        connectionVersion: _v,
        targetConnections: _t,
        ...quote
      } = await store(c).preview(plan);
      if (v.repeatCheckId && (quote.plan.repeatCheckId !== v.repeatCheckId ||
        quote.planned !== 1 || quote.eligible !== 1 || !canRunManualQuote(quote)))
        throw new WorkspaceError(409, "QUOTE_CHANGED");
      return { ...summary, quote };
    },
  ),
  destructiveMutation(
    "run_visibility",
    "Start a one-time paid check from a reviewed quote. Reuse requestKey to reconcile a retry.",
    z.strictObject({ ...checkInput.shape, confirm: z.literal(true) }),
    "checks",
    (c, { confirm: _ok, ...v }) => checks(c).start(v),
  ),
  operation(
    "get_visibility_run",
    "Read a comparison by comparison or check ID. Progress and spending cover the whole run. Matched rows and metrics use the supplied filters.",
    runFilters,
    "read",
    comparison,
  ),
  operation(
    "get_citation_outcomes",
    "Follow the measured impact of a specific article, release commit or URL. No new checks are scheduled.",
    z.strictObject({
      ...visibilityQuery.shape,
      release: z.string().min(1).max(2048).optional(),
    }),
    "read",
    async (c, { release, ...query }) => {
      const data = await outcomes(c, query);
      const gaps = data.gaps.filter(
        (g) =>
          !release ||
          g.articleId === release ||
          g.release?.commit === release ||
          g.release?.url === release,
      );
      return {
        from: data.from,
        to: data.to,
        selected: data.selected,
        rows: gaps.map(
          ({ id, articleId, question, release, results, stage }) => ({
            id,
            articleId,
            question,
            release,
            results,
            stage,
            ...(results?.repeat?.repeatCheckId && {
              next: "neatseo visibility plan --repeat-check-id " + results.repeat.repeatCheckId,
            }),
          }),
        ),
      };
    },
  ),
  operation(
    "get_project_usage",
    "Show project provider usage and held amounts for the current accounting period. Provider invoices can differ.",
    none,
    "read",
    async (c) => {
      const { usage, holds } = await store(c).get();
      return { usage, holds };
    },
  ),
];
