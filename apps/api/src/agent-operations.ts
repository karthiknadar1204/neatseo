import {
  activitySearch,
  checkInput,
  competitorMode,
  dashboardCursor,
  dashboardPeriod,
  dashboardRecordsQuery,
  metricName,
  questionInput,
  questionStatus,
  quoteInput,
  reportQuery,
  shareOfVoice,
  sourceFilters,
  sourceGroups,
  spendQuote,
  type ReportQuery,
  type SpendQuote,
} from "@repo/contracts";
import {
  actionService,
  agentStore,
  checkService,
  competitorService,
  googleReport,
  insightService,
  investigationService,
  libraryService,
  reportService,
  siteService,
  spendingService,
  workspaceService,
} from "@repo/db";
import { z } from "zod";
import * as keywords from "./agent-keywords";
import {
  operation,
  mutation,
  legacyOperation,
  legacyMutation,
  scope,
  none,
  byId,
  page,
  pagination,
  limit,
  slice,
  type AgentContext,
} from "./agent-definition";
import { reportOperations } from "./agent-reports";
import { trafficOperations } from "./agent-traffic";
import { contentOperations } from "./agent-content";
import { contextOperations } from "./agent-context";
import { searchOperations } from "./agent-search";
import { setupOperations } from "./agent-setup";
import { monitoringOperations } from "./agent-monitoring";
import { visibilityOperations } from "./agent-visibility";
function checks(c: AgentContext) {
  return checkService(...scope(c), c.vaultKey);
}
function spending(c: AgentContext) {
  return spendingService(...scope(c), c.vaultKey);
}
async function project(c: AgentContext) {
  const current = await workspaceService(c.database, c.actor).getProject(
    c.workspaceId,
    c.projectId,
  );
  return { ...current, workspaceId: c.workspaceId };
}

const snapshot = { snapshotId: z.uuid() };
const snapshotPage = z.strictObject({ ...snapshot, ...pagination });
const competitorQuery = z.strictObject({
  ...snapshot,
  mode: z.optional(competitorMode),
});

async function visibility(c: AgentContext, filters: ReportQuery) {
  const reports = reportService(...scope(c));
  if (filters.from) return reports.report(filters);
  const { latest, timeZone } = await reports.status();
  const period = dashboardPeriod(
    filters.timeZone ?? timeZone,
    latest ? new Date(latest) : new Date(),
  );
  return reports.report(reportQuery.parse({ ...filters, ...period }));
}

function publicQuote(quote: SpendQuote) {
  const { connectionMask, connectionVersion, targetConnections, ...preview } =
    spendQuote.parse(quote);
  return preview;
}

