import { randomUUID } from "node:crypto";
import type {
  BusinessContext,
  ContextEvidence,
  ContextDecision,
  ContextDetail,
  ModelRoute,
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
  factFields,
  type ContextUse,
  type DocumentRow,
  type FactRow,
  type Proof,
  type SourceRow,
} from "./context-schema";
import { connected, contextDigest } from "./context-store";
import {
  contextClaims,
  discussionProposals,
  discussionRevision,
  discussionRules,
} from "./context-analysis-claims";
import {
  claimKey,
  claimDetail,
  discussionKey,
  propertyVariants,
  singleClaimKey,
  comparisons,
  validStatus,
  rejectChange as changed,
} from "./context-relations";
import { readableSource as visible, proofSet } from "./context-public";
import {
  contextArticleReferences,
  recheckContextArticles,
} from "./context-dependencies";
import { decideFact } from "./context-review";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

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
  detail?: ContextDetail;
  proofs: Proof[];
  provided: boolean;
  feedback: boolean;
  uses: ContextUse[];
};
function groupDocuments(
  rows: Map<string, DocumentRow>,
  bySource: Map<string, SourceRow>,
  references: ContextReference[],
  current: Map<string, FactRow>,
) {
  const groups = new Map<string, Group>();
  const equivalents = new Map<string, Set<string>>();
  for (const doc of rows.values()) {
    const source = bySource.get(doc.sourceId);
    if (!source || doc.retiredAt) continue;
    const proposals = discussionProposals(source, doc.passages);
    doc.passages.forEach((p, index) => {
      const discussion = p.kind === "feedback";
      const extracted = discussion
        ? [undefined, ...(proposals.get(index) ?? [])]
        : contextClaims(source, p);
      for (const claim of extracted ?? [undefined]) {
        const key = claim
          ? discussion
            ? discussionKey(claim)
            : claimKey(claim)
          : source.sync?.statement
            ? source.externalId
            : p.kind === "feedback"
              ? contextDigest([source.id, p.location])
              : statement(p);
        if (!discussion && claim?.units && extracted?.length === 1) {
          const signature = singleClaimKey(claim, p.text);
          const keys = equivalents.get(signature) ?? new Set<string>();
          keys.add(key);
          const identity = passageKey(rows, { documentId: doc.id, index });
          for (const prior of propertyVariants(claim)) {
            const row = current.get(prior);
            if (
              row &&
              (row.status !== "withdrawn" ||
                row.detail?.decision === "withdraw") &&
              row.proofs.some((q) => passageKey(rows, q) === identity)
            )
              keys.add(prior);
          }
          equivalents.set(signature, keys);
        }
        const group: Group = groups.get(key) ?? {
          detail: claim
            ? { ...claimDetail(claim), ...(discussion && { discussion: true }) }
            : source.sync?.statement
              ? {
                  reason: source.sync.statement.reason,
                  relatedId: source.sync.statement.comparedId,
                  relationship: source.sync.statement.comparedId
                    ? "updated"
                    : "new",
                }
              : undefined,
          proofs: [],
          provided: false,
          feedback: discussion && !claim,
          uses: [],
        };
        const proof = { documentId: doc.id, index };
        if (
          !group.proofs.some(
            (p) => p.documentId === doc.id && p.index === index,
          )
        )
          group.proofs.push(proof);
        group.provided ||=
          source.provider === "owner" && !source.sync?.statement;
        if (!connected(source) && p.kind === "fact") {
          for (const ref of references) {
            if (doc.url !== ref.sourceUrl || p.text !== ref.quote) continue;
            const { articleId, revision, section } = ref;
            group.uses.push({ ...proof, articleId, revision, section });
          }
        }
        groups.set(key, group);
      }
    });
  }
  for (const keys of equivalents.values()) {
    if (keys.size < 2) continue;
    const candidates = [...keys].sort();
    const decisions = candidates.filter((k) => current.get(k)?.decidedAt);
    if (decisions.length > 1) continue;
    const key =
      decisions[0] ??
      candidates.find(
        (k) => current.get(k) && current.get(k)?.status !== "withdrawn",
      ) ??
      candidates[0]!;
    const inputs = candidates.flatMap((k) => groups.get(k) ?? []);
    const first = inputs[0];
    if (!first) continue;
    for (const candidate of candidates) groups.delete(candidate);
    groups.set(key, {
      ...first,
      proofs: inputs
        .flatMap((group) => group.proofs)
        .sort((a, b) => proofKey(a).localeCompare(proofKey(b))),
    });
  }
  return groups;
}
export type Decision = {
  id: string;
  decision: ContextDecision;
  detail?: ContextDetail;
  route?: ModelRoute;
  actor: CurrentUser;
};
const proofKey = (p: Proof) => p.documentId + "-" + p.index;

