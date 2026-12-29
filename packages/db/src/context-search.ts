import type { BusinessContext, ContextSearchResult } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  contextEncoderReady,
  embeddingVersion,
  encodeContext,
} from "./context-encoder";
import { contextDigest } from "./context-store";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Candidate = {
  id: string;
  text: string;
  keywords?: string;
  literal?: boolean;
};
type Match = ContextSearchResult["matches"][number] & { matched: string[] };
const minimumSimilarity = 0.45;
const fusionOffset = 60;
const writeBatchSize = 32;

export const normalizedTerms = (v: string) =>
  v
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

async function vectors(
  tx: Tx,
  scope: ProviderScope,
  items: { id: string; text: string; fingerprint: string }[],
  queries: string[],
) {
  if (!contextEncoderReady() || !items.length || !queries.length) return [];
  const { rows } = await tx.execute<{ idx: number }>(sql`
    select item.idx from jsonb_to_recordset(${JSON.stringify(items.map(({ id, fingerprint }, idx) => ({ id, fingerprint, idx })))}::jsonb)
      as item(id uuid, fingerprint text, idx integer)
    join context_facts f on f.id=item.id
    where f.workspace_id=${scope.workspaceId} and f.project_id=${scope.projectId}
      and f.retired_at is null and (f.embedding_key is distinct from item.fingerprint or f.embedding is null)
    order by item.idx
  `);
  const infer = (texts: string[]) =>
    encodeContext(texts).catch(() => {
      console.warn(
        JSON.stringify({ event: "context_vector_inference_failed" }),
      );
      return [];
    });
  const inputs = await infer(queries);
  if (!inputs.length) return [];
  for (let start = 0; start < rows.length; start += writeBatchSize) {
    const batch = rows.slice(start, start + writeBatchSize);
    const encoded = await infer(batch.map(({ idx }) => items[idx]!.text));
    if (!encoded.length) return [];
    const values = batch.map(({ idx }, i) => ({
      id: items[idx]!.id,
      fingerprint: items[idx]!.fingerprint,
      value: encoded[i],
    }));
    await tx.execute(sql`
      update context_facts f set embedding=item.value::text::vector, embedding_key=item.fingerprint
      from jsonb_to_recordset(${JSON.stringify(values)}::jsonb) as item(id uuid, fingerprint text, value jsonb)
      where f.id=item.id and f.workspace_id=${scope.workspaceId} and f.project_id=${scope.projectId}
        and f.retired_at is null and (f.embedding_key is distinct from item.fingerprint or f.embedding is null)
    `);
  }
  return inputs;
}

export async function hybridSearch(
  tx: Tx,
  scope: ProviderScope,
  candidates: Candidate[],
  phrases: string[],
  language: string,
  match: "all" | "any",
): Promise<{ matches: Match[]; semanticAvailable: boolean }> {
  const queries = [...new Set(phrases.map((p) => p.trim()).filter(Boolean))];
  const terms = [
    ...new Set(normalizedTerms(queries.join(" ")).split(" ").filter(Boolean)),
  ].slice(0, 128);
  if (!candidates.length || !queries.length)
    return { matches: [], semanticAvailable: contextEncoderReady() };
  const items = candidates.map((c) => ({
    ...c,
    fingerprint: contextDigest([embeddingVersion, c.text]),
  }));
  const inputs = await vectors(tx, scope, items, queries);
  const entries = items.map(({ id, text, keywords, literal, fingerprint }) => ({
    id,
    phrase: keywords ?? text,
    literal: !!literal,
    fingerprint,
  }));
  const { rows } = await tx.execute<Match>(sql`
    with settings as (
      select coalesce((select oid::regconfig from pg_catalog.pg_ts_config
        where cfgnamespace='pg_catalog'::regnamespace and cfgname=${language}
      ),'pg_catalog.simple'::regconfig) as config
    ), search as (
      select config, ${match === "all" ? sql`plainto_tsquery(config,${terms.join(" ")})` : sql`websearch_to_tsquery(config,${terms.join(" OR ")})`} query,
             tsvector_to_array(to_tsvector(config,${terms.join(" ")})) keywords from settings
    ), queries as (
      select value::text::vector v from jsonb_array_elements(${JSON.stringify(inputs)}::jsonb)
    ), scores as (
      select f.id, d.literal, t.document @@ s.query or d.literal lexical,
        array(select unnest(tsvector_to_array(t.document)) intersect select unnest(s.keywords) order by 1) matched,
        ts_rank_cd(t.document,s.query) relevance,
        case when f.embedding_key=d.fingerprint then
          (select max(1 - (f.embedding <=> q.v)) from queries q)
        end similarity
      from jsonb_to_recordset(${JSON.stringify(entries)}::jsonb)
        d(id uuid,phrase text,literal boolean,fingerprint text)
      join context_facts f on f.id=d.id
      cross join search s
      cross join lateral (select to_tsvector(s.config,d.phrase) document) t
      where f.workspace_id=${scope.workspaceId} and f.project_id=${scope.projectId} and f.retired_at is null
    ), ranked as (
      select id,literal,matched,
        case when lexical then rank() over (order by lexical desc,literal desc,cardinality(matched) desc,relevance desc) end lexical_rank,
        case when similarity>=${minimumSimilarity} then rank() over (order by similarity desc nulls last) end semantic_rank
      from scores
    )
    select id,matched,case when lexical_rank is null then 'semantic'
      when semantic_rank is null then 'keyword' else 'both' end via
    from ranked where lexical_rank is not null or semantic_rank is not null
    order by literal desc,
      coalesce(1.0/(${fusionOffset}::int+lexical_rank),0)+coalesce(1.0/(${fusionOffset}::int+semantic_rank),0) desc,
      lexical_rank nulls last, id
  `);
  return { matches: rows, semanticAvailable: inputs.length > 0 };
}

export async function searchKnowledge(
  tx: Tx,
  scope: ProviderScope,
  data: BusinessContext,
  query: string,
): Promise<ContextSearchResult> {
  const needle = query.trim().toLowerCase();
  const history: ContextSearchResult["matches"] = [];
  const candidates: Candidate[] = [];
  for (const f of data.facts) {
    const extra = [
      f.product,
      f.market,
      f.language,
      f.detail?.plan,
      f.detail?.audience,
      f.detail?.publicText,
    ];
    const fields = [
      f.text,
      ...extra,
      ...f.evidence.flatMap((e) => [
        e.title,
        e.text,
        e.author,
        e.location,
        ...(e.headingPath ?? []),
        ...(e.links ?? []).map((link) => link.text),
      ]),
    ];
    const literal = fields.some((v) => v?.toLowerCase().includes(needle));
    if (["withdrawn", "superseded", "rejected"].includes(f.status)) {
      if (literal) history.push({ id: f.id, via: "keyword" });
      continue;
    }
    candidates.push({
      id: f.id,
      text: f.detail?.publicText ?? f.text,
      keywords: [f.text, ...extra].filter(Boolean).join(" "),
      literal,
    });
  }
  const { matches, semanticAvailable } = await hybridSearch(
    tx,
    scope,
    candidates,
    [query],
    "simple",
    "all",
  );
  return {
    matches: [...matches.map(({ id, via }) => ({ id, via })), ...history],
    semanticAvailable,
  };
}
