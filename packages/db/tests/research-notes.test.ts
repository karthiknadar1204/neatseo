import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  authSchema,
  openDatabase,
  researchNoteService,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { tenant } from "../src/tenant";
import { researchNotes } from "../src/content-schema";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw new Error("Note tests require local PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const person = () => ({
  id: randomUUID(),
  name: "Editor",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
});
const owner = person(),
  viewer = person();
await api.db.insert(authSchema.user).values([owner, viewer]);
const team = workspaceService(api, owner);
const { id: workspace } = await team.createWorkspace("Research");
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${viewer.id})`;
  await Promise.all([api.close(), db.close()]);
});
async function project() {
  const { id } = await team.createProject(
    workspace,
    "Research " + randomUUID().slice(0, 6),
  );
  const site = siteService(api, owner, workspace, id);
  const hostname = "project-" + id + ".example.org";
  const url = "https://" + hostname + "/";
  await site.add({ url });
  const notes = researchNoteService(api, owner, workspace, id);
  await expect(notes.read(undefined)).rejects.toMatchObject({
    code: "SITE_UNVERIFIED",
  });
  await site.issue({ hostname, method: "dns" });
  await db`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${id}`;
  const idea = randomUUID();
  await db`insert into content_ideas(workspace_id,project_id,id,site,keyword,title,source,status) values (${workspace},${id},${idea},${url},'test','Topic','agent','pending')`;
  return { id, notes, idea, url };
}

test("Research follows a verified site and the selected idea across sessions without cross-project or viewer access", async () => {
  const a = await project(),
    b = await project();
  const invitation = await team.invite(workspace, {
    email: viewer.email,
    role: "viewer",
    projectIds: [a.id],
  });
  await workspaceService(api, viewer).accept(invitation.token);
  expect(await a.notes.read(a.idea)).toMatchObject({
    found: false,
    suggestion_id: a.idea,
  });
  const first = await a.notes.save(a.idea, { draft: "about the topic" });
  const latest = {
    outline: ["Benefits", "Costs"],
    figures: { cost: 390, currency: "EUR" },
    source: "https://study.example/",
  };
  const handoff = researchNoteService(api, owner, workspace, a.id);
  expect((await handoff.save(a.idea, latest)).id).toBe(first.id);
  expect(await a.notes.read(a.idea)).toMatchObject({
    found: true,
    suggestion_id: a.idea,
    notes: latest,
    id: first.id,
  });
  expect(await a.notes.read(undefined)).toEqual({ found: false, notes: [] });
  expect(await b.notes.read(a.idea)).toMatchObject({ found: false });
  await expect(b.notes.save(a.idea, { other: true })).rejects.toMatchObject({
    status: 404,
  });
  const other = researchNoteService(api, viewer, workspace, a.id);
  await expect(other.read(a.idea)).rejects.toMatchObject({ status: 403 });
  await expect(other.save(a.idea, { replace: true })).rejects.toMatchObject({
    status: 403,
  });
  for (const [actor, id] of [
    [owner, b.id],
    [viewer, a.id],
  ] as const) {
    const rows = await tenant(api, actor).scoped(workspace, id, "read", (tx) =>
      tx.select().from(researchNotes),
    );
    expect(rows).toEqual([]);
  }
  await db`update site_profiles set url=url||'other/' where project_id=${a.id}`;
  expect(await a.notes.read(a.idea)).toMatchObject({ found: false });
  await expect(a.notes.save(a.idea, latest)).rejects.toMatchObject({
    status: 404,
  });
  await db`delete from content_ideas where id=${a.idea}`;
  expect(
    await db`select id from research_notes where id=${first.id}`,
  ).toHaveLength(0);
});

test("Unattached research uses a 24-hour fixed window, five latest reads and 200 total, independently from attached notes", async () => {
  const { id, notes, idea, url } = await project();
  const value = {
    text: "工".repeat(64_000 - JSON.stringify({ text: "" }).length),
  };
  expect((await notes.save(idea, value)).chars).toBe(64_000);
  await expect(
    notes.save(idea, { text: value.text + "工" }),
  ).rejects.toMatchObject({ code: "RESEARCH_NOTES_TOO_LARGE" });
  expect(await notes.read(idea)).toMatchObject({ notes: value });
  await db`insert into research_notes(workspace_id,project_id,site,notes,created_at)
   select ${workspace},${id},${url},jsonb_build_object('position',i), now()-(50-i)*interval '1 minute' from generate_series(1,49) as i`;
  const writes = await Promise.allSettled([
    notes.save(undefined, { position: 50 }),
    notes.save(undefined, { position: 50 }),
  ]);
  expect(writes.map((w) => w.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(writes.find((w) => w.status === "rejected")?.reason).toMatchObject({
    code: "RESEARCH_NOTES_DAILY_LIMIT",
  });
  const latest = await notes.read(undefined);
  expect(latest).toMatchObject({
    found: true,
    notes: [50, 49, 48, 47, 46].map((position) => ({ notes: { position } })),
  });
  await db`update research_notes set created_at=created_at-interval '24 hours' where project_id=${id} and notes->>'position'='1'`;
  expect(await notes.save(undefined, { position: 51 })).toMatchObject({
    saved: true,
  });
  await db`insert into research_notes(workspace_id,project_id,site,notes,created_at)
   select ${workspace},${id},${url},jsonb_build_object('position',i), now()-interval '10 days' from generate_series(52,200) as i`;
  await expect(notes.save(undefined, { position: 201 })).rejects.toMatchObject({
    code: "RESEARCH_NOTES_FULL",
  });
  expect(await notes.save(idea, { still: true })).toMatchObject({
    saved: true,
  });
});
