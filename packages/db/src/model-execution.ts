import { setTimeout as delay } from "node:timers/promises";
import {
  isPending,
  retrieveBackground,
  type PendingResponse,
  submitBackground,
} from "./model-background";
import { saveReceipt } from "./checkpoint";
import {
  ArticleModelError,
  ArticleWait,
  claimConcurrency,
} from "./article-runtime";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, isNull, not, sql } from "drizzle-orm";
import {
  candidateTask,
  judgmentHistory,
  modelTask,
  object,
  nonblank,
  type CurrentUser,
  type ModelAttempt,
  type ModelTask,
  type ExecutionRole,
  type ModelPin,
  type ModelPlan,
  type RunJudgment,
} from "@repo/contracts";
import type { Database } from "./index";
import { executionPlan } from "./automation";
import { modelExecutions as runs } from "./model-schema";
import { nextAttempt, submitModel, unconfirmed } from "./model-provider";
import { connections } from "./provider-schema";
import { spendingAccess } from "./provider-access";
import { openCredential } from "./provider-credentials";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";
import { verifiedSite, scopeChanged } from "./inventory";
import { keywordTasks } from "./keyword-schema";
import { inMarket } from "./keyword-store";
import { defaultMarket, measurements } from "./keyword-rules";
import { inventories } from "./inventory-schema";
import { preferences } from "./setup-rules";
import { products } from "./site-schema";
import { propertyLinks, searchDaily } from "./google-schema";

