import { executionPlan } from "./automation";
import { WorkspaceError } from "./tenant";
import type { ContextClaim, ContextKind, ModelRoute } from "@repo/contracts";
import { and, isNull } from "drizzle-orm";
import { contextClaims, discussionProposals } from "./context-analysis-claims";
import {
  claimKey,
  discussionKey,
  propertyBase,
  propertyVariants,
  comparisons,
  sameRoute,
  validStatus,
} from "./context-relations";
import {
  contextDocuments,
  contextFacts,
  factFields,
  type DocumentRow,
  type FactRow,
  type Proof,
  type SourceRow,
} from "./context-schema";
import { connected, readSources } from "./context-store";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export type PublicContextFact = {
  id: string;
  key: string;
  text: string;
  kind: ContextKind;
  product?: string;
  plan?: string;
  audience?: string;
  market?: string;
  language?: string;
  validUntil?: string;
  proofs: Proof[];
};

export function readableSource(s: SourceRow) {
  return (
    !connected(s) ||
    (!!s.sealed &&
      !s.sync?.withhold &&
      s.status !== "reconnect" &&
      (s.failures === 0 || s.status === "partial"))
  );
}

export function proofSet(
  rows: FactRow[],
  byDoc: Map<string, DocumentRow>,
  bySource: Map<string, SourceRow>,
) {
  const claims = new Map<string, ContextClaim>();
  const available = new Map<string, Proof[]>();
  const proposals = new Map<string, ReturnType<typeof discussionProposals>>();
  for (const row of rows) {
    if (row.retiredAt || row.status === "withdrawn") continue;
    const proofs = row.proofs.filter((p) => {
      const doc = byDoc.get(p.documentId);
      const entry = doc?.passages[p.index];
      const source = doc && bySource.get(doc.sourceId);
      if (!entry || doc?.retiredAt || !source || !readableSource(source))
        return false;
      if (row.detail?.discussion) {
        if (entry.kind !== "feedback") return false;
        const entries =
          proposals.get(doc.id) ?? discussionProposals(source, doc.passages);
        proposals.set(doc.id, entries);
        const claim = entries
          .get(p.index)
          ?.find((c) => discussionKey(c) === row.key);
        if (!claim) return false;
        claims.set(row.key, { ...claim, property: propertyBase(claim) });
        return true;
      }
      const extracted = contextClaims(source, entry);
      const claim = extracted?.find(
        (c) =>
          claimKey(c) === row.key ||
          (extracted.length === 1 && propertyVariants(c).includes(row.key)),
      );
      if (claim)
        claims.set(row.key, { ...claim, property: propertyBase(claim) });
      return true;
    });
    if (proofs.length) available.set(row.key, proofs);
  }
  return { claims, available };
}

export async function contextRoute(tx: Tx, scope: ProviderScope) {
  const selected = await executionPlan(tx, scope, "extractor").catch(
    (error: unknown) => {
      if (
        error instanceof WorkspaceError &&
        error.code === "CONNECTION_UNAVAILABLE"
      )
        return null;
      throw error;
    },
  );
  if (selected)
    return {
      supplier: selected.primary.supplier,
      model: selected.primary.model,
    };
}

export async function publicContextFacts(
  tx: Tx,
  scope: ProviderScope,
  at: Date,
  route: ModelRoute,
) {
  const rows = await tx
    .select(factFields)
    .from(contextFacts)
    .where(and(matches(scope, contextFacts), isNull(contextFacts.retiredAt)));
  const result: PublicContextFact[] = [];
  const eligible = rows.filter(
    (r) =>
      r.detail?.publicText &&
      sameRoute(r.detail.route, route) &&
      validStatus(r, at) === "approved",
  );
  if (!eligible.length || !sameRoute(route, await contextRoute(tx, scope)))
    return result;
  const bySource = new Map(
    (await readSources(tx, scope)).map((s) => [s.id, s]),
  );
  const byDoc = new Map(
    (
      await tx
        .select()
        .from(contextDocuments)
        .where(
          and(
            matches(scope, contextDocuments),
            isNull(contextDocuments.retiredAt),
          ),
        )
    ).map((d) => [d.id, d]),
  );
  const { claims, available } = proofSet(rows, byDoc, bySource);
  const related = comparisons(
    rows.filter((r) => available.has(r.key)),
    claims,
    at,
  );
  for (const { id, key, detail, decidedAt, reviewerId } of eligible) {
    const relation = related.get(key);
    if (
      !detail?.publicText ||
      relation?.relationship === "conflicting" ||
      relation?.uncertain
    )
      continue;
    const proofs = available.get(key)?.filter((p) => {
      const doc = byDoc.get(p.documentId)!;
      const source = bySource.get(doc.sourceId)!;
      const kind = doc.passages[p.index]?.kind;
      if (detail.discussion)
        return (
          kind === "feedback" &&
          !!decidedAt &&
          detail.reviewedBy === source.ownerId &&
          reviewerId === source.ownerId &&
          !source.failures &&
          source.status !== "partial" &&
          sameRoute(source.sync?.ai, route)
        );
      return (
        (!kind || kind === "fact" || kind === "proof") &&
        (!connected(source) ||
          (!source.failures && source.status !== "partial"))
      );
    });
    const proof = proofs?.[0];
    if (!proof || !proofs) continue;
    const passage = byDoc.get(proof.documentId)!.passages[proof.index]!;
    const { product, plan, audience, language, market, effectiveUntil } =
      detail;
    result.push({
      id,
      key,
      text: detail.publicText,
      kind: detail.discussion ? "fact" : (passage.kind ?? "fact"),
      product: product ?? passage.product,
      plan,
      audience: audience ?? passage.audience,
      language: language ?? passage.language,
      market: market ?? passage.market,
      validUntil: effectiveUntil,
      proofs,
    });
  }
  return result;
}
