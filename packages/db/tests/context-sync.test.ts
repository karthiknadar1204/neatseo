import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { ContextProvider, ContextRead } from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import {
  businessContext,
  dueContext,
  claimContext,
  finishContext,
} from "../src/business-context";
import { connect } from "../src/connection";
import { required } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(raw).hostname))
    throw new Error("Context tests require local PostgreSQL");
}
const api = openDatabase(config);
const admin = connect(DATABASE_URL_UNPOOLED, 1);
const owner = {
  id: randomUUID(),
  name: "Editor",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const vault = randomBytes(32).toString("base64");
const account = workspaceService(api, owner);
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await admin`delete from "user" where id=${owner.id}`;
  await Promise.all([admin.close(), api.close()]);
});

async function project() {
  const workspaceId = (await account.createWorkspace("Studio")).id;
  const projectId = (await account.createProject(workspaceId, "Subscriptions"))
    .id;
  const hostname = "studio.example.org";
  const sites = siteService(api, owner, workspaceId, projectId);
  await sites.add({ url: "https://" + hostname + "/" });
  await sites.issue({ method: "dns", hostname });
  await admin`update verification_challenges set verified_at=now(), checked_at=now(), last_error=null where project_id=${projectId}`;
  return businessContext(api, owner, { workspaceId, projectId }, vault);
}

type Snapshot = Extract<ContextRead, { status: "ok" | "partial" }>;
function snapshot(provider: ContextProvider, text: string): Snapshot {
  const externalId = randomUUID().replaceAll("-", "");
  const root = {
    "google-docs": "https://docs.google.com/document/d/",
    notion: "https://www.notion.so/",
    slack: "https://studio.slack.com/archives/C12345678/p",
  };
  return {
    status: "ok",
    account: owner.email,
    accountId: owner.id,
    externalId,
    url: root[provider] + externalId,
    title: "Pricing",
    author: owner.name,
    modifiedAt: provider === "slack" ? null : new Date().toISOString(),
    cursor: null,
    passages: [{ location: "First paragraph", text }],
  };
}
const connection = () => ({ userId: owner.id, accountId: randomUUID() });
async function start(sourceId: string) {
  const job = required((await dueContext(api, sourceId))[0]);
  const lease = required(await claimContext(api, job, vault));
  expect(await claimContext(api, job, vault)).toBeNull();
  return lease;
}

test("A changed price replaces one proof and preserves the other origin, decision and project boundary", async () => {
  const projectA = await project(),
    projectB = await project();
  const original = "The studio plan costs $20 per month.";
  const changed = "The studio plan costs $30 per month.";
  const notion = snapshot("notion", original);
  const google = snapshot("google-docs", original);
  const grant = connection();
  await projectA.connect("notion", grant, [notion]);
  await projectA.connect("notion", grant, [notion]);
  await projectA.connect("google-docs", connection(), [google]);
  await projectB.connect("notion", connection(), [
    {
      ...notion,
      passages: [
        {
          location: "First paragraph",
          text: "The studio plan costs $99 per month.",
        },
      ],
    },
  ]);
  const shared = required(
    (await projectA.get()).facts.find((f) => f.text === original),
  );
  expect(shared.evidence.map((e) => e.provider).sort()).toEqual([
    "google-docs",
    "notion",
  ]);
  await projectA.review(shared.id, "approve");
  const sourceId = required(
    shared.evidence.find((e) => e.provider === "notion"),
  ).sourceId;
  await projectA.control(sourceId, "sync");
  const lease = await start(sourceId);
  const update = {
    ...notion,
    modifiedAt: new Date().toISOString(),
    passages: [{ location: "First paragraph", text: changed }],
  };
  await finishContext(api, lease, update);
  await finishContext(api, lease, notion);
  const current = await projectA.get();
  const previous = required(current.facts.find((f) => f.text === original));
  expect(previous.status).toBe("approved");
  expect(
    previous.history.some(
      (version) =>
        version.evidence.length === 2 && version.status === "approved",
    ),
  ).toBe(true);
  expect(previous.reviewer).toBe(owner.name);
  expect(previous.evidence.map((e) => e.url)).toEqual([google.url]);
  expect(current.facts.filter((f) => f.text === changed)).toMatchObject([
    { status: "suggested", evidence: [{ url: notion.url }] },
  ]);
  const [documents] =
    await admin`select count(*)::int as count from context_documents where source_id=${sourceId}`;
  expect(documents.count).toBe(2);
  expect(JSON.stringify(current)).not.toContain("$99");
  expect(JSON.stringify(await projectB.get())).not.toContain("$20");
  await expect(projectB.control(sourceId, "disconnect")).rejects.toBeDefined();
  const remaining = required(previous.evidence[0]).sourceId;
  await projectA.control(remaining, "sync");
  await finishContext(api, await start(remaining), {
    ...google,
    modifiedAt: new Date().toISOString(),
    passages: [
      {
        location: "First paragraph",
        text: "Contact support for volume pricing.",
      },
    ],
  });
  expect(
    (await projectA.get()).facts.find((f) => f.text === original)?.status,
  ).toBe("withdrawn");
});

