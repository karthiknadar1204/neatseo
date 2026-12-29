import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { ContextRead } from "@repo/contracts";
import {
  authSchema,
  businessContext,
  claimContext,
  dueContext,
  finishContext,
  openDatabase,
  siteService,
  workspaceService,
} from "@repo/db";
import { contextWebhooks } from "../src/context-webhooks";
import { localDatabase } from "./workflow-recovery/local";

const { config, sql } = localDatabase();
const db = openDatabase(config);
const key = () => randomBytes(32).toString("base64");
const vault = key();
const signing = key();
const verification = key();
const app = contextWebhooks(
  db,
  {
    CONTEXT_SLACK_SIGNING_SECRET: signing,
    CONTEXT_NOTION_VERIFICATION_TOKEN: verification,
  },
  undefined,
);
const owner = {
  id: randomUUID(),
  email: randomUUID() + "@example.org",
  emailVerified: true,
  name: "Owner",
  createdAt: new Date(),
};
const account = workspaceService(db, owner);
beforeAll(async () => {
  await db.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await sql`delete from "user" where id=${owner.id}`;
  await Promise.all([db.close(), sql.close()]);
});

function slackRequest(payload: unknown, age: number) {
  const time = Math.floor(Date.now() / 1000) - age;
  const body = JSON.stringify(payload, null, 2);
  const signature = createHmac("sha256", signing)
    .update("v0:" + time + ":" + body)
    .digest("hex");
  return {
    method: "POST",
    headers: {
      "X-Slack-Signature": "v0=" + signature,
      "X-Slack-Request-Timestamp": String(time),
    },
    body,
  };
}
function notionRequest(payload: unknown) {
  const body = JSON.stringify(payload, null, 2);
  const signature = createHmac("sha256", verification)
    .update(body)
    .digest("hex");
  return {
    method: "POST",
    headers: { "X-Notion-Signature": "sha256=" + signature },
    body,
  };
}
type Snapshot = Extract<ContextRead, { passages: unknown }>;
async function project() {
  const workspaceId = (await account.createWorkspace("Context")).id;
  const projectId = (await account.createProject(workspaceId, "Signals")).id;
  const hostname = randomUUID() + ".example.org";
  const site = siteService(db, owner, workspaceId, projectId);
  await site.add({ url: "https://" + hostname + "/" });
  await site.issue({ method: "dns", hostname });
  await sql`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`;
  return businessContext(db, owner, { workspaceId, projectId }, vault);
}

function snapshot(externalId: string, url: string): Snapshot {
  return {
    externalId,
    url,
    status: "ok",
    account: owner.name,
    accountId: owner.id,
    title: externalId,
    author: null,
    modifiedAt: new Date().toISOString(),
    passages: [{ location: "summary", text: "Reviewed details." }],
    cursor: null,
  };
}

test("Signing uses the exact request bytes and rejects stale Slack challenges, altered events and unconfigured providers", async () => {
  const challenge = { type: "url_verification", challenge: randomUUID() };
  const valid = slackRequest(challenge, 0);
  expect(await (await app.request("/slack", valid)).text()).toBe(
    challenge.challenge,
  );
  for (const invalid of [
    slackRequest(challenge, 360),
    slackRequest(challenge, -360),
    { ...valid, body: JSON.stringify(challenge) },
  ]) {
    expect((await app.request("/slack", invalid)).status).toBe(401);
  }
  const signed = notionRequest({
    type: "page.content_updated",
    id: randomUUID(),
    entity: { id: randomUUID() },
  });
  expect(
    (await app.request("/notion", { ...signed, body: signed.body + " " }))
      .status,
  ).toBe(401);
  expect(
    (await app.request("/notion", { method: "POST", body: signed.body }))
      .status,
  ).toBe(401);
  const empty = contextWebhooks(db, {}, undefined);
  expect((await empty.request("/slack", valid)).status).toBe(404);
  expect((await empty.request("/notion", signed)).status).toBe(404);
  const verify = await empty.request("/notion", {
    method: "POST",
    body: JSON.stringify({ verification_token: verification }),
  });
  expect(verify.status).toBe(200);
  expect(await verify.text()).toBe("");
  const signedSetup = await empty.request(
    "/notion",
    notionRequest({ verification_token: verification }),
  );
  expect(signedSetup.status).toBe(200);
  expect(await signedSetup.text()).toBe("");
});

