import { createHmac, timingSafeEqual } from "node:crypto";
import { signalContext, type Database } from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod/mini";
import type { WorkflowControl } from "./workflows";

type Provider = "slack" | "notion";
type Delivery = { eventId: string; locations: string[] };
const timestamp = z.string().check(z.regex(/^\d{10}\.\d{6}$/));
const message = z.object({
  ts: z.optional(timestamp),
  thread_ts: z.optional(timestamp),
});
const slack = z.object({
  type: z.literal("event_callback"),
  team_id: z.string().check(z.regex(/^T[A-Z0-9]+$/)),
  event_id: z.string().check(z.regex(/^[A-Za-z0-9_-]{1,128}$/)),
  event: z.object({
    type: z.literal("message"),
    channel: z.string().check(z.regex(/^C[A-Z0-9]+$/)),
    channel_type: z.optional(z.literal("channel")),
    subtype: z.optional(z.string()),
    message: z.optional(message),
    previous_message: z.optional(message),
    deleted_ts: z.optional(timestamp),
    ts: z.optional(timestamp),
    thread_ts: z.optional(timestamp),
  }),
});
const verification = z.object({
  type: z.literal("url_verification"),
  challenge: z.string().check(z.minLength(1), z.maxLength(1024)),
});
const subscription = z.strictObject({
  verification_token: z.string().check(z.minLength(1), z.maxLength(1024)),
});
const notionId = z
  .string()
  .check(
    z.regex(/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i),
  );
const parent = z.nullish(z.object({ id: z.nullish(notionId) }));
const notion = z.object({
  id: notionId,
  type: z.string().check(z.regex(/^(page|database|data_source|comment)\./)),
  entity: z.object({ id: notionId }),
  data: z.optional(
    z.object({
      parent,
      old_parent: parent,
      previous_parent: parent,
      new_parent: parent,
      page_id: z.optional(notionId),
      database_id: z.optional(notionId),
    }),
  ),
});

function slackDelivery(payload: unknown): Delivery | null {
  const item = slack.safeParse(payload).data;
  if (!item) return null;
  const { event, team_id, event_id } = item;
  const original = event.message ?? event.previous_message;
  const root =
    event.thread_ts ??
    original?.thread_ts ??
    event.previous_message?.thread_ts ??
    event.deleted_ts ??
    original?.ts ??
    event.ts;
  if (!root) return null;
  const location = team_id + ":" + event.channel;
  return { eventId: event_id, locations: [location, location + ":" + root] };
}

function notionDelivery(payload: unknown): Delivery | null {
  const item = notion.safeParse(payload).data;
  if (!item) return null;
  const { data, entity, id } = item;
  const ids = [
    entity.id,
    data?.page_id,
    data?.database_id,
    data?.parent?.id,
    data?.old_parent?.id,
    data?.previous_parent?.id,
    data?.new_parent?.id,
  ];
  const locations = new Set(
    ids.flatMap((value) =>
      value ? [value.replaceAll("-", "").toLowerCase()] : [],
    ),
  );
  return { eventId: id, locations: [...locations] };
}

function verified(
  provider: Provider,
  secret: string,
  body: Buffer,
  headers: Headers,
) {
  const hmac = createHmac("sha256", secret);
  let hex: string | undefined;
  if (provider === "slack") {
    const time = headers.get("X-Slack-Request-Timestamp") ?? "";
    if (!/^\d+$/.test(time) || Math.abs(Date.now() / 1000 - Number(time)) > 300)
      return false;
    hmac.update("v0:" + time + ":");
    hex = /^v0=([a-f\d]{64})$/.exec(
      headers.get("X-Slack-Signature") ?? "",
    )?.[1];
  } else {
    hex = /^sha256=([a-fA-F\d]{64})$/.exec(
      headers.get("X-Notion-Signature") ?? "",
    )?.[1];
  }
  return (
    !!hex &&
    timingSafeEqual(hmac.update(body).digest(), Buffer.from(hex, "hex"))
  );
}

export function contextWebhooks(
  database: Database,
  env: Record<string, string | undefined>,
  workflows: WorkflowControl | undefined,
) {
  const app = new Hono();
  app.post("/:provider", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    const provider = c.req.param("provider");
    if (provider !== "notion" && provider !== "slack") return c.notFound();
    const raw = Buffer.from(await c.req.arrayBuffer());
    const secret =
      provider === "slack"
        ? env.CONTEXT_SLACK_SIGNING_SECRET
        : env.CONTEXT_NOTION_VERIFICATION_TOKEN;
    const handshake =
      provider === "notion" && !secret && !c.req.header("X-Notion-Signature");
    if (!secret && !handshake) return c.notFound();
    if (secret && !verified(provider, secret, raw, c.req.raw.headers))
      return c.body(null, 401);
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return c.body(null, 400);
    }
    if (handshake)
      return subscription.safeParse(payload).success
        ? c.body(null, 200)
        : c.notFound();
    if (provider === "slack") {
      const verify = verification.safeParse(payload).data;
      if (verify) return c.text(verify.challenge);
    }
    const delivery =
      provider === "slack" ? slackDelivery(payload) : notionDelivery(payload);
    if (!delivery) return c.body(null, 200);
    const sources = await signalContext(
      database,
      provider,
      delivery.eventId,
      delivery.locations,
    );
    for (const id of sources)
      void workflows
        ?.context?.(id)
        .catch(() =>
          console.warn(JSON.stringify({ event: "context_delivery_deferred" })),
        );
    return c.body(null, 200);
  });
  return app;
}
