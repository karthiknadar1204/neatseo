import { saveReceipt } from "./checkpoint";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import {
  bestRank,
  rankDue,
  type KeywordInput,
  type KeywordResponse,
} from "@repo/contracts";
import {
  keywordMarkets as markets,
  keywordTasks as tasks,
  type KeywordTask,
  type KeywordMarket,
} from "./keyword-schema";
import {
  day,
  fingerprint,
  estimate,
  nextRankCheck,
  trackedRanks,
} from "./keyword-rules";
import {
  siteForKeywords,
  keywordAccount,
  checkBalance,
  assertBalance,
  recordCharge,
  invalidateBalance,
  inMarket,
  marketFor,
  type KeywordProvider,
  type Account,
} from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { setScope, type Tx, WorkspaceError } from "./tenant";
import type { Database } from "./index";

type Scope = ProviderScope & { actorId: string };
const minute = 60000;
const midnight = (now: number) => Math.floor(now / day) * day;
export async function dueKeywordProjects(database: Database) {
  const { rows } = await database.db.execute<{ projectId: string }>(
    sql`select "projectId" from neatseo.keyword_due(null)`,
  );
  return rows.map((r) => r.projectId);
}
function scoped(database: Database, scope: Scope) {
  return async <T>(fn: (tx: Tx) => Promise<T>) =>
    database.db.transaction(async (tx) => {
      await setScope(tx, scope.actorId, scope.workspaceId, scope.projectId, "");
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${scope.workspaceId},0))`,
      );
      return fn(tx);
    });
}
async function enqueue(
  tx: Tx,
  scope: Scope,
  account: Account,
  input: KeywordInput,
  source: KeywordTask["source"],
) {
  const { projectId, workspaceId, actorId } = scope;
  await tx
    .insert(tasks)
    .values({
      projectId,
      workspaceId,
      id: input.tag,
      input,
      fingerprint: fingerprint(input),
      requesterId: actorId,
      connectionId: account.id,
      version: account.version,
      source,
      status: "queued",
      nextAt: new Date(),
    })
    .onConflictDoNothing();
}
function sameKey(
  account: Account | null,
  row: Pick<KeywordMarket, "connectionId" | "version">,
): account is Account {
  return (
    !!account &&
    account.id === row.connectionId &&
    account.version === row.version
  );
}
export async function scheduleKeywordTasks(
  tx: Tx,
  scope: Scope,
  vault: string | undefined,
  now: Date,
) {
  const due = await tx
    .select()
    .from(markets)
    .where(
      and(
        matches(scope, markets),
        eq(markets.enabled, true),
        lte(markets.nextAt, now),
      ),
    );
  if (!due.length) return;
  const site = await siteForKeywords(tx, scope);
  if (!site?.verified) return;
  const key = site.paused ? null : await keywordAccount(tx, scope, vault);
  const sweep = now.getUTCDay() === 1;
  for (const market of due) {
    const { country, language, tracked } = market;
    const where = and(
      matches(scope, markets),
      eq(markets.country, country),
      eq(markets.language, language),
    );
    const cadence = site.rankCadence?.[country + ":" + language];
    const nextAt = nextRankCheck(now, cadence ?? "daily");
    if (missedCheck(site, market.nextAt) || (!sweep && cadence === "weekly")) {
      await tx.update(markets).set({ nextAt }).where(where);
      continue;
    }
    if (market.ownerId !== scope.actorId || !sameKey(key, market)) {
      await tx
        .update(markets)
        .set({ enabled: false, nextAt: null })
        .where(where);
      continue;
    }
    const rows = await tx
      .select()
      .from(tasks)
      .where(inMarket(scope, market, site.domain))
      .orderBy(desc(tasks.createdAt));
    const attempted = new Set(
      rows
        .filter(
          (r) =>
            r.createdAt.getTime() >= midnight(now.getTime()) &&
            r.input.operation === "rank",
        )
        .map((r) => r.input.keywords[0]),
    );
    const base = { domain: site.domain, country, language, limit: 100 };
    const batch = [];
    for (const term of trackedRanks(tracked, rows, [], now)) {
      if (term.pending || attempted.has(term.keyword)) continue;
      if (!sweep && !cadence && term.reported?.source === "publication")
        continue;
      const history = [...term.history].reverse();
      const depth = rankDue(
        {
          ...term,
          lastPosition: term.position,
          lastCheckedAt: term.checkedAt,
          lastDeepAt: history.find((r) => r.depth === 100)?.checkedAt ?? null,
          lastSeenAt:
            history.find((r) => r.position !== null)?.checkedAt ?? null,
        },
        now,
      );
      if (!depth) continue;
      const input: KeywordInput = {
        ...base,
        operation: "rank",
        keywords: [term.keyword],
        depth,
        sweep,
        tag: randomUUID(),
      };
      batch.push({
        input,
        source: sweep ? ("sweep" as const) : ("daily" as const),
      });
    }
    const domain = rows.find(
      (row) => row.input.operation === "domain" && row.status === "complete",
    );
    const attemptedToday = rows.some(
      (row) =>
        row.input.operation === "domain" &&
        row.createdAt.getTime() >= midnight(now.getTime()),
    );
    if (
      !attemptedToday &&
      (!domain?.settledAt ||
        now.getTime() - domain.settledAt.getTime() >= 27.5 * day)
    ) {
      await enqueue(
        tx,
        scope,
        key,
        {
          ...base,
          operation: "domain",
          keywords: [],
          depth: 10,
          sweep: false,
          tag: randomUUID(),
        },
        "refresh",
      );
    }
    if (batch.length)
      await tx
        .insert(tasks)
        .values(
          batch.map(({ input, source }) => ({
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: input.tag,
            input,
            fingerprint: fingerprint(input),
            requesterId: scope.actorId,
            connectionId: key.id,
            version: key.version,
            source,
            status: "queued" as const,
            nextAt: now,
          })),
        )
        .onConflictDoNothing();
    await tx.update(markets).set({ nextAt }).where(where);
  }
}
export async function confirmShallowMiss(
  tx: Tx,
  scope: Scope,
  key: Account,
  task: KeywordTask,
  response: KeywordResponse,
  now: Date,
) {
  const { input } = task;
  if (
    input.operation !== "rank" ||
    input.depth !== 30 ||
    !response.results ||
    bestRank(response.results, input.domain)
  )
    return;
  const market = await marketFor(tx, scope, input);
  if (
    !market?.tracked.some((t) => t.keyword === input.keywords[0]) ||
    (task.source === "daily" && !market.enabled)
  )
    return;
  if (task.source === "daily") {
    const site = await siteForKeywords(tx, scope);
    if (!site || missedCheck(site, task.createdAt)) return;
  }
  const [previous] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        matches(scope, tasks),
        eq(tasks.fingerprint, task.fingerprint),
        eq(tasks.source, "confirm"),
        sql`created_at >= ${new Date(midnight(now.getTime())).toISOString()}::timestamptz`,
      ),
    )
    .limit(1);
  if (!previous)
    await enqueue(
      tx,
      scope,
      key,
      {
        ...input,
        depth: 100,
        sweep: false,
        tag: randomUUID(),
        scheduled: task.source === "daily",
        maxCostMicros:
          input.maxCostMicros === undefined
            ? undefined
            : input.maxCostMicros - response.costMicros,
      },
      "confirm",
    );
}
type Site = NonNullable<Awaited<ReturnType<typeof siteForKeywords>>>;

function missedCheck(site: Site, at: Date | null) {
  return (
    site.paused || !!(at && site.resumedAt && +at <= Date.parse(site.resumedAt))
  );
}

function scheduledCheck(task: KeywordTask) {
  return (
    ["sweep", "refresh", "daily"].includes(task.source) ||
    (task.source === "confirm" && task.input.scheduled === true)
  );
}

async function claim(
  tx: Tx,
  scope: Scope,
  id: string,
  vault: string | undefined,
  reservation: Date | null,
) {
  const now = new Date();
  if (reservation && reservation <= now) return;
  const where = and(matches(scope, tasks), eq(tasks.id, id));
  const [task] = await tx
    .select()
    .from(tasks)
    .where(
      and(
        where,
        reservation
          ? and(eq(tasks.nextAt, reservation), eq(tasks.status, "queued"))
          : lte(tasks.nextAt, now),
      ),
    )
    .for("update");
  if (!task) return;
  const close = async (
    status: "failed" | "expired" | "uncertain" | "closed",
    reason: string,
  ) => {
    await tx
      .update(tasks)
      .set({ status, reason, settledAt: now, nextAt: null })
      .where(where);
  };
  if (task.status === "running") return close("uncertain", "interrupted");
  const pending = task.status === "pending";
  if (
    pending &&
    task.postedAt &&
    now.getTime() - task.postedAt.getTime() >= day
  )
    return close("expired", "expired");
  const site = await siteForKeywords(tx, scope);
  if (!site?.verified) return;
  if (!pending && scheduledCheck(task) && missedCheck(site, task.createdAt))
    return close("closed", "paused");
  if (
    !pending &&
    site.paused &&
    task.source === "research" &&
    task.input.scheduled !== false
  ) {
    await tx
      .update(tasks)
      .set({ reason: "paused", nextAt: new Date(+now + day) })
      .where(where);
    return;
  }
  const key = await keywordAccount(tx, scope, vault);
  if (
    scope.actorId !== task.requesterId ||
    !sameKey(key, task) ||
    site.domain !== task.input.domain
  )
    return close("failed", "credentials");
  if (!pending) {
    const market = await marketFor(tx, scope, task.input);
    if (
      task.input.operation === "rank" &&
      !market?.tracked.some((t) => t.keyword === task.input.keywords[0])
    )
      return close("failed", "untracked");
    if (
      (task.source === "daily" ||
        (task.source === "confirm" && task.input.scheduled)) &&
      site.rankCadence?.[task.input.country + ":" + task.input.language] ===
        "weekly"
    )
      return close("failed", "disabled");
    if (scheduledCheck(task) && (!market?.enabled || !sameKey(key, market)))
      return close("failed", "disabled");
  }
  const lease = reservation ?? new Date(now.getTime() + 3 * minute);
  await tx
    .update(tasks)
    .set(
      reservation
        ? { status: "running", reason: null, postedAt: now }
        : { nextAt: lease },
    )
    .where(where);
  return { task, key, lease };
}
export async function runKeywordJobs(
  database: Database,
  vault: string | undefined,
  projectId: string,
  provider: KeywordProvider,
  receiptId: string | null,
) {
  const { rows } = await database.db.execute<Scope>(
    sql`select * from neatseo.keyword_due(${projectId})`,
  );
  const scope = rows[0];
  if (!scope) return 0;
  const access = scoped(database, scope);
  const due = await access(async (tx) => {
    const now = new Date();
    if (!receiptId) await scheduleKeywordTasks(tx, scope, vault, now);
    return tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          matches(scope, tasks),
          receiptId ? eq(tasks.id, receiptId) : undefined,
          lte(tasks.nextAt, new Date()),
        ),
      )
      .orderBy(desc(eq(tasks.id, receiptId ?? sql`null`)), tasks.nextAt)
      .limit(25);
  });
  const ready = new Map<string, string[] | null>();
  for (const { id } of due) {
    const work = await access((tx) => claim(tx, scope, id, vault, null));
    if (!work) continue;
    const { task, key, lease } = work;
    let response: KeywordResponse;
    let delay = minute;
    if (task.status === "pending" && task.response?.id) {
      const age = task.postedAt ? Date.now() - task.postedAt.getTime() : 0;
      const direct = receiptId === task.id || age >= 15 * minute;
      const pin = key.id + ":" + key.version;
      if (!direct && !ready.has(pin))
        ready.set(pin, await provider.readyRanks(key.key));
      const ids = ready.get(pin);
      response = task.response;
      if (
        response.status !== "complete" &&
        (direct || !ids || ids.includes(task.response.id))
      ) {
        response = await provider.pollRank(
          key.key,
          task.response.id,
          task.response.costMicros,
          task.input.sweep,
          task.input.tag,
        );
        if (response.costMicros !== task.response.costMicros)
          invalidateBalance(key);
        if (age >= 15 * minute) delay = 5 * minute;
      }
    } else {
      let pricing;
      try {
        provider.keywordPlan(task.input);
        pricing = await checkBalance(provider, key, false);
        const { balance, rates } = pricing;
        const cost = estimate(task.input, rates);
        if (
          task.input.maxCostMicros !== undefined &&
          cost > task.input.maxCostMicros
        )
          throw new WorkspaceError(409, "QUOTE_CHANGED");
        assertBalance(balance, key.prior, cost);
      } catch (error) {
        await access((tx) =>
          tx
            .update(tasks)
            .set({
              status: "failed",
              reason: error instanceof WorkspaceError ? error.code : "invalid",
              nextAt: null,
              settledAt: new Date(),
            })
            .where(
              and(
                matches(scope, tasks),
                eq(tasks.id, id),
                eq(tasks.nextAt, lease),
              ),
            ),
        );
        continue;
      }
      const authorized = await access((tx) =>
        claim(tx, scope, id, vault, lease),
      );
      if (!authorized) continue;
      response = await provider.runKeyword(
        authorized.key.key,
        authorized.task.input,
      );
      recordCharge(key, pricing, response.costMicros);
    }
    await saveReceipt(() =>
      access(async (tx) => {
        const now = new Date();
        const pending = response.status === "pending";
        const [saved] = await tx
          .update(tasks)
          .set({
            response,
            status: response.status,
            reason: response.failure ?? null,
            settledAt: pending ? null : now,
            nextAt: pending ? new Date(now.getTime() + delay) : null,
          })
          .where(
            and(
              matches(scope, tasks),
              eq(tasks.id, id),
              eq(tasks.nextAt, lease),
              inArray(tasks.status, ["pending", "running"]),
            ),
          )
          .returning({ id: tasks.id });
        if (saved && response.status === "complete")
          await confirmShallowMiss(tx, scope, key, task, response, now);
      }),
    );
  }
  return due.length;
}
