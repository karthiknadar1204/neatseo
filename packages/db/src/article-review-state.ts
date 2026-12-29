import type { ArticleSummary } from "@repo/contracts";
import { sql } from "drizzle-orm";
import { articleRuns as runs } from "./article-schema";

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
