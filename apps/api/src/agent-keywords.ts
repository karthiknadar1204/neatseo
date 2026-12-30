import { z } from "zod";
import {
  searchCitations,
  rankMovement,
  keywordMarket,
  keywordQuote,
  keywordSuggest,
  keywordTrackLimit,
  normalizeKeywords,
  type KeywordCountry,
  type KeywordQuote,
  type KeywordReceipt,
  type KeywordMetric,
  type KeywordRequest,
  type ReportedKeyword,
} from "@repo/contracts";
import { keywordService, WorkspaceError } from "@repo/db";
import * as provider from "worker/keywords";
import type { AgentContext } from "./agent-definition";

export function keywordAccountService(
  c: AgentContext,
): ReturnType<typeof keywordService> {
  return keywordService(
    c.database,
    c.actor,
    { workspaceId: c.workspaceId, projectId: c.projectId },
    c.vaultKey,
    provider,
  );
}
const target = {
  country: z.optional(keywordMarket.shape.country),
  language: z.optional(keywordMarket.shape.language),
};
type Target = { country?: KeywordCountry; language?: string };
function market({ country, language }: Target) {
  if (country && language) return { country, language };
  if (country !== undefined || language !== undefined)
    throw new WorkspaceError(400, "INVALID_INPUT");
  return null;
}
const term = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) => normalizeKeywords([v]).length === 1);
export const suggestions = z.strictObject({
  seed: keywordSuggest.shape.seed,
  modifiers: z.optional(keywordSuggest.shape.modifiers),
  language: z.optional(keywordSuggest.shape.language),
});
export async function suggest(
  c: AgentContext,
  args: z.output<typeof suggestions>,
) {
  const keywords = keywordAccountService(c);
  const { seed, modifiers = [] } = args;
  const language = args.language ?? (await keywords.projectMarket()).language;
  const result = await keywords.suggest({ seed, language, modifiers });
  return { seed, language, suggestions: result.keywords };
}
export const tracking = z.strictObject({
  ...target,
  keywords: z
    .array(
      z.strictObject({
        keyword: term,
        volume: z.int().nonnegative().optional(),
        kd: z.number().min(0).max(100).optional(),
        cpc: z.number().nonnegative().optional(),
        intent: z.string().trim().min(1).max(200).optional(),
      }),
    )
    .min(1)
    .max(keywordTrackLimit),
});
export async function track(c: AgentContext, args: z.output<typeof tracking>) {
  const keywords = keywordAccountService(c);
  const selected = market(args) ?? (await keywords.projectMarket());
  const reported = new Map<
    string,
    Omit<ReportedKeyword, "recordedAt" | "source">
  >();
  const terms = normalizeKeywords(args.keywords.map((v) => v.keyword));
  for (const { keyword, ...fields } of args.keywords) {
    if (!Object.keys(fields).length) continue;
    const key = normalizeKeywords([keyword])[0]!;
    reported.set(key, { ...reported.get(key), ...fields });
  }
  await keywords.track({
    ...selected,
    tracked: true,
    keywords: terms,
    reported,
  });
  const { schedule } = await keywords.recorded(selected);
  return { ...selected, tracked: terms, scheduleEnabled: schedule.enabled };
}

