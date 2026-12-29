import {
  keywordLocations,
  type ExecutionRole,
  type ModelPlan,
  type ModelRoute,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { contextDigest } from "./context-store";
import { executionPlan } from "./automation";
import { publicContextFacts, type PublicContextFact } from "./context-public";
import type { Market } from "./keyword-rules";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Task = {
  text: string;
  market: Market;
  at: Date;
  publishAt?: Date | null;
};
export type Selection = {
  routes: ModelRoute[];
  facts: (PublicContextFact & { matched: string[] })[];
};
const normalized = (v: string) =>
  v
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

export function contextRoutes(plans: (ModelPlan | null)[]) {
  const routes = new Map<string, ModelRoute>();
  for (const plan of plans) {
    if (!plan) return [];
    for (const pin of [plan.primary, plan.fallback]) {
      if (!pin) continue;
      const { supplier, model } = pin;
      routes.set(supplier + ":" + model, { supplier, model });
    }
  }
  return [...routes.values()];
}

export async function taskRoutes(
  tx: Tx,
  scope: ProviderScope,
  roles: ExecutionRole[],
) {
  const plans = [];
  for (const role of roles) plans.push(await executionPlan(tx, scope, role));
  return contextRoutes(plans);
}

export async function permittedContext(
  tx: Tx,
  scope: ProviderScope,
  at: Date,
  routes: ModelRoute[],
) {
  let eligible: PublicContextFact[] = [];
  for (const [i, route] of routes.entries()) {
    const allowed = await publicContextFacts(tx, scope, at, route);
    if (!i)
      eligible = allowed.filter((f) => f.kind === "fact" || f.kind === "proof");
    else {
      const keys = new Set(allowed.map((f) => f.id));
      eligible = eligible.filter((f) => keys.has(f.id));
    }
    if (!eligible.length) break;
  }
  return eligible;
}

export function factScope(f: PublicContextFact) {
  return contextDigest(
    [f.market, f.language, f.product, f.audience, f.plan].map((field) =>
      field?.trim().normalize("NFC").toLowerCase().replace(/\s+/gu, " "),
    ),
  );
}

function sameStatement(a: PublicContextFact, b: PublicContextFact) {
  return a.text === b.text && factScope(a) === factScope(b);
}

export async function selectionCurrent(
  tx: Tx,
  scope: ProviderScope,
  selection: Selection | undefined,
  at: Date,
) {
  if (!selection?.facts.length) return true;
  const allowed = await permittedContext(tx, scope, at, selection.routes);
  return selection.facts.every((f) => allowed.some((g) => sameStatement(f, g)));
}

export async function selectContext(
  tx: Tx,
  scope: ProviderScope,
  task: Task,
  routes: ModelRoute[],
): Promise<Selection> {
  let permitted = await permittedContext(tx, scope, task.at, routes);
  if (permitted.length && task.publishAt && task.publishAt > task.at) {
    const future = await permittedContext(tx, scope, task.publishAt, routes);
    permitted = permitted.filter((f) =>
      future.some((g) => sameStatement(f, g)),
    );
  }
  if (!permitted.length) return { routes, facts: [] };
  return { routes, facts: await rankContext(tx, task, permitted) };
}

export async function rankContext(
  tx: Tx,
  { text, market }: Task,
  permitted: PublicContextFact[],
) {
  const { country, language } = market;
  const locale = keywordLocations[country];
  const markets = [country, locale.country, locale.label].map(normalized);
  const languageName =
    new Intl.DisplayNames("en", { type: "language" }).of(language) ?? language;
  const languages = [language, language + "-" + country, languageName].map(
    normalized,
  );
  const subject = " " + normalized(text) + " ";
  const candidates = permitted.filter(
    (f) =>
      (!f.market || markets.includes(normalized(f.market))) &&
      (!f.language || languages.includes(normalized(f.language))) &&
      [f.product, f.plan, f.audience].every(
        (v) => !v || subject.includes(" " + normalized(v) + " "),
      ),
  );
  if (!candidates.length) return [];
  candidates.sort((a, b) => a.key.localeCompare(b.key));
  const config = languageName.toLowerCase();
  const terms = [...new Set(subject.split(" ").filter(Boolean))].slice(0, 128);
  if (!terms.length) return [];
  const { rows } = await tx.execute<{ idx: number; matched: string[] }>(sql`
    with settings as (
      select coalesce((
        select oid::regconfig from pg_catalog.pg_ts_config
        where cfgnamespace='pg_catalog'::regnamespace and cfgname=${config}
      ), 'pg_catalog.simple'::regconfig) as config
    ), candidates as (
      select idx, to_tsvector(config, phrase) document
      from jsonb_to_recordset(${JSON.stringify(
        candidates.map((c, idx) => ({
          idx,
          phrase: [c.text, c.product, c.plan, c.audience]
            .filter(Boolean)
            .join(" "),
        })),
      )}::jsonb) as item(idx int, phrase text), settings
    ), search as (
      select websearch_to_tsquery(config,${terms.join(" OR ")}) query,
        to_tsvector(config, ${terms.join(" ")}) keywords from settings
    ), ranked as (
      select idx, array(select unnest(tsvector_to_array(document))
        intersect select unnest(tsvector_to_array(keywords)) order by 1) matched,
        ts_rank_cd(document,query) rank
      from candidates, search where document @@ query
    )
    select idx, matched from ranked
    order by cardinality(matched) desc, rank desc, idx limit 12
  `);
  return rows.map(({ idx, matched }) => ({ ...candidates[idx]!, matched }));
}
