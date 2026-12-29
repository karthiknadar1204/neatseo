import { createHash, randomUUID } from "node:crypto";
import { contextProvider } from "@repo/contracts";
import type {
  ContextConnection,
  ContextInput,
  ContextProvider,
  ContextRead,
  LocalContext,
  CurrentUser,
} from "@repo/contracts";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  contextDocuments as documents,
  contextSources as sources,
  type SourceRow,
  type DocumentRow,
} from "./context-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { openSecret, sealSecret } from "./vault";
import { WorkspaceError, type Tx } from "./tenant";

export type Snapshot = Extract<ContextRead, { status: "ok" | "partial" }>;
type Selection = (ContextInput | (Snapshot & { provider: ContextProvider })) & {
  accountId: string;
  account: string | null;
};
export const contextDigest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const hour = 60 * 60 * 1000;
export function reconciliationDue(at: string | undefined) {
  return at ? Date.parse(at) + 24 * hour : 0;
}
export function nextContextSync(now: Date, at: string | undefined) {
  return new Date(
    Math.min(now.getTime() + hour, reconciliationDue(at) || now.getTime()),
  );
}
export function connected(
  source: SourceRow,
): source is SourceRow & { provider: ContextProvider } {
  return contextProvider.options.some((p) => p === source.provider);
}
function identity(s: SourceRow) {
  return Buffer.from(
    JSON.stringify([
      "business-context",
      s.workspaceId,
      s.projectId,
      s.ownerId,
      s.id,
      s.provider,
      s.accountId,
      s.externalId,
    ]),
  );
}
export function accountFor(
  s: SourceRow,
  key: string | undefined,
): ContextConnection {
  if (!s.sealed) throw new WorkspaceError(409, "CONTEXT_UNAVAILABLE");
  return JSON.parse(openSecret(identity(s), s.sealed, key));
}
export function readSources(tx: Tx, scope: ProviderScope) {
  return tx
    .select()
    .from(sources)
    .where(
      and(
        matches(scope, sources),
        inArray(sources.provider, [
          "website",
          "example",
          "owner",
          ...contextProvider.options,
        ]),
      ),
    );
}

