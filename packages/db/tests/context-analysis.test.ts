import { afterAll, beforeAll, test, expect } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultAutomationModel,
  type ContextPassage,
  type ContextRead,
  type ContextReceipt,
} from "@repo/contracts";
import {
  openDatabase,
  workspaceService,
  siteService,
  authSchema,
  contextPages,
  analyzeContext,
  businessContext,
  claimContext,
  resumeContext,
  dueContext,
  finishContext,
} from "../src";
import { connect } from "../src/connection";
import { contextDigest, readSources } from "../src/context-store";
import { contextBatch } from "../src/context-analysis";
import {
  contextPassageId,
  contextRules,
  discussionInputs,
} from "../src/context-analysis-claims";
import { required, tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Context analysis tests require local PostgreSQL");
const db = openDatabase(config);
const admin = connect(DATABASE_URL_UNPOOLED, 1);
const owner = {
  id: randomUUID(),
  name: "Analyst",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const vault = randomBytes(32).toString("base64");
const workspace = workspaceService(db, owner);
beforeAll(async () => {
  await db.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await admin`delete from "user" where id=${owner.id}`;
  await Promise.all([db.close(), admin.close()]);
});

async function selection() {
  const workspaceId = (await workspace.createWorkspace("Customer context")).id;
  const projectId = (
    await workspace.createProject(workspaceId, "Subscriptions")
  ).id;
  const site = siteService(db, owner, workspaceId, projectId);
  await site.add({ url: "https://pricing.example.org/" });
  await site.issue({ method: "dns", hostname: "pricing.example.org" });
  await admin`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
  const service = businessContext(db, owner, { workspaceId, projectId }, vault);
  const item: Extract<ContextRead, { passages: unknown }> = {
    status: "ok",
    account: owner.email,
    accountId: owner.id,
    externalId: randomUUID(),
    url: "https://www.notion.so/" + randomUUID().replaceAll("-", ""),
    title: "Plans",
    author: owner.name,
    modifiedAt: new Date().toISOString(),
    cursor: null,
    passages: [
      { location: "Plans", text: "The Plus plan includes 50 invoices." },
    ],
  };
  await service.connect(
    "notion",
    { userId: owner.id, accountId: randomUUID() },
    [item],
  );
  const source = required(
    (await service.get()).sources.find((s) => s.provider === "notion"),
  );
  await service.control(source.id, "sync");
  const job = required((await dueContext(db, source.id))[0]);
  const lease = required(await claimContext(db, job, vault));
  return { service, source, lease, item };
}

test("An interrupted read rechecks access, resumes committed pages and discards its encrypted checkpoint after success", async () => {
  const { service, source, lease, item } = await selection();
  const endpoint =
    "https://api.notion.com/v1/blocks/" +
    item.externalId +
    "/children?page_size=100";
  const first = contextPages(db, lease.job, vault);
  const initial = await first.read(endpoint, undefined, "v1");
  expect(initial.page).toBeUndefined();
  const privatePage = {
    results: [{ text: "Edited pricing from private evidence" }],
    next_cursor: randomUUID(),
  };
  await first.save(required(initial.id), privatePage);
  const [saved] =
    await admin`select sync->>'checkpoint' as checkpoint from context_sources where id=${source.id}`;
  expect(saved?.checkpoint).toBeTruthy();
  expect(saved?.checkpoint).not.toContain(privatePage.results[0]!.text);
  expect(await dueContext(db, source.id)).toHaveLength(0);
  const replay = required(await resumeContext(db, lease.job, vault));
  expect(replay).toEqual(lease);
  if ("committed" in replay) throw new Error("Expected an active import");
  const cached = contextPages(db, replay.job, vault);
  expect((await cached.read(endpoint, undefined, "v1")).page).toEqual(
    privatePage,
  );
  await admin`update context_sources set next_at=now()-interval '1 second' where id=${source.id}`;
  const next = required(
    await claimContext(
      db,
      required((await dueContext(db, source.id))[0]),
      vault,
    ),
  );
  await expect(first.read(endpoint, undefined, "v1")).rejects.toThrow(
    "superseded",
  );
  expect(await resumeContext(db, lease.job, vault)).toBeNull();
  const resumed = contextPages(db, next.job, vault);
  expect((await resumed.read(endpoint, undefined, null)).page).toBeUndefined();
  expect((await resumed.read(endpoint, undefined, "v1")).page).toEqual(
    privatePage,
  );
  expect((await resumed.read(endpoint, undefined, "v2")).page).toBeUndefined();
  await finishContext(db, next, item);
  expect(await resumeContext(db, next.job, vault)).toEqual({
    committed: { ...next.job, generation: next.job.generation + 1 },
  });
  expect(
    await analyzeContext(
      db,
      { ...next.job, generation: next.job.generation + 1 },
      vault,
    ),
  ).toEqual({ more: false });
  const [final] =
    await admin`select sync from context_sources where id=${source.id}`;
  expect(final?.sync.checkpoint).toBeUndefined();
  expect(final?.sync.requests).toBe(3);
  expect(final?.sync.analysis).toBeUndefined();
  expect(
    (await service.get()).facts.filter(
      (f) => f.text === item.passages[0]?.text,
    ),
  ).toHaveLength(1);
});

test("Consent without a verified route leaves extraction waiting and an access change blocks pending page reads", async () => {
  const { service, source, lease, item } = await selection();
  await finishContext(db, lease, item);
  await admin`update context_sources set sync=jsonb_set(sync,'{ai}',${JSON.stringify(defaultAutomationModel)}::text::jsonb) where id=${source.id}`;
  const committed = { ...lease.job, generation: lease.job.generation + 1 };
  expect(await analyzeContext(db, committed, vault)).toEqual({ more: false });
  const [saved] =
    await admin`select sync->'analysis' as analysis from context_sources where id=${source.id}`;
  expect(saved?.analysis).toMatchObject({
    status: "waiting",
    pending: 1,
    receipts: [],
    results: {},
  });
  await service.control(source.id, "sync");
  const job = required((await dueContext(db, source.id))[0]);
  const next = required(await claimContext(db, job, vault));
  const pages = contextPages(db, next.job, vault);
  await service.control(source.id, "pause");
  expect(await resumeContext(db, next.job, vault)).toBeNull();
  await expect(pages.read(item.url, undefined, "v1")).rejects.toThrow(
    "superseded",
  );
  await expect(pages.save("old", {})).rejects.toThrow("superseded");
});

test("Only a changed discussion becomes pending when the body and an unrelated thread are cached", async () => {
  const { service, source, lease, item } = await selection();
  const root = {
    location: "Question",
    kind: "feedback",
    stage: "discussion",
    discussionId: randomUUID(),
    messageId: randomUUID(),
    text: "Which plan includes invoices?",
  } as const;
  const reply = {
    ...root,
    location: "Response",
    text: "Plus includes invoices.",
    messageId: randomUUID(),
    reply: true,
  };
  item.passages.push(root, reply, {
    ...root,
    location: "Other",
    discussionId: randomUUID(),
    messageId: randomUUID(),
    text: "Approved.",
  });
  await finishContext(db, lease, item);
  await admin`update context_sources set sync=sync||${JSON.stringify({ ai: defaultAutomationModel, discussions: true })}::text::jsonb where id=${source.id}`;
  const { workspaceId, projectId } = lease.job;
  const rows = await tenant(db, owner).scoped(
    workspaceId,
    projectId,
    "read",
    (tx) => readSources(tx, { workspaceId, projectId }),
  );
  const row = required(rows.find((s) => s.id === source.id));
  const threads = discussionInputs(row, item.passages);
  expect(threads).toHaveLength(2);
  const body = contextPassageId(defaultAutomationModel, item.passages[0]!);
  const keys = threads.map((t) =>
    contextPassageId(defaultAutomationModel, t.passage),
  );
  const work = new Map<string, ContextPassage>([
    [body, item.passages[0]!],
    [keys[0]!, threads[0]!.passage],
  ]);
  expect([...contextBatch(source.id, work, [], false).batch.keys()]).toEqual([
    body,
  ]);
  const results = Object.fromEntries([body, ...keys].map((id) => [id, []]));
  const analysis = {
    rules: contextRules,
    model: defaultAutomationModel.model,
    status: "complete",
    pending: 0,
    receipts: [],
    results,
  };
  await admin`update context_sources set sync=jsonb_set(sync,'{analysis}',${JSON.stringify(analysis)}::text::jsonb) where id=${source.id}`;
  const refresh = async () => {
    await service.control(source.id, "sync");
    const next = required(
      await claimContext(
        db,
        required((await dueContext(db, source.id))[0]),
        vault,
      ),
    );
    await finishContext(db, next, item);
    await analyzeContext(
      db,
      { ...next.job, generation: next.job.generation + 1 },
      vault,
    );
    const [saved] =
      await admin`select sync->'analysis' as analysis from context_sources where id=${source.id}`;
    return saved?.analysis;
  };
  expect(await refresh()).toEqual(analysis);
  reply.text = "Invoices are available with any annual subscription.";
  expect(await refresh()).toMatchObject({
    status: "waiting",
    pending: 1,
    receipts: [],
    results: { [body]: [], [keys[1]!]: [] },
  });
  item.passages.splice(1, 2);
  expect(await refresh()).toEqual({
    ...analysis,
    results: { [body]: [], [keys[1]!]: [] },
  });
});

test("An interrupted provider call retains its original operation even after batch order changes or a manual retry", () => {
  const source = randomUUID();
  const first = { location: "one", text: "Annual subscriptions only." };
  const id = contextPassageId(defaultAutomationModel, first);
  const second = { location: "two", text: "Invoices are emailed." };
  const other = contextPassageId(defaultAutomationModel, second);
  const work = new Map([
    [other, second],
    [id, first],
  ]);
  const receipt: ContextReceipt = {
    ...defaultAutomationModel,
    id: randomUUID(),
    at: new Date().toISOString(),
    rules: contextRules,
    count: 1,
    inputs: [contextDigest([source, id])],
    responseId: null,
    costMicros: null,
    status: "running",
  };
  for (const retry of [false, true]) {
    const result = contextBatch(source, work, [receipt], retry);
    expect(result.unknown).toBeTrue();
    expect(result.batch.has(id)).toBeFalse();
    expect(receipt.status).toBe("unresolved");
  }
  receipt.status = "failed";
  expect(
    contextBatch(source, work, [receipt], false).batch.has(id),
  ).toBeFalse();
  expect(contextBatch(source, work, [receipt], true).batch.has(id)).toBeTrue();
});

test("Quota holds expose a recovery time and manual sync cannot bypass the provider delay", async () => {
  const { service, source, lease } = await selection();
  const now = Date.now();
  await finishContext(db, lease, {
    status: "retry",
    quota: true,
    retryAfter: 120,
  });
  await service.control(source.id, "sync");
  const view = required(
    (await service.get()).sources.find((s) => s.id === source.id),
  );
  expect(view.error).toContain("quota");
  expect(view.retryUntil!).toBeGreaterThanOrEqual(now + 120_000);
  expect(view.nextAt).toBe(new Date(view.retryUntil!).toISOString());
  expect(await dueContext(db, source.id)).toHaveLength(0);
});
