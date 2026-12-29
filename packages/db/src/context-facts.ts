import { randomUUID } from "node:crypto";
import type {
  BusinessContext,
  ContextEvidence,
  ContextFact,
  ContextPassage,
  ContextReference,
  ContextVersion,
  CurrentUser,
  LocalContext,
} from "@repo/contracts";
import { desc, inArray } from "drizzle-orm";
import {
  contextDocuments as documents,
  contextFacts as facts,
  type ContextUse,
  type DocumentRow,
  type FactRow,
  type Proof,
  type SourceRow,
} from "./context-schema";
import { connected, contextDigest } from "./context-store";
import { matches, type ProviderScope } from "./provider-targets";
import { type Tx, WorkspaceError } from "./tenant";

function statement(p: ContextPassage) {
  return contextDigest([
    (p.claim ?? p.text).trim().normalize("NFC").replace(/\s+/gu, " "),
    p.kind ?? "fact",
    p.product,
    p.audience,
    p.market,
    p.language,
    p.effectiveFrom,
    p.effectiveUntil,
    ...(p.stage ? [p.stage] : []),
  ]);
}
type Group = {
  proofs: Proof[];
  provided: boolean;
  feedback: boolean;
  uses: ContextUse[];
};
function groupDocuments(
  rows: DocumentRow[],
  bySource: Map<string, SourceRow>,
  references: ContextReference[],
) {
  const groups = new Map<string, Group>();
  for (const doc of rows) {
    const source = bySource.get(doc.sourceId);
    if (!source || doc.retiredAt) continue;
    doc.passages.forEach((p, index) => {
      const key =
        p.kind === "feedback"
          ? contextDigest([source.id, p.location])
          : statement(p);
      const group = groups.get(key) ?? {
        proofs: [],
        provided: false,
        feedback: p.kind === "feedback",
        uses: [],
      };
      const proof = { documentId: doc.id, index };
      group.proofs.push(proof);
      group.provided ||= source.provider === "owner";
      if (!connected(source) && p.kind === "fact") {
        for (const ref of references) {
          if (doc.url !== ref.sourceUrl || p.text !== ref.quote) continue;
          const { articleId, revision, section } = ref;
          group.uses.push({ ...proof, articleId, revision, section });
        }
      }
      groups.set(key, group);
    });
  }
  return groups;
}
export type Decision = {
  id: string;
  decision: "approve" | "reject";
  actor: CurrentUser;
};
function changed(): never {
  throw new WorkspaceError(409, "CONTEXT_CHANGED");
}
const proofKey = (p: Proof) => p.documentId + "-" + p.index;
const visible = (s: SourceRow) =>
  !connected(s) ||
  (!!s.sealed &&
    !s.sync?.withhold &&
    s.status !== "reconnect" &&
    (s.failures === 0 || s.status === "partial"));

function passageKey(docs: Map<string, DocumentRow>, proof: Proof) {
  const doc = docs.get(proof.documentId);
  const entry = doc?.passages[proof.index];
  if (!doc || !entry) return proofKey(proof);
  return contextDigest([doc.sourceId, entry.location, entry.text]);
}

function nextVersion(
  scope: ProviderScope,
  key: string,
  group: Group | undefined,
  old: FactRow | undefined,
  now: Date,
  decision: Decision | undefined,
  docs: Map<string, DocumentRow>,
): FactRow | null {
  if (!group && (!old || old.status === "withdrawn")) return null;
  const proofs = group?.proofs ?? old?.proofs ?? [];
  const uses = group?.uses ?? old?.uses ?? [];
  const same =
    old &&
    contextDigest([
      old.proofs.map(proofKey),
      old.uses.map((u) => [proofKey(u), u.articleId, u.revision, u.section]),
    ]) ===
      contextDigest([
        proofs.map(proofKey),
        uses.map((u) => [proofKey(u), u.articleId, u.revision, u.section]),
      ]);
  if (
    decision &&
    (!same ||
      !group ||
      group.provided ||
      group.feedback ||
      old?.status === "withdrawn")
  )
    changed();
  if (!decision && same && !!group === (old.status !== "withdrawn"))
    return null;
  const previous = new Set(old?.proofs.map((proof) => passageKey(docs, proof)));
  const retained =
    old &&
    (old.status === "approved" || old.status === "rejected") &&
    group &&
    !group.provided &&
    proofs.some((p) => previous.has(passageKey(docs, p)))
      ? old
      : null;
  const status = decision
    ? decision.decision === "approve"
      ? "approved"
      : "rejected"
    : !group
      ? "withdrawn"
      : group.feedback
        ? "feedback"
        : group.provided
          ? "provided"
          : (retained?.status ?? "suggested");
  return {
    ...scope,
    id: randomUUID(),
    key,
    previous: old?.id ?? null,
    status,
    proofs,
    uses,
    createdAt: now,
    retiredAt: null,
    reviewerId: decision?.actor.id ?? retained?.reviewerId ?? null,
    reviewer: decision?.actor.name ?? retained?.reviewer ?? null,
    decidedAt: decision ? now : (retained?.decidedAt ?? null),
  };
}

