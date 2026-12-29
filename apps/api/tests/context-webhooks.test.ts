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
const verification = key();
const app = contextWebhooks(
  db,
  {
    CONTEXT_SLACK_SIGNING_SECRET: key(),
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

test("A legacy Slack webhook is unavailable even with its old signing secret configured", async () => {
  const request = await app.request("/slack", {
    method: "POST",
    body: JSON.stringify({ type: "url_verification", challenge: randomUUID() }),
  });
  expect(request.status).toBe(404);
});

test("Notion signing checks the exact request bytes and limits unconfigured access to verification", async () => {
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
  expect(newer.previous).toBeUndefined();
  await finishContext(db, newer, current);
  await finishContext(db, lease, before);
  expect((await app.request("/notion", moved)).status).toBe(200);
  expect(await dueContext(db, source.id)).toEqual([]);
  const data = await context.get();
  expect(
    data.facts.filter((f) => f.status === "suggested").map((f) => f.text),
  ).toEqual(["Current details."]);
});

test("Signed comment updates coalesce by parent and preserve polling, while a missing parent forces discovery", async () => {
  const context = await project();
  const page = randomUUID();
  const block = randomUUID();
  const root = page.replaceAll("-", "");
  const target = block.replaceAll("-", "");
  const before = snapshot(root, "https://www.notion.so/" + root);
  before.eventIds = [root, target];
  await context.connect(
    "notion",
    { userId: owner.id, accountId: randomUUID() },
    [before],
  );
  const source = (await context.get()).sources.find(
    (s) => s.provider === "notion",
  );
  if (!source) throw Error("Missing source");
  async function deliver(type: string, parent?: { type: string; id: string }) {
    const payload = notionRequest({
      id: randomUUID(),
      type,
      entity: { id: randomUUID(), type: "comment" },
      data: { page_id: page, parent, discussion_id: randomUUID() },
    });
    expect((await app.request("/notion", payload)).status).toBe(200);
  }
  async function claim(id: string) {
    const [job] = await dueContext(db, id);
    if (!job) throw Error("Missing context job");
    const lease = await claimContext(db, job, vault);
    if (!lease) throw Error("Missing context lease");
    return lease;
  }
  await deliver("comment.created", { id: block, type: "block" });
  const first = await claim(source.id);
  expect(first.previous?.notionCommentTargets).toEqual([target]);
  await deliver("comment.updated", { id: block, type: "block" });
  await deliver("comment.deleted", { id: page, type: "page" });
  const second = await claim(source.id);
  expect(second.previous?.notionCommentTargets).toEqual([target, root]);
  await finishContext(db, second, { ...before, incremental: true });
  const current = (await context.get()).sources.find((s) => s.id === source.id);
  expect(current?.nextAt).toBe(source.nextAt);
  await deliver("comment.updated");
  const discovery = await claim(source.id);
  expect(discovery.previous).toBeUndefined();
});
