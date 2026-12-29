import {
  keywordLocations,
  type ExecutionRole,
  type ModelPlan,
  type ModelRoute,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { executionPlan } from "./automation";
import { publicContextFacts, type PublicContextFact } from "./context-public";
import type { Market } from "./keyword-rules";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Task = {
  text: string;
  market: Market;
  at: Date;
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

export function sameStatement(a: PublicContextFact, b: PublicContextFact) {
  return (
    a.key === b.key &&
    a.text === b.text &&
    a.market === b.market &&
    a.language === b.language &&
    a.product === b.product &&
    a.audience === b.audience &&
    a.plan === b.plan
  );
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
  const permitted = await permittedContext(tx, scope, task.at, routes);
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
  const languages = [
    language,
    new Intl.DisplayNames("en", { type: "language" }).of(language) ?? language,
  ].map(normalized);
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
  const config = language === "en" ? "english" : "simple";
  const terms = [...new Set(subject.split(" ").filter(Boolean))].slice(0, 128);
  if (!terms.length) return [];
  const { rows } = await tx.execute<{ idx: number; matched: string[] }>(sql`
    with candidates as (
      select idx, to_tsvector(${config}::regconfig, phrase) document
      from jsonb_to_recordset(${JSON.stringify(
        candidates.map((c, idx) => ({
          idx,
          phrase: [c.text, c.product, c.plan, c.audience]
            .filter(Boolean)
            .join(" "),
        })),
      )}::jsonb) as item(idx int, phrase text)
    ), search as (
      select websearch_to_tsquery(${config}::regconfig,${terms.join(" OR ")}) query,
        to_tsvector(${config}::regconfig, ${terms.join(" ")}) keywords
    )
    select idx, array(select unnest(tsvector_to_array(document))
      intersect select unnest(tsvector_to_array(keywords)) order by 1) matched
    from candidates, search where document @@ query
    order by ts_rank_cd(document,query) desc, idx limit 12
  `);
  return rows.map(({ idx, matched }) => ({ ...candidates[idx]!, matched }));
}