test("A partial source preserves the last successful copy. Pause, access loss and disconnect reject stale deliveries", async () => {
  const service = await project();
  const text = "Account migrations include a private workshop.";
  const source = snapshot("slack", text);
  await service.connect("slack", connection(), [source]);
  const get = async () =>
    required((await service.get()).sources.find((s) => s.provider === "slack"));
  const { id, succeededAt } = await get();
  const suggestion = required(
    (await service.get()).facts.find((f) => f.text === text),
  );
  expect(succeededAt).not.toBeNull();
  await service.control(id, "sync");
  const partial = await start(id);
  const unrelated = "All installations include a user guide.";
  await service.connect("google-docs", connection(), [
    snapshot("google-docs", unrelated),
  ]);
  await finishContext(api, partial, {
    ...source,
    status: "partial",
    passages: [],
    cursor: "next",
  });
  expect(await get()).toMatchObject({ status: "partial", succeededAt });
  expect((await service.get()).facts.some((f) => f.text === text)).toBe(true);
  await service.control(id, "sync");
  const late = await start(id);
  await service.control(id, "pause");
  await finishContext(api, late, { status: "missing" });
  expect((await get()).status).toBe("paused");
  expect(await dueContext(api, id)).toEqual([]);
  await service.control(id, "resume");
  const attempt = await start(id);
  await finishContext(api, attempt, { status: "retry", retryAfter: 90 });
  expect(await get()).toMatchObject({ status: "retry", succeededAt });
  expect(await dueContext(api, id)).toEqual([]);
  expect(JSON.stringify(await service.get())).not.toContain(text);
  await expect(service.review(suggestion.id, "approve")).rejects.toMatchObject({
    code: "CONTEXT_CHANGED",
  });
  await service.control(id, "sync");
  const active = await start(id);
  expect(JSON.stringify(await service.get())).not.toContain(text);
  await finishContext(api, active, { status: "denied" });
  expect((await get()).status).toBe("reconnect");
  expect(JSON.stringify(await service.get())).not.toContain(text);
  await service.control(id, "disconnect");
  await finishContext(api, late, source);
  const after = await service.get();
  expect(after.sources.some((s) => s.id === id)).toBe(false);
  expect(after.facts.some((f) => f.text === unrelated)).toBe(true);
  expect(await dueContext(api, id)).toEqual([]);
});

test("Notion comments stay separate from matching page claims and cannot be approved", async () => {
  const service = await project();
  const text = "Every plan includes a workshop.";
  const row = snapshot("notion", text);
  const comment = {
    location: "block/discussion/comment",
    text,
    kind: "feedback" as const,
  };
  row.passages.push(comment);
  const grant = connection();
  await service.connect("notion", grant, [row]);
  const initial = await service.get();
  const item = required(initial.facts.find((f) => f.kind === "feedback"));
  expect(item.status).toBe("feedback");
  expect(item.evidence[0]?.location).toBe(comment.location);
  const claim = required(initial.facts.find((f) => f.kind === "fact"));
  expect(claim.status).toBe("suggested");
  await service.review(claim.id, "approve");
  await expect(service.review(item.id, "approve")).rejects.toMatchObject({
    code: "CONTEXT_CHANGED",
  });
  const edited = "There is a different limit on the annual plan.";
  await service.connect("notion", grant, [
    {
      ...row,
      passages: [{ ...comment, text: edited }, required(row.passages[0])],
    },
  ]);
  const current = await service.get();
  const updated = required(current.facts.find((f) => f.kind === "feedback"));
  expect(current.facts.find((f) => f.kind === "fact")).toMatchObject({
    status: "approved",
    reviewer: owner.name,
  });
  expect(updated.status).toBe("feedback");
  expect(updated.text).toBe(edited);
  expect(updated.history[0]?.text).toBe(text);
  await service.connect("notion", grant, [
    { ...row, passages: [{ location: "Different block", text }] },
  ]);
  expect(
    (await service.get()).facts.find((f) => f.kind === "fact")?.status,
  ).toBe("suggested");
  expect(
    (await service.get()).facts.find((f) => f.kind === "feedback")?.status,
  ).toBe("withdrawn");
});
