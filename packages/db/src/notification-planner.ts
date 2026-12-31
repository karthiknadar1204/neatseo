import { resourceId, type NotificationSettings } from "@repo/contracts";
import { and, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  googleAlerts,
  matchesThreshold,
  providerAlerts,
  searchAlerts,
  seoAlert,
  seoDelivery,
  thresholdAlerts,
} from "./alert-analysis";
import {
  alertEvents,
  deliveries,
  reportQueue,
  subscriptions,
} from "./notification-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { reportPipeline } from "./report-content";
import { settledThrough } from "./content-health";
import { day, earlier } from "./search-history";
import { reportSearch } from "./report-search";
import type { Tx } from "./tenant";

type Subscriber = typeof subscriptions.$inferSelect;
type Event = typeof alertEvents.$inferSelect;
type Notice = Pick<
  typeof deliveries.$inferInsert,
  "key" | "subject" | "body" | "alertIds"
>;
const week = 7 * day;
const channels = ["email", "slack"] as const;

export function reportArticle(key: string) {
  const [type, kind, id, run] = key.split(":");
  if (key.startsWith("immediate:content:publication:"))
    return resourceId.safeParse(run).data ?? null;
  if (type === "editorial") return kind ?? null;
  if (
    type !== "content" ||
    ![
      "review",
      "writer",
      "publication",
      "verification",
      "build",
      "live",
    ].includes(kind ?? "")
  )
    return null;
  return resourceId.safeParse(id).data ?? null;
}

export async function preferences(
  tx: Tx,
  scope: ProviderScope,
  userId: string | undefined,
) {
  return tx
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.workspaceId, scope.workspaceId),
        or(
          isNull(subscriptions.projectId),
          eq(subscriptions.projectId, scope.projectId),
        ),
        userId ? eq(subscriptions.userId, userId) : undefined,
      ),
    )
    .orderBy(desc(subscriptions.projectId));
}

export async function subscribers(tx: Tx, scope: ProviderScope) {
  const all = await preferences(tx, scope, undefined);
  return [...new Map(all.map((row) => [row.userId, row])).values()].filter(
    (r) => r.settings.email || r.settings.slack,
  );
}

export async function queueNotice(
  tx: Tx,
  scope: ProviderScope,
  recipient: Subscriber,
  notice: Notice,
) {
  for (const channel of channels) {
    if (!recipient.settings[channel]) continue;
    const row = { ...scope, ...notice, userId: recipient.userId, channel };
    await tx.insert(deliveries).values(row).onConflictDoNothing();
  }
}

type Pipeline = Awaited<ReturnType<typeof reportPipeline>>;
async function scanAlerts(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  content: Pipeline,
  recipients: Subscriber[],
) {
  const open = await tx
    .select()
    .from(alertEvents)
    .where(
      and(
        matches(scope, alertEvents),
        seoAlert,
        or(
          isNull(alertEvents.resolvedAt),
          eq(alertEvents.kind, "content-milestone"),
          gte(alertEvents.createdAt, new Date(now.getTime() - week)),
        ),
      ),
    );
  const collapse = content.issues.some(
    (issue) => issue.key === "content:health:collapse",
  );
  const thresholds = recipients.flatMap(({ settings }) =>
    settings.alerts && settings.threshold !== undefined
      ? [settings.threshold]
      : [],
  );
  const search = collapse
    ? []
    : await searchAlerts(
        tx,
        scope,
        content.observations,
        content.runs,
        open,
        now,
      );
  const publishing =
    content.site?.setup ||
    content.site?.content ||
    content.activity.length ||
    content.runs.length;
  const current: (Pick<Event, "key" | "kind" | "title" | "detail"> & {
    drop?: number;
  })[] = [
    ...content.issues,
    ...(await googleAlerts(tx, scope)),
    ...(publishing ? await providerAlerts(tx, scope) : []),
    ...search,
    ...(collapse ? [] : thresholdAlerts(content.observations, now, thresholds)),
  ];
  const ongoing: Event[] = [];
  for (const event of open) {
    if (event.resolvedAt) continue;
    const live = current.find((a) => a.key === event.key);
    if (!live) {
      await tx
        .update(alertEvents)
        .set({ resolvedAt: now })
        .where(eq(alertEvents.id, event.id));
      continue;
    }
    const drop = live.drop ?? null;
    if (
      live.detail !== event.detail ||
      live.title !== event.title ||
      event.drop !== drop
    ) {
      await tx
        .update(alertEvents)
        .set({ title: live.title, detail: live.detail, drop })
        .where(eq(alertEvents.id, event.id));
    }
    if (drop !== null) ongoing.push({ ...event, ...live, drop });
  }
  const fresh = current.filter(
    (a) =>
      !open.some(
        (e) =>
          e.key === a.key &&
          (!e.resolvedAt ||
            !a.kind.startsWith("content-") ||
            (a.kind === "content-search" && +now - +e.createdAt < week)),
      ),
  );
  if (!fresh.length) return ongoing;
  const inserted = await tx
    .insert(alertEvents)
    .values(
      fresh.map((a) => ({
        ...scope,
        key: a.key,
        title: a.title,
        detail: a.detail,
        drop: a.drop ?? null,
        kind: a.kind,
        resolvedAt: a.kind === "content-milestone" ? now : null,
        createdAt: now,
      })),
    )
    .returning();
  return [...ongoing, ...inserted];
}