export const untracking = z.strictObject({
  ...target,
  keywords: z.array(term).min(1).max(keywordTrackLimit),
  confirm: z.literal(true),
});
export async function untrack(
  c: AgentContext,
  args: z.output<typeof untracking>,
) {
  const keywords = keywordAccountService(c);
  const selected = market(args) ?? (await keywords.projectMarket());
  const terms = normalizeKeywords(args.keywords);
  await keywords.track({ ...selected, tracked: false, keywords: terms });
  return { ...selected, untracked: terms };
}
export const rankings = z.strictObject({
  ...target,
  keyword: term.optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
});
export async function ranks(c: AgentContext, args: z.output<typeof rankings>) {
  const { tracked, metrics, country, language, schedule, domain, strength } =
    await keywordAccountService(c).recorded(market(args));
  const byTerm = new Map(metrics.map((m) => [m.keyword, m]));
  const days = args.days ?? 30;
  const since = Date.now() - days * 86_400_000;
  const term = args.keyword ? normalizeKeywords([args.keyword])[0] : null;
  const rows = tracked
    .filter((r) => !term || term === r.keyword)
    .map((r) => {
      const {
        checks,
        prior,
        first,
        current: latest,
        cutoffChange,
        windowChange,
      } = rankMovement(r.history, since);
      const current = latest?.position ?? null;
      const metric = byTerm.get(r.keyword);
      return {
        keyword: r.keyword,
        search_volume: metric?.volume ?? null,
        keyword_difficulty: metric?.difficulty ?? null,
        reported: r.reported ?? null,
        checked: !!latest,
        pending: r.pending,
        current_position: current,
        cutoff_position: prior?.position ?? null,
        cutoff_checked_at: prior?.checkedAt ?? null,
        cutoff_change: cutoffChange,
        window_start_position: first?.position ?? null,
        window_change: windowChange,
        change: windowChange,
        current_url: latest?.url ?? null,
        checks,
      };
    });
  rows.sort(
    (a, b) =>
      (a.current_position ?? Infinity) - (b.current_position ?? Infinity) ||
      (b.search_volume ?? b.reported?.volume ?? -1) -
        (a.search_volume ?? a.reported?.volume ?? -1) ||
      a.keyword.localeCompare(b.keyword),
  );
  const overviews = domain
    ? searchCitations(
        domain,
        rows.map(({ keyword, checks }) => ({ keyword, history: checks })),
      )
    : null;
  return {
    country,
    language,
    days,
    scheduleEnabled: schedule.enabled,
    domainStrength: strength[0] ?? null,
    overviews,
    rows,
  };
}

