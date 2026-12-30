import {
  keywordLocations,
  type ContextSearchResult,
  type ExecutionRole,
  type ModelPlan,
  type ModelRoute,
} from "@repo/contracts";
import { hybridSearch, normalizedTerms as normalized } from "./context-search";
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
  facts: (PublicContextFact & {
    matched: string[];
    via?: ContextSearchResult["matches"][number]["via"];
  })[];
};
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
  return { routes, facts: await rankContext(tx, scope, task, permitted) };
}

export function contextLocale(market: Market) {
  const { country, language } = market;
  const locale = keywordLocations[country];
  const markets = [country, locale.country, locale.label].map(normalized);
  const languageName =
    new Intl.DisplayNames("en", { type: "language" }).of(language) ?? language;
  const languages = [language, language + "-" + country, languageName].map(
    normalized,
  );
  const eligible = (f: Pick<PublicContextFact, "market" | "language">) =>
    (!f.market || markets.includes(normalized(f.market))) &&
    (!f.language || languages.includes(normalized(f.language)));
  return { eligible, languageName };
}

export async function rankContext(
  tx: Tx,
  scope: ProviderScope,
  { text, market }: Task,
  permitted: PublicContextFact[],
) {
  const { eligible, languageName } = contextLocale(market);
  const subject = " " + normalized(text) + " ";
  const candidates = permitted.filter(
    (f) =>
      eligible(f) &&
      [f.product, f.plan, f.audience].every(
        (v) => !v || subject.includes(" " + normalized(v) + " "),
      ),
  );
  if (!candidates.length) return [];
  const byId = new Map(candidates.map((f) => [f.id, f]));
  const { matches } = await hybridSearch(
    tx,
    scope,
    candidates.map((f) => ({
      id: f.id,
      text: f.text,
      keywords: [f.text, f.product, f.plan, f.audience]
        .filter(Boolean)
        .join(" "),
    })),
    [text],
    languageName.toLowerCase(),
    "any",
  );
  return matches
    .slice(0, 12)
    .map(({ id, matched, via }) => ({ ...byId.get(id)!, matched, via }));
}
