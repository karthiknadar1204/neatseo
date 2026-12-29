import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { authSchema, contentService, openDatabase } from "../src";
import { connect } from "../src/connection";
import { readImprovements, revalidateImprovement } from "../src/improvements";
import type { ProviderScope } from "../src/provider-targets";
import { tenant, required } from "../src/tenant";
import { improvementData } from "./improvement-data";
import { redirectRankedIdea } from "../src/content-jobs";
import { contentState } from "../src/content-view";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Improvement tests require local PostgreSQL");
const api = openDatabase(config);
const admin = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Reports editor",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), admin.close(), db.close()]);
});

test("39 checks verified articles, measured rankings, competing URLs and contextual sources before every edit", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const created = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "sources",
  ]);
  if (created.exitCode) throw new Error(created.stderr.toString());
  const { workspaceId, projectId, otherId } = JSON.parse(
    created.stdout.toString(),
  ) as ProviderScope & { otherId: string };
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(api, actor);
  const read = () =>
    scoped(workspaceId, projectId, "read", (tx) =>
      readImprovements(tx, scope, new Date()),
    );
  expect((await read()).items).toHaveLength(0);
  const { primary, secondary, orphan } = await improvementData(
    api,
    admin,
    db,
    actor,
    scope,
  );
  const report = await read();
  expect(report).toMatchObject({
    pages: 4,
    articles: 3,
    searchDays: 28,
    active: 0,
    slots: 2,
    notes: [],
  });
  expect((await read()).items).toEqual(report.items);
  const other = await scoped(workspaceId, otherId, "read", (tx) =>
    readImprovements(tx, scope, new Date()),
  );
  expect(other.items).toHaveLength(0);
  const { items } = report;
  expect(items.filter((i) => i.kind === "refresh").map((i) => i.url)).toEqual([
    primary,
    secondary,
  ]);
  expect(items.find((i) => i.kind === "refresh")?.evidence[0]).toContain(
    "798 impressions",
  );
  expect(items.find((i) => i.kind === "decay")?.url).toBe(primary);
  expect(items.find((i) => i.kind === "differentiate")?.related[0]?.url).toBe(
    secondary,
  );
  expect(items.some((i) => i.kind === "consolidate")).toBe(false);
  const proposals = contentService(api, actor, scope, undefined);
  const suggestion = randomUUID();
  const request = {
    format: "audience",
    target: primary,
    reviewRequired: true,
    owner: actor.id,
    authorization: null,
    request: randomUUID(),
  };
  await db`insert into content_ideas(workspace_id,project_id,id,site,keyword,title,source,status,verification)
    values (${workspaceId},${projectId},${suggestion},'https://reports.invalid/','bank reconciliation for freelancers','Bank reconciliation for freelancers','discovery','pending',${JSON.stringify(request)}::jsonb)`;
  const approved = await proposals.change({
    action: "approve",
    id: suggestion,
  });
  expect(approved.items.find((i) => i.id === suggestion)).toMatchObject({
    status: "approved",
    format: "audience",
    destination: primary,
    blocked: null,
    improvement: { url: primary, matchedTopic: true, kind: "refresh" },
  });
  await db`delete from content_ideas where id=${suggestion}`;
  const candidate = randomUUID();
  await db`insert into content_ideas(workspace_id,project_id,id,site,keyword,title,source,status)
    values (${workspaceId},${projectId},${candidate},'https://reports.invalid/','bank reconciliation','Bank reconciliation','search','approved')`;
  await scoped(workspaceId, projectId, "write", async (tx) => {
    const current = () =>
      contentState(tx, scope, id, undefined, new Date(), null);
    const state = await current();
    expect(state.first?.id).toBe(candidate);
    expect(await redirectRankedIdea(tx, state)).toBeNull();
    state.config.improvements = true;
    const update = required(await redirectRankedIdea(tx, state));
    expect(update).toMatchObject({
      kind: "refresh",
      url: primary,
      keyword: "bank reconciliation",
    });
    expect(update.evidence[0]).toContain("798 impressions");
    expect(
      await revalidateImprovement(tx, scope, state.now, candidate, update),
    ).toBe(true);
    const disabled = await current();
    expect(disabled.checks.get(candidate)).toContain("turned off");
    expect(disabled.queue).toHaveLength(1);
    expect(disabled.first?.verification?.improvement).toEqual(update);
  });
  await db`delete from content_ideas where id=${candidate}`;
  const plan = required(items.find((i) => i.kind === "orphan"));
  expect(plan).toMatchObject({
    url: orphan,
    blocked: null,
    links: [{ from: secondary, to: orphan, anchor: "receipt matching" }],
  });
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position,country,device)
    select workspace_id,project_id,link_id,date,report,'audit receipts',source,'audit receipts'||source,true,0,1,4,country,device
    from search_daily where project_id=${projectId} and report='pairs' and source in (${primary},${orphan}) and date>=current_date-16`;
  const competing = (await read()).items.find(
    (item) => item.kind === "differentiate" && item.related[0]?.url === orphan,
  );
  expect(competing?.url).toBe(primary);
  expect(competing?.evidence.join(" ")).toContain(
    "14 and 14 impressions for “audit receipts”",
  );
  const idea = randomUUID();
  const validate = () =>
    scoped(workspaceId, projectId, "read", (tx) =>
      revalidateImprovement(tx, scope, new Date(), idea, plan),
    );
  await db`insert into content_ideas(workspace_id,project_id,id,site,keyword,title,source,status,verification)
    values (${workspaceId},${projectId},${idea},'https://reports.invalid/',${plan.keyword},${plan.title},'search','approved',${JSON.stringify({ improvement: plan })}::text::jsonb)`;
  const active = await read();
  expect(active).toMatchObject({ active: 1, slots: 1 });
  expect(
    active.items
      .filter((i) => i.url === secondary || i.url === orphan)
      .every((i) => i.blocked !== null),
  ).toBe(true);
  expect(await validate()).toBe(true);
  const otherIdea = randomUUID();
  const refresh = required(
    items.find((item) => item.kind === "refresh" && item.url === primary),
  );
  await db`insert into content_ideas(workspace_id,project_id,id,site,keyword,title,source,status,verification)
    values (${workspaceId},${projectId},${otherIdea},'https://reports.invalid/',${refresh.keyword},${refresh.title},'search','pending',${JSON.stringify({ improvement: refresh })}::text::jsonb)`;
  const full = await read();
  expect(full).toMatchObject({ active: 2, slots: 0 });
  expect(full.items.every((item) => item.blocked)).toBe(true);
  expect(await validate()).toBe(true);
  await db`delete from content_ideas where id=${otherIdea}`;
  await db`update site_inventories set snapshot=jsonb_set(snapshot,'{pages,2,fingerprint}',to_jsonb(${randomUUID()}::text)) where project_id=${projectId}`;
  expect(await validate()).toBe(false);
  await db`update content_ideas set status='rejected',changed_at=now()-interval '44 days' where id=${idea}`;
  expect((await read()).items.find((i) => i.id === plan.id)?.blocked).toContain(
    "45 days",
  );
  await db`update content_ideas set changed_at=now()-interval '46 days' where id=${idea}`;
  expect(
    (await read()).items.find((i) => i.id === plan.id)?.blocked,
  ).toBeNull();
  await db`update site_inventories set snapshot=jsonb_set(jsonb_set(snapshot,'{pages,2,text}',snapshot#>'{pages,1,text}'),'{pages,2,links}',jsonb_build_array(${orphan}::text)) where project_id=${projectId}`;
  const duplicate = await read();
  expect(duplicate.items.some((i) => i.kind === "orphan")).toBe(false);
  expect(duplicate.items.find((i) => i.kind === "consolidate")?.links).toEqual([
    { from: secondary, to: primary, anchor: "" },
  ]);
  await db`update search_daily set provisional=true where project_id=${projectId} and date=current_date-14`;
  expect((await read()).items.some((i) => i.kind === "decay")).toBe(false);
  await db`update property_links set limited=true where project_id=${projectId}`;
  expect((await read()).items.some((i) => i.kind === "refresh")).toBe(false);
  await db`update property_links set limited=false where project_id=${projectId}`;
  await db`update google_grants set reconnect=true where workspace_id=${workspaceId}`;
  const disconnected = await read();
  expect(disconnected.searchDays).toBe(27);
  expect(disconnected.notes.join(" ")).toContain("Reconnect Search Console");
  expect(disconnected.items.some((i) => i.kind === "refresh")).toBe(false);
  await db`update site_profiles set setup=jsonb_set(setup,'{repositoryReview,inspection,implementation,forwarded}','["/guides"]'::jsonb)
    where project_id=${projectId}`;
  await db`update site_inventories set snapshot=jsonb_set(snapshot,'{pages}',(snapshot->'pages')||jsonb_build_array(
    snapshot#>'{pages,1}'||jsonb_build_object('url','https://reports.invalid/guides','canonical','https://reports.invalid/guides',
       'h1','Guides','links',jsonb_build_array(${primary}::text),'headings',jsonb_build_array(snapshot#>>'{pages,1,h1}'))))
    where project_id=${projectId}`;
  const forwarded = await read();
  expect(forwarded.pages).toBe(5);
  expect(forwarded.articles).toBe(3);
  expect(
    forwarded.items.find((i) => i.kind === "consolidate")?.blocked,
  ).toContain("outside the connected repository");
  await db`update site_inventories set snapshot=jsonb_set(snapshot,'{source}','"repo"') where project_id=${projectId}`;
  expect((await read()).items).toHaveLength(0);
});
