import { eq } from "drizzle-orm";
import type { Database } from "./index";
import { locked, type ContextJob } from "./business-context";
import { openSecret, sealSecret } from "./vault";
import { contextSources, type SourceRow } from "./context-schema";
import { contextDigest } from "./context-store";

type Pages = {
  at: number;
  completed: Record<string, unknown>;
};
function identity(s: SourceRow) {
  return Buffer.from(
    JSON.stringify([
      "context-pages",
      s.workspaceId,
      s.projectId,
      s.id,
      s.ownerId,
      s.externalId,
      s.accountId,
      s.sync?.descendants,
      s.sync?.drive,
      ...(s.sync?.comments ? ["comments"] : []),
    ]),
  );
}
function resume(source: SourceRow, key: string) {
  const record = source.sync?.checkpoint;
  if (record) {
    const saved: Pages = JSON.parse(openSecret(identity(source), record, key));
    if (saved.at + 15 * 60_000 > Date.now()) return saved;
  }
  return { at: Date.now(), completed: {} } as Pages;
}

export function contextPages(database: Database, job: ContextJob, key: string) {
  async function read(
    endpoint: string,
    body: Record<string, unknown> | undefined,
    version: string | null,
  ) {
    const id = version && contextDigest([endpoint, body, version]);
    const current = await locked(database, job, async (tx, _scope, s) => {
      if (s.status !== "syncing") return null;
      if (id && s.sync?.checkpoint) {
        const page = resume(s, key).completed[id];
        if (page !== undefined) return { page };
      }
      await tx
        .update(contextSources)
        .set({
          sync: { ...s.sync, requests: (s.sync?.requests ?? 0) + 1 },
        })
        .where(eq(contextSources.id, s.id));
      return { page: undefined };
    });
    if (!current) throw new Error("Context import superseded");
    return { id, page: current.page };
  }
  async function save(id: string, page: unknown) {
    const accepted = await locked(database, job, async (tx, _scope, s) => {
      if (s.status !== "syncing") return false;
      const pages = resume(s, key);
      pages.completed[id] = page;
      const data = JSON.stringify(pages);
      if (Buffer.byteLength(data) > 8 * 1024 * 1024) return true;
      const checkpoint = sealSecret(identity(s), data, key);
      await tx
        .update(contextSources)
        .set({
          sync: { ...s.sync, checkpoint },
        })
        .where(eq(contextSources.id, s.id));
      return true;
    });
    if (!accepted) throw new Error("Context import superseded");
  }
  return { read, save };
}
