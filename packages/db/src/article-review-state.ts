import {
  pageReviewCriteria,
  stylePassThreshold,
  type ArticleSummary,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { articleRuns as runs } from "./article-schema";

export const recoverableReview = sql<boolean>`coalesce(
  ${runs.status}='parked' and ${runs.stage}='verify'
  and ${runs.context}#>>'{recovery,failure}'='quality'
  and ${runs.editorial}->>'state'='blocked'
  and ${runs.editorial}#>>'{revisions,-1,report}' is not null
  and ${runs.context}->>'native' is null and ${runs.context}->>'publication' is null
  and exists (
    select 1 from content_ideas i
    where i.id=${runs}.idea_id and i.workspace_id=${runs}.workspace_id and i.project_id=${runs}.project_id
    and i.site=${runs}.input#>>'{profile,url}' and i.status='parked'
  )
  and not exists (
    select 1 from article_runs newer
    where newer.workspace_id=${runs}.workspace_id and newer.project_id=${runs}.project_id
    and newer.idea_id=${runs}.idea_id
    and (newer.created_at,newer.id)>(${runs}.created_at,${runs}.id)
  ),false)`;

const pageKeys = Object.fromEntries(
  Object.entries(pageReviewCriteria).map(([type, checks]) => [
    type,
    Object.keys(checks),
  ]),
);

export function currentReview(ownerFacts: readonly string[]) {
  const state = sql`${runs.editorial}->>'state'`;
  const support = sql`${runs.editorial}#>'{revisions,-1,support}'`;
  const owner = sql`${JSON.stringify(ownerFacts)}::jsonb`;
  const pageScores = sql`${runs.editorial}#>'{revisions,-1,report,scores}'`;
  const pageIncomplete = sql`exists (
    select 1 from jsonb_array_elements_text(${JSON.stringify(pageKeys)}::jsonb -> (${runs.plan}->>'archetype')) as criteria(key)
    where jsonb_typeof(${pageScores}->criteria.key) is distinct from 'number'
       or ${pageScores}->criteria.key <= to_jsonb(${stylePassThreshold}::numeric)
       or ${pageScores}->criteria.key > '1'::jsonb
  )`;
  const recheck = sql`${runs.status} = 'completed' and ${state} in ('approved','ready')
    and ${runs.context}#>>'{publication,live,status}' is null and (
      case when ${support} is null
        then coalesce(${runs.editorial}#>'{revisions,-1,ownerFacts}',${runs.input}->'ownerFacts','[]'::jsonb) <> ${owner}
        else ${support}->'stale' is not null or exists (
          select 1 from jsonb_array_elements(${support}->'uses') u
          where not (u->>'owner'='true' and ${owner} ? (u->>'quote'))
            and (u->'fact' is null or (u#>>'{fact,validUntil}')::timestamptz<=now())
        ) end
      or ${pageIncomplete}
      or ${runs.editorial}#>'{revisions,-1,report,claims}' @> '[{"verdict":"unjudged"}]'::jsonb)`;
  const review = sql<
    ArticleSummary["review"]
  >`case when ${recheck} then 'blocked' else ${state} end`;
  return { review, recheck };
}
