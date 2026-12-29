import type { ArticleSummary } from "@repo/contracts";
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

export function currentReview(ownerFacts: readonly string[]) {
  const state = sql`${runs.editorial}->>'state'`;
  const recheck = sql`${runs.status} = 'completed' and ${state} in ('approved','ready')
    and ${runs.context}#>>'{publication,live,status}' is null and (
      coalesce(${runs.editorial}#>'{revisions,-1,ownerFacts}',${runs.input}->'ownerFacts','[]'::jsonb) <> ${JSON.stringify(ownerFacts)}::jsonb
      or ${runs.editorial}#>'{revisions,-1,report,claims}' @> '[{"verdict":"unjudged"}]'::jsonb)`;
  const review = sql<
    ArticleSummary["review"]
  >`case when ${recheck} then 'blocked' else ${state} end`;
  return { review, recheck };
}
