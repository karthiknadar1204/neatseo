import type {
  BusinessContext,
  ContextConnection,
  ContextProvider,
  ContextRead,
  CurrentUser,
  WorkspaceRole,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import {
  contextDocuments,
  contextSources as sources,
  type SourceRow,
} from "./context-schema";
import { localContext } from "./context-local";
import {
  accountFor,
  connected,
  discardSource,
  readSources,
  storeDocuments,
  type Snapshot,
} from "./context-store";
import { reconcileFacts, type Decision } from "./context-facts";
import { matches, type ProviderScope } from "./provider-targets";
import { projects } from "./workspace-schema";
import { openSecret, sealSecret } from "./vault";
import { contextDigest } from "./context-store";
import { siteProfiles } from "./site-schema";
import { required, setScope, tenant, type Tx, WorkspaceError } from "./tenant";
import type { Database } from "./index";

async function project(tx: Tx, scope: ProviderScope) {
  required(
    (
      await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.workspaceId, scope.workspaceId),
            eq(projects.id, scope.projectId),
          ),
        )
    )[0],
  );
}
function owner(role: WorkspaceRole) {
  if (role !== "owner") throw new WorkspaceError(403, "FORBIDDEN");
}
function released(
  rows: SourceRow[],
  next: SourceRow[],
  key: string | undefined,
) {
  const held = new Set(
    next.filter((s) => s.sealed).map((s) => accountFor(s, key).accountId),
  );
  const items = new Map<string, ContextConnection>();
  for (const s of rows) {
    if (!s.sealed || next.includes(s)) continue;
    const grant = accountFor(s, key);
    if (!held.has(grant.accountId)) items.set(grant.accountId, grant);
  }
  return [...items.values()];
}
export function businessContext(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  key: string | undefined,
) {
  const { workspaceId, projectId } = scope;
  const { scoped } = tenant(database, actor);
  const write = <T>(run: (tx: Tx) => Promise<T>) =>
    scoped(workspaceId, projectId, "write", async (tx, role) => {
      owner(role);
      await project(tx, scope);
      return run(tx);
    });
  async function view(
    tx: Tx,
    refresh: boolean,
    decision?: Decision,
  ): Promise<BusinessContext> {
    const local = await localContext(tx, scope);
    const prior = await readSources(tx, scope);
    const rows = await storeDocuments(tx, scope, actor.id, prior, {
      local,
      refresh,
    });
    const { site, company, description, products, audiences, verified } = local;
    const data = await reconcileFacts(tx, scope, rows, local, decision);
    return {
      site,
      company,
      description,
      products,
      audiences,
      verified,
      ...data,
      canManage: true,
      canConnect: !!site && !!key,
    };
  }
  return {
    get: () =>
      scoped(
        workspaceId,
        projectId,
        "write",
        async (tx, role): Promise<BusinessContext> => {
          await project(tx, scope);
          if (role === "owner") return view(tx, false);
          return {
            site: null,
            company: "",
            description: "",
            products: [],
            audiences: [],
            sources: [],
            facts: [],
            activity: [],
            canManage: false,
            canConnect: false,
          };
        },
      ),
    authorize: () =>
      scoped(workspaceId, projectId, "read", async (tx, role) => {
        owner(role);
        if (!key) throw new WorkspaceError(409, "CONTEXT_UNAVAILABLE");
        required(
          (
            await tx
              .select({ id: siteProfiles.projectId })
              .from(siteProfiles)
              .where(matches(scope, siteProfiles))
          )[0],
        );
      }),
    refresh: () => write((tx) => view(tx, true)),
    review: (id: string, decision: "approve" | "reject") =>
      write((tx) => view(tx, false, { id, decision, actor })),
    connect: (
      provider: ContextProvider,
      connection: ContextConnection,
      reads: Snapshot[],
    ) =>
      write(async (tx) => {
        if (
          !reads.length ||
          reads.some(
            (r) => r.status !== "ok" || r.accountId !== reads[0]?.accountId,
          )
        )
          throw new WorkspaceError(409, "CONTEXT_CHANGED");
        const rows = await readSources(tx, scope);
        const saved = await storeDocuments(tx, scope, actor.id, rows, {
          provider,
          connection,
          key,
          reads,
        });
        const local = await localContext(tx, scope);
        await reconcileFacts(tx, scope, saved, local);
        return released(rows, saved, key);
      }),
    control: (id: string, action: "sync" | "pause" | "resume" | "disconnect") =>
      write(async (tx) => {
        const rows = await readSources(tx, scope);
        const source = required(
          rows.find((row) => row.id === id && connected(row)),
        );
        if (action === "disconnect") {
          const saved = rows.filter((s) => s !== source);
          await discardSource(tx, source);
          await reconcileFacts(tx, scope, saved, await localContext(tx, scope));
          return released(rows, saved, key);
        }
        if (
          !source.sealed ||
          source.status === "reconnect" ||
          (action === "resume") !== (source.status === "paused")
        )
          throw new WorkspaceError(409, "CONTEXT_CHANGED");
        const paused = action === "pause";
        const until = source.sync?.retryUntil;
        const waiting = until !== undefined && until > Date.now();
        if (action === "sync" && (waiting || source.status === "syncing"))
          return [];
        await tx
          .update(sources)
          .set({
            status: paused ? "paused" : waiting ? "retry" : "syncing",
            generation: source.generation + 1,
            nextAt: paused ? null : waiting ? new Date(until) : new Date(),
            error: waiting ? source.error : null,
            failures:
              source.status === "partial" && !waiting ? 0 : source.failures,
          })
          .where(eq(sources.id, id));
        return [];
      }),
  };
}