async function queueAlerts(
  tx: Tx,
  scope: ProviderScope,
  subscriber: Subscriber,
  events: Event[],
) {
  if (!subscriber.settings.alerts || !events.length) return;
  const previous = await tx
    .select({ ids: deliveries.alertIds, key: deliveries.key })
    .from(deliveries)
    .where(
      and(
        matches(scope, deliveries),
        seoDelivery,
        eq(deliveries.userId, subscriber.userId),
        gte(deliveries.createdAt, subscriber.createdAt),
        sql`(cardinality(${deliveries.alertIds})>0 or ${deliveries.key} like 'editorial:%')`,
      ),
    );
  const sent = new Set(previous.flatMap((row) => row.ids));
  for (const event of events) {
    if (
      !event.kind.startsWith("content-") ||
      !matchesThreshold(event, subscriber.settings.threshold) ||
      (event.drop === null && event.createdAt < subscriber.createdAt) ||
      sent.has(event.id)
    )
      continue;
    if (
      event.kind === "content-review" &&
      previous.some(
        (d) => d.key === event.key.replace("content:review:", "editorial:"),
      )
    )
      continue;
    await queueNotice(tx, scope, subscriber, {
      key: event.key + ":" + event.id,
      subject: event.title,
      body: event.detail.slice(0, 800),
      alertIds: [event.id],
    });
  }
  const google = events.filter(
    (e) =>
      e.createdAt >= subscriber.createdAt &&
      !sent.has(e.id) &&
      !e.kind.startsWith("content-"),
  );
  if (!google.length) return;
  const alertIds = google.map((e) => e.id).sort();
  await queueNotice(tx, scope, subscriber, {
    key: "google:" + alertIds.join(","),
    subject: "Google connection alert",
    body: google
      .map((a) => a.title)
      .join(" · ")
      .slice(0, 800),
    alertIds,
  });
}

function period(date: Date, settings: NotificationSettings) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: settings.timeZone,
  }).format(date);
  const day = Date.parse(local) / 86400000;
  return settings.frequency === "weekly" ? Math.floor((day + 3) / 7) : day;
}