export async function storeDocuments(
  tx: Tx,
  scope: ProviderScope,
  actorId: CurrentUser["id"],
  prior: SourceRow[],
  batch:
    | { local: LocalContext; refresh: boolean }
    | {
        provider: ContextProvider;
        connection: ContextConnection;
        reads: Snapshot[];
        key?: string;
        existing?: SourceRow;
        pollAt?: string;
      },
) {
  const now = new Date();
  const incoming: Selection[] =
    "local" in batch
      ? batch.local.documents.map((d) => ({
          ...d,
          accountId: "",
          account: null,
        }))
      : batch.reads.map((d) => ({ ...d, provider: batch.provider }));
  const old = await tx
    .select({
      id: documents.id,
      hash: documents.hash,
      sourceId: documents.sourceId,
      modifiedAt: documents.modifiedAt,
    })
    .from(documents)
    .where(and(matches(scope, documents), isNull(documents.retiredAt)));
  const current = new Map(old.map((d) => [d.sourceId, d]));
  const location = (
    s: Pick<SourceRow, "provider" | "accountId" | "externalId">,
  ) => JSON.stringify([s.provider, s.accountId, s.externalId]);
  const byLocation = new Map(prior.map((s) => [location(s), s]));
  const seen = new Set<string>();
  const updates: SourceRow[] = [],
    versions: DocumentRow[] = [],
    retire: string[] = [],
    remove: string[] = [];
  for (const item of incoming) {
    const name = location(item);
    if (seen.has(name)) continue;
    seen.add(name);
    const source = byLocation.get(name);
    const id = source?.id ?? randomUUID();
    const existing = current.get(id);
    const {
      provider,
      accountId,
      account,
      externalId,
      title,
      url,
      author,
      passages,
    } = item;
    const modifiedAt = item.modifiedAt ? new Date(item.modifiedAt) : null;
    const hash = contextDigest([title, url, author, passages]);
    const partial =
      "local" in batch && provider !== "owner" && !batch.local.complete;
    if (
      existing &&
      "local" in batch &&
      !batch.refresh &&
      existing.hash === hash &&
      source?.status === (partial ? "partial" : "current")
    )
      continue;
    if (
      existing?.modifiedAt &&
      modifiedAt &&
      modifiedAt < existing.modifiedAt &&
      "reads" in batch
    )
      throw new WorkspaceError(409, "CONTEXT_CHANGED");
    const record: SourceRow = {
      ...scope,
      id,
      ownerId: actorId,
      provider,
      accountId,
      externalId,
      account,
      title,
      url,
      sealed: null,
      generation: (source?.generation ?? 0) + 1,
      status: partial ? "partial" : "current",
      attemptedAt:
        "reads" in batch ? (batch.existing?.attemptedAt ?? now) : now,
      succeededAt: partial ? (source?.succeededAt ?? null) : now,
      nextAt: null,
      failures: 0,
      error: partial
        ? "The site scan is incomplete. Previous evidence is retained."
        : null,
      cursor: "cursor" in item ? item.cursor : null,
      sync:
        "reads" in batch && "cursor" in item
          ? {
              drive: batch.connection.drive,
              comments: batch.connection.comments,
              commentsSince: item.commentsSince,
              discussions: batch.existing?.sync?.discussions,
              notion: item.notion,
              reconciledAt: item.incremental
                ? batch.existing?.sync?.reconciledAt
                : now.toISOString(),
              lastRead: item.incremental ? "incremental" : "full",
              descendants: item.descendants,
              eventIds: item.eventIds,
              receipts: source?.sync?.receipts,
              operations: batch.existing?.sync?.operations,
              requests: (source?.sync?.requests ?? 0) + (item.requests ?? 0),
              ai: batch.existing?.sync?.ai,
              analysis:
                batch.existing?.sync?.analysis ??
                (source?.sync?.analysis
                  ? { ...source.sync.analysis, results: {} }
                  : undefined),
              analysisRetry: batch.existing?.sync?.analysisRetry,
            }
          : null,
    };
    if ("reads" in batch) {
      record.sealed =
        batch.existing?.sealed ??
        sealSecret(
          identity(record),
          JSON.stringify(batch.connection),
          batch.key,
        );
      record.nextAt = nextContextSync(now, record.sync?.reconciledAt);
      if (batch.pollAt && "incremental" in item && item.incremental)
        record.nextAt = new Date(
          Math.min(record.nextAt.getTime(), Date.parse(batch.pollAt)),
        );
    }
    updates.push(record);
    const equivalent =
      existing && "reads" in batch && existing.hash !== hash
        ? await tx
            .select({ id: documents.id })
            .from(documents)
            .where(
              and(
                eq(documents.id, existing.id),
                eq(documents.title, title),
                sql`${documents.url} is not distinct from ${url}`,
                sql`${documents.author} is not distinct from ${author}`,
                eq(documents.passages, passages),
              ),
            )
        : [];
    if (existing && (existing.hash === hash || equivalent.length)) {
      if (
        "reads" in batch &&
        (equivalent.length > 0 ||
          (modifiedAt &&
            (!existing.modifiedAt || existing.modifiedAt < modifiedAt)) ||
          (provider === "google-docs" && !modifiedAt && existing.modifiedAt))
      )
        await tx
          .update(documents)
          .set({
            hash,
            modifiedAt:
              modifiedAt ??
              (provider === "google-docs" ? null : existing.modifiedAt),
          })
          .where(eq(documents.id, existing.id));
      continue;
    }
    if (partial && existing) continue;
    if (existing) retire.push(existing.id);
    versions.push({
      ...scope,
      id: randomUUID(),
      sourceId: id,
      hash,
      title,
      url,
      author,
      passages,
      modifiedAt,
      importedAt: now,
      retiredAt: null,
    });
  }
  if ("local" in batch) {
    const { verified, websiteScope, complete } = batch.local;
    for (const source of prior) {
      if (
        connected(source) ||
        source.sync?.statement ||
        seen.has(location(source))
      )
        continue;
      const doc = current.get(source.id);
      if (
        source.provider !== "owner" &&
        (!verified ||
          (websiteScope && !source.externalId.startsWith(websiteScope + ":")))
      ) {
        remove.push(source.id);
        continue;
      }
      if (!doc) continue;
      if (complete || source.provider === "owner") {
        retire.push(doc.id);
      } else if (source.status !== "partial" || batch.refresh) {
        updates.push({
          ...source,
          status: "partial",
          attemptedAt: now,
          error:
            "Not present in the incomplete scan. Retaining the last complete version.",
        });
      }
    }
  }
  if (remove.length)
    await tx.delete(sources).where(inArray(sources.id, remove));
  if (updates.length)
    await tx
      .insert(sources)
      .values(updates)
      .onConflictDoUpdate({
        target: sources.id,
        set: {
          title: sql`excluded.title`,
          url: sql`excluded.url`,
          account: sql`excluded.account`,
          sealed: sql`excluded.sealed`,
          generation: sql`excluded.generation`,
          status: sql`excluded.status`,
          attemptedAt: sql`excluded.attempted_at`,
          succeededAt: sql`excluded.succeeded_at`,
          nextAt: sql`excluded.next_at`,
          failures: sql`excluded.failures`,
          error: sql`excluded.error`,
          cursor: sql`excluded.cursor`,
          sync: sql`excluded.sync`,
        },
      });
  if (retire.length)
    await tx
      .update(documents)
      .set({ retiredAt: now })
      .where(inArray(documents.id, retire));
  if (versions.length) await tx.insert(documents).values(versions);
  return [
    ...prior.filter(
      (s) => !remove.includes(s.id) && !updates.some((u) => u.id === s.id),
    ),
    ...updates,
  ];
}
export async function discardSource(tx: Tx, source: SourceRow) {
  await tx.delete(sources).where(eq(sources.id, source.id));
}
