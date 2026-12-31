import { tracePreviews, type TracePreview } from "./trace-previews";
import {
  incompleteCheckpoint,
  judgmentConflict,
  requestId,
  reconcileResearchReceipts,
} from "./research-provider";
import { researchTrace } from "./provider-trace";
import { modelExecutions } from "./model-schema";
import { contentState } from "./content-view";
import { contentIdeas, type Idea } from "./content-schema";
import { inventoryFor } from "./content-store";
import { matchesBlockedTopic } from "./research-choices-math";
import { randomUUID } from "node:crypto";
import { businessPriority } from "@repo/contracts";
import type {
  CurrentUser,
  ResearchCandidate,
  ResearchDashboard,
  ResearchReport,
  ResearchRequest,
  ResearchSchedule,
  TraceQuery,
} from "@repo/contracts";
import {
  and,
  count,
  eq,
  ne,
  or,
  gte,
  isNotNull,
  desc,
  sql,
  lte,
  notInArray,
} from "drizzle-orm";
import type { Database } from "./index";
import { keywordMarkets as markets } from "./keyword-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { WorkspaceError, type Tx } from "./tenant";
import { day } from "./keyword-rules";
import {
  backlogShort,
  earlyResearchAllowed,
  researchEveryMs,
} from "./research-choices";
import { visibilityInsights } from "./visibility-intelligence";
import { selectionCurrent } from "./context-selection";
import { researchInput, researchSettingsChanged } from "./research-input";
import { researchRuns as runs, type ResearchRun } from "./research-schema";

type ReportRow = Pick<
  ResearchRun,
  | "request"
  | "requesterId"
  | "status"
  | "step"
  | "reason"
  | "createdAt"
  | "finishedAt"
  | "checkpoints"
> & {
  market: ResearchRun["input"]["market"];
  site: string;
  visibility: ResearchReport["visibility"] | null;
  days: number;
  discovery: ResearchReport["discovery"] | null;
  report: Omit<NonNullable<ResearchRun["result"]>, "engine"> | null;
};

function researchReport(
  row: ReportRow,
  previews: Map<string, TracePreview> | undefined,
): ResearchReport {
  const {
    request,
    status,
    createdAt,
    finishedAt,
    step,
    reason,
    market,
    days,
    report,
    checkpoints,
  } = row;
  return {
    ...request,
    site: row.site,
    ...(row.visibility && { visibility: row.visibility }),
    status,
    step,
    reason,
    createdAt: createdAt.toISOString(),
    finishedAt: finishedAt?.toISOString() ?? null,
    ...market,
    searchDays: report?.searchDays ?? days,
    searchRoom: report?.searchRoom ?? 0,
    ...(row.discovery && { discovery: row.discovery }),
    measured: report?.measured ?? 0,
    passed: report?.passed ?? 0,
    shortlist: report?.shortlist ?? [],
    deadSeeds: report?.deadSeeds ?? [],
    candidates: (report?.candidates ?? []).map(
      ({
        signals: _signals,
        priority: _priority,
        ...candidate
      }: ResearchCandidate & {
        signals?: unknown;
        priority?: unknown;
      }) => {
        if (candidate.status === "skipped" && candidate.reason === "kd")
          candidate.reason =
            candidate.difficulty === null
              ? "No difficulty score was available in this market."
              : "Difficulty exceeded the limit for this site.";
        const focus = businessPriority.safeParse(_priority);
        return focus.success
          ? { ...candidate, priority: focus.data }
          : candidate;
      },
    ),
    receipts: Object.entries(checkpoints).flatMap(([key, c]) =>
      c.receipts.map((receipt) => {
        const id =
          receipt.provider === "DataForSEO"
            ? receipt.id
            : requestId(request.id, key);
        const preview = c.ids.includes(id) && previews?.get(id);
        return preview ? { ...receipt, ...preview } : receipt;
      }),
    ),
  };
}