const confirm = z.strictObject({
  quotes: z.array(keywordQuote).min(1).max(5),
  costMicros: z.int().nonnegative(),
});
export const ideas = z.strictObject({
  ...target,
  planId: z.uuid().optional(),
  seeds: z.array(term).min(1).max(20),
  related: z.boolean().optional(),
  limit: z.int().min(1).max(200).optional(),
  fresh: z.boolean().optional(),
  confirm: confirm.optional(),
});
export const serp = z.strictObject({
  ...target,
  planId: z.uuid().optional(),
  keyword: term,
  top: z.int().min(1).max(100).optional(),
  confirm: confirm.optional(),
});
export const results = z.strictObject({
  ...target,
  receiptIds: z.array(z.uuid()).min(1).max(5),
  limit: z.int().min(1).max(200).optional(),
});
function mergedIdeas(rows: KeywordReceipt[], language: string, limit: number) {
  const merged = new Map<string, KeywordMetric>();
  for (const row of rows) {
    if (
      row.status !== "complete" ||
      !["suggestions", "related"].includes(row.input.operation)
    )
      continue;
    for (const metric of row.response?.metrics ?? []) {
      if (
        metric.volume === null ||
        metric.otherLanguage ||
        (metric.detectedLanguage && metric.detectedLanguage !== language)
      )
        continue;
      const name = metric.keyword.trim().toLowerCase();
      if ((merged.get(name)?.volume ?? -1) < metric.volume)
        merged.set(name, metric);
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.volume! - a.volume!)
    .slice(0, limit)
    .map(({ keyword, volume, difficulty, cpc }) => ({
      keyword,
      volume,
      kd: difficulty,
      cpc,
    }));
}
export async function lookup(c: AgentContext, args: z.output<typeof results>) {
  const { country, language, receipts } = await keywordAccountService(
    c,
  ).recorded(market(args));
  const limit = args.limit ?? 100;
  const rows = [...new Set(args.receiptIds)].map((id) => {
    const row = receipts.find((r) => r.id === id);
    if (
      !row ||
      !["suggestions", "related", "live"].includes(row.input.operation)
    )
      throw new WorkspaceError(404, "NOT_FOUND");
    return row;
  });
  return {
    country,
    language,
    ideas: mergedIdeas(rows, language, limit),
    receipts: rows.map(
      ({ id, input, createdAt, status, response, reason }) => ({
        id,
        keyword: input.keywords[0],
        operation: input.operation,
        createdAt,
        status,
        reason,
        costMicros: response?.costMicros ?? null,
        ...(input.operation !== "live" &&
          status === "complete" && {
            metricCount: response?.metrics?.length ?? 0,
            metrics: response?.metrics
              ?.slice(0, limit)
              .map(
                ({
                  keyword,
                  volume,
                  difficulty,
                  detectedLanguage,
                  otherLanguage,
                }) => ({
                  keyword,
                  volume,
                  difficulty,
                  detectedLanguage,
                  otherLanguage,
                }),
              ),
          }),
        ...(input.operation === "live" && {
          depth: response?.effectiveDepth ?? input.depth,
          results:
            status === "complete" ? response?.results?.slice(0, limit) : null,
        }),
      }),
    ),
  };
}

function lookupStatus(receipts: Pick<KeywordReceipt, "status">[]) {
  const statuses = new Set(receipts.map((r) => r.status));
  if (statuses.has("uncertain")) return "uncertain";
  if (statuses.has("queued") || statuses.has("running") || statuses.has("pending"))
    return "submitted";
  if (!statuses.has("complete")) return "failed";
  return statuses.size === 1 ? "complete" : "partial";
}

async function research(
  c: AgentContext,
  requests: KeywordRequest[],
  approved: z.output<typeof confirm> | undefined,
  limit: number,
  planId: string | undefined,
) {
  const keywords = keywordAccountService(c);
  const { country, language } = requests[0]!;
  const quotes: KeywordQuote[] = [];
  if (approved) {
    if (approved.quotes.length !== requests.length)
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    for (const [index, quote] of approved.quotes.entries()) {
      const request = requests[index]!;
      if (
        quote.planId !== planId ||
        quote.request.country !== country ||
        quote.request.language !== language ||
        quote.request.operation !== request.operation ||
        quote.request.keywords.length !== 1 ||
        quote.request.keywords[0] !== request.keywords[0] ||
        quote.request.depth !== request.depth ||
        quote.request.limit !== request.limit ||
        quote.request.fresh !== request.fresh
      )
        throw new WorkspaceError(409, "QUOTE_CHANGED");
      quotes.push(quote);
    }
  } else {
    for (const request of requests)
      quotes.push(await keywords.quote(request, planId));
  }
  const costMicros = quotes.reduce((n, q) => n + q.costMicros, 0);
  const receiptIds = quotes.flatMap((q) => q.receiptIds);
  const cached = quotes.filter((q) => q.cached).length;
  if (approved) {
    if (approved.costMicros !== costMicros)
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    if (
      costMicros &&
      (!c.workflows?.keywords || (await c.workflows.health()) !== "ready")
    )
      throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
    await keywords.runMany(quotes);
    if (costMicros)
      await c.workflows?.keywords?.(c.projectId).catch(() => undefined);
  }
  const details = {
    country,
    language,
    cached,
    costMicros,
    receiptIds,
    limit,
    ...(planId && { usage: await keywords.planUsage(planId) }),
  };
  if (!approved && cached !== quotes.length)
    return { ...details, status: "preview", confirm: { quotes, costMicros } };
  const data = await lookup(c, { country, language, receiptIds, limit });
  return {
    ...details,
    ...data,
    status: lookupStatus(data.receipts),
  };
}
export async function expand(c: AgentContext, args: z.output<typeof ideas>) {
  const target =
    market(args) ?? (await keywordAccountService(c).projectMarket());
  const seeds = normalizeKeywords(args.seeds);
  const expanded = seeds.slice(0, 5);
  const limit = args.limit ?? 100;
  const requests = expanded.map((keyword) => ({
    ...target,
    operation: args.related ? ("related" as const) : ("suggestions" as const),
    keywords: [keyword],
    limit,
    depth: 10 as const,
    fresh: args.fresh ?? false,
  }));
  return {
    ...(await research(c, requests, args.confirm, limit, args.planId)),
    expanded,
    skipped: seeds.slice(5),
  };
}
export async function live(c: AgentContext, args: z.output<typeof serp>) {
  const target =
    market(args) ?? (await keywordAccountService(c).projectMarket());
  const top = args.top ?? 10;
  const depth = top <= 10 ? 10 : top <= 30 ? 30 : 100;
  return research(
    c,
    [
      {
        ...target,
        operation: "live",
        keywords: normalizeKeywords([args.keyword]),
        limit: 100,
        depth,
        fresh: true,
      },
    ],
    args.confirm,
    top,
    args.planId,
  );
}
