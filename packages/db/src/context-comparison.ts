import type { ContextClaim, ContextPassage } from "@repo/contracts";
import { and, isNull } from "drizzle-orm";
import { comparisonCandidates } from "./context-analysis-claims";
import { propertyVariants } from "./context-relations";
import { contextFacts } from "./context-schema";
import { hybridSearch } from "./context-search";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export async function relatedClaims(
  tx: Tx,
  scope: ProviderScope,
  passages: Map<string, ContextPassage>,
  previous: ContextClaim[],
) {
  if (!previous.length) return new Map<string, ContextClaim>();
  const rows = await tx
    .select({
      key: contextFacts.key,
      id: contextFacts.id,
      detail: contextFacts.detail,
      status: contextFacts.status,
    })
    .from(contextFacts)
    .where(and(matches(scope, contextFacts), isNull(contextFacts.retiredAt)));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const labels = new Map<string, ContextClaim>();
  const pending: ContextClaim[] = [];
  const candidates = new Map<string, string>();
  const phrases = [...passages.values()].map((p) => p.text);
  for (const claim of previous) {
    if (claim.uncertain || phrases.includes(claim.quote)) continue;
    const row = propertyVariants(claim)
      .map((key) => byKey.get(key))
      .find(Boolean);
    if (!row) {
      pending.push(claim);
      continue;
    }
    if (
      row.detail?.decision === "correct" ||
      ["withdrawn", "superseded", "rejected", "feedback"].includes(row.status)
    )
      continue;
    labels.set(row.id, claim);
    candidates.set(row.id, row.detail?.publicText ?? claim.quote);
  }
  const { matches: ranked } = await hybridSearch(
    tx,
    scope,
    Array.from(candidates, ([id, text]) => ({ id, text })),
    phrases,
    "simple",
    "any",
  );
  const semantic = ranked.flatMap(({ id, via }) =>
    via === "keyword" ? [] : [labels.get(id)!],
  );
  return comparisonCandidates(
    passages,
    [...new Set([...semantic, ...labels.values(), ...pending])],
    new Set(semantic),
  );
}