function passageKey(docs: Map<string, DocumentRow>, proof: Proof) {
  const doc = docs.get(proof.documentId);
  const entry = doc?.passages[proof.index];
  if (!doc || !entry) return proofKey(proof);
  return contextDigest([
    doc.sourceId,
    entry.location,
    entry.text,
    entry.stage,
    entry.surrounding,
    entry.headingPath,
    ...(entry.discussionId
      ? [
          discussionRevision(
            doc.sourceId,
            entry.discussionId,
            doc.passages.filter((p) => p.discussionId === entry.discussionId),
          ),
        ]
      : []),
  ]);
}

function nextVersion(
  scope: ProviderScope,
  key: string,
  group: Group | undefined,
  old: FactRow | undefined,
  now: Date,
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
    same &&
    !!group ===
      (old.status !== "withdrawn" || old.detail?.decision === "withdraw")
  )
    return null;
  const previous =
    old?.decidedAt && group && !group.provided
      ? new Set(old.proofs.map((proof) => passageKey(docs, proof)))
      : null;
  const retained =
    previous && proofs.some((p) => previous.has(passageKey(docs, p)))
      ? old
      : null;
  const status = !group
    ? "withdrawn"
    : group.feedback
      ? "feedback"
      : group.provided
        ? "provided"
        : (retained?.status ??
          (group.detail?.uncertain ? "requested" : "suggested"));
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
    detail: retained?.detail
      ? {
          ...retained.detail,
          proposal:
            retained.detail.decision === "correct"
              ? retained.detail.proposal
              : group?.detail?.proposal,
        }
      : (group?.detail ??
        (old?.detail?.discussion
          ? { discussion: true, proposal: old.detail.proposal }
          : null)),
    reviewerId: retained?.reviewerId ?? null,
    reviewer: retained?.reviewer ?? null,
    decidedAt: retained?.decidedAt ?? null,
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
    .select(factFields)
    .from(facts)
    .where(matches(scope, facts))
    .orderBy(desc(facts.createdAt));
  const current = new Map(
    history.filter((f) => !f.retiredAt).map((f) => [f.key, f]),
  );
  const byDoc = new Map(docs.map((d) => [d.id, d]));
  const groups = groupDocuments(byDoc, bySource, local.references, current);
  const now = new Date();
  const retire: string[] = [],
    insert: FactRow[] = [];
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
    const next = nextVersion(scope, key, groups.get(key), old, now, byDoc);
    if (!next) continue;
    if (old) {
      retire.push(old.id);
      old.retiredAt = now;
    }
    insert.push(next);
  }
  const rows = [...insert, ...history];
  const { available, claims } = proofSet(rows, byDoc, bySource);
  let related = comparisons(
    rows.filter((r) => available.has(r.key)),
    claims,
    now,
  );
  if (decision) {
    const row = rows.find((r) => !r.retiredAt && r.id === decision.id);
    if (!row || !available.has(row.key)) changed();
    const next = decideFact(row, rows, related.get(row.key), decision, now);
    for (const item of next) {
      const before = rows.find((r) => r.id === item.previous);
      if (!before || before.retiredAt) changed();
      before.retiredAt = now;
      retire.push(before.id);
      insert.push(item);
      rows.unshift(item);
    }
    related = comparisons(
      rows.filter((r) => available.has(r.key)),
      claims,
      now,
    );
  }
  if (retire.length)
    await tx
      .update(facts)
      .set({ retiredAt: now, embedding: null, embeddingKey: null })
      .where(inArray(facts.id, retire));
  if (insert.length) await tx.insert(facts).values(insert);
  if (insert.length) await recheckContextArticles(tx, scope);
  return present(
    rows,
    byDoc,
    bySource,
    local.references,
    related,
    await contextArticleReferences(tx, scope),
    now,
  );
}

