import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";

export function periodOf(date: Date) {
  return date.toISOString().slice(0, 7);
}

export async function projectUsage(
  tx: Tx,
  { workspaceId, projectId }: ProviderScope,
) {
  const period = periodOf(new Date());
  const { rows } = await tx.execute<{ micros: string; units: string }>(sql`
    WITH usage AS (
      SELECT u.amount_micros, u.units FROM usage_events u
      JOIN spend_holds h ON h.id=u.hold_id
      WHERE h.workspace_id=${workspaceId} AND h.project_id=${projectId} AND h.period=${period}
      UNION ALL
      SELECT cost_micros,1 FROM provider_verifications
      WHERE workspace_id=${workspaceId} AND project_id=${projectId}
      AND to_char(created_at AT TIME ZONE 'UTC','YYYY-MM')=${period}
    )
    SELECT coalesce(sum(amount_micros),0) micros, coalesce(sum(units),0) units FROM usage`);
  const result = required(rows[0]);
  return {
    period,
    spentMicros: Number(result.micros),
    spentUnits: Number(result.units),
  };
}

export async function usageBreakdown(
  tx: Tx,
  { workspaceId, projectId }: ProviderScope,
  from: string,
  to: string,
  timeZone: string,
) {
  const start = sql`(${from}::date::timestamp at time zone ${timeZone})`;
  const end = sql`((${to}::date+1)::timestamp at time zone ${timeZone})`;
  const window = sql`workspace_id=${workspaceId} and project_id=${projectId} and created_at>=${start} and created_at<${end}`;
  const { rows } = await tx.execute<{
    stage: string;
    supplier: string | null;
    units: number;
    spentMicros: number | null;
    unknown: number;
    lastRecordId: string;
  }>(sql`
  with lines as (
   select 'AI visibility' as stage, supplier, units, amount_micros as amount,id,created_at from usage_events where ${window}
   union all select 'Credential verification', supplier, 1, cost_micros,id,created_at from provider_verifications where ${window}
   union all select 'Keyword checks', 'dataforseo', 1,(response->>'costMicros')::bigint,id,created_at from keyword_tasks where ${window} and status in ('complete','pending','uncertain','expired')
   union all select role, coalesce(attempt#>>'{route,supplier}',plan#>>'{primary,supplier}'),1,(attempt#>>'{usage,costMicros}')::bigint,request_key,created_at
     from model_executions left join lateral jsonb_array_elements(attempts) attempt on true
     where ${window} and (attempt is not null or status='uncertain')
   union all select 'Batch writing',attempt#>>'{route,supplier}',1,(attempt#>>'{usage,costMicros}')::bigint,id,created_at
     from article_runs cross join lateral jsonb_each(memo) step cross join lateral jsonb_array_elements(step.value#>'{batch,attempts}') attempt
     where ${window}
   union all select 'Illustrations',receipt->>'provider',1,(receipt->>'costMicros')::bigint,id,created_at
     from article_runs cross join lateral jsonb_array_elements(memo#>'{picture,receipts}') receipt where ${window}
  ) select stage,supplier,sum(units)::int as units,sum(amount)::float8 as "spentMicros",count(*) filter (where amount is null)::int as unknown,
   (array_agg(id order by created_at desc,id desc))[1] as "lastRecordId"
   from lines group by stage,supplier order by stage,supplier`);
  const { rows: holds } = await tx.execute<{
    reservedMicros: number;
    activeHolds: number;
  }>(sql`
   select coalesce(sum(greatest(0,h.amount_micros-coalesce((select sum(u.amount_micros) from usage_events u where u.hold_id=h.id),0))),0)::float8 as "reservedMicros",count(*)::int as "activeHolds"
   from spend_holds h where h.workspace_id=${workspaceId} and h.project_id=${projectId}
   and (h.status='running' or h.status='reserved' and h.expires_at>now())`);
  return { from, to, timeZone, rows, outstanding: required(holds[0]) };
}