type Job = ProviderScope & {
  actorId: string;
  sourceId: string;
  generation: number;
};
type Lease = {
  job: Job;
  connection: ContextConnection;
  provider: ContextProvider;
  url: string;
  cursor: string | null;
  descendants: boolean;
};
export async function dueContext(database: Database, sourceId?: string) {
  return (
    await database.db.execute<Job>(
      sql`select * from neatseo.context_due(${sourceId ?? null}::uuid)`,
    )
  ).rows;
}
function locked<T>(
  database: Database,
  job: Job,
  run: (tx: Tx, scope: ProviderScope, source: SourceRow) => Promise<T>,
  signal?: { provider: ContextProvider; locations: string[] },
) {
  const { actorId, workspaceId, projectId, sourceId, generation } = job;
  return database.db.transaction(async (tx) => {
    await setScope(tx, actorId, workspaceId, projectId, "");
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`,
    );
    const scope = { workspaceId, projectId };
    const [row] = await tx
      .select()
      .from(sources)
      .where(
        and(
          matches(scope, sources),
          eq(sources.id, sourceId),
          eq(sources.ownerId, actorId),
          signal
            ? eq(sources.provider, signal.provider)
            : eq(sources.generation, generation),
        ),
      );
    if (
      !row ||
      !row.sealed ||
      !connected(row) ||
      !row.url ||
      row.status === "paused" ||
      row.status === "reconnect"
    )
      return null;
    if (
      signal &&
      !signal.locations.some(
        (id) => row.externalId === id || row.sync?.eventIds?.includes(id),
      )
    )
      return null;
    return run(tx, scope, row);
  });
}
export async function signalContext(
  database: Database,
  provider: "slack" | "notion",
  eventId: string,
  locations: string[],
) {
  if (!locations.length || !eventId) return [];
  const targets = sql.join(
    locations.map((id) => sql`${id}`),
    sql`,`,
  );
  const { rows } = await database.db.execute<Job>(
    sql`select * from neatseo.context_targets(${provider},array[${targets}]::text[])`,
  );
  const receipt = contextDigest([provider, eventId]);
  const ids: string[] = [];
  for (const job of rows) {
    const accepted = await locked(
      database,
      job,
      async (tx, _scope, s) => {
        const previous = s.sync?.receipts ?? [];
        if (previous.includes(receipt)) return false;
        const now = new Date();
        const waiting = s.failures > 0 && s.nextAt && s.nextAt > now;
        await tx
          .update(sources)
          .set({
            sync: { ...s.sync, receipts: [...previous.slice(-127), receipt] },
            generation: s.generation + 1,
            nextAt: waiting ? s.nextAt : now,
            cursor: null,
          })
          .where(eq(sources.id, s.id));
        return !waiting;
      },
      { provider, locations },
    );
    if (accepted) ids.push(job.sourceId);
  }
  return ids;
}
const checkpoint = (id: string) => Buffer.from("slack-context:" + id);
export function claimContext(
  database: Database,
  job: Job,
  key: string | undefined,
) {
  return locked<Lease | null>(database, job, async (tx, _scope, s) => {
    const now = new Date();
    if (!connected(s) || !s.url || !s.nextAt || s.nextAt > now) return null;
    const generation = s.generation + 1;
    await tx
      .update(sources)
      .set({
        generation,
        status: "syncing",
        attemptedAt: now,
        nextAt: new Date(now.getTime() + 120_000),
      })
      .where(eq(sources.id, s.id));
    return {
      job: { ...job, generation },
      provider: s.provider,
      url: s.url,
      connection: accountFor(s, key),
      cursor:
        s.cursor && s.provider === "slack"
          ? s.cursor.startsWith("v1:")
            ? openSecret(checkpoint(s.id), s.cursor.slice(3), key)
            : null
          : s.cursor,
      descendants: s.sync?.descendants === true,
    };
  });
}
export async function finishContext(
  database: Database,
  lease: Lease,
  result: ContextRead,
  key?: string,
) {
  await locked(database, lease.job, async (tx, scope, s) => {
    if (s.status !== "syncing") return;
    const snapshot = "passages" in result ? result : null;
    const mismatch =
      snapshot &&
      (snapshot.accountId !== s.accountId ||
        snapshot.externalId !== s.externalId);
    const changed = snapshot?.modifiedAt ? new Date(snapshot.modifiedAt) : null;
    const previous = changed
      ? (
          await tx
            .select({ at: contextDocuments.modifiedAt })
            .from(contextDocuments)
            .where(eq(contextDocuments.sourceId, s.id))
            .orderBy(sql`imported_at desc`)
            .limit(1)
        )[0]?.at
      : null;
    const stale = changed && previous && previous > changed;
    if (snapshot?.status === "ok" && !mismatch && !stale) {
      const rows = await readSources(tx, scope);
      const saved = await storeDocuments(tx, scope, s.ownerId, rows, {
        provider: lease.provider,
        connection: lease.connection,
        reads: [snapshot],
        existing: s,
      });
      await reconcileFacts(tx, scope, saved, await localContext(tx, scope));
      return;
    }
    const denied =
      mismatch || ["denied", "missing", "invalid"].includes(result.status);
    const partial = !stale && result.status === "partial";
    const withhold = partial && result.withhold;
    let cursor = s.cursor;
    if (denied || withhold) cursor = null;
    else if (s.provider === "slack" && partial)
      cursor =
        result.cursor && key
          ? "v1:" + sealSecret(checkpoint(s.id), result.cursor, key)
          : null;
    const failures = s.failures + 1;
    const requested = "retryAfter" in result ? result.retryAfter : undefined;
    const delay = Math.max(
      requested ?? 0,
      Math.min(86400, 60 * 2 ** Math.min(failures - 1, 11)),
    );
    const nextAt = denied ? null : new Date(Date.now() + delay * 1000);
    const error = denied
      ? result.status === "missing"
        ? "Location unavailable. Check whether it was deleted or moved before reconnecting."
        : "Access lost. Reconnect to check this location."
      : withhold
        ? "A branch could not be verified. Content is hidden until access is confirmed."
        : partial
          ? "The read was incomplete. Keeping the last complete version."
          : stale
            ? "An older copy was ignored."
            : "The provider was unavailable. A retry is scheduled.";
    await tx
      .update(sources)
      .set({
        generation: s.generation + 1,
        status: denied ? "reconnect" : partial ? "partial" : "retry",
        error,
        cursor,
        sync: {
          ...s.sync,
          issues: partial ? result.issues : undefined,
          retryUntil: requested ? nextAt?.getTime() : undefined,
          withhold: denied || withhold || s.sync?.withhold,
        },
        failures,
        nextAt,
      })
      .where(eq(sources.id, s.id));
    if (denied) {
      await tx
        .delete(contextDocuments)
        .where(eq(contextDocuments.sourceId, s.id));
      await reconcileFacts(
        tx,
        scope,
        await readSources(tx, scope),
        await localContext(tx, scope),
      );
    }
  });
}
