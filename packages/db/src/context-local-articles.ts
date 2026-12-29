import { sql } from "drizzle-orm";
import type { ContextReference } from "@repo/contracts";
import { articleRuns as runs } from "./article-schema";
import { reviewableClaims } from "./editorial-judge-claims";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Usage = Pick<ContextReference, "articleId" | "revision" | "title"> & {
  language: string;
  markdown: string;
  claims: { text: string; quote: string; sourceUrl: string | null }[];
};

function references(row: Usage) {
  const { articleId, revision, title, language, markdown } = row;
  const sections = new Map<string, string | null>();
  const { units } = reviewableClaims(markdown, language);
  for (const { text, section } of units) {
    if (sections.has(text) && sections.get(text) !== section)
      sections.set(text, null);
    else sections.set(text, section);
  }
  return row.claims.flatMap(({ text, quote, sourceUrl }) => {
    const section = sections.get(text);
    if (section == null) return [];
    return [
      {
        articleId,
        revision,
        title,
        section: section || "Introduction",
        sourceUrl,
        quote,
      },
    ];
  });
}

export async function localArticleReferences(
  tx: Tx,
  scope: ProviderScope,
): Promise<ContextReference[]> {
  const { rows } = await tx.execute<Usage>(sql`
    select ${runs.id} as "articleId", (rev->>'revision')::int as revision,
      rev->>'title' as title, rev->>'markdown' as markdown,
      ${runs.input} #>> '{market,language}' as language, used.claims
    from ${runs}
    cross join lateral jsonb_array_elements(${runs.editorial}->'revisions') rev
    cross join lateral (
      select jsonb_agg(distinct jsonb_build_object(
        'text', claim->>'text', 'quote', claim->>'quote', 'sourceUrl', page->>'url'
      )) as claims
      from jsonb_array_elements(rev->'report'->'claims') claim
      left join lateral jsonb_array_elements(${runs.evidence} #> '{site,pages}') page
        on claim->'factIds' = jsonb_build_array('S' || (page->>'n'))
          and page->'says' ? (claim->>'quote')
      where claim->>'verdict' = 'supported'
        and claim->>'quote' is not null
        and (page is not null or (
          claim->'factIds' = '[]'::jsonb
          and coalesce(rev->'ownerFacts', ${runs.input}->'ownerFacts') ? (claim->>'quote')
          and claim->>'quote' is distinct from ${runs.evidence} #>> '{site,about}'
        ))
    ) used
    where ${matches(scope, runs)} and ${runs.editorial} is not null
      and used.claims is not null
    order by ${runs.createdAt} desc, ${runs.id}, revision desc
  `);
  return rows.flatMap(references);
}