function reports(tx: Tx, scope: ProviderScope, runId: string | undefined) {
  return tx
    .select({
      request: runs.request,
      requesterId: runs.requesterId,
      status: runs.status,
      createdAt: runs.createdAt,
      finishedAt: runs.finishedAt,
      step: runs.step,
      reason: runs.reason,
      checkpoints: runs.checkpoints,
      visibility: sql<ReportRow["visibility"]>`${runs.input}->'visibility'`,
      market: sql<ReportRow["market"]>`${runs.input}->'market'`,
      site: sql<string>`${runs.input}#>>'{profile,url}'`,
      days: sql<number>`jsonb_array_length(${runs.input}->'history'->'search')`,
      discovery: sql<
        ReportRow["discovery"]
      >`(select case when m is not null then jsonb_build_object(
        'proposed',m#>'{modelFirst,proposed}','measured',m#>'{modelFirst,measured}',
        'seeds',(select count(*) from jsonb_array_elements(m->'receipts') receipt where receipt->>'operation'='suggestions')-coalesce((m#>>'{wider,searched}')::int,0),
        'wider',m#>'{wider,searched}','difficultyAsked',m#>'{kdRecovery,asked}',
        'difficultyRecovered',m#>'{kdRecovery,recovered}','judged',m->'judged',
        'thin',m->'thin','stopped',coalesce(m->>'widerSkipped',m#>>'{wider,stopped}')
        ) end from (select ${runs.result}#>'{engine,metrics}' as m) data)`,
      report: sql<ReportRow["report"]>`${runs.result} - 'engine'`,
    })
    .from(runs)
    .where(and(matches(scope, runs), runId ? eq(runs.id, runId) : undefined));
}

async function history(
  tx: Tx,
  scope: ProviderScope,
  selected: string | undefined,
  requester: string | null,
  ideas: Pick<Idea, "runId" | "status">[],
) {
  const rows = await reports(tx, scope, undefined)
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(10);
  if (selected && !rows.some((row) => row.request.id === selected))
    rows.push(...(await reports(tx, scope, selected)));
  await reconcileResearchReceipts(tx, scope, rows);
  const active = selected
    ? rows.find((row) => row.request.id === selected)
    : rows[0];
  const previews =
    active && active.requesterId === requester
      ? await tracePreviews(
          tx,
          scope,
          requester,
          Object.values(active.checkpoints).flatMap((c) => c.ids),
        )
      : undefined;
  const current = new Map<string, { approved: number; pending: number }>();
  for (const { runId, status } of ideas) {
    if (!runId || (status !== "approved" && status !== "pending")) continue;
    const totals = current.get(runId) ?? { approved: 0, pending: 0 };
    totals[status]++;
    current.set(runId, totals);
  }
  return rows.map((row) => ({
    ...researchReport(row, row === active ? previews : undefined),
    queue: row.request.shadow
      ? null
      : (current.get(row.request.id) ?? { approved: 0, pending: 0 }),
  }));
}

export function nextResearchCheck(
  now: Date,
  latest: Date | undefined,
  interval: number,
) {
  const eligible = latest ? +latest + interval : +now;
  const due = !latest || (eligible <= +now && now.getUTCHours() < 12);
  const next = new Date(Math.max(+now, eligible));
  next.setUTCHours(5, 30, 0, 0);
  if (due || +next < Math.max(+now, eligible)) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return { due, next };
}