export async function reconcileFacts(
  tx: Tx,
  scope: ProviderScope,
  sources: SourceRow[],
  local: LocalContext,
  decision?: Decision,
) {
  const bySource = new Map(sources.map((s) => [s.id, s]));
  const docs = await tx
    .select()
    .from(documents)
    .where(matches(scope, documents))
    .orderBy(documents.id);
  const history = await tx
    .select()
    .from(facts)
    .where(matches(scope, facts))
    .orderBy(desc(facts.createdAt));
  const current = new Map(
    history.filter((f) => !f.retiredAt).map((f) => [f.key, f]),
  );
  const groups = groupDocuments(docs, bySource, local.references);
  const now = new Date();
  const retire: string[] = [],
    insert: FactRow[] = [];
  const byDoc = new Map(docs.map((d) => [d.id, d]));
  if (decision) {
    const row = history.find((f) => !f.retiredAt && f.id === decision.id);
    const readable = row?.proofs.some((proof) => {
      const doc = byDoc.get(proof.documentId);
      const source = doc && bySource.get(doc.sourceId);
      return source && !doc.retiredAt && visible(source);
    });
    if (!readable) changed();
  }
  for (const key of new Set([...current.keys(), ...groups.keys()])) {
    const old = current.get(key);
    const next = nextVersion(
      scope,
      key,
      groups.get(key),
      old,
      now,
      decision && old?.id === decision.id ? decision : undefined,
      byDoc,
    );
    if (!next) continue;
    if (old) {
      retire.push(old.id);
      old.retiredAt = now;
    }
    insert.push(next);
  }
  if (retire.length)
    await tx
      .update(facts)
      .set({ retiredAt: now })
      .where(inArray(facts.id, retire));
  if (insert.length) await tx.insert(facts).values(insert);
  return present([...insert, ...history], byDoc, bySource, local.references);
}

function present(
  rows: FactRow[],
  byDoc: Map<string, DocumentRow>,
  bySource: Map<string, SourceRow>,
  references: ContextReference[],
) {
  const activity: BusinessContext["activity"] = [];
  const counts = new Map<string, number>();
  for (const doc of byDoc.values()) {
    const source = bySource.get(doc.sourceId);
    if (!source || !visible(source)) continue;
    if (!doc.retiredAt) counts.set(doc.sourceId, doc.passages.length);
    activity.push({
      at: doc.importedAt.toISOString(),
      title: "Imported " + doc.title,
      detail:
        doc.passages.length +
        (doc.passages.length === 1 ? " passage" : " passages") +
        " · No model call",
      sourceId: doc.sourceId,
      factId: null,
    });
  }
  const sources: BusinessContext["sources"] = [];
  for (const s of bySource.values()) {
    if (!connected(s) && !counts.has(s.id)) continue;
    const { id, provider, account, status, error } = s;
    const title = visible(s) ? s.title : "Access unavailable";
    sources.push({
      id,
      provider,
      title,
      account,
      status,
      error,
      drive: s.sync?.drive,
      descendants: s.sync?.descendants,
      issues: s.sync?.issues,
      retryUntil: s.sync?.retryUntil,
      url: visible(s) || status === "reconnect" ? s.url : null,
      count: counts.get(s.id) ?? 0,
      attemptedAt: s.attemptedAt?.toISOString() ?? null,
      succeededAt: s.succeededAt?.toISOString() ?? null,
      nextAt: s.nextAt?.toISOString() ?? null,
    });
    if (connected(s) && s.attemptedAt)
      activity.push({
        at: s.attemptedAt.toISOString(),
        title,
        detail: error ?? "Connection status · " + status,
        sourceId: id,
        factId: null,
      });
  }
  const output: ContextFact[] = [];
  const versions = new Map<string, ContextVersion[]>();
  for (const row of rows) {
    const evidence: ContextEvidence[] = [];
    let passage: ContextPassage | undefined;
    for (const proof of row.proofs) {
      const doc = byDoc.get(proof.documentId);
      const source = doc && bySource.get(doc.sourceId);
      const entry = doc?.passages[proof.index];
      if (!source || !doc || !visible(source) || !entry) continue;
      passage ??= entry;
      evidence.push({
        id: proofKey(proof),
        sourceId: doc.sourceId,
        provider: source.provider,
        title: doc.title,
        url: entry.url ?? doc.url,
        headingPath: entry.headingPath,
        links: entry.links,
        structure: entry.structure,
        stage: entry.stage,
        threadRoot: entry.threadRoot,
        author: doc.author,
        modifiedAt: doc.modifiedAt?.toISOString() ?? null,
        importedAt: doc.importedAt.toISOString(),
        location: entry.location,
        text: entry.text,
      });
    }
    if (!passage) continue;
    const version = {
      id: row.id,
      text: passage.claim ?? passage.text,
      status: row.status,
      at: row.createdAt.toISOString(),
      reviewer: row.reviewer,
      evidence,
    };
    const older = versions.get(row.key) ?? [];
    versions.set(row.key, older);
    if (
      row.decidedAt?.getTime() === row.createdAt.getTime() ||
      row.status === "withdrawn"
    ) {
      activity.push({
        at: version.at,
        title:
          row.status === "approved"
            ? "Approved"
            : row.status === "rejected"
              ? "Rejected"
              : "Evidence withdrawn",
        detail: version.text,
        factId: row.id,
        sourceId: null,
      });
    }
    if (row.retiredAt) {
      older.push(version);
      continue;
    }
    const articles = references.filter((r) =>
      row.uses.some(
        (u) =>
          r.articleId === u.articleId &&
          r.revision === u.revision &&
          r.section === u.section &&
          evidence.some((e) => e.id === proofKey(u) && r.quote === e.text),
      ),
    );
    for (const a of articles)
      activity.push({
        at: version.at,
        title: "Linked to " + a.title,
        detail: a.section + " · Revision " + a.revision,
        sourceId: null,
        factId: row.id,
      });
    output.push({
      ...version,
      history: older,
      kind: passage.kind ?? "fact",
      product: passage.product ?? null,
      market: passage.market ?? null,
      language: passage.language ?? null,
      articles,
    });
  }
  return {
    facts: output,
    sources: sources.sort((a, b) => a.title.localeCompare(b.title)),
    activity: activity.sort((a, b) => b.at.localeCompare(a.at)),
  };
}
