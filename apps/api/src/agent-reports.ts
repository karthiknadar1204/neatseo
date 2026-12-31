import {
  dashboardPeriod,
  notificationSettings,
  notificationThresholdMin,
  notificationThresholdMax,
  rankMovement,
  reportQuery,
  searchFilters,
  type NotificationDashboard,
} from "@repo/contracts";
import { keywordAccountService } from "./agent-keywords";
import { rolling24 } from "@repo/google";
import {
  notificationService,
  reportService,
  spendingService,
  searchService,
  WorkspaceError,
} from "@repo/db";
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

export const periodInput = {
  from: searchFilters.shape.from,
  to: searchFilters.shape.to,
  days: z.coerce.number().int().min(1).max(800).optional(),
  timeZone: reportQuery.shape.timeZone,
};
const dates = z.strictObject(periodInput);
export async function period(c: AgentContext, v: z.output<typeof dates>) {
  if (!!v.from !== !!v.to || (v.from && v.days !== undefined))
    throw new WorkspaceError(400, "INVALID_INPUT");
  const timeZone =
    v.timeZone ?? (await reportService(...scope(c)).status()).timeZone;
  const to = v.to ?? dashboardPeriod(timeZone, new Date()).to;
  const from =
    v.from ??
    new Date(Date.parse(to) - ((v.days ?? 30) - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
  if (
    !searchFilters.safeParse({ from, to }).success ||
    !reportQuery.safeParse({ from, to, timeZone }).success
  )
    throw new WorkspaceError(400, "INVALID_INPUT");
  return { from, to, timeZone };
}
type Period = Awaited<ReturnType<typeof period>>;
function byPeriod({ from, to, timeZone }: Period) {
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone });
  const day = (stamp: string) =>
    stamp.length === 10 ? stamp : format.format(new Date(stamp));
  const includes = (stamp: string | null) =>
    !!stamp && day(stamp) >= from && day(stamp) <= to;
  return { day, includes };
}
async function costs(c: AgentContext, selected: Period, live: boolean) {
  if (
    live &&
    !c.grantedScopes?.some((s) => s === "credentials" || s === "keywords")
  )
    throw new WorkspaceError(403, "INSUFFICIENT_SCOPE");
  const { from, to, timeZone } = selected;
  const charges = await spendingService(...scope(c), c.vaultKey).breakdown(
    from,
    to,
    timeZone,
  );
  const account = live ? await keywordAccountService(c).balance() : null;
  return {
    ...charges,
    currency: "USD",
    unit: "millionths of a US dollar",
    outstandingAsOf: new Date().toISOString(),
    providerBalance: account
      ? {
          supplier: "dataforseo",
          amount: account.balance,
          currency: "USD",
          checkedAt: account.checkedAt,
        }
      : null,
    note: "Costs use execution start dates and saved provider receipts. Reservations are current. Unknown charges are counted separately. Check provider invoices for final charges.",
  };
}
function publicAddress(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol)
      ? url.origin + url.pathname
      : null;
  } catch {
    return null;
  }
}
async function teamReport(c: AgentContext, v: z.output<typeof dates>) {
  const selected = await period(c, v);
  const { from, to, timeZone } = selected;
  const { includes, day } = byPeriod(selected);
  const store = searchService(c.database, c.actor, {
    workspaceId: c.workspaceId,
    projectId: c.projectId,
  });
  const [content, { report }, traffic, ai, usage] = await Promise.all([
    notifications(c).content(),
    store.dashboard({ from, to }, rolling24),
    store.traffic(from, to),
    reportService(...scope(c)).report({ ...selected, cohort: "all" }),
    costs(c, selected, false).catch((error: unknown) => {
      if (error instanceof WorkspaceError && error.status === 403) return null;
      throw error;
    }),
  ]);
  const rows: {
    section: string;
    item: string;
    value: string | number | null;
    note: string;
    source: string | null;
  }[] = [];
  function add(
    section: string,
    item: string,
    value: string | number | null,
    note: string,
    source: string | null = null,
  ) {
    rows.push({ section, item, value, note, source });
  }
  add(
    "Report",
    publicAddress(content.site) ?? "No website",
    from + " – " + to,
    timeZone + " · generated " + content.generatedAt,
    c.projectId,
  );
  add("Queue", "Approved", content.approved, "Current queue snapshot");
  add(
    "Queue",
    "Pending review",
    content.pendingReview,
    "Current queue snapshot",
  );
  if (content.truncated)
    add(
      "Coverage",
      "Activity",
      null,
      "History is truncated. Older activity may be missing.",
    );
  for (const job of content.activity)
    if (includes(job.createdAt))
      add("Research", job.type, job.status, day(job.createdAt), job.id);
  for (const article of content.articles) {
    const released = article.live === "live" && includes(article.publishedAt);
    if (released)
      add(
        "Published",
        publicAddress(article.page) ?? "Website update",
        article.indexing,
        article.publishedAt +
          " · check performance article for comparison coverage",
        article.id,
      );
    else if (article.id && includes(article.updatedAt))
      add(
        "Articles",
        article.stage ?? "Article",
        article.status,
        article.review ?? "No review recorded",
        article.id,
      );
  }
  for (const issue of content.warnings)
    add(
      "Needs attention",
      issue.kind,
      null,
      "Review the latest activity and resolve the blocker.",
      issue.articleId,
    );
  if (content.pendingReview)
    add(
      "Next step",
      "Editorial review",
      content.pendingReview,
      "Review pending drafts before publication.",
    );
  if (!content.setup.search)
    add(
      "Next step",
      "Google Search Console",
      null,
      "Connect a verified property to track search traffic.",
    );
  if (!content.setup.github)
    add("Next step", "Publishing", null, "Connect the website repository.");
  if (!content.rankings.length)
    add(
      "Next step",
      "Rankings",
      null,
      "Track the intended keywords to follow position changes.",
    );
  const coverage =
    report.reportedDays +
    "/" +
    report.days +
    " days · Pacific time · last import " +
    (report.link?.lastSyncedAt ?? "unavailable") +
    (report.partial || report.truncated ? " · partial" : "");
  for (const key of ["clicks", "impressions", "position", "ctr"] as const)
    add(
      "Search Console",
      key,
      report.reportedDays ? report.metrics[key] : null,
      coverage + (key === "ctr" ? " · fraction" : ""),
      report.link?.property.id ?? null,
    );
  add(
    "Google Analytics",
    "Organic sessions",
    traffic?.organicSessions ?? null,
    traffic
      ? traffic.organicDays +
          " days · last import " +
          (traffic.lastSyncedAt ?? "unavailable")
      : "No matching stream",
    traffic?.property.id ?? null,
  );
  add(
    "Google Analytics",
    "Key events",
    traffic?.totals?.keyEvents ?? null,
    "Completed days in property time zone",
    traffic?.property.id ?? null,
  );
  for (const rank of content.rankings) {
    const recent = rank.history.filter((r) => day(r.checkedAt) <= to);
    const { current, cutoffChange } = rankMovement(
      recent.map((r) => ({ ...r, checkedAt: day(r.checkedAt) })),
      Date.parse(from) - 1,
    );
    add(
      "Ranking",
      rank.keyword,
      cutoffChange,
      rank.country +
        " · " +
        rank.language +
        " · position " +
        (current?.position ?? "unknown") +
        " · improvement vs prior observation · 30-day history only",
    );
  }
  for (const key of [
    "mentionRate",
    "ownedPage",
    "exactPage",
    "citationCoverage",
  ] as const) {
    const m = ai.metrics[key];
    add(
      "AI visibility",
      key,
      m.value,
      m.numerator +
        "/" +
        m.denominator +
        " · last observation " +
        (ai.freshness ?? "unavailable"),
      ai.snapshotId,
    );
  }
  for (const [reason, count] of Object.entries(ai.excluded))
    if (count)
      add(
        "Excluded checks",
        reason,
        count,
        "Excluded from visibility measurements",
        ai.snapshotId,
      );
  for (const rival of ai.rivals)
    add("Competitors", rival, null, "Tracked competitor", ai.snapshotId);
  if (usage) {
    for (const row of usage.rows)
      add(
        "Provider usage",
        row.stage,
        row.spentMicros,
        (row.supplier ?? "Unknown") +
          " · USD millionths · " +
          row.units +
          " units · " +
          row.unknown +
          " unknown charges",
        row.lastRecordId,
      );
    add(
      "Provider usage",
      "Reserved",
      usage.outstanding.reservedMicros,
      "USD millionths currently held · estimates only",
    );
  } else
    add(
      "Provider usage",
      "Unavailable",
      null,
      "Additional permission required",
    );
  return { ...selected, generatedAt: content.generatedAt, rows };
}
export const reportOperations = [
  operation(
    "get_period_report",
    "Generate a private period report from saved data. Shareable fields only. Does not send or publish.",
    dates,
    "read",
    teamReport,
  ),
  operation(
    "get_cost_breakdown",
    "Read saved project provider charges and current reservations. Optional live lookup of DataForSEO balance requires provider access.",
    z.strictObject({ ...periodInput, live: z.boolean().optional() }),
    "read",
    async (c, { live, ...input }) =>
      costs(c, await period(c, input), live === true),
  ),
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
    async (c) => {
      const state = await notifications(c).get();
      return {
        ...preferences(state),
        recipients: { email: state.email, slack: state.slackTeam },
      };
    },
  ),
  mutation(
    "set_notification_settings",
    `Configure project notifications for this account. Set threshold to the minimum decline in Google Search Console impressions (%) from ${notificationThresholdMin} to ${notificationThresholdMax}, in whole numbers. Omit it for the default. Pass null for settings to inherit workspace defaults. Confirm the exact schedule and channels before enabling delivery.`,
    z.strictObject({
      settings: z.nullable(notificationSettings),
      expected: z
        .strictObject({
          inherited: z.boolean(),
          settings: notificationSettings,
        })
        .optional(),
      confirm: z.literal(true),
    }),
    "notifications",
    async (c, { settings, expected }) =>
      preferences(
        await notifications(c).save({ scope: "project", settings }, expected),
      ),
  ),
  mutation(
    "refresh_notifications",
    "Refresh article, publishing and Google connection alerts. Confirm authorization first. Existing subscribers may receive notifications.",
    z.strictObject({ confirm: z.literal(true) }),
    "notifications",
    async (c) => history(await notifications(c).refresh(), undefined),
  ),
];
