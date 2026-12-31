import { can, type NotificationSettings } from "@repo/contracts";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { articleRuns, latestManuscript } from "./article-schema";
import { user } from "./auth-schema";
import { saveReceipt } from "./checkpoint";
import type { Database } from "./index";
import { verifiedSite } from "./inventory";
import {
  matchesThreshold,
  providerAlerts,
  seoAlert,
  seoDelivery,
} from "./alert-analysis";
import {
  planNotifications,
  preferences,
  reportArticle,
} from "./notification-planner";
import { alertEvents, deliveries } from "./notification-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { readSlackConfig, sendSlack } from "./slack";
import { tenant, type Tx } from "./tenant";
import { memberships, projects, workspaces } from "./workspace-schema";

export function deliveryConfig(
  env: Record<string, string | undefined>,
  origin: string,
  vaultKey: string | undefined,
) {
  const inbox = env.REPORT_INBOX_URL;
  const key = env.RESEND_API_KEY;
  const from = env.REPORT_FROM_EMAIL;
  if (
    inbox &&
    (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/emails$/.test(inbox) ||
      !["localhost", "127.0.0.1"].includes(new URL(origin).hostname))
  )
    throw new Error("Invalid local inbox");
  const mail = inbox
    ? { url: inbox, key: null, from: "reports@neatseo.invalid" }
    : key && from
      ? { url: "https://api.resend.com/emails", key, from }
      : null;
  return {
    origin,
    vaultKey,
    mail,
    email: !!mail,
    slack: !!vaultKey && !!readSlackConfig(env),
  };
}
type Config = ReturnType<typeof deliveryConfig>;
type Job = ProviderScope & { actorId: string; deliveryId: string | null };
type Notice = typeof deliveries.$inferSelect;
type Receipt = Awaited<ReturnType<typeof sendSlack>>;
function quiet(s: NotificationSettings, now: Date) {
  const { quietStart: start, quietEnd: end, timeZone } = s;
  if (!start || !end) return false;
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    hourCycle: "h23",
  }).format(now);
  return start < end
    ? time >= start && time < end
    : time >= start || time < end;
}

async function eligible(tx: Tx, scope: ProviderScope, row: Notice) {
  const [current] = await tx
    .select({
      email: user.email,
      project: projects.name,
      owner: workspaces.ownerId,
      member: memberships.role,
    })
    .from(projects)
    .innerJoin(user, eq(user.id, row.userId))
    .innerJoin(workspaces, eq(workspaces.id, projects.workspaceId))
    .leftJoin(
      memberships,
      and(
        eq(memberships.workspaceId, projects.workspaceId),
        eq(memberships.userId, row.userId),
      ),
    )
    .where(
      and(
        eq(projects.workspaceId, scope.workspaceId),
        eq(projects.id, scope.projectId),
        eq(user.emailVerified, true),
        sql`(${workspaces.ownerId}=${row.userId} or exists(select from project_access where workspace_id=${scope.workspaceId} and project_id=${scope.projectId} and user_id=${row.userId}))`,
      ),
    );
  if (!current) return;
  const role =
    current.owner === row.userId ? ("owner" as const) : current.member;
  if (!role) return;
  const preference = (await preferences(tx, scope, row.userId)).at(-1);
  if (!preference?.settings[row.channel]) return;
  const { settings } = preference;
  let { subject, body } = row;
  let article = reportArticle(row.key);
  if (
    row.key === "first-publication" ||
    row.key.startsWith("content:") ||
    row.key.includes(":content:")
  ) {
    const site = await verifiedSite(tx, scope);
    if (!site) return;
    if (row.key.startsWith("content:provider:")) {
      const missing = await providerAlerts(tx, scope);
      if (!missing.some((p) => row.key.startsWith(p.key + ":"))) return;
    }
    const first = row.key === "first-publication";
    if (first || row.key.startsWith("immediate:content:publication:")) {
      const [live] = await tx
        .select({ id: articleRuns.id })
        .from(articleRuns)
        .where(
          and(
            matches(scope, articleRuns),
            first
              ? sql`context#>>'{publication,live,first}'='true'`
              : eq(articleRuns.id, row.key.split(":")[3]!),
            sql`input#>>'{profile,url}'=${site.url} and context#>>'{publication,view,status}'='merged' and context#>>'{publication,live,status}'='live'`,
          ),
        )
        .limit(1);
      if (!live) return;
      article = live.id;
    }
  }
  if (row.key.startsWith("editorial:")) {
    const [, id, version] = row.key.split(":");
    if (!settings.alerts || !id || !version) return;
    const [waiting] = await tx
      .select({ id: articleRuns.id })
      .from(articleRuns)
      .where(
        and(
          matches(scope, articleRuns),
          eq(articleRuns.id, id),
          latestManuscript,
          eq(articleRuns.requesterId, row.userId),
          eq(articleRuns.status, "completed"),
          sql`${articleRuns.editorial}->>'state' in ('ready','blocked') and (${articleRuns.editorial}#>>'{revisions,-1,revision}')::int=${Number(version)}`,
        ),
      );
    if (!waiting) return;
  } else if (row.alertIds.length) {
    if (!settings.alerts) return;
    const active = await tx
      .select({
        key: alertEvents.key,
        kind: alertEvents.kind,
        drop: alertEvents.drop,
        title: alertEvents.title,
        detail: alertEvents.detail,
      })
      .from(alertEvents)
      .where(
        and(
          matches(scope, alertEvents),
          seoAlert,
          inArray(alertEvents.id, row.alertIds),
          row.key === "first-publication" ||
            row.key.startsWith("immediate:content:publication:")
            ? eq(alertEvents.kind, "publication")
            : row.key.startsWith("content:search:milestone:")
              ? eq(alertEvents.kind, "content-milestone")
              : isNull(alertEvents.resolvedAt),
        ),
      );
    if (active.length !== row.alertIds.length) return;
    if (!active.every((event) => matchesThreshold(event, settings.threshold)))
      return;
    const [search] = active;
    if (search?.kind === "content-search") {
      subject = search.title;
      body = search.detail.slice(0, 800);
    }
  } else if (!row.key.startsWith(settings.frequency + ":content:")) return;
  return { ...current, settings, article, role, subject, body };
}