async function queueContent(
  tx: Tx,
  scope: ProviderScope,
  recipient: Subscriber,
  content: Pipeline,
  now: Date,
) {
  const { settings } = recipient;
  const { frequency } = settings;
  if (frequency === "off" || !content.site) return;
  const { activity, runs, summary } = content;
  const previous = period(now, settings) - 1;
  const eligible = (at: string | null) => {
    if (!at) return false;
    const date = new Date(at);
    if (date < recipient.createdAt || date > now) return false;
    return frequency === "immediate"
      ? +date >= +now - 2 * week
      : period(date, settings) === previous;
  };
  const research = activity.filter(
    (a) => a.status === "completed" && eligible(a.finishedAt),
  );
  const publications = runs.filter(
    (a) =>
      a.live === "live" && a.publication === "merged" && eligible(a.verifiedAt),
  );
  const queue = (key: string, subject: string, body: string) =>
    queueNotice(tx, scope, recipient, {
      key: frequency + ":content:" + key,
      subject,
      body: body.slice(0, 800),
      alertIds: [],
    });
  const backlog =
    summary.approved +
    " approved topics · " +
    summary.pendingReview +
    " awaiting review.";
  const immediate = frequency === "immediate";
  if (
    !research.length &&
    !publications.length &&
    (immediate ||
      (!summary.enabled && !(frequency === "weekly" && summary.setup.search)) ||
      period(recipient.createdAt, settings) > previous)
  )
    return;
  const prefix = frequency + ":content:";
  const keys = immediate
    ? [
        "first-publication",
        ...research.map((a) => prefix + a.section + ":" + a.id),
        ...publications.map((a) => prefix + "publication:" + a.id),
      ]
    : [prefix + previous];
  const queued = await tx
    .select({ key: deliveries.key })
    .from(deliveries)
    .where(
      and(
        matches(scope, deliveries),
        eq(deliveries.userId, recipient.userId),
        inArray(deliveries.key, keys),
      ),
    );
  if (immediate) {
    const sent = new Set(queued.map((r) => r.key));
    for (const item of research) {
      const key = item.section + ":" + item.id;
      if (sent.has(prefix + key)) continue;
      await queue(
        key,
        item.type + " completed",
        [item.detail, backlog].filter(Boolean).join(" · "),
      );
    }
    for (const page of publications) {
      const key = "publication:" + page.id;
      if (
        sent.has(prefix + key) ||
        (page.first && sent.has("first-publication"))
      )
        continue;
      await queue(key, "Publication verified", page.title + " · " + page.page);
    }
    return;
  }
  if (queued.length) return;
  const settled = settledThrough(now);
  const { search } = await reportSearch(tx, scope, {
    ...content.observations,
    history: content.observations.history.filter((d) => d.date <= settled),
  });
  const weekly = search?.daily.slice(-14) ?? [];
  const weekMetrics = (offset: number) => {
    const dates = weekly.slice(offset, offset + 7);
    const clicks = dates.reduce((sum, r) => sum + r.clicks, 0);
    const impressions = dates.reduce((sum, r) => sum + r.impressions, 0);
    return `${clicks} clicks and ${impressions} impressions`;
  };
  await queue(
    String(previous),
    frequency === "daily" ? "Daily content report" : "Weekly SEO summary",
    [
      research.length + " completed research and discovery runs",
      publications.length + " verified publications",
      backlog,
      frequency === "weekly" &&
      weekly.length === 14 &&
      search &&
      weekly[0]?.date === earlier(search.through, 13) &&
      search.through >= earlier(settled, 7)
        ? `Seven settled days through ${search.through} had ${weekMetrics(7)}, compared with ${weekMetrics(0)} the week before.`
        : null,
      search
        ? `${search.clicks} clicks and ${search.impressions} impressions over ${search.days} settled days through ${search.through}.`
        : null,
      summary.paused,
    ]
      .filter(Boolean)
      .join(" · "),
  );
}

export async function planNotifications(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  trigger: "timer" | "manual",
) {
  const lock = sql`hashtextextended(${scope.projectId},2)`;
  if (trigger === "manual") {
    await tx.execute(sql`select pg_advisory_xact_lock(${lock})`);
  } else {
    const { rows } = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(${lock}) as acquired`,
    );
    if (!rows[0]?.acquired) return;
  }
  const [pending] = await tx
    .select({ dueAt: reportQueue.dueAt, version: sql<string>`xmin::text` })
    .from(reportQueue)
    .where(matches(scope, reportQueue));
  if (trigger === "timer" && (!pending || pending.dueAt > now)) return;
  await tx.execute(sql`set local statement_timeout = '15s'`);
  const content = await reportPipeline(tx, scope, now);
  const recipients = await subscribers(tx, scope);
  const alerts = await scanAlerts(tx, scope, now, content, recipients);
  await tx.execute(sql`set local statement_timeout = default`);
  for (const recipient of recipients) {
    await queueAlerts(tx, scope, recipient, alerts);
    await queueContent(tx, scope, recipient, content, now);
  }
  const dueAt = new Date(
    now.getTime() + (recipients.length ? 15 * 60000 : 86400000),
  );
  if (!pending) {
    await tx
      .insert(reportQueue)
      .values({ ...scope, dueAt })
      .onConflictDoNothing();
    return;
  }
  await tx
    .update(reportQueue)
    .set({ dueAt })
    .where(
      and(matches(scope, reportQueue), sql`xmin::text=${pending.version}`),
    );
}
