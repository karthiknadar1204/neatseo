import { and, desc, eq, sql } from "drizzle-orm";
import type { CurrentUser } from "@repo/contracts";
import type { Database } from "./index";
import { modelExecutions } from "./model-schema";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";

type DiscoveryJob = ProviderScope & { actorId: string; scheduleId: string };

export async function dueQuestionDiscovery({ db }: Database) {
  return (
    await db.execute<DiscoveryJob>(
      sql`select * from neatseo.visibility_discovery_due(null,null)`,
    )
  ).rows;
}

export async function assertQuestionDiscovery(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  scheduleId: string,
  requestKey: string,
) {
  const {
    rows: [job],
  } = await tx.execute<DiscoveryJob>(
    sql`select * from neatseo.visibility_discovery_due(${scheduleId},${requestKey})`,
  );
  if (
    !job ||
    job.actorId !== actorId ||
    job.projectId !== scope.projectId ||
    job.workspaceId !== scope.workspaceId
  )
    throw new WorkspaceError(409, "DISCOVERY_INACTIVE");
}

export function recentQuestionDiscovery(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  return spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  )("spend.read", async (tx) => {
    const [row] = await tx
      .select({
        requestKey: modelExecutions.requestKey,
        createdAt: modelExecutions.createdAt,
        status: modelExecutions.status,
        purpose: sql<string>`${modelExecutions.task}#>>'{state,purpose}'`,
      })
      .from(modelExecutions)
      .where(
        and(
          matches(scope, modelExecutions),
          eq(modelExecutions.requesterId, actor.id),
          eq(modelExecutions.role, "extractor"),
          sql`${modelExecutions.task}#>>'{state,feature}'='visibility-discovery'`,
          sql`not exists (select from prompt_sets p where p.workspace_id=${scope.workspaceId} and p.project_id=${scope.projectId} and p.created_at>=${modelExecutions.createdAt})`,
        ),
      )
      .orderBy(desc(modelExecutions.createdAt))
      .limit(1);
    return row ?? null;
  });
}