async function claim(tx: Tx, scope: ProviderScope, id: string, config: Config) {
  const test = and(
    matches(scope, deliveries),
    eq(deliveries.id, id),
    sql`${deliveries.dueAt}<=now()`,
  );
  const [job] = await tx
    .select({ notice: deliveries, seo: sql<boolean>`${seoDelivery}` })
    .from(deliveries)
    .where(test)
    .for("update", { skipLocked: true });
  if (!job || !["pending", "sending"].includes(job.notice.status)) return;
  const row = job.notice;
  const update = tx.update(deliveries);
  if (row.status === "sending") {
    await update
      .set({
        status: "uncertain",
        reason: "No receipt. Verify with the provider before retrying.",
      })
      .where(test);
    return;
  }
  const current = job.seo ? await eligible(tx, scope, row) : null;
  if (!current) {
    await update
      .set({
        status: "suppressed",
        reason: "Access, preferences or alert status changed",
      })
      .where(test);
    return;
  }
  if (quiet(current.settings, new Date())) {
    await update
      .set({ dueAt: sql`now()+interval '1 minute'`, reason: "Quiet hours" })
      .where(test);
    return;
  }
  if (!config[row.channel]) {
    await update
      .set({ status: "failed", reason: "Delivery channel unavailable" })
      .where(test);
    return;
  }
  await update
    .set({
      status: "sending",
      reason: null,
      dueAt: sql`now()+interval '2 minutes'`,
    })
    .where(test);
  const link = new URL("/reports", config.origin);
  link.searchParams.set("workspace", scope.workspaceId);
  link.searchParams.set("project", scope.projectId);
  const { article, role } = current;
  const needsConnection =
    row.key.startsWith("google:") || row.key.startsWith("content:provider:");
  if (
    role === "viewer" ||
    (article && role !== "owner") ||
    (needsConnection && !can(role, "connections.manage"))
  ) {
    link.searchParams.set("tab", row.alertIds.length ? "alerts" : "content");
  } else if (article) {
    link.pathname = "/articles/" + article;
    link.searchParams.set(
      "tab",
      row.key.startsWith("editorial:") || row.key.startsWith("content:review:")
        ? "review"
        : "activity",
    );
  } else if (row.key.startsWith("google:")) {
    link.pathname = "/settings/google";
  } else if (row.key.startsWith("content:provider:")) {
    link.pathname = "/settings/connections";
  } else if (row.key.startsWith("content:search:")) {
    link.pathname = "/analytics";
  } else if (row.key.startsWith("content:research:")) {
    link.pathname = "/queue";
    link.searchParams.set("section", "research");
  } else if (row.key.startsWith("content:")) {
    link.pathname = "/queue";
  } else if (
    row.key === "first-publication" ||
    row.key.startsWith("immediate:content:")
  ) {
    link.pathname = "/dashboard";
    link.searchParams.set("section", "activity");
  } else if (row.key.includes(":content:")) {
    link.searchParams.set("tab", "content");
  } else if (row.alertIds.length) link.searchParams.set("tab", "alerts");
  const project = current.project.replace(/[\r\n]/g, " ");
  return {
    id,
    channel: row.channel,
    userId: row.userId,
    email: current.email,
    subject: project + " · " + current.subject,
    text: current.body,
    url: link.href,
    review: null,
  };
}
type Message = NonNullable<Awaited<ReturnType<typeof claim>>>;
async function sendEmail(config: Config, message: Message): Promise<Receipt> {
  const mail = config.mail;
  if (!mail) return { status: "failed", reason: "Email unavailable" };
  const headers = new Headers({
    "Content-Type": "application/json",
    "Idempotency-Key": "neatseo/" + message.id,
  });
  if (mail.key) headers.set("Authorization", "Bearer " + mail.key);
  const manage = new URL(message.url);
  manage.pathname = "/reports";
  manage.searchParams.delete("article");
  manage.searchParams.delete("section");
  manage.searchParams.delete("view");
  manage.searchParams.delete("report");
  manage.searchParams.delete("delivery");
  manage.searchParams.set("tab", "preferences");
  try {
    const response = await fetch(mail.url, {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        from: mail.from,
        to: [message.email],
        subject: message.subject,
        text:
          message.text +
          "\n\nOpen in Neatseo\n" +
          message.url +
          "\n\nManage notifications or unsubscribe\n" +
          manage.href,
        tags: [{ name: "delivery", value: message.id }],
      }),
    });
    if (response.ok) {
      const body: { id?: string } = await response.json();
      if (
        typeof body.id === "string" &&
        body.id.length > 0 &&
        body.id.length <= 200
      )
        return { status: "sent", externalId: body.id };
    }
    if (
      response.status >= 400 &&
      response.status < 500 &&
      ![408, 409].includes(response.status)
    )
      return {
        status: "failed",
        reason: "Email rejected (HTTP " + response.status + ")",
      };
  } catch {
    return { status: "uncertain", reason: "Awaiting provider confirmation" };
  }
  return { status: "uncertain", reason: "Awaiting provider confirmation" };
}