export function replenishment(
  now: Date,
  latest: Date | undefined,
  input: Pick<ResearchRun["input"], "stats" | "articlesPerWeek" | "backoff">,
) {
  const early =
    backlogShort(input.stats.total, input.articlesPerWeek) &&
    earlyResearchAllowed(input.backoff);
  return nextResearchCheck(
    now,
    latest,
    early ? 4 * day : researchEveryMs(input.backoff),
  );
}
export function refillCheck(
  now: Date,
  latest: Date | undefined,
  input: Parameters<typeof replenishment>[2],
  refill: Awaited<ReturnType<typeof researchInput>>["refillPolicy"],
  canStart: boolean,
) {
  const cadence = replenishment(now, latest, input);
  return {
    policy: refill.policy,
    due: (canStart && refill.immediate) || cadence.due,
    next: cadence.next,
  };
}
export function researchService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const state = (tx: Tx, now: Date) =>
    researchInput(tx, scope, actor.id, vault, now);
  const active = and(matches(scope, runs), isNotNull(runs.nextAt));
  async function recoverable(
    tx: Tx,
    current: Awaited<ReturnType<typeof state>>,
    id: string,
  ) {
    const { site, stored } = current;
    if (!site || site.content?.pause || site.setup?.githubJob) return;
    const [row] = await tx
      .select()
      .from(runs)
      .where(
        and(matches(scope, runs), eq(runs.id, id), eq(runs.status, "failed")),
      );
    if (
      !row?.finishedAt ||
      !(
        row.reason?.endsWith(incompleteCheckpoint) ||
        row.reason === judgmentConflict
      ) ||
      row.result ||
      row.request.id !== id ||
      researchSettingsChanged(row, current, actor.id)
    )
      return;
    if (
      row.request.scheduled &&
      (stored?.research?.owner !== actor.id ||
        stored.research.authorization !== row.input.authorization)
    )
      return;
    const [conflict] = await tx
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          matches(scope, runs),
          ne(runs.id, row.id),
          or(gte(runs.createdAt, row.createdAt), isNotNull(runs.nextAt)),
        ),
      )
      .limit(1);
    if (
      conflict ||
      !(await selectionCurrent(tx, scope, row.input.business, new Date()))
    )
      return;
    const checkpoints = Object.values(row.checkpoints);
    if (row.reason === judgmentConflict) {
      const recorded = checkpoints.flatMap((item) => item.ids);
      if (!recorded.length) return;
      const [busy] = await tx
        .select({ id: modelExecutions.requestKey })
        .from(modelExecutions)
        .where(
          and(
            matches(scope, modelExecutions),
            eq(modelExecutions.role, "judge"),
            notInArray(modelExecutions.requestKey, recorded),
            lte(modelExecutions.createdAt, row.finishedAt),
            gte(modelExecutions.updatedAt, row.finishedAt),
          ),
        )
        .limit(1);
      if (!busy) return;
    } else if (!checkpoints.some((item) => !item.receipts.length)) return;
    await reconcileResearchReceipts(tx, scope, [row]);
    if (
      checkpoints.some(
        (item) =>
          !item.ids.length ||
          !item.receipts.length ||
          item.receipts.some((receipt) => receipt.status !== "complete"),
      )
    )
      return;
    return row;
  }
  function resume(id: string, finishedAt: string) {
    return access("spend.write", async (tx) => {
      const row = await recoverable(tx, await state(tx, new Date()), id);
      if (!row || row.finishedAt?.toISOString() !== finishedAt)
        throw new WorkspaceError(409, "RESEARCH_NOT_READY");
      const [queued] = await tx
        .update(runs)
        .set({
          status: "queued",
          nextAt: new Date(),
          reason: null,
          finishedAt: null,
          step: "Resuming saved research",
          checkpoints: row.checkpoints,
        })
        .where(
          and(matches(scope, runs), eq(runs.id, id), eq(runs.status, "failed")),
        )
        .returning({ id: runs.id });
      if (!queued) throw new WorkspaceError(409, "RESEARCH_NOT_READY");
    });
  }
  async function dashboard(selected?: string): Promise<ResearchDashboard> {
    return access("reports.read", async (tx, role) => {
      const current = await state(tx, new Date());
      const { readiness, settings, stored, ideas } = current;
      const canManage = role === "owner";
      const reports: ResearchDashboard["runs"] = await history(
        tx,
        scope,
        selected,
        canManage ? actor.id : null,
        ideas,
      );
      const latest = reports[0];
      if (
        canManage &&
        latest?.status === "failed" &&
        (latest.reason?.endsWith(incompleteCheckpoint) ||
          latest.reason === judgmentConflict) &&
        (await recoverable(tx, current, latest.id))
      )
        latest.canResume = true;
      return {
        canManage,
        readiness: canManage
          ? readiness
          : { ...readiness, blockers: [], comparisonBlockers: [] },
        schedule: {
          enabled: settings.enabled,
          articlesPerWeek: settings.articlesPerWeek,
          policy: settings.policy,
          nextAt: stored?.researchAt?.toISOString() ?? null,
          ...(canManage && { blockedTopics: settings.blockedTopics ?? [] }),
        },
        runs: reports,
      };
    });
  }
  function historyPage(offset: number, limit: number) {
    return access("reports.read", async (tx) => {
      const where = matches(scope, runs);
      const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(runs).where(where);
      const rows = await tx.select({
        id: runs.id,
        createdAt: runs.createdAt,
        request: runs.request,
        status: runs.status,
        step: runs.step,
        reason: runs.reason,
        measured: sql<number>`coalesce((${runs.result}->>'measured')::int,0)`,
        passed: sql<number>`coalesce((${runs.result}->>'passed')::int,0)`,
        count: sql<number>`coalesce(jsonb_array_length(${runs.result}->'candidates'),0)`,
      }).from(runs).where(where).orderBy(desc(runs.createdAt), desc(runs.id)).limit(limit).offset(offset);
      return {
        rows: rows.map(({request,createdAt,...item})=>({
          ...item,
          createdAt:createdAt.toISOString(),
          policy:request.policy,
          shadow:request.shadow,
          scheduled:request.scheduled,
        })),
        total,
        offset,
      };
    });
  }
  function run(
    request: ResearchRequest,
    scheduled: boolean,
    guard: ((tx: Tx) => Promise<boolean>) | null,
  ) {
    return access("spend.write", async (tx) => {
      const [prior] = await tx
        .select({ request: runs.request, owner: runs.requesterId })
        .from(runs)
        .where(and(matches(scope, runs), eq(runs.id, request.id)));
      if (prior) {
        if (
          prior.owner !== actor.id ||
          prior.request.policy !== request.policy ||
          prior.request.shadow !== request.shadow ||
          prior.request.ignoreDead !== request.ignoreDead ||
          prior.request.scheduled !== scheduled
        )
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        return;
      }
      if (guard && !(await guard(tx)))
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const [busy] = await tx.select({ id: runs.id }).from(runs).where(active);
      if (busy) {
        if (scheduled) return;
        throw new WorkspaceError(409, "REQUEST_CONFLICT");
      }
      const now = new Date();
      const content = scheduled
        ? await contentState(tx, scope, actor.id, vault, now, null)
        : null;
      const { input, site, stored, readiness, latest, refillPolicy } =
        content?.research ?? (await state(tx, now));
      const blockers = request.shadow
        ? readiness.comparisonBlockers
        : readiness.blockers;
      if (scheduled) {
        if (!site) return;
        const due = await tx
          .update(markets)
          .set({ researchAt: null })
          .where(and(matches(scope, markets), lte(markets.researchAt, now)))
          .returning({
            country: markets.country,
            language: markets.language,
            research: markets.research,
          });
        if (!due.length || site.content?.pause) return;
        const config = stored?.research;
        if (
          stored &&
          site.setup?.githubJob &&
          config?.enabled &&
          config.owner === actor.id
        ) {
          await tx
            .update(markets)
            .set({ researchAt: new Date(+now + 5 * 60000) })
            .where(
              and(
                matches(scope, markets),
                eq(markets.country, stored.country),
                eq(markets.language, stored.language),
              ),
            );
          return;
        }
        if (
          !input ||
          !stored?.researchAt ||
          stored.researchAt > now ||
          !config?.enabled ||
          config.owner !== actor.id ||
          config.authorization !== input.authorization ||
          blockers.length
        ) {
          for (const row of due)
            if (row.research)
              await tx
                .update(markets)
                .set({
                  research: {
                    ...row.research,
                    enabled: false,
                    authorization: "",
                  },
                })
                .where(
                  and(
                    matches(scope, markets),
                    eq(markets.country, row.country),
                    eq(markets.language, row.language),
                  ),
                );
          return;
        }
        const check = refillCheck(
          now,
          latest,
          input,
          refillPolicy,
          !!content?.config.enabled && content.timing.canStart,
        );
        request = { ...request, policy: check.policy };
        await tx
          .update(markets)
          .set({ researchAt: check.next })
          .where(
            and(
              matches(scope, markets),
              eq(markets.country, input.market.country),
              eq(markets.language, input.market.language),
            ),
          );
        if (!check.due) return;
      }
      if (!input || blockers.length)
        throw new WorkspaceError(409, "RESEARCH_NOT_READY");
      const visibility = site
        ? await visibilityInsights(
            tx,
            scope,
            site,
            input.market,
            input.profile.blockedTopics,
          )
        : [];
      if (visibility.length) input.visibility = visibility;
      const [created] = await tx
        .insert(runs)
        .values({
          ...scope,
          id: request.id,
          requesterId: actor.id,
          request: { ...request, scheduled },
          input,
          status: "queued",
          createdAt: now,
          nextAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: runs.id });
      if (!created) throw new WorkspaceError(409, "REQUEST_CONFLICT");
    });
  }
  async function scheduleIn(
    tx: Tx,
    settings: ResearchSchedule,
    afterLaunch?: Date,
  ) {
    const now = new Date();
    const {
      input,
      readiness,
      settings: previous,
      ideas,
      site,
      market,
    } = await state(tx, now);
    if (settings.enabled && (!input || readiness.blockers.length))
      throw new WorkspaceError(409, "RESEARCH_NOT_READY");
    const blockedTopics = [
      ...new Set(settings.blockedTopics ?? previous.blockedTopics ?? []),
    ];
    if (site && blockedTopics.length) {
      for (const idea of ideas) {
        if (idea.status !== "approved" && idea.status !== "pending") continue;
        const hit = matchesBlockedTopic(idea.keyword, blockedTopics);
        if (!hit) continue;
        await tx
          .update(contentIdeas)
          .set({
            status: "rejected",
            reason: "Excluded topic: " + hit,
            position: null,
            changedAt: now,
          })
          .where(
            and(
              inventoryFor(scope, site.url),
              eq(contentIdeas.id, idea.id),
              eq(contentIdeas.status, idea.status),
            ),
          );
      }
    }
    const authorization = settings.enabled && input ? input.authorization : "";
    const set = {
      research: {
        ...settings,
        blockedTopics,
        owner: actor.id,
        authorization,
      },
      researchAt:
        settings.enabled && !site?.content?.pause ? (afterLaunch ?? now) : null,
    };
    await tx
      .update(markets)
      .set({ research: null, researchAt: null })
      .where(and(matches(scope, markets), isNotNull(markets.research)));
    await tx
      .insert(markets)
      .values({ ...scope, ...market, ...set })
      .onConflictDoUpdate({
        target: [
          markets.workspaceId,
          markets.projectId,
          markets.country,
          markets.language,
        ],
        set,
      });
  }
  return {
    dashboard,
    historyPage,
    resume,
    scheduleIn,
    schedule: (settings: ResearchSchedule) =>
      access("spend.write", (tx) => scheduleIn(tx, settings)),
    trace: (id: string, query: TraceQuery) =>
      access("spend.read", (tx) =>
        researchTrace({ tx, scope, requester: actor.id }, id, query),
      ),
    requireOwner: () => access("spend.read", async () => undefined),
    run: (request: ResearchRequest) => run(request, false, null),
    firstRun: (id: string, guard: (tx: Tx) => Promise<boolean>) =>
      run(
        { id, policy: "default", shadow: false, ignoreDead: false },
        false,
        guard,
      ),
    due: () =>
      run(
        {
          id: randomUUID(),
          policy: "default",
          shadow: false,
          ignoreDead: false,
        },
        true,
        null,
      ),
  };
}
