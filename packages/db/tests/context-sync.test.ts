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
  resumeContext,
  signalContext,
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
  };
  return {
    status: "ok",
    account: owner.email,
    accountId: owner.id,
    externalId,
    url: root[provider] + externalId,
    title: "Pricing",
    author: owner.name,
    modifiedAt: new Date().toISOString(),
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

for (const provider of ["google-docs", "notion"] as const) {
  test(
    provider +
      " links reuse the owner's grant only within the same project and account",
    async () => {
      const service = await project();
      const other = await project();
      const grant = {
        ...connection(),
        ...(provider === "google-docs" ? { drive: true, comments: true } : {}),
      };
      const first = snapshot(
        provider,
        "Templates can be shared across the team.",
      );
      const second = snapshot(
        provider,
        "Exports include every selected template.",
      );
      await service.connect(provider, grant, [first]);
      const sources = async () =>
        (await service.get()).sources.filter((s) => s.provider === provider);
      const original = required((await sources())[0]);
      expect(original.connectionId).toBe(original.id);
      expect(JSON.stringify(original)).not.toContain(grant.accountId);
      const reuse = { provider, sourceId: original.id };
      const saved = required(await service.authorize(reuse));
      expect(saved.grant).toEqual(grant);
      expect(saved.locations.has(first.externalId)).toBe(true);
      const changed = { code: "CONTEXT_CHANGED" };
      await expect(other.authorize(reuse)).rejects.toMatchObject(changed);
      await expect(
        service.authorize({
          ...reuse,
          provider: provider === "notion" ? "google-docs" : "notion",
        }),
      ).rejects.toMatchObject(changed);
      await expect(
        service.connect(provider, grant, [first], original.id),
      ).rejects.toMatchObject(changed);
      await expect(
        service.connect(
          provider,
          grant,
          [{ ...second, accountId: randomUUID() }],
          original.id,
        ),
      ).rejects.toMatchObject(changed);
      await expect(
        service.connect(provider, connection(), [second], original.id),
      ).rejects.toMatchObject(changed);
      await service.control(original.id, "pause");
      const linked = await service.connect(
        provider,
        grant,
        [second],
        original.id,
      );
      expect(linked.released).toEqual([]);
      const links = await sources();
      expect(links).toHaveLength(2);
      expect(linked.sourceIds).toEqual(
        links.filter((l) => l.id !== original.id).map((l) => l.id),
      );
      expect(new Set(links.map((l) => l.connectionId)).size).toBe(1);
      expect(links.find((l) => l.id === original.id)?.status).toBe("paused");
      expect(await service.control(original.id, "disconnect")).toEqual([]);
      await expect(service.authorize(reuse)).rejects.toMatchObject(changed);
      await expect(
        service.connect(provider, grant, [first], original.id),
      ).rejects.toMatchObject(changed);
      const remaining = required((await sources())[0]);
      expect(remaining.connectionId).toBe(remaining.id);
      expect(
        (await service.authorize({ provider, sourceId: remaining.id }))?.grant,
      ).toEqual(grant);
      expect(await service.control(remaining.id, "disconnect")).toEqual([
        grant,
      ]);
    },
  );
}

test("Each connected source schedules its next check one hour after import and each successful sync", async () => {
  const service = await project();
  for (const provider of ["notion", "google-docs"] as const) {
    const item = snapshot(provider, "The studio offers training.");
    await service.connect(provider, connection(), [item]);
    const checkSchedule = async () => {
      const { id, nextAt, succeededAt } = required(
        (await service.get()).sources.find((s) => s.provider === provider),
      );
      const delay =
        Date.parse(required(nextAt)) - Date.parse(required(succeededAt));
      expect(delay).toBe(3_600_000);
      expect(await dueContext(api, id)).toEqual([]);
      return id;
    };
    const id = await checkSchedule();
    await service.control(id, "sync");
    await finishContext(api, await start(id), item);
    await checkSchedule();
  }
});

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
  const source = snapshot("notion", text);
  await service.connect("notion", connection(), [source]);
  const get = async () =>
    required(
      (await service.get()).sources.find((s) => s.provider === "notion"),
    );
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
  expect(attempt.previous).toBeUndefined();
  await finishContext(api, attempt, { status: "retry", retryAfter: 90 });
  expect(await get()).toMatchObject({
    status: "retry",
    title: "Waiting to retry sync",
    succeededAt,
  });
  expect(await dueContext(api, id)).toEqual([]);
  expect(JSON.stringify(await service.get())).not.toContain(text);
  await expect(service.review(suggestion.id, "approve")).rejects.toMatchObject({
    code: "CONTEXT_CHANGED",
  });
  await service.control(id, "sync");
  expect(await dueContext(api, id)).toEqual([]);
  await admin`update context_sources set next_at=now() where id=${id}`;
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

test("Drive advances an unchanged cursor without a new version and manual checks cannot postpone reconciliation", async () => {
  const service = await project();
  const item = {
    ...snapshot("google-docs", "The release is in beta."),
    cursor: randomUUID(),
  };
  await service.connect("google-docs", { ...connection(), drive: true }, [
    item,
  ]);
  const source = required(
    (await service.get()).sources.find((s) => s.provider === "google-docs"),
  );
  const { id } = source;
  expect(source.lastRead).toBe("full");
  const full = new Date(Date.now() - 23.5 * 3600000).toISOString();
  await admin`update context_sources set sync=jsonb_set(sync,'{reconciledAt}',to_jsonb(${full}::text)) where id=${id}`;
  await service.control(id, "sync");
  const lease = await start(id);
  expect(lease.previous).toMatchObject({
    modifiedAt: item.modifiedAt,
    passages: [],
  });
  expect(await resumeContext(api, lease.job, vault)).toEqual(lease);
  const confirmation = {
    status: "unchanged" as const,
    accountId: item.accountId,
    externalId: item.externalId,
    modifiedAt: item.modifiedAt,
    cursor: randomUUID(),
    requests: 3,
  };
  await finishContext(api, lease, confirmation);
  await finishContext(api, lease, { status: "missing" });
  expect((await service.get()).sources.find((s) => s.id === id)).toMatchObject({
    status: "current",
    count: 1,
    requests: 3,
    lastRead: "unchanged",
    reconciledAt: full,
    nextAt: new Date(Date.parse(full) + 86400000).toISOString(),
  });
  const [versions] =
    await admin`select count(*)::int as count from context_documents where source_id=${id}`;
  expect(versions.count).toBe(1);
  await admin`update context_sources set next_at=now(),sync=jsonb_set(sync,'{reconciledAt}',to_jsonb(now()-interval '25 hours')) where id=${id}`;
  const due = await start(id);
  expect(due.cursor).toBe(confirmation.cursor);
  expect(due.previous).toBeUndefined();
  await finishContext(api, due, { ...confirmation, cursor: randomUUID() });
  expect((await service.get()).sources.find((s) => s.id === id)?.status).toBe(
    "retry",
  );
  await service.control(id, "sync");
  const recovery = await start(id);
  expect(recovery.cursor).toBe(confirmation.cursor);
  expect(recovery.previous).toBeUndefined();
  await finishContext(api, recovery, { ...item, passages: [] });
  const fresh = await service.get();
  expect(fresh.sources.find((s) => s.id === id)).toMatchObject({
    lastRead: "full",
    count: 0,
    status: "current",
  });
  expect(
    fresh.facts.some(
      (f) => f.text === item.passages[0]?.text && f.status !== "withdrawn",
    ),
  ).toBe(false);
});

test("Drive keeps the thread and both cursors across comment-only changes, no changes and failed reads", async () => {
  const service = await project();
  const doc = snapshot("google-docs", "Every course includes a workbook.");
  const since = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  const root = randomUUID();
  const thread = doc.externalId + "/" + root;
  const comment = {
    kind: "feedback" as const,
    stage: "discussion" as const,
    location: thread,
    discussionId: thread,
    messageId: root,
    text: "Is delivery included?",
  };
  const initial = {
    ...doc,
    author: null,
    cursor: randomUUID(),
    commentsSince: since(30),
    passages: [...doc.passages, comment],
  };
  await service.connect(
    "google-docs",
    { ...connection(), drive: true, comments: true },
    [initial],
  );
  const { id, reconciledAt } = required(
    (await service.get()).sources.find((s) => s.provider === "google-docs"),
  );
  const read = async () => {
    await service.control(id, "sync");
    return start(id);
  };
  const lease = await read();
  expect(lease.cursor).toBe(initial.cursor);
  expect(lease.previous).toMatchObject({
    title: doc.title,
    modifiedAt: doc.modifiedAt,
    commentsSince: initial.commentsSince,
    passages: initial.passages,
  });
  const messageId = randomUUID();
  const reply = {
    ...comment,
    location: thread + "/" + messageId,
    messageId,
    reply: true,
    text: "Delivery is included.",
  };
  const updated = {
    ...initial,
    cursor: randomUUID(),
    commentsSince: since(20),
    passages: [...initial.passages, reply],
  };
  await finishContext(api, lease, { ...updated, incremental: true });
  const view = await service.get();
  expect(view.sources.find((s) => s.id === id)).toMatchObject({
    status: "current",
    lastRead: "incremental",
    reconciledAt,
    count: 3,
  });
  expect(view.facts.find((f) => f.text === reply.text)).toMatchObject({
    status: "feedback",
  });
  const next = await read();
  expect(next.cursor).toBe(updated.cursor);
  expect(next.previous).toMatchObject({
    modifiedAt: doc.modifiedAt,
    commentsSince: updated.commentsSince,
    passages: updated.passages,
  });
  const checkpoint = { cursor: randomUUID(), commentsSince: since(10) };
  await finishContext(api, next, {
    ...checkpoint,
    status: "unchanged",
    accountId: doc.accountId,
    externalId: doc.externalId,
    modifiedAt: doc.modifiedAt,
  });
  const failed = await read();
  expect(failed.cursor).toBe(checkpoint.cursor);
  expect(failed.previous).toMatchObject({
    commentsSince: checkpoint.commentsSince,
    passages: updated.passages,
  });
  await finishContext(api, failed, {
    ...updated,
    status: "partial",
    cursor: randomUUID(),
    commentsSince: since(5),
    passages: [],
  });
  const [stored] =
    await admin`select cursor,sync->>'commentsSince' as "commentsSince" from context_sources where id=${id}`;
  expect(stored).toMatchObject(checkpoint);
  await admin`update context_sources set next_at=now() where id=${id}`;
  const full = await start(id);
  expect(full.previous).toBeUndefined();
  expect(full.cursor).toBe(checkpoint.cursor);
  await finishContext(api, full, {
    ...updated,
    cursor: randomUUID(),
    commentsSince: since(1),
    passages: updated.passages.map(({ text, location, ...rest }) => ({
      text,
      location,
      ...rest,
    })),
  });
  const [versions] =
    await admin`select count(*)::int as count from context_documents where source_id=${id}`;
  expect(versions.count).toBe(2);
  expect((await service.get()).sources.find((s) => s.id === id)).toMatchObject({
    status: "current",
    lastRead: "full",
    count: 3,
  });
});

test("Notion comment webhooks coalesce block targets without delaying the hourly poll", async () => {
  const service = await project();
  const page = snapshot("notion", "Weekly classes.");
  const first = randomUUID().replaceAll("-", "");
  const second = randomUUID().replaceAll("-", "");
  const blocks = [first, second];
  const item = {
    ...page,
    eventIds: [page.externalId, ...blocks],
    notion: {
      descendants: false,
      pages: { [page.externalId]: { version: randomUUID(), blocks } },
    },
  };
  await service.connect("notion", connection(), [item]);
  const { id, nextAt } = required(
    (await service.get()).sources.find((s) => s.provider === "notion"),
  );
  const deliver = (eventId: string, target: string) =>
    signalContext(api, "notion", eventId, [page.externalId, target], [target]);
  expect(await deliver(randomUUID(), first)).toEqual([id]);
  const superseded = await start(id);
  expect(superseded.previous?.notionCommentTargets).toEqual([first]);
  const event = randomUUID();
  expect(await deliver(event, second)).toEqual([id]);
  expect(await deliver(event, second)).toEqual([]);
  expect(await deliver(randomUUID(), first)).toEqual([id]);
  await finishContext(api, superseded, item);
  const lease = await start(id);
  expect(lease.previous).toMatchObject({
    notionCommentTargets: blocks,
    passages: page.passages,
  });
  await finishContext(api, lease, { ...item, incremental: true });
  expect((await service.get()).sources.find((s) => s.id === id)).toMatchObject({
    status: "current",
    lastRead: "incremental",
    nextAt,
  });
  await admin`update context_sources set next_at=now() where id=${id}`;
  const poll = await start(id);
  expect(poll.previous?.notion).toEqual(item.notion);
  expect(poll.previous?.notionCommentTargets).toBeUndefined();
  await finishContext(api, poll, item);
});

test("Notion retains unchanged blocks during comment updates and discards the baseline after pause, notification or expiry", async () => {
  const service = await project();
  const page = snapshot("notion", "Subscriptions can be paused.");
  const notion = {
    descendants: false,
    pages: {
      [page.externalId]: { version: randomUUID(), blocks: [randomUUID()] },
    },
  };
  const item = { ...page, notion };
  await service.connect("notion", connection(), [item]);
  const { id, reconciledAt } = required(
    (await service.get()).sources.find((s) => s.provider === "notion"),
  );
  await service.control(id, "sync");
  const lease = await start(id);
  expect(lease.previous).toMatchObject({ notion, passages: page.passages });
  const reply = {
    kind: "feedback" as const,
    location: "Discussion",
    text: "Please clarify the timeline.",
  };
  await finishContext(api, lease, {
    ...item,
    incremental: true,
    passages: [...page.passages, reply],
  });
  expect((await service.get()).sources.find((s) => s.id === id)).toMatchObject({
    lastRead: "incremental",
    reconciledAt,
    count: 2,
  });
  await service.control(id, "pause");
  await service.control(id, "resume");
  const resumed = await start(id);
  expect(resumed.previous).toBeUndefined();
  await finishContext(api, resumed, item);
  await signalContext(api, "notion", randomUUID(), [item.externalId]);
  const signalled = await start(id);
  expect(signalled.previous).toBeUndefined();
  await finishContext(api, signalled, item);
  await admin`update context_sources set next_at=now(),sync=jsonb_set(sync,'{reconciledAt}',to_jsonb(now()-interval '25 hours')) where id=${id}`;
  const due = await start(id);
  expect(due.previous).toBeUndefined();
  await finishContext(api, due, item);
  const updated = required(
    (await service.get()).sources.find((s) => s.id === id),
  );
  expect(updated).toMatchObject({ count: 1, lastRead: "full" });
  expect(updated.reconciledAt).toBe(updated.succeededAt!);
  expect(updated.reconciledAt).not.toBe(reconciledAt);
});

test("A Docs-only reconnection replaces the Drive baseline and rejects a changed account", async () => {
  const service = await project();
  const item = {
    ...snapshot("google-docs", "Private launch notes."),
    cursor: randomUUID(),
  };
  await service.connect("google-docs", { ...connection(), drive: true }, [
    item,
  ]);
  const current = (await service.get()).sources.find(
    (s) => s.provider === "google-docs",
  )!;
  const docs = { ...item, modifiedAt: null, cursor: randomUUID() };
  await service.connect("google-docs", connection(), [docs]);
  await service.control(current.id, "sync");
  const lease = await start(current.id);
  expect(lease.previous?.modifiedAt).toBeNull();
  expect(lease.cursor).toBe(docs.cursor);
  await finishContext(api, lease, {
    status: "unchanged",
    accountId: randomUUID(),
    externalId: docs.externalId,
    modifiedAt: null,
    cursor: docs.cursor,
  });
  const lost = await service.get();
  expect(lost.sources.find((s) => s.id === current.id)).toMatchObject({
    status: "reconnect",
    count: 0,
    nextAt: null,
  });
  expect(JSON.stringify(lost)).not.toContain(item.passages[0]!.text);
});

test("Archived Slack records cannot be scheduled, reconnected or used as evidence", async () => {
  const service = await project();
  const text = "An archived proposal.";
  const item = snapshot("notion", text);
  await service.connect("notion", connection(), [item]);
  const before = await service.get();
  const source = required(before.sources.find((s) => s.url === item.url));
  const fact = required(before.facts.find((f) => f.text === text));
  await service.review(fact.id, "approve");
  await admin`update context_sources set provider='slack',status='paused',next_at=null,sync=sync || '{"withhold":true}'::jsonb where id=${source.id}`;
  expect(await dueContext(api, source.id)).toBeEmpty();
  await expect(service.control(source.id, "resume")).rejects.toBeDefined();
  await expect(
    Promise.resolve(
      admin`update context_sources set status='current',next_at=now() where id=${source.id}`,
    ),
  ).rejects.toMatchObject({ errno: "23514" });
  const view = await service.get();
  expect(view.sources.some((s) => s.id === source.id)).toBe(false);
  expect(JSON.stringify(view)).not.toContain(text);
  const [archived] =
    await admin`select count(*)::int as count from context_documents where source_id=${source.id}`;
  expect(archived.count).toBe(1);
});

test("A later unchanged read prevents an older edit from replacing a document", async () => {
  const service = await project();
  const initial = snapshot("notion", "Initial plan");
  await service.connect("notion", connection(), [initial]);
  const { id } = required(
    (await service.get()).sources.find((s) => s.provider === "notion"),
  );
  const latest = new Date(Date.now() + 2_000).toISOString();
  await service.control(id, "sync");
  await finishContext(api, await start(id), { ...initial, modifiedAt: latest });
  await service.control(id, "sync");
  await finishContext(api, await start(id), {
    ...initial,
    modifiedAt: new Date(Date.parse(latest) - 1_000).toISOString(),
    passages: [{ location: "First paragraph", text: "Outdated plan" }],
  });
  const versions =
    await admin`select modified_at, passages from context_documents where source_id=${id}`;
  expect(versions).toHaveLength(1);
  expect(new Date(versions[0].modified_at).toISOString()).toBe(latest);
  expect(versions[0].passages).toEqual(initial.passages);
});

test("Drive advances only on a complete read and resets the lost grant before reconnecting", async () => {
  const service = await project();
  const text = "The studio includes two seats.";
  const original = { ...snapshot("google-docs", text), cursor: randomUUID() };
  const grant = { ...connection(), drive: true };
  await service.connect("google-docs", grant, [original]);
  const { id } = required(
    (await service.get()).sources.find((s) => s.provider === "google-docs"),
  );
  async function sync() {
    await service.control(id, "sync");
    return start(id);
  }
  const first = await sync();
  expect(first.connection.drive).toBe(true);
  expect(first.cursor).toBe(original.cursor);
  await finishContext(api, first, { status: "retry" });
  const retry = await sync();
  expect(retry.cursor).toBe(original.cursor);
  await finishContext(api, retry, {
    ...original,
    status: "partial",
    cursor: randomUUID(),
    passages: [],
  });
  expect((await service.get()).facts.some((f) => f.text === text)).toBe(true);
  const resumed = await sync();
  expect(resumed.cursor).toBe(original.cursor);
  const complete = { ...original, cursor: randomUUID(), title: "Plans" };
  await finishContext(api, resumed, complete);
  const removed = await sync();
  expect(removed.cursor).toBe(complete.cursor);
  await finishContext(api, removed, { status: "missing" });
  const [lost] =
    await admin`select cursor, status, next_at from context_sources where id=${id}`;
  expect(lost).toMatchObject({
    cursor: null,
    status: "reconnect",
    next_at: null,
  });
  expect((await service.get()).sources.find((s) => s.id === id)).toMatchObject({
    drive: true,
    url: original.url,
    count: 0,
    title: "Access unavailable",
  });
  expect(JSON.stringify(await service.get())).not.toContain(text);
  expect(await dueContext(api, id)).toEqual([]);
  const restored = { ...connection(), drive: true };
  const cursor = randomUUID();
  expect(
    await service.connect("google-docs", restored, [{ ...complete, cursor }]),
  ).toEqual({ sourceIds: [id], released: [grant] });
  await finishContext(api, removed, { status: "denied" });
  expect(
    (await service.get()).facts.filter((f) => f.text === text),
  ).toHaveLength(1);
  const next = await sync();
  expect(next.connection).toEqual(restored);
  expect(next.cursor).toBe(cursor);
});

test("Concurrent delivery keeps every distinct notification and ignores duplicate receipts", async () => {
  const service = await project();
  const item = snapshot("notion", "Current wording");
  await service.connect("notion", connection(), [item]);
  const { id } = required(
    (await service.get()).sources.find((s) => s.provider === "notion"),
  );
  const events = Array.from({ length: 5 }, () => randomUUID());
  const deliver = (event: string) =>
    signalContext(api, "notion", event, [item.externalId]);
  const first = await Promise.all([...events, ...events].map(deliver));
  expect(first.flat()).toEqual(events.map(() => id));
  const lease = await start(id);
  await finishContext(api, lease, item);
  expect((await Promise.all(events.map(deliver))).flat()).toEqual([]);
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