async function processJob(db: Database, config: Config, job: Job) {
  const { workspaceId, projectId, actorId, deliveryId } = job;
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(db, { id: actorId, name: "", email: "" });
  const message = await scoped(
    workspaceId,
    projectId,
    deliveryId ? "write" : "read",
    async (tx, role) => {
      if (role !== "owner") return;
      if (deliveryId) return claim(tx, scope, deliveryId, config);
      await planNotifications(tx, scope, new Date(), "timer");
    },
  );
  if (!message) return;
  const receipt =
    message.channel === "email"
      ? await sendEmail(config, message)
      : await sendSlack(db, config.vaultKey, {
          ...scope,
          ...message,
          text: message.subject + "\n" + message.text,
        });
  await saveReceipt(() =>
    scoped(workspaceId, projectId, "read", (tx) =>
      tx
        .update(deliveries)
        .set(
          receipt.status === "sent"
            ? { ...receipt, sentAt: new Date() }
            : receipt,
        )
        .where(
          and(
            matches(scope, deliveries),
            eq(deliveries.id, message.id),
            eq(deliveries.status, "sending"),
          ),
        ),
    ),
  );
}

export async function dispatchNotifications(
  database: Database,
  config: Config,
) {
  const { rows } = await database.db.execute<Job>(
    sql`select * from neatseo.notification_work()`,
  );
  const failures: unknown[] = [];
  for (const job of rows) {
    try {
      await processJob(database, config, job);
    } catch (e) {
      failures.push(e);
    }
  }
  if (failures.length)
    throw new AggregateError(failures, "Notification dispatch failed");
  return rows.length;
}
