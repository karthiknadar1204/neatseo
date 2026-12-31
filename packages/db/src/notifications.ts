import { isDeepStrictEqual } from "node:util";
import {
  defaultNotifications,
  type CurrentUser,
  type NotificationDashboard,
  type SubscriptionInput,
  type WorkspaceRole,
} from "@repo/contracts";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { matchesThreshold, seoAlert, seoDelivery } from "./alert-analysis";
import { articleRuns } from "./article-schema";
import type { Database } from "./index";
import { matches } from "./provider-targets";
import {
  alertEvents,
  deliveries,
  reportEditions,
  subscriptions,
} from "./notification-schema";
import {
  planNotifications,
  preferences,
  reportArticle,
} from "./notification-planner";
import { editionCsv, snapshot } from "./report-editions";
import { readContentReport } from "./report-content";
import { slackStatus } from "./slack";
import {
  authorize,
  required,
  setScope,
  tenant,
  WorkspaceError,
  type Tx,
} from "./tenant";
import { projects, workspaces } from "./workspace-schema";

export function notificationService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  available: { email: boolean; slack: boolean },
) {
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(database, actor);
  function access<T>(
    mode: "read" | "write",
    action: (tx: Tx, role: WorkspaceRole) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      authorize(role, "reports.read");
      const [project] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.id, projectId),
          ),
        );
      required(project);
      return action(tx, role);
    });
  }
  async function edition(tx: Tx, id: string) {
    const [row] = await tx
      .select()
      .from(reportEditions)
      .where(and(matches(scope, reportEditions), eq(reportEditions.id, id)));
    return required(row);
  }
  const mine = and(matches(scope, deliveries), eq(deliveries.userId, actor.id));
  async function validate(
    tx: Tx,
    report: string | undefined,
    delivery: string | undefined,
  ) {
    if (!delivery) return;
    if (!report) throw new WorkspaceError(400, "INVALID_INPUT");
    const [record] = await tx
      .select({ id: deliveries.id })
      .from(deliveries)
      .where(
        and(
          mine,
          eq(deliveries.id, delivery),
          eq(deliveries.reportId, report),
          sql`${deliveries.status} in ('sent','delivered') and ${deliveries.sentAt}>now()-interval '7 days'`,
        ),
      );
    if (!record) throw new WorkspaceError(403, "REPORT_LINK_EXPIRED");
  }
  async function dashboard(
    tx: Tx,
    report?: string,
    delivery?: string,
    archive?: boolean,
  ): Promise<NotificationDashboard> {
    await validate(tx, report, delivery);
    const settings = await preferences(tx, scope, actor.id);
    const reports =
      report || archive
        ? await tx
            .select()
            .from(reportEditions)
            .where(matches(scope, reportEditions))
            .orderBy(
              desc(reportEditions.createdAt),
              desc(reportEditions.startedAt),
              desc(reportEditions.id),
            )
            .limit(50)
        : [];
    if (report && !reports.some((r) => r.id === report))
      reports.unshift(await edition(tx, report));
    const alerts = await tx
      .select()
      .from(alertEvents)
      .where(and(matches(scope, alertEvents), seoAlert))
      .orderBy(
        desc(isNull(alertEvents.resolvedAt)),
        desc(alertEvents.createdAt),
        desc(alertEvents.id),
      )
      .limit(100);
    const [first] = alerts.some((a) => a.key === "first-publication")
      ? await tx
          .select({ id: articleRuns.id })
          .from(articleRuns)
          .where(
            and(
              matches(scope, articleRuns),
              sql`context#>>'{publication,live,first}'='true'`,
            ),
          )
          .limit(1)
      : [];
    const history = await tx
      .select()
      .from(deliveries)
      .where(and(mine, report || archive ? undefined : seoDelivery))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(100);
    return {
      workspace:
        settings.find((r) => !r.projectId)?.settings ?? defaultNotifications,
      project: settings.find((r) => r.projectId)?.settings ?? null,
      email: actor.email,
      emailAvailable: available.email,
      slackAvailable: available.slack,
      slackTeam: await slackStatus(tx, scope),
      reports: reports.map(snapshot),
      alerts: alerts
        .filter((event) =>
          matchesThreshold(event, settings.at(-1)?.settings.threshold),
        )
        .map(
          ({ id, key, title, kind, detail, drop, createdAt, resolvedAt }) => ({
            id,
            title,
            kind,
            articleId:
              key === "first-publication"
                ? (first?.id ?? null)
                : reportArticle(key),
            detail,
            drop,
            createdAt: createdAt.toISOString(),
            resolvedAt: resolvedAt?.toISOString() ?? null,
          }),
        ),
      deliveries: history.map(
        ({
          id,
          subject,
          channel,
          reportId,
          status,
          reason,
          externalId,
          createdAt,
          sentAt,
        }) => ({
          id,
          subject,
          channel,
          reportId,
          status,
          reason,
          externalId,
          createdAt: createdAt.toISOString(),
          sentAt: sentAt?.toISOString() ?? null,
        }),
      ),
    };
  }
  function save(
    input: SubscriptionInput,
    expected?: {
      inherited: boolean;
      settings: NotificationDashboard["workspace"];
    },
  ) {
    return access("write", async (tx) => {
      if (expected) {
        const current = await dashboard(tx);
        if (
          expected.inherited !== (current.project === null) ||
          !isDeepStrictEqual(
            current.project ?? current.workspace,
            expected.settings,
          )
        )
          throw new WorkspaceError(409, "STALE_REVISION");
      }
      const target = input.scope === "project" ? projectId : null;
      await tx
        .delete(subscriptions)
        .where(
          and(
            eq(subscriptions.workspaceId, workspaceId),
            eq(subscriptions.userId, actor.id),
            target
              ? eq(subscriptions.projectId, target)
              : isNull(subscriptions.projectId),
          ),
        );
      if (input.settings)
        await tx.insert(subscriptions).values({
          workspaceId,
          projectId: target,
          userId: actor.id,
          settings: input.settings,
        });
      return dashboard(tx);
    });
  }
  function refresh() {
    return access("read", async (tx, role) => {
      authorize(role, "actions.manage");
      const [workspace] = await tx
        .select({ owner: workspaces.ownerId })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId));
      await setScope(tx, required(workspace).owner, workspaceId, projectId, "");
      await planNotifications(tx, scope, new Date(), "manual");
      await setScope(tx, actor.id, workspaceId, projectId, "");
      return dashboard(tx);
    });
  }
  function csv(id: string, delivery?: string) {
    return access("read", async (tx) => {
      await validate(tx, id, delivery);
      return editionCsv(snapshot(await edition(tx, id)));
    });
  }
  return {
    content: () =>
      access("read", (tx) => readContentReport(tx, scope, new Date())),
    get: (report?: string, delivery?: string, archive?: boolean) =>
      access("read", (tx) => dashboard(tx, report, delivery, archive)),
    save,
    refresh,
    csv,
  };
}