test("Slack edits and reply deletions activate the selected channel and thread once while unrelated messages stay out", async () => {
  const context = await project();
  const team = "T" + randomBytes(5).toString("hex").toUpperCase();
  const channel = "C" + randomBytes(5).toString("hex").toUpperCase();
  const original = "1701234567.123456";
  const reply = "1701234568.123456";
  const other = "1701234569.123456";
  const url = "https://studio.slack.com/archives/" + channel;
  const scope = team + ":" + channel;
  const thread = (ts: string) =>
    snapshot(scope + ":" + ts, url + "/p" + ts.replace(".", ""));
  await context.connect(
    "slack",
    { userId: owner.id, accountId: randomUUID() },
    [snapshot(scope, url), thread(original), thread(other)],
  );
  const sources = (await context.get()).sources.filter(
    (s) => s.provider === "slack",
  );
  expect(sources).toHaveLength(3);
  const selected = sources.find((s) => s.title === scope + ":" + original);
  const unrelated = sources.find((s) => s.title === scope + ":" + other);
  const whole = sources.find((s) => s.title === scope);
  if (!selected || !unrelated || !whole)
    throw new Error("Missing Slack selection");
  const event = {
    type: "message",
    channel,
    channel_type: "channel",
    ts: other,
    subtype: "message_changed",
    message: { thread_ts: original, ts: reply, text: "Unverified €99 price" },
  };
  const envelope = {
    type: "event_callback",
    team_id: team,
    event_id: randomUUID(),
    event,
  };
  for (const ignored of [
    { ...event, channel_type: "im" },
    { ...event, channel: "D123" },
    { ...event, type: "reaction_added" },
  ]) {
    const request = slackRequest({ ...envelope, event: ignored }, 0);
    expect((await app.request("/slack", request)).status).toBe(200);
  }
  expect(await dueContext(db, whole.id)).toEqual([]);
  const signed = slackRequest(envelope, 0);
  expect((await app.request("/slack", signed)).status).toBe(200);
  const jobs = await dueContext(db, selected.id);
  expect(jobs).toHaveLength(1);
  expect(await dueContext(db, whole.id)).toHaveLength(1);
  expect(await dueContext(db, unrelated.id)).toEqual([]);
  expect((await app.request("/slack", signed)).status).toBe(200);
  expect(await dueContext(db, selected.id)).toEqual(jobs);
  expect(JSON.stringify(await context.get())).not.toContain("Unverified");
  await context.control(whole.id, "pause");
  const deleted = slackRequest(
    {
      ...envelope,
      event_id: randomUUID(),
      event: {
        type: "message",
        subtype: "message_deleted",
        channel,
        deleted_ts: reply,
        previous_message: event.message,
      },
    },
    0,
  );
  expect((await app.request("/slack", deleted)).status).toBe(200);
  expect(await dueContext(db, selected.id)).not.toEqual(jobs);
  expect(await dueContext(db, whole.id)).toEqual([]);
  expect(await dueContext(db, unrelated.id)).toEqual([]);
});

test("A Notion block comment and an older move delivery trigger a fresh read, invalidate stale work and deduplicate retries", async () => {
  const context = await project();
  const page = randomUUID().replaceAll("-", "");
  const child = randomUUID();
  const before = snapshot(page, "https://www.notion.so/" + page);
  before.eventIds = [child.replaceAll("-", "")];
  await context.connect(
    "notion",
    { userId: owner.id, accountId: randomUUID() },
    [before],
  );
  const source = (await context.get()).sources.find(
    (s) => s.provider === "notion",
  );
  if (!source) throw new Error("Missing Notion selection");
  const comment = notionRequest({
    id: randomUUID(),
    type: "comment.updated",
    timestamp: new Date().toISOString(),
    entity: { id: randomUUID() },
    data: { page_id: child, parent: { id: randomUUID(), type: "block" } },
  });
  expect((await app.request("/notion", comment)).status).toBe(200);
  const [first] = await dueContext(db, source.id);
  if (!first) throw new Error("Expected a scheduled read");
  const lease = await claimContext(db, first, vault);
  if (!lease) throw new Error("Expected the first lease");
  const moved = notionRequest({
    id: randomUUID(),
    type: "page.moved",
    timestamp: new Date(0).toISOString(),
    entity: { id: randomUUID() },
    data: { old_parent: { id: child }, parent: { id: randomUUID() } },
  });
  expect((await app.request("/notion", moved)).status).toBe(200);
  const [second] = await dueContext(db, source.id);
  if (!second) throw new Error("Expected a replacement read");
  const newer = await claimContext(db, second, vault);
  if (!newer) throw new Error("Missing replacement lease");
  const current = {
    ...before,
    passages: [{ location: "summary", text: "Current details." }],
  };
  await finishContext(db, newer, current, vault);
  await finishContext(db, lease, before, vault);
  expect((await app.request("/notion", moved)).status).toBe(200);
  expect(await dueContext(db, source.id)).toEqual([]);
  const data = await context.get();
  expect(
    data.facts.filter((f) => f.status === "suggested").map((f) => f.text),
  ).toEqual(["Current details."]);
});
