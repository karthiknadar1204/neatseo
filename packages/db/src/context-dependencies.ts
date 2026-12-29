import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextReference,
  PageFormat,
  EditorialRevision,
  EditorialSupport,
  EditorialHistory,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { articleRuns as runs } from "./article-schema";
import type { ArticleInput } from "./article-runtime";
import { factScope, permittedContext } from "./context-selection";
import { pageKey, sitePage } from "./search-history";
import { type ProviderScope, matches } from "./provider-targets";
import { type Tx } from "./tenant";

type Use = EditorialSupport["uses"][number];
type Fact = NonNullable<Use["fact"]>;

type Allowed = Awaited<ReturnType<typeof permittedContext>>;

export function usedFact(f: Allowed[number]): Fact {
  const { id, key, proofs, validUntil } = f;
  return {
    id,
    key,
    proofs,
    scope: factScope(f),
    ...(validUntil && { validUntil }),
  };
}

function replacement(use: Use, allowed: Allowed) {
  const prior = use.fact;
  if (!prior) return;
  return allowed
    .filter(
      (f) =>
        f.text === use.quote &&
        (prior.scope ? factScope(f) === prior.scope : f.id === prior.id),
    )
    .sort(
      (a, b) =>
        Number(!b.validUntil) - Number(!a.validUntil) ||
        (b.validUntil ?? "").localeCompare(a.validUntil ?? "") ||
        Number(b.key === prior.key) - Number(a.key === prior.key) ||
        a.key.localeCompare(b.key),
    )[0];
}

export function missingSections(
  prior: EditorialSupport | null | undefined,
  ownerFacts: readonly string[],
  allowed: Allowed,
) {
  return [
    ...new Set(
      prior?.uses
        .filter(
          (use) =>
            !ownerFacts.includes(use.quote) && !replacement(use, allowed),
        )
        .map((use) => use.section),
    ),
  ];
}

export function ruleVersion(rules: string) {
  return createHash("sha256").update(rules).digest("hex");
}

export function recordSupport(
  revision: EditorialRevision,
  input: Pick<ArticleInput, "business" | "writing" | "instructions">,
  ownerFacts: string[],
) {
  const report = revision.report;
  if (!report || report.claims.some((c) => c.verdict === "unjudged")) return;
  const uses: Use[] = [];
  for (const c of report.claims) {
    if (
      (c.verdict !== "supported" && c.verdict !== "weak") ||
      c.factIds.length ||
      !c.quote
    )
      continue;
    if (!c.section) return;
    const fact = input.business?.facts.find((f) => f.text === c.quote);
    const owner = ownerFacts.includes(c.quote);
    if (!owner && !fact) continue;
    uses.push({
      section: c.section,
      quote: c.quote,
      owner,
      ...(fact && { fact: usedFact(fact) }),
    });
  }
  revision.support = {
    rules: ruleVersion(input.instructions),
    template: input.writing?.repositorySha,
    routes: input.business?.routes ?? [],
    uses,
  };
}

export function invalidSupport(
  revision: EditorialRevision | undefined,
  initial: readonly string[],
  current: readonly string[],
  at: Date,
) {
  const support = revision?.support;
  if (!support)
    return (
      JSON.stringify(revision?.ownerFacts ?? initial ?? []) !==
      JSON.stringify(current)
    );
  return (
    !!support.stale?.length ||
    support.uses.some(
      ({ fact, quote, owner }) =>
        (!owner || !current.includes(quote)) &&
        (!fact || (fact.validUntil && !(Date.parse(fact.validUntil) > +at))),
    )
  );
}

export async function refreshSupport(
  tx: Tx,
  scope: ProviderScope,
  support: EditorialSupport,
  ownerFacts: readonly string[],
  at: Date,
): Promise<EditorialSupport> {
  const allowed = support.uses.some((u) => u.fact)
    ? await permittedContext(tx, scope, at, support.routes)
    : [];
  return applyEvidence(support, ownerFacts, allowed);
}

function applyEvidence(
  support: EditorialSupport,
  ownerFacts: readonly string[],
  allowed: Awaited<ReturnType<typeof permittedContext>>,
) {
  const stale = new Set<string>();
  const uses = support.uses.map((use) => {
    const current = replacement(use, allowed);
    const owner = ownerFacts.includes(use.quote);
    if (current) return { ...use, owner, fact: usedFact(current) };
    if (owner) return { ...use, owner };
    stale.add(use.section);
    return use;
  });
  const result = { ...support, uses };
  if (stale.size) result.stale = [...stale];
  else delete result.stale;
  return result;
}

function revalidateBatch(
  tx: Tx,
  scope: ProviderScope,
  ownerFacts: readonly string[],
  now: Date,
) {
  const evidence = new Map<
    string,
    Awaited<ReturnType<typeof permittedContext>>
  >();
  return async (support: EditorialSupport) => {
    if (!support.uses.some((u) => u.fact))
      return applyEvidence(support, ownerFacts, []);
    const key = JSON.stringify(support.routes);
    const allowed =
      evidence.get(key) ??
      (await permittedContext(tx, scope, now, support.routes));
    evidence.set(key, allowed);
    return applyEvidence(support, ownerFacts, allowed);
  };
}

