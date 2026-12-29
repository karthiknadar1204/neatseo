import { createHmac, timingSafeEqual } from "node:crypto";
import { signalContext, type Database } from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod/mini";
import type { WorkflowControl } from "./workflows";

type Delivery = {
  eventId: string;
  locations: string[];
  commentTargets?: string[];
};
const subscription = z.strictObject({
  verification_token: z.string().check(z.minLength(1), z.maxLength(1024)),
});
const notionId = z
  .string()
  .check(
    z.regex(/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i),
  );
const parent = z.nullish(
  z.object({ id: z.nullish(notionId), type: z.nullish(z.string()) }),
);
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
  const compact = (value: string) => value.replaceAll("-", "").toLowerCase();
  const locations = new Set(
    ids.flatMap((value) => (value ? [compact(value)] : [])),
  );
  const target = data?.parent;
  const commentTargets =
    ["comment.created", "comment.updated", "comment.deleted"].includes(
      item.type,
    ) &&
    (target?.type === "block" || target?.type === "page") &&
    target.id &&
    data?.page_id &&
    (target.type === "block" || compact(target.id) === compact(data.page_id))
      ? [compact(target.id)]
      : undefined;
  return {
    eventId: id,
    locations: [...locations],
    commentTargets,
  };
}

function verified(secret: string, body: Buffer, headers: Headers) {
  const hex = /^sha256=([a-fA-F\d]{64})$/.exec(
    headers.get("X-Notion-Signature") ?? "",
  )?.[1];
  return (
    !!hex &&
    timingSafeEqual(
      createHmac("sha256", secret).update(body).digest(),
      Buffer.from(hex, "hex"),
    )
  );
}

export function contextWebhooks(
  database: Database,
  env: Record<string, string | undefined>,
  workflows: WorkflowControl | undefined,
) {
  const app = new Hono();
  app.post("/notion", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    const raw = Buffer.from(await c.req.arrayBuffer());
    const secret = env.CONTEXT_NOTION_VERIFICATION_TOKEN;
    if (secret && !verified(secret, raw, c.req.raw.headers))
      return c.body(null, 401);
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return c.body(null, 400);
    }
    if (!secret)
      return subscription.safeParse(payload).success
        ? c.body(null, 200)
        : c.notFound();
    const delivery = notionDelivery(payload);
    if (!delivery) return c.body(null, 200);
    const sources = await signalContext(
      database,
      "notion",
      delivery.eventId,
      delivery.locations,
      delivery.commentTargets,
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
