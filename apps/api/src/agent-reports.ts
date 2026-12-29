import { subscriptionInput, type NotificationDashboard } from "@repo/contracts";
import { notificationService } from "@repo/db";
import { z } from "zod";
import {
  operation,
  legacyOperation,
  mutation,
  byId,
  scope,
  none,
  type AgentContext,
} from "./agent-definition";

function notifications(c: AgentContext) {
  return notificationService(...scope(c), c.channels);
}

function history(
  { reports, alerts, deliveries }: NotificationDashboard,
  id: string | undefined,
) {
  return {
    reports: id
      ? reports.filter((r) => r.id === id)
      : reports.map(({ targets, ...summary }) => summary),
    alerts: id ? [] : alerts,
    deliveries: deliveries
      .filter((item) => !id || item.reportId === id)
      .map(({ externalId, reason, ...record }) => record),
  };
}

function preferences(state: NotificationDashboard) {
  return {
    inherited: state.project === null,
    settings: state.project ?? state.workspace,
    available: {
      email: state.emailAvailable,
      slack: state.slackAvailable && !!state.slackTeam,
    },
  };
}

export const reportOperations = [
  operation(
    "get_content_report",
    "Read current research, agent tasks, costs, draft reviews, failed builds, publication results, search performance, rankings and next actions.",
    none,
    "read",
    (c) => notifications(c).content(),
  ),
  operation(
    "get_notifications",
    "Read SEO alerts and personal delivery history. Optionally include the archive or supply a saved report ID.",
    z.strictObject({
      id: z.uuid().optional(),
      archive: z.boolean().optional(),
    }),
    "read",
    async (c, { id, archive }) =>
      history(await notifications(c).get(id, undefined, archive), id),
  ),
  legacyOperation(
    "get_report_csv",
    "Export the checks in one saved report edition from get_notifications as CSV.",
    byId,
    "read",
    async (c, { id }) => ({ id, csv: await notifications(c).csv(id) }),
  ),
  operation(
    "get_notification_settings",
    "Read the effective notification settings and available delivery channels for the current project.",
    none,
    "notifications",
    async (c) => preferences(await notifications(c).get()),
  ),
  mutation(
    "set_notification_settings",
    "Configure project notifications for this account. Pass null to inherit workspace defaults. Confirm the exact schedule and channels before enabling delivery.",
    z.strictObject({
      settings: subscriptionInput.shape.settings,
      confirm: z.literal(true),
    }),
    "notifications",
    async (c, { settings }) =>
      preferences(await notifications(c).save({ scope: "project", settings })),
  ),
  mutation(
    "refresh_notifications",
    "Refresh article, publishing and Google connection alerts. Confirm authorization first. Existing subscribers may receive notifications.",
    z.strictObject({ confirm: z.literal(true) }),
    "notifications",
    async (c) => history(await notifications(c).refresh(), undefined),
  ),
];