type Run = typeof runs.$inferSelect;
type Request = { task: ModelTask; plan: ModelPlan };
export class ModelBusy extends WorkspaceError {
  constructor() {
    super(409, "REQUEST_CONFLICT");
  }
  retryAt(attempt: number) {
    const seconds = [5, 10, 20, 30, 60, 60, 60][attempt];
    return seconds ? new Date(Date.now() + seconds * 1000) : null;
  }
}
function proof({ task, plan }: Request) {
  return digest([task, plan]);
}
function digest(input: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(input, (_, v: unknown) =>
        object(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");
}
function evidence({ state }: ModelTask) {
  const candidates =
    object(state) && Array.isArray(state.candidates) ? state.candidates : [];
  const terms = candidates.flatMap((c) =>
    object(c) && nonblank(c.keyword)
      ? [
          {
            keyword: c.keyword,
            volume:
              typeof c.monthly_searches === "number"
                ? c.monthly_searches
                : null,
            kd: typeof c.difficulty === "number" ? c.difficulty : null,
          },
        ]
      : [],
  );
  return {
    keywords: terms.map((t) => t.keyword),
    measurements: terms.filter((t) => t.volume != null || t.kd != null),
  };
}
async function sample(tx: Tx, scope: ProviderScope): Promise<Request | null> {
  const site = await verifiedSite(tx, scope);
  if (!site) return null;
  const [scan] = await tx
    .select()
    .from(inventories)
    .where(matches(scope, inventories));
  const profile = scan && !scopeChanged(site, scan) ? scan.profile : null;
  const prefs = preferences(site, null, profile);
  if (!prefs.description) return null;
  const rows = await tx
    .select({ term: searchDaily.key })
    .from(searchDaily)
    .innerJoin(propertyLinks, eq(searchDaily.linkId, propertyLinks.id))
    .where(
      and(
        matches(scope, propertyLinks),
        matches(scope, searchDaily),
        eq(propertyLinks.service, "search"),
        isNull(propertyLinks.unlinkedAt),
        eq(searchDaily.report, "queries"),
        eq(searchDaily.published, true),
        sql`length(btrim(${searchDaily.key})) between 1 and 240`,
      ),
    )
    .groupBy(searchDaily.key)
    .orderBy(desc(sql`sum(${searchDaily.impressions})`), searchDaily.key)
    .limit(3);
  const offerings = await tx
    .select({ name: products.name })
    .from(products)
    .where(matches(scope, products))
    .orderBy(products.position);
  const categories = profile?.categories ?? offerings.map((p) => p.name);
  const market = defaultMarket(prefs.country, prefs.language);
  const local =
    market.country === prefs.country && market.language === prefs.language;
  const receipts = local
    ? await tx
        .select()
        .from(keywordTasks)
        .where(
          and(
            inMarket(scope, market, site.hostname.replace(/^www\./, "")),
            eq(keywordTasks.status, "complete"),
            sql`${keywordTasks.response} ? 'metrics'`,
            sql`${keywordTasks.settledAt} >= now() - interval '30 days'`,
          ),
        )
        .orderBy(desc(keywordTasks.settledAt), keywordTasks.id)
    : [];
  const measured = new Map(
    measurements(receipts).map((m) => [m.keyword.toLowerCase(), m]),
  );
  const search = rows.map((r) => r.term);
  const ordered = [
    ...search.filter((k) => measured.has(k.toLowerCase())),
    ...measured.keys(),
    ...search,
  ];
  const candidates = ordered.length
    ? ordered
    : [...(profile?.problems ?? []), ...categories];
  const unique = new Map<string, string>();
  for (const term of candidates) {
    const key = term.toLowerCase();
    if (!unique.has(key)) unique.set(key, term);
    if (unique.size === 3) break;
  }
  const terms = [...unique.values()];
  if (!terms.length) return null;
  const plan = await executionPlan(tx, scope, "judge");
  if (!plan) return null;
  const task = candidateTask(
    {
      name: prefs.company,
      url: site.url,
      about: prefs.description,
      details: profile?.long ?? "",
      categories,
      market: prefs.country,
      language: prefs.language,
    },
    terms.map((keyword) => {
      const metric = measured.get(keyword.toLowerCase());
      return {
        keyword,
        volume: metric?.volume ?? null,
        kd: metric?.difficulty ?? null,
      };
    }),
  );
  return { task, plan };
}
export async function pinnedModelKey(
  tx: Tx,
  scope: ProviderScope,
  pin: ModelPin,
  vaultKey: string | undefined,
) {
  const [row] = await tx
    .select()
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.id, pin.connectionId),
        eq(connections.version, pin.version),
        eq(connections.supplier, pin.supplier),
        eq(connections.status, "verified"),
        sql`${connections.verifiedModels} ? ${pin.model}`,
        sql`neatseo.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    );
  return row ? openCredential(row, vaultKey) : null;
}
const deadlineMs = 180000;

async function collectResponse(
  pending: PendingResponse,
  run: Run,
  key: string,
  until: number,
): Promise<ModelAttempt> {
  const started = Date.now();
  for (const pause of [0, 1000, 2000, 3000, 5000, 8000, 10000]) {
    if (Date.now() + pause >= until - 5000) break;
    if (pause) await delay(pause);
    const result = await retrieveBackground(
      pending.route,
      run.task,
      key,
      pending.responseId,
      10000,
    );
    if (!isPending(result))
      return {
        ...result,
        durationMs: pending.durationMs + Date.now() - started,
      };
  }
  if (Date.now() - run.createdAt.getTime() >= 30 * 60000)
    return { ...pending, status: null };
  throw new ArticleWait(
    "Waiting for the original model response.",
    new Date(Date.now() + 10000),
  );
}

export function modelExecution(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vaultKey: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const inProject = matches(scope, runs);
  const expired = sql`${runs.updatedAt} < now()-interval '4 minutes'`;
  async function history() {
    return access("spend.read", async (tx) => {
      const preview = await sample(tx, scope).catch((e: unknown) => {
        if (e instanceof WorkspaceError && e.code === "CONNECTION_UNAVAILABLE")
          return null;
        throw e;
      });
      const rows = await tx
        .select({ run: runs, expired: sql<boolean>`${expired}` })
        .from(runs)
        .where(and(inProject, eq(runs.role, "judge")))
        .orderBy(desc(runs.createdAt))
        .limit(20);
      return judgmentHistory.parse({
        preview: preview && {
          ...evidence(preview.task),
          plan: preview.plan,
          proof: proof(preview),
        },
        runs: rows.map(({ run, expired }) => ({
          requestKey: run.requestKey,
          createdAt: run.createdAt.toISOString(),
          status:
            expired && run.status === "running" ? "uncertain" : run.status,
          ...evidence(run.task),
          inputHash: digest(run.task),
          questions: run.task.kind === "judge" ? run.task.questions : {},
          attempts: run.attempts,
        })),
      });
    });
  }

  let admitting = Promise.resolve();
  function admit<T>(action: (tx: Tx) => Promise<T>) {
    const pending = admitting.then(() =>
      saveReceipt(() => access("spend.write", action)),
    );
    admitting = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  async function execute(
    role: ExecutionRole,
    requestKey: string,
    build: (tx: Tx) => Promise<Request | null>,
    same: (row: Run) => boolean,
    article: boolean,
  ) {
    const match = and(inProject, eq(runs.requestKey, requestKey));
    const admission = await admit(async (tx) => {
      await tx
        .update(runs)
        .set({ status: "uncertain", updatedAt: new Date() })
        .where(
          and(
            inProject,
            eq(runs.requesterId, actor.id),
            eq(runs.role, role),
            eq(runs.status, "running"),
            expired,
          ),
        );
      const [prior] = await tx.select().from(runs).where(match);
      if (prior) {
        if (
          prior.role !== role ||
          prior.requesterId !== actor.id ||
          !same(prior)
        ) {
          if (article)
            throw new ArticleModelError(
              "The saved model request differs from this step. Start a new revision before continuing.",
            );
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        }
        const pending = prior.attempts.at(-1);
        if (
          article &&
          isPending(pending) &&
          (prior.status === "running" || prior.status === "uncertain")
        ) {
          const current = await build(tx);
          if (
            !current ||
            proof(current) !== proof(prior) ||
            ![current.plan.primary, current.plan.fallback].some(
              (pin) => pin && digest(pin) === digest(pending.route),
            )
          )
            throw new WorkspaceError(409, "QUOTE_CHANGED");
          const key = await pinnedModelKey(tx, scope, pending.route, vaultKey);
          if (!key) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
          return { run: prior, start: true as const, key, pending };
        }
        return { run: prior, start: false as const };
      }
      if (role === "judge" || role === "extractor") {
        const limit = article
          ? role === "judge"
            ? claimConcurrency + 1
            : 5
          : 1;
        const active = await tx
          .select({ key: runs.requestKey })
          .from(runs)
          .where(
            and(
              inProject,
              eq(runs.role, role),
              eq(runs.status, "running"),
              not(expired),
            ),
          )
          .limit(limit);
        if (active.length >= limit) {
          if (article)
            throw new ArticleWait(
              "Waiting for an active provider request",
              new Date(Date.now() + 10000),
            );
          throw new ModelBusy();
        }
      }
      const input = await build(tx);
      if (!input) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
      const task = modelTask.parse(input.task);
      if (
        (task.kind === "judge") !== (role === "judge") ||
        (task.kind === "generate" &&
          ((task.search && role !== "researcher") ||
            (task.format === "svg" && role !== "illustrator")))
      )
        throw new WorkspaceError(400, "INVALID_INPUT");
      if (!vaultKey) throw new WorkspaceError(409, "VAULT_UNAVAILABLE");
      const key = await pinnedModelKey(tx, scope, input.plan.primary, vaultKey);
      const [run] = await tx
        .insert(runs)
        .values({
          ...scope,
          requestKey,
          requesterId: actor.id,
          role,
          task,
          plan: input.plan,
          status: "running",
          attempts: [],
        })
        .onConflictDoNothing()
        .returning();
      if (!run) {
        const [duplicate] = await tx
          .select({ key: runs.requestKey })
          .from(runs)
          .where(match);
        if (duplicate) throw new WorkspaceError(409, "REQUEST_CONFLICT");
        throw new ModelBusy();
      }
      return { run, start: true as const, key, pending: null };
    });
    const { run } = admission;
    if (!admission.start) return run;
    const { plan, task } = run;
    const until = Date.now() + deadlineMs;
    let saved = run;
    const attempts = [...run.attempts];
    async function persist(status: Run["status"]) {
      return saveReceipt(() =>
        access("spend.write", async (tx) => {
          const [updated] = await tx
            .update(runs)
            .set({ status, attempts, updatedAt: new Date() })
            .where(
              and(
                match,
                eq(runs.requesterId, actor.id),
                eq(runs.role, role),
                isPending(saved.attempts.at(-1))
                  ? sql`${runs.status} in ('running','uncertain')`
                  : eq(runs.status, saved.status),
                sql`${runs.attempts} = ${JSON.stringify(saved.attempts)}::jsonb`,
              ),
            )
            .returning();
          if (updated) return { row: updated, written: true };
          const [prior] = await tx.select().from(runs).where(match);
          if (
            prior?.requesterId === actor.id &&
            prior.role === role &&
            same(prior)
          )
            return { row: prior, written: false };
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        }),
      );
    }
    let pending = admission.pending;
    let next = pending
      ? { route: pending.route, retry: false }
      : nextAttempt(task, plan, attempts, deadlineMs);
    while (next) {
      const { route, retry } = next;
      let key = admission.key;
      if (!pending && attempts.length) {
        try {
          key = await admit(async (tx) => {
            const current = await build(tx);
            if (!current || proof(current) !== proof({ task, plan }))
              throw new WorkspaceError(409, "QUOTE_CHANGED");
            return pinnedModelKey(tx, scope, route, vaultKey);
          });
        } catch (error) {
          await saveReceipt(() =>
            access("spend.write", (tx) =>
              tx
                .update(runs)
                .set({ status: "failed", updatedAt: new Date() })
                .where(
                  and(
                    match,
                    eq(runs.requesterId, actor.id),
                    eq(runs.status, "running"),
                  ),
                ),
            ),
          );
          throw error;
        }
      }
      const timeout = Math.max(
        1,
        Math.min(
          task.kind === "judge" ? 60000 : deadlineMs,
          until - Date.now() - 5000,
        ),
      );
      if (!pending) {
        const submit =
          article && route.supplier === "openai"
            ? submitBackground
            : submitModel;
        const result: ModelAttempt = key
          ? await submit(
              route,
              task,
              plan.effort,
              key,
              randomUUID(),
              retry,
              timeout,
            )
          : { ...unconfirmed(route, 0, null), failure: "unavailable" };
        attempts.push(result);
        if (isPending(result)) {
          const checkpoint = await persist("running");
          saved = checkpoint.row;
          if (!checkpoint.written) return saved;
          pending = result;
        }
      }
      if (pending) {
        if (!key) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
        attempts[attempts.length - 1] = await collectResponse(
          pending,
          run,
          key,
          until,
        );
        pending = null;
      }
      const attempt = attempts.at(-1)!;
      next = nextAttempt(task, plan, attempts, until - Date.now());
      const status = next
        ? "running"
        : !attempt.failure
          ? "completed"
          : attempt.failure === "uncertain"
            ? "uncertain"
            : "failed";
      const settled = await persist(status);
      saved = settled.row;
      if (!settled.written) return saved;
    }
    return saved;
  }

  async function judge(input: RunJudgment) {
    await execute(
      "judge",
      input.requestKey,
      async (tx) => {
        const request = await sample(tx, scope);
        if (!request || proof(request) !== input.proof)
          throw new WorkspaceError(409, "QUOTE_CHANGED");
        return request;
      },
      (row) => proof(row) === input.proof,
      false,
    );
    return history();
  }
  function selectedRun(
    role: ExecutionRole,
    task: ModelTask,
    requestKey: string,
    guard: ((tx: Tx) => Promise<void>) | null,
    reducedEffort: boolean,
    article: boolean,
  ) {
    return execute(
      role,
      requestKey,
      async (tx) => {
        if (guard) await guard(tx);
        const plan = await executionPlan(tx, scope, role);
        return plan
          ? {
              task,
              plan: reducedEffort ? { ...plan, effort: "low" as const } : plan,
            }
          : null;
      },
      (row) => proof(row) === proof({ task, plan: row.plan }),
      article,
    );
  }
  function guardedRun(
    role: ExecutionRole,
    task: ModelTask,
    requestKey: string,
    guard: ((tx: Tx) => Promise<void>) | null,
  ) {
    return selectedRun(role, task, requestKey, guard, false, false);
  }
  return {
    history,
    judge,
    guardedRun,
    articleRun: (
      role: ExecutionRole,
      task: ModelTask,
      requestKey: string,
      guard: (tx: Tx) => Promise<void>,
    ) => selectedRun(role, task, requestKey, guard, false, true),
    retryTruncatedDraft: (
      task: ModelTask,
      requestKey: string,
      guard: (tx: Tx) => Promise<void>,
    ) => selectedRun("writer", task, requestKey, guard, true, true),
    run: (role: ExecutionRole, task: ModelTask, requestKey: string) =>
      guardedRun(role, task, requestKey, null),
  };
}
