import type {
  BusinessContext,
  ContextBaseline,
  ContextDetail,
  ContextDecision,
  ModelRoute,
  ContextConnection,
  ContextProvider,
  ContextRead,
  CurrentUser,
  WorkspaceRole,
} from "@repo/contracts";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  contextDocuments,
  contextSources as sources,
  type SourceRow,
} from "./context-schema";
import { localContext } from "./context-local";
import { contextRoute } from "./context-public";
import { articleSelection } from "./article-input";
import { contextLocale } from "./context-selection";
import { defaultMarket, validateMarket, type Market } from "./keyword-rules";
import { siteForKeywords } from "./keyword-store";
import { searchKnowledge } from "./context-search";
import { rejectChange, sameRoute } from "./context-relations";
import { recheckContextArticles } from "./context-dependencies";
import {
  accountFor,
  connected,
  contextDigest,
  nextContextSync,
  reconciliationDue,
  discardSource,
  readSources,
  storeDocuments,
  type Snapshot,
} from "./context-store";
import { reconcileFacts, type Decision } from "./context-facts";
import { matches, type ProviderScope } from "./provider-targets";
import { projects } from "./workspace-schema";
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
function reusable(row: SourceRow, actorId: string) {
  return (
    connected(row) &&
    row.ownerId === actorId &&
    !!row.sealed &&
    row.status !== "reconnect"
  );
}

function savedConnection(
  rows: SourceRow[],
  actorId: string,
  provider: ContextProvider,
  sourceId: string,
  key: string | undefined,
) {
  const source = rows.find(
    (s) => s.id === sourceId && s.provider === provider && reusable(s, actorId),
  );
  if (!source) throw new WorkspaceError(409, "CONTEXT_CHANGED");
  return {
    grant: accountFor(source, key),
    account: source.accountId,
    locations: new Set(
      rows
        .filter(
          (s) => s.provider === provider && s.accountId === source.accountId,
        )
        .map((s) => s.externalId),
    ),
  };
}