export async function proofChanged(
  tx: Tx,
  scope: ProviderScope,
  history: EditorialHistory | null,
  ownerFacts: readonly string[],
  at: Date,
) {
  const revision = history?.revisions.at(-1);
  if (!revision?.support) return false;
  const updated = await refreshSupport(
    tx,
    scope,
    revision.support,
    ownerFacts,
    at,
  );
  revision.support = updated;
  return !!updated.stale?.length;
}

type ArticleSupport = {
  id: string;
  title: string;
  keyword: string;
  revision: number;
  support: EditorialSupport;
  live: string | null;
};

async function articles(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute<ArticleSupport>(sql`
    select id,input->>'keyword' keyword, coalesce(context#>>'{publication,live,editedTitle}', editorial#>>'{revisions,-1,title}') title,
      (editorial#>>'{revisions,-1,revision}')::int revision,
      coalesce(context->'editedSupport', editorial#>'{revisions,-1,support}') support,
      case when context#>>'{publication,live,status}'='live' then context#>>'{publication,live,url}' end live
    from article_runs where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
    and (editorial#>'{revisions,-1,support}' is not null or context->'editedSupport' is not null)
    and editorial->>'state' <> 'discarded'
    order by created_at desc, id
  `);
  return rows;
}

export async function livePageContext(
  tx: Tx,
  scope: ProviderScope,
  url: string,
) {
  const { rows } = await tx.execute<{
    support: EditorialSupport | null;
    format: PageFormat | null;
    language: string | null;
    archetype: string;
    keyword: string;
  }>(sql`
    select coalesce(context->'editedSupport',editorial#>'{revisions,-1,support}') support,
      coalesce(input->>'format', input#>>'{template,format}') format,
      input#>>'{market,language}' language, plan->>'archetype' archetype, input->>'keyword' keyword
      from article_runs where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
      and context#>>'{publication,live,status}'='live'
      and rtrim(context#>>'{publication,live,url}','/')=rtrim(${url},'/')
      order by created_at desc,id limit 1
  `);
  return rows[0];
}

export async function liveSupport(tx: Tx, scope: ProviderScope, url: string) {
  return (await livePageContext(tx, scope, url))?.support;
}

export async function contextArticleReferences(tx: Tx, scope: ProviderScope) {
  const refs = new Map<string, ContextReference[]>();
  for (const { id, revision, title, support } of await articles(tx, scope)) {
    for (const { section, quote, fact } of support.uses) {
      if (!fact) continue;
      const list = refs.get(fact.key) ?? [];
      if (
        !list.some(
          (r) =>
            r.articleId === id &&
            r.revision === revision &&
            r.section === section,
        )
      )
        list.push({
          articleId: id,
          revision,
          title,
          section,
          quote,
          sourceUrl: null,
        });
      refs.set(fact.key, list);
    }
  }
  return refs;
}

export async function recheckContextArticles(tx: Tx, scope: ProviderScope) {
  const list = (await articles(tx, scope)).filter(
    (row) => row.support.uses.length > 0,
  );
  if (!list.length) return;
  const { rows } = await tx.execute<{ facts: string[] }>(sql`
    select setup#>'{editorial,ownerFacts}' facts from site_profiles
    where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
  `);
  const now = new Date();
  const revalidate = revalidateBatch(tx, scope, rows[0]?.facts ?? [], now);
  for (const row of list) {
    const support = await revalidate(row.support);
    if (isDeepStrictEqual(row.support, support)) continue;
    const changed = JSON.stringify(support);
    await tx
      .update(runs)
      .set({
        editorial: sql`case when ${runs.context}->'editedSupport' is null
      then jsonb_set(${runs.editorial},'{revisions,-1,support}',${changed}::jsonb)
      else ${runs.editorial} end`,
        context: sql`case when ${runs.context}->'editedSupport' is not null
      then jsonb_set(${runs.context},'{editedSupport}',${changed}::jsonb)
      else ${runs.context} end`,
        updatedAt: now,
      })
      .where(
        and(
          matches(scope, runs),
          eq(runs.id, row.id),
          sql`(${runs.editorial}#>>'{revisions,-1,revision}')::int = ${row.revision}
        and coalesce(${runs.context}->'editedSupport', ${runs.editorial}#>'{revisions,-1,support}')=${JSON.stringify(row.support)}::jsonb`,
        ),
      );
  }
}

export async function changedLiveSections(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  ownerFacts: readonly string[],
  now: Date,
) {
  const pages = new Map<
    string,
    {
      url: string;
      title: string;
      keyword: string;
      evidence: string[];
      contextSections: string[];
    }
  >();
  const seen = new Set<string>();
  const revalidate = revalidateBatch(tx, scope, ownerFacts, now);
  for (const { live, title, keyword, support } of await articles(tx, scope)) {
    if (!live || !sitePage(live, site)) continue;
    const key = pageKey(live);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const changed = await revalidate(support);
    if (!changed.stale?.length) continue;
    const evidence = [
      ...new Set(
        changed.uses
          .filter((u) => changed.stale?.includes(u.section))
          .map(
            (u) =>
              u.section +
              " · " +
              (u.fact?.id ?? "owner fact " + ruleVersion(u.quote).slice(0, 12)),
          ),
      ),
    ];
    pages.set(key, {
      url: live,
      title,
      keyword,
      evidence,
      contextSections: changed.stale,
    });
  }
  return pages;
}