function present(
  rows: FactRow[],
  byDoc: Map<string, DocumentRow>,
  bySource: Map<string, SourceRow>,
  references: ContextReference[],
  relations: ReturnType<typeof comparisons>,
  affected: Map<string, ContextReference[]>,
  now: Date,
) {
  const activity: (Omit<BusinessContext["activity"][number], "id"> & {
    identity?: string;
  })[] = [];
  const counts = new Map<string, number>();
  for (const doc of byDoc.values()) {
    const source = bySource.get(doc.sourceId);
    if (!source || !visible(source)) continue;
    if (!doc.retiredAt) counts.set(doc.sourceId, doc.passages.length);
    activity.push({
      documentId: doc.id,
      status: "imported",
      at: doc.importedAt.toISOString(),
      title: "Imported " + doc.title,
      detail:
        doc.passages.length +
        (doc.passages.length === 1 ? " passage" : " passages"),
      sourceId: doc.sourceId,
      factId: null,
    });
  }
  const sources: BusinessContext["sources"] = [];
  for (const s of bySource.values()) {
    if (!connected(s) && !counts.has(s.id)) continue;
    const { id, provider, account, status, error } = s;
    const title = visible(s)
      ? s.title
      : status === "retry" && !s.sync?.withhold
        ? "Waiting to retry sync"
        : "Access unavailable";
    const analysis = s.sync?.analysis;
    sources.push({
      id,
      provider,
      ai: s.sync?.ai,
      requests: s.sync?.requests,
      analysis:
        analysis && visible(s)
          ? {
              status: analysis.status,
              rules: analysis.rules,
              model: analysis.model,
              pending: analysis.pending,
              receipts: analysis.receipts,
            }
          : undefined,
      title,
      account,
      status,
      error,
      drive: s.sync?.drive,
      comments: s.sync?.comments,
      discussions: s.sync?.discussions,
      reconciledAt: s.sync?.reconciledAt,
      lastRead: s.sync?.lastRead,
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
        status,
        title,
        detail: error ?? "Connection status · " + status,
        sourceId: id,
        factId: null,
      });
    if (analysis && visible(s))
      for (const receipt of analysis.receipts) {
        const discussion = receipt.rules === discussionRules;
        const unit = discussion ? "discussion" : "passage";
        activity.push({
          identity: receipt.id,
          at: receipt.at,
          status: receipt.status,
          title:
            (discussion ? "Discussion analysis · " : "Claim extraction · ") +
            title,
          detail: [
            receipt.model,
            receipt.count + " " + unit + (receipt.count === 1 ? "" : "s"),
            receipt.status === "partial" ? "Review requested" : receipt.status,
          ].join(" · "),
          sourceId: id,
          factId: null,
        });
      }
  }
  const output: ContextFact[] = [];
  const versions = new Map<string, ContextVersion[]>();
  const replaced = new Set<string>();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const activeProofs = new Set(
    rows.flatMap((row) =>
      row.retiredAt || row.status === "withdrawn"
        ? []
        : row.proofs.map(proofKey),
    ),
  );
  const analyzed = new Set<string>();
  for (const doc of byDoc.values()) {
    const source = bySource.get(doc.sourceId);
    if (!source || doc.retiredAt || !visible(source)) continue;
    for (const passage of doc.passages) {
      if (contextClaims(source, passage) !== undefined)
        analyzed.add(contextDigest([source.id, passage.text]));
    }
  }
  for (const row of rows) {
    if (
      row.retiredAt ||
      row.status !== "withdrawn" ||
      row.detail?.decision ||
      row.uses.length
    )
      continue;
    const original = row.previous && byId.get(row.previous);
    if (!original || original.decidedAt) continue;
    if (
      row.proofs.every((p) => {
        const doc = byDoc.get(p.documentId);
        const source = doc && bySource.get(doc.sourceId);
        const passage = doc?.passages[p.index];
        return (
          activeProofs.has(proofKey(p)) ||
          (!original.detail?.proposal &&
            source &&
            passage &&
            analyzed.has(contextDigest([source.id, passage.text])))
        );
      })
    )
      replaced.add(row.key);
  }
  for (const row of rows) {
    if (replaced.has(row.key)) continue;
    const evidence: ContextEvidence[] = [];
    let passage: ContextPassage | undefined;
    for (const proof of row.proofs) {
      const doc = byDoc.get(proof.documentId);
      const source = doc && bySource.get(doc.sourceId);
      const entry = doc?.passages[proof.index];
      if (!source || !doc || !visible(source) || !entry) continue;
      passage ??= entry;
      const extracted = contextClaims(source, entry);
      const interpretation = extracted?.find((c) =>
        propertyVariants(c).includes(row.key),
      );
      evidence.push({
        id: proofKey(proof),
        documentId: doc.id,
        sourceId: doc.sourceId,
        provider: source.provider,
        title: doc.title,
        url: entry.url ?? doc.url,
        headingPath: entry.headingPath,
        surrounding: entry.surrounding,
        language: entry.language,
        links: entry.links,
        structure: entry.structure,
        discussionId: entry.discussionId,
        messageIndex: entry.discussionId ? proof.index : undefined,
        messageId: entry.messageId,
        reply: entry.reply,
        stage: interpretation
          ? (interpretation.stage ?? undefined)
          : entry.stage,
        author: entry.kind === "feedback" ? null : doc.author,
        modifiedAt: doc.modifiedAt?.toISOString() ?? null,
        importedAt: doc.importedAt.toISOString(),
        location: entry.location,
        text: entry.text,
      });
    }
    if (!passage) continue;
    const relation = row.retiredAt ? undefined : relations.get(row.key);
    const detail: ContextDetail = {
      relationship: evidence.length > 1 ? "duplicate" : "new",
      ...row.detail,
      ...relation,
    };
    if (
      detail.proposal &&
      detail.decision !== "correct" &&
      !evidence.some((e) => e.text.includes(detail.proposal!))
    )
      detail.proposal = undefined;
    const version: ContextVersion = {
      id: row.id,
      text: detail.proposal ?? passage.claim ?? passage.text,
      detail,
      status: row.retiredAt
        ? row.status
        : relation?.relationship === "conflicting"
          ? "disputed"
          : relation?.uncertain
            ? "requested"
            : validStatus(row, now),
      at: row.createdAt.toISOString(),
      reviewer: row.reviewer,
      evidence,
    };
    const older = versions.get(row.key) ?? [];
    versions.set(row.key, older);
    activity.push({
      at: version.at,
      title: version.status[0]!.toUpperCase() + version.status.slice(1),
      status: version.status,
      detail: version.text,
      factId: row.id,
      sourceId: evidence[0]?.sourceId ?? null,
      documentId: evidence[0]?.documentId,
    });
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
    for (const a of affected.get(row.key) ?? [])
      if (
        !articles.some(
          (r) =>
            r.articleId === a.articleId &&
            r.revision === a.revision &&
            r.section === a.section,
        )
      )
        articles.push(a);
    for (const a of articles)
      activity.push({
        identity: a.articleId,
        at: version.at,
        title: "Linked to " + a.title,
        detail: a.section + " · Revision " + a.revision,
        sourceId: null,
        factId: row.id,
      });
    output.push({
      ...version,
      history: older,
      kind: row.detail?.discussion ? "fact" : (passage.kind ?? "fact"),
      product: detail.product ?? passage.product ?? null,
      market: detail.market ?? passage.market ?? null,
      language: detail.language ?? passage.language ?? null,
      articles,
    });
  }
  return {
    facts: output,
    sources: sources.sort((a, b) => a.title.localeCompare(b.title)),
    activity: activity
      .map(({ identity, ...e }) => ({
        ...e,
        id: contextDigest([
          e.at,
          e.factId,
          e.sourceId,
          e.documentId,
          identity,
          identity && e.factId ? e.detail : null,
        ]),
      }))
      .sort((a, b) => b.at.localeCompare(a.at)),
  };
}