function markConnections(
  data: BusinessContext["sources"],
  rows: SourceRow[],
  actorId: string,
  key: string,
) {
  const ids = new Map<string, string>();
  const sources = new Map(data.map((s) => [s.id, s]));
  for (const row of rows
    .filter((s) => reusable(s, actorId))
    .sort((a, b) => a.id.localeCompare(b.id))) {
    const source = sources.get(row.id);
    if (!source) continue;
    try {
      const { accountId } = accountFor(row, key);
      const group = `${row.provider}:${accountId}`;
      const id = ids.get(group) ?? row.id;
      ids.set(group, id);
      source.connectionId = id;
    } catch (error) {
      if (!(
        error instanceof WorkspaceError && error.code === "VAULT_UNAVAILABLE"
      ))
        throw error;
    }
  }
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
    const route = await contextRoute(tx, scope);
    const data = await reconcileFacts(
      tx,
      scope,
      rows,
      local,
      decision && { ...decision, route },
    );
    if (site && key) markConnections(data.sources, rows, actor.id, key);
    return {
      route,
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
    brief: (text: string, market: Market | null, publishAt: Date | null) =>
      write(async (tx) => {
        const { facts } = await view(tx, false);
        const site = await siteForKeywords(tx, scope);
        const selected = market
          ? validateMarket(market)
          : defaultMarket(site?.market ?? "", site?.language ?? "");
        const now = new Date();
        const { routes, facts: eligible } = await articleSelection(
          tx,
          scope,
          selected,
          text,
          now,
          publishAt,
        ).catch((error: unknown) => {
          if (
            error instanceof WorkspaceError &&
            error.code === "CONNECTION_UNAVAILABLE"
          )
            return { routes: [], facts: [] };
          throw error;
        });
        const included = new Set(eligible.map((f) => f.id));
        const locale = contextLocale(selected);
        const reason = (f: BusinessContext["facts"][number]) => {
          if (f.status !== "approved") return f.status;
          if (!f.detail?.publicText) return "no_public_text";
          if (!routes.length) return "missing_model_route";
          if (routes.some((r) => !sameRoute(f.detail?.route, r)))
            return "model_permission";
          if (!f.evidence.length) return "unavailable_evidence";
          if (
            f.detail?.effectiveUntil &&
            new Date(f.detail.effectiveUntil) <= (publishAt ?? now)
          )
            return "expired_before_publication";
          if (
            !locale.eligible({
              market: f.detail?.market ?? f.market ?? undefined,
              language: f.detail?.language ?? f.language ?? undefined,
            })
          )
            return "different_market_or_language";
          return "outside_topic_or_ineligible_proof";
        };
        return {
          market: selected,
          at: now.toISOString(),
          publishAt: publishAt?.toISOString(),
          routes,
          selected: eligible.map(
            ({ id, text, kind, matched, via, proofs, validUntil }) => ({
              id,
              text,
              kind,
              matched,
              via,
              proofCount: proofs.length,
              validUntil,
            }),
          ),
          excluded: facts
            .filter((f) => !included.has(f.id))
            .map((f) => ({ id: f.id, reason: reason(f) })),
        };
      }),
    search: (query: string) =>
      write(async (tx) => {
        const data = await view(tx, false);
        return { data, ...(await searchKnowledge(tx, scope, data, query)) };
      }),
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
    authorize: (reuse?: { provider: ContextProvider; sourceId: string }) =>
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
        if (reuse)
          return savedConnection(
            await readSources(tx, scope),
            actor.id,
            reuse.provider,
            reuse.sourceId,
            key,
          );
      }),
    refresh: () => write((tx) => view(tx, true)),
    review: (id: string, decision: ContextDecision, detail?: ContextDetail) =>
      write((tx) => view(tx, false, { id, decision, actor, detail })),
    requestReview: (id: string, reason: string) =>
      write(async (tx) => {
        const fact = (await view(tx, false)).facts.find((f) => f.id === id);
        if (
          !fact ||
          !["suggested", "requested", "disputed"].includes(fact.status)
        )
          rejectChange();
        return view(tx, false, {
          id,
          decision: "request",
          actor,
          detail: { reason, comparedId: fact.detail?.relatedId },
        });
      }),
    statement: (text: string, reason: string, id?: string) =>
      write(async (tx) => {
        const existing = await view(tx, false);
        if (
          id &&
          !existing.facts.some(
            (f) =>
              f.id === id &&
              !["provided", "withdrawn", "feedback", "superseded"].includes(
                f.status,
              ),
          )
        )
          rejectChange();
        const externalId = contextDigest([
          "statement",
          actor.id,
          text,
          reason,
          id,
        ]);
        const now = new Date();
        const [entry] = await tx
          .insert(sources)
          .values({
            ...scope,
            provider: "owner",
            ownerId: actor.id,
            accountId: "",
            externalId,
            title: "Owner statement",
            status: "current",
            generation: 1,
            failures: 0,
            succeededAt: now,
            attemptedAt: now,
            sync: { statement: { reason, comparedId: id } },
          })
          .onConflictDoNothing()
          .returning({ id: sources.id });
        if (!entry) return existing;
        await tx.insert(contextDocuments).values({
          ...scope,
          sourceId: entry.id,
          title: "Owner statement",
          hash: externalId,
          author: actor.name,
          importedAt: now,
          modifiedAt: now,
          passages: [{ text, location: "Submitted for review", kind: "fact" }],
        });
        return view(tx, false);
      }),
    processing: (id: string, route: ModelRoute | null, discussions?: boolean) =>
      write(async (tx) => {
        const source = required(
          (await readSources(tx, scope)).find(
            (s) => s.id === id && connected(s),
          ),
        );
        if (
          route &&
          (!source.sealed ||
            source.sync?.withhold ||
            ["paused", "reconnect"].includes(source.status) ||
            !sameRoute(route, await contextRoute(tx, scope)))
        )
          rejectChange();
        if (
          discussions &&
          (!route || (source.provider !== "notion" && !source.sync?.comments))
        )
          rejectChange();
        const sameModel = !!route && sameRoute(source.sync?.ai, route);
        if (
          route
            ? sameModel && !!source.sync?.discussions === !!discussions
            : !source.sync?.ai
        )
          return false;
        const until = source.sync?.retryUntil;
        const waiting = until && until > Date.now();
        const existing = source.sync?.analysis;
        const retained =
          existing && sameModel
            ? Object.fromEntries(
                Object.entries(existing.results).filter(
                  ([id]) => !id.startsWith("d:"),
                ),
              )
            : {};
        await tx
          .update(sources)
          .set({
            generation: source.generation + 1,
            status: route && !waiting ? "syncing" : source.status,
            nextAt: route && !waiting ? new Date() : source.nextAt,
            sync: {
              ...source.sync,
              ai: route ?? undefined,
              discussions: discussions || undefined,
              checkpoint: undefined,
              analysis: existing && { ...existing, results: retained },
              analysisRetry: !!route,
            },
          })
          .where(eq(sources.id, id));
        await reconcileFacts(
          tx,
          scope,
          await readSources(tx, scope),
          await localContext(tx, scope),
        );
        return !!route && !waiting;
      }),
    connect: (
      provider: ContextProvider,
      connection: ContextConnection,
      reads: Snapshot[],
      sourceId?: string,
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
        if (sourceId) {
          const { grant, account, locations } = savedConnection(
            rows,
            actor.id,
            provider,
            sourceId,
            key,
          );
          if (
            grant.accountId !== connection.accountId ||
            grant.userId !== connection.userId ||
            grant.drive !== connection.drive ||
            grant.comments !== connection.comments ||
            reads.some(
              (r) => r.accountId !== account || locations.has(r.externalId),
            )
          )
            throw new WorkspaceError(409, "CONTEXT_CHANGED");
        }
        const saved = await storeDocuments(tx, scope, actor.id, rows, {
          provider,
          connection,
          key,
          reads,
        });
        const local = await localContext(tx, scope);
        await reconcileFacts(tx, scope, saved, local);
        const sourceIds = reads.map(
          ({ accountId, externalId }) =>
            required(
              saved.find(
                (s) =>
                  s.provider === provider &&
                  s.accountId === accountId &&
                  s.externalId === externalId,
              ),
            ).id,
        );
        return { sourceIds, released: released(rows, saved, key) };
      }),
    control: (
      id: string,
      action: "sync" | "pause" | "resume" | "disconnect",
      operationId?: string,
      confirmCharges?: boolean,
    ) =>
      write(async (tx) => {
        const rows = await readSources(tx, scope);
        const source = required(
          rows.find((row) => row.id === id && connected(row)),
        );
        const operations = source.sync?.operations ?? [];
        if (operationId && operations.includes(operationId)) return [];
        if (
          source.sync?.ai &&
          (action === "sync" || action === "resume") &&
          confirmCharges === false
        )
          throw new WorkspaceError(409, "CONTEXT_CONSENT_REQUIRED");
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
        const sync = {
          ...source.sync,
          operations: operationId
            ? [...operations.slice(-127), operationId]
            : operations,
          analysisRetry: action === "sync" || source.sync?.analysisRetry,
          forceFull: action === "resume" || source.sync?.forceFull,
          checkpoint: action === "resume" ? undefined : source.sync?.checkpoint,
        };
        if (action === "sync" && (waiting || source.status === "syncing")) {
          if (operationId)
            await tx.update(sources).set({ sync }).where(eq(sources.id, id));
          return [];
        }
        await tx
          .update(sources)
          .set({
            status: paused ? "paused" : waiting ? "retry" : "syncing",
            sync,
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

export type ContextJob = ProviderScope & {
  actorId: string;
  sourceId: string;
  generation: number;
};
type Job = ContextJob;
type Lease = {
  job: Job;
  previous?: ContextBaseline;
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
export function locked<T>(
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
  provider: "notion",
  eventId: string,
  locations: string[],
  commentTargets?: string[],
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
        const targets = commentTargets?.filter(
          (id) => id === s.externalId || s.sync?.eventIds?.includes(id),
        );
        const pollAt =
          s.sync?.pollAt ??
          (s.status === "current" ? s.nextAt?.toISOString() : undefined);
        const targeted =
          targets?.length &&
          !s.sync?.forceFull &&
          pollAt &&
          Date.parse(pollAt) > now.getTime();
        await tx
          .update(sources)
          .set({
            sync: {
              ...s.sync,
              checkpoint: undefined,
              forceFull: !targeted,
              notionCommentTargets: targeted
                ? [
                    ...new Set([
                      ...(s.sync?.notionCommentTargets ?? []),
                      ...targets,
                    ]),
                  ]
                : undefined,
              pollAt: targeted ? pollAt : undefined,
              receipts: [...previous.slice(-127), receipt],
            },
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
async function contextLease(
  tx: Tx,
  job: Job,
  s: SourceRow,
  key: string | undefined,
): Promise<Lease | null> {
  if (!connected(s) || !s.url) return null;
  let previous: ContextBaseline | undefined;
  if (
    !s.failures &&
    !s.sync?.forceFull &&
    !s.sync?.withhold &&
    reconciliationDue(s.sync?.reconciledAt) > Date.now()
  ) {
    const [doc] = await tx
      .select({
        modifiedAt: contextDocuments.modifiedAt,
        ...(s.provider === "notion" || s.sync?.comments
          ? { passages: contextDocuments.passages }
          : {}),
      })
      .from(contextDocuments)
      .where(
        and(
          matches(job, contextDocuments),
          eq(contextDocuments.sourceId, s.id),
          isNull(contextDocuments.retiredAt),
        ),
      );
    if (doc)
      previous = {
        accountId: s.accountId,
        externalId: s.externalId,
        modifiedAt: doc.modifiedAt?.toISOString() ?? null,
        title: s.title,
        commentsSince: s.sync?.commentsSince,
        notionCommentTargets:
          s.sync?.pollAt && Date.parse(s.sync.pollAt) > Date.now()
            ? s.sync.notionCommentTargets
            : undefined,
        passages: doc.passages ?? [],
        notion: s.sync?.notion,
      };
  }
  return {
    job,
    previous,
    provider: s.provider,
    url: s.url,
    connection: accountFor(s, key),
    cursor: s.cursor,
    descendants: s.sync?.descendants === true,
  };
}
export async function resumeContext(database: Database, job: Job, key: string) {
  const lease = await locked(database, job, async (tx, _scope, s) =>
    s.status === "syncing" ? contextLease(tx, job, s, key) : null,
  );
  if (lease) return lease;
  const committed = { ...job, generation: job.generation + 1 };
  return locked(database, committed, async (_tx, _scope, s) =>
    s.status === "current" ? { committed } : null,
  );
}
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
    return contextLease(tx, { ...job, generation }, s, key);
  });
}
export async function finishContext(
  database: Database,
  lease: Lease,
  result: ContextRead,
) {
  await locked(database, lease.job, async (tx, scope, s) => {
    if (s.status !== "syncing") return;
    const snapshot = "passages" in result ? result : null;
    const mismatch =
      "accountId" in result &&
      (result.accountId !== s.accountId || result.externalId !== s.externalId);
    if (
      result.status === "unchanged" &&
      !mismatch &&
      s.provider === "google-docs" &&
      lease.previous &&
      lease.cursor &&
      result.cursor &&
      result.modifiedAt === lease.previous.modifiedAt
    ) {
      const now = new Date();
      await tx
        .update(sources)
        .set({
          generation: s.generation + 1,
          status: "current",
          succeededAt: now,
          failures: 0,
          error: null,
          nextAt: nextContextSync(now, s.sync?.reconciledAt),
          cursor: result.cursor,
          sync: {
            ...s.sync,
            requests: (s.sync?.requests ?? 0) + (result.requests ?? 0),
            lastRead: "unchanged",
            commentsSince: result.commentsSince,
            checkpoint: undefined,
            issues: undefined,
            retryUntil: undefined,
          },
        })
        .where(eq(sources.id, s.id));
      return;
    }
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
    if (
      snapshot?.status === "ok" &&
      !mismatch &&
      !stale &&
      (!snapshot.incremental ||
        ((s.provider === "notion" || s.sync?.comments) && lease.previous))
    ) {
      const rows = await readSources(tx, scope);
      const saved = await storeDocuments(tx, scope, s.ownerId, rows, {
        provider: lease.provider,
        connection: lease.connection,
        reads: [snapshot],
        existing: s,
        pollAt: lease.previous?.notionCommentTargets
          ? s.sync?.pollAt
          : undefined,
      });
      await reconcileFacts(tx, scope, saved, await localContext(tx, scope));
      return;
    }
    const denied =
      mismatch || ["denied", "missing", "invalid"].includes(result.status);
    const partial = !stale && result.status === "partial";
    const withhold = partial && result.withhold;
    const cursor = denied || withhold ? null : s.cursor;
    const quota = "quota" in result && result.quota;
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
        : quota
          ? "The provider reached a quota or rate limit. The next sync will retry automatically."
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
          requests: (s.sync?.requests ?? 0) + (result.requests ?? 0),
          analysis:
            (denied || withhold) && s.sync?.analysis
              ? { ...s.sync.analysis, results: {} }
              : s.sync?.analysis,
          ai: denied ? undefined : s.sync?.ai,
          discussions: denied ? undefined : s.sync?.discussions,
          checkpoint: denied || withhold ? undefined : s.sync?.checkpoint,
          issues: partial ? result.issues : undefined,
          retryUntil: requested || quota ? nextAt?.getTime() : undefined,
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
    if (denied || withhold) await recheckContextArticles(tx, scope);
  });
}
