import type { ArticleWindow, GoogleLink } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export async function organicTraffic(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink | undefined,
  period: Pick<ArticleWindow, "from" | "to" | "days">,
  page: string | null,
): Promise<ArticleWindow["analytics"]> {
  const empty = { days: 0, organicSessions: null, siteOrganicSessions: null };
  if (!link || !period.days) return empty;
  const pageSessions = page
    ? sql`sum(sessions) filter (where lower(medium)='organic'
      and regexp_replace(lower(key),'/*([?#].*)?$','')=${new URL(page).pathname.replace(/\/+$/, "").toLowerCase()})`
    : sql`null::bigint`;
  const { rows } = await tx.execute<ArticleWindow["analytics"]>(sql`
    with daily as (
      select date, sum(sessions) filter (where lower(medium)='organic') as organic,
        ${pageSessions} as page
      from analytics_daily
      where workspace_id=${scope.workspaceId} and project_id=${scope.projectId} and link_id=${link.id}
        and published and report='sessions' and date between ${period.from} and ${period.to}
      group by date having bool_and(medium is not null)
    )
    select count(*)::int as days,sum(coalesce(organic,0))::float8 as "siteOrganicSessions",
      case when ${page !== null} then sum(coalesce(page,0))::float8 end as "organicSessions"
    from daily`);
  return rows[0] ?? empty;
}