export const operations = [
  ...setupOperations,
  ...monitoringOperations,
  ...visibilityOperations,
  mutation(
    "untrack_keywords",
    "Stop tracking terms in a specific market. Preserve previous results.",
    keywords.untracking,
    "keywords",
    keywords.untrack,
  ),
  ...searchOperations,
  ...contextOperations,
  operation(
    "list_projects",
    "List the project this connection can access.",
    none,
    "read",
    async (c) => [await project(c)],
  ),
  operation(
    "get_project",
    "Identify the authorized project. Use get_overview for its SEO workflow and next step.",
    none,
    "read",
    project,
  ),
  operation(
    "get_site",
    "Read the business profile and domain verification status.",
    none,
    "read",
    async (c) => {
      const site = await siteService(...scope(c)).get();
      if (!site) return { site: null };
      const { url, hostname, profile, monitoringAllowed, domains } = site;
      return {
        url,
        hostname,
        profile,
        monitoringAllowed,
        domains: domains.map(({ hostname, status }) => ({ hostname, status })),
      };
    },
  ),
  legacyOperation(
    "get_library",
    "List product, topic and buyer IDs for this project's questions.",
    none,
    "read",
    async (c) => {
      const { products, buyers, topics, language, market } =
        await libraryService(...scope(c)).get();
      return { products, buyers, topics, language, market };
    },
  ),
  legacyOperation(
    "list_prompts",
    "List buyer questions, IDs and approval status.",
    z.strictObject({ ...pagination, status: z.optional(questionStatus) }),
    "read",
    async (c, args) => {
      const rows = await libraryService(...scope(c)).prompts();
      return slice(
        rows.filter((r) => !args.status || r.status === args.status),
        args,
      );
    },
  ),
  legacyMutation(
    "create_prompt",
    "Create a draft buyer question. This does not run a check.",
    z.strictObject(questionInput.shape),
    "prompts",
    (c, args) => libraryService(...scope(c)).create(args),
  ),
  legacyOperation(
    "list_runs",
    "List checks, most recent first. Use a check ID with get_run.",
    page,
    "read",
    async (c, args) => slice(await checks(c).list(), args),
  ),
  legacyOperation(
    "get_run",
    "Get one check, its status, answer and citations.",
    byId,
    "read",
    async (c, { id }) => {
      const { instructions, receiptId, quoteId, ...run } =
        await checks(c).detail(id);
      return run;
    },
  ),
  legacyOperation(
    "get_answer",
    "Get a saved answer by answer ID with citations, mentions and analysis.",
    byId,
    "read",
    async (c, { id }) => {
      const service = checks(c);
      const answer = await service.answer(id);
      const { versions, pending } = await service.analysis.history(id);
      return { ...answer, analysis: { versions, pending } };
    },
  ),
  legacyOperation(
    "get_report",
    "Get a snapshotId and visibility metrics. Use dashboard defaults, pass filters or provide a snapshotId alone to reopen a saved report.",
    z
      .strictObject({ ...reportQuery.shape, snapshotId: z.uuid().optional() })
      .refine(({ snapshotId, ...filters }) =>
        snapshotId
          ? Object.keys(filters).length === 0
          : reportQuery.safeParse(filters).success,
      ),
    "read",
    async (c, { snapshotId, ...filters }) => {
      const { eligibleIds, ...report } = snapshotId
        ? await reportService(...scope(c)).get(snapshotId)
        : await visibility(c, filters);
      return report;
    },
  ),
  legacyOperation(
    "get_share_of_voice",
    "Compare brand and competitor share of voice by channel for a get_report snapshot.",
    competitorQuery,
    "read",
    async (c, { snapshotId, mode }) => {
      const { answers, company } = await competitorService(...scope(c)).report(
        snapshotId,
        mode ?? "original",
      );
      const current = answers.filter((a) => a.period === "current");
      const channels = [...new Set(current.map((a) => a.channel))].map(
        (channel) => {
          const sample = current.filter((a) => a.channel === channel);
          return {
            channel,
            answers: sample.length,
            ...shareOfVoice(sample, company),
          };
        },
      );
      return { snapshotId, company, channels };
    },
  ),
  legacyOperation(
    "get_missed_prompts",
    "List questions with no mentions in at least two eligible answers for a get_report snapshot, grouped by channel.",
    z.strictObject({
      ...snapshot,
      variants: dashboardRecordsQuery.shape.variants,
      channel: reportQuery.shape.channel,
      cursor: z.optional(dashboardCursor),
      limit,
    }),
    "read",
    (c, { snapshotId, ...args }) =>
      reportService(...scope(c)).groups(snapshotId, {
        ...args,
        by: "promptId",
        misses: "true",
      }),
  ),
  legacyOperation(
    "get_evidence",
    "Get the observations behind a report metric, including answer and check IDs.",
    z.strictObject({
      ...snapshot,
      ...pagination,
      metric: z.optional(metricName),
      period: z.enum(["current", "previous"]).optional(),
    }),
    "read",
    (c, { snapshotId, offset = 0, limit = 25, metric, period }) =>
      reportService(...scope(c)).evidence(snapshotId, {
        offset,
        limit,
        metric,
        period,
      }),
  ),
  legacyOperation(
    "get_records",
    "Filter snapshot observations by result, question, channel, market or answer ID.",
    z
      .strictObject({ ...snapshot, ...dashboardRecordsQuery.shape, limit })
      .refine(
        ({ snapshotId, ...args }) =>
          dashboardRecordsQuery.safeParse(args).success,
      ),
    "read",
    (c, { snapshotId, ...args }) =>
      reportService(...scope(c)).records(snapshotId, args),
  ),
  legacyOperation(
    "get_sources",
    "List cited pages and domains with counts and an example answer ID for each.",
    z.strictObject({ ...snapshot, ...pagination, ...sourceFilters.shape }),
    "read",
    async (c, { snapshotId, offset, limit, ...filters }) => {
      const { report } = await investigationService(...scope(c)).get(
        snapshotId,
      );
      const groups = sourceGroups(report.citations, {
        view: "pages",
        ...filters,
      });
      const result = slice(groups, { offset, limit });
      return {
        ...result,
        rows: result.rows.map(({ citations, ...group }) => ({
          ...group,
          answerId: citations[0]?.answerId,
        })),
      };
    },
  ),
  legacyOperation(
    "get_citations",
    "List individual citation URLs with answer IDs and question text.",
    snapshotPage,
    "read",
    async (c, args) => {
      const { report } = await investigationService(...scope(c)).get(
        args.snapshotId,
      );
      return slice(report.citations, args);
    },
  ),
  legacyOperation(
    "get_competitors",
    "List tracked competitors and their observed mentions and citations.",
    competitorQuery.extend(pagination),
    "read",
    async (c, args) => {
      const { company, rivals, answers, mode } = await competitorService(
        ...scope(c),
      ).report(args.snapshotId, args.mode ?? "original");
      return { company, rivals, mode, ...slice(answers, args) };
    },
  ),
  legacyOperation(
    "get_claims",
    "Read claims and supporting answer evidence for a snapshot.",
    snapshotPage,
    "read",
    async (c, args) => {
      const { claims } = await competitorService(...scope(c)).report(
        args.snapshotId,
        "original",
      );
      return slice(claims, args);
    },
  ),
  legacyOperation(
    "get_google",
    "Get imported Search Console and GA4 traffic for the snapshot dates.",
    snapshotPage,
    "read",
    async (c, args) => {
      const { from, to } = (
        await reportService(...scope(c)).get(args.snapshotId)
      ).filters;
      const { search, analytics, pages, queries, sources, truncated } =
        await googleReport(...scope(c), {
          snapshotId: args.snapshotId,
          from,
          to,
        });
      return {
        from,
        to,
        search,
        analytics,
        truncated,
        pages: slice(pages, args),
        queries: slice(queries, args),
        sources: slice(sources, args),
      };
    },
  ),
  legacyOperation(
    "get_insights",
    "List saved recommendations with their evidence and priority.",
    page,
    "read",
    async (c, args) => {
      const { proposals, ...summary } = await insightService(
        ...scope(c),
      ).report();
      return { ...summary, ...slice(proposals, args) };
    },
  ),
  legacyOperation(
    "get_outcomes",
    "Get actions, deployments and measured experiment outcomes.",
    page,
    "read",
    async (c, args) =>
      slice((await actionService(...scope(c)).report()).actions, args),
  ),
  operation(
    "get_activity",
    "Search the connected project’s audit log. Page numbers start at 1. Use get_content_activity for workflow events and recovery.",
    z
      .strictObject({
        q: activitySearch.shape.q,
        category: activitySearch.shape.category,
        from: activitySearch.shape.from,
        to: activitySearch.shape.to,
        page: z.coerce.number().int().min(1).max(999999).optional(),
      })
      .refine(({ from, to }) => !from || !to || from <= to),
    "read",
    (c, { page, ...filters }) =>
      workspaceService(c.database, c.actor).searchActivity(c.workspaceId, {
        ...filters,
        projectId: c.projectId,
        page: String(page ?? 1),
      }),
  ),
  operation(
    "get_operation_history",
    "Read project agent requests, client names, transport and HTTP decisions. Use an id to look up a receipt or pass next as before to page backwards. Arguments and credentials are never included.",
    z.strictObject({
      id: z.uuid().optional(),
      before: z.uuid().optional(),
      operation: z
        .string()
        .regex(/^[a-z][a-z0-9_]{0,80}$/)
        .optional(),
      limit,
    }),
    "read",
    (c, { limit = 30, ...filters }) =>
      agentStore(c.database).history(c.actor, c, { ...filters, limit }),
  ),
  ...reportOperations,
  ...trafficOperations,
  ...contentOperations,
  operation(
    "get_rankings",
    "Read a tracked keyword or all project rankings for the last 30 days or a custom window. Set both country and language for another market. checked=false means no completed observation.",
    keywords.rankings,
    "read",
    keywords.ranks,
  ),
  operation(
    "get_keyword_results",
    "Poll previous keyword_ideas or check_serp receipts with receiptIds, country, language and limit. Returns saved results and recorded DataForSEO charges in microdollars without repeating a request.",
    keywords.results,
    "read",
    keywords.lookup,
  ),
  mutation(
    "track_keywords",
    "Track terms in the project market or specify country and language. Existing schedules include added terms. Optional supplied metrics are recorded separately from provider measurements.",
    keywords.tracking,
    "keywords",
    keywords.track,
  ),
  mutation(
    "suggest_keywords",
    "Find unmetered Google Autocomplete suggestions for one seed with up to eight modifiers in the project language or an explicit language.",
    keywords.suggestions,
    "keywords",
    keywords.suggest,
  ),
  mutation(
    "keyword_ideas",
    "Expand up to five seeds using DataForSEO. Provide country and language together for another market. Returns cached results or a signed cost preview in microdollars. To submit, repeat the same request with the approved confirm object. Poll get_keyword_results for results.",
    keywords.ideas,
    "keywords",
    keywords.expand,
  ),
  mutation(
    "check_serp",
    "Preview a live Google results check for one term. Provide country and language together for another market. To spend project DataForSEO credits, repeat the request with the approved confirm object in microdollars. Poll get_keyword_results for saved results.",
    keywords.serp,
    "keywords",
    keywords.live,
  ),
  legacyOperation(
    "get_check_options",
    "List verified project connections, provider targets and saved question sets.",
    none,
    "checks",
    async (c) => {
      const { sets, targets, connections } = await spending(c).get();
      return {
        sets,
        targets,
        connections: connections
          .filter((connection) => connection.status === "verified")
          .map(({ id, supplier, verifiedModels }) => ({
            id,
            supplier,
            verifiedModels,
          })),
      };
    },
  ),
  legacyMutation(
    "create_quote",
    "Preview cost and coverage without spending. Use connectionId for the first target and targetConnections for other targets requiring different project keys.",
    z
      .strictObject(quoteInput.shape)
      .refine((q) => quoteInput.safeParse(q).success),
    "checks",
    async (c, args) => publicQuote(await spending(c).preview(args)),
  ),
  legacyOperation(
    "get_quote",
    "Get cost, eligible checks and expiry for one quote.",
    byId,
    "checks",
    async (c, { id }) => publicQuote(await spending(c).quote(id)),
  ),
  legacyMutation(
    "start_check",
    "Start a one-time check on the project keys in a current quote. Reuse the same requestKey for retries.",
    z.strictObject(checkInput.shape),
    "checks",
    (c, args) => checks(c).start(args),
  ),
];
