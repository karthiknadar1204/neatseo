import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { eq, inArray, sql } from "drizzle-orm";
import {
  articleService,
  authSchema,
  contentService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { inventories } from "../src/inventory-schema";
import { connections } from "../src/provider-schema";
import { inventory, url } from "./inventory-fixture";

test("overview activity follows the verified site, permissions and latest recovery state", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const database of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(database).hostname))
      throw Error("Activity tests require isolated local PostgreSQL");
  const api = openDatabase(config);
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const person = (name: string) => ({
    id: randomUUID(),
    name,
    email: randomUUID() + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  });
  const owner = person("Publisher");
  const viewer = person("Reader");
  const secret = randomUUID();
  try {
    await api.db.insert(authSchema.user).values([owner, viewer]);
    const org = workspaceService(api, owner);
    const workspaceId = (await org.createWorkspace("Books")).id;
    const projectId = (await org.createProject(workspaceId, "Learning")).id;
    const scope = { workspaceId, projectId };
    const { token } = await org.invite(workspaceId, {
      email: viewer.email,
      role: "viewer",
      projectIds: [projectId],
    });
    await workspaceService(api, viewer).accept(token);
    const activity = async (actor: typeof owner) =>
      (
        await contentService(api, actor, scope, undefined).overview({
          githubConfigured: true,
          workflowsReady: true,
        })
      ).activity;
    await siteService(api, owner, workspaceId, projectId).add({ url });
    expect(await activity(owner)).toEqual([]);
    const fixture = Bun.spawnSync([
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/content-data.ts",
      workspaceId,
      projectId,
      "retry",
      owner.id,
    ]);
    if (fixture.exitCode) throw Error(fixture.stderr.toString());
    const [{ id, nextAt }] = JSON.parse(fixture.stdout.toString());
    await admin.db.insert(inventories).values({
      ...scope,
      url,
      exclusions: [],
      status: "completed",
      snapshot: inventory(),
      finishedAt: new Date(),
      nextAt: null,
    });
    await admin.db.insert(connections).values({
      ...scope,
      ownerId: owner.id,
      supplier: "openai",
      masked: secret,
      version: 1,
      status: "revoked",
      verifiedModels: [],
    });
    for (const site of [url, url + "retired/"])
      await admin.db.execute(sql`
        insert into research_runs (workspace_id,project_id,id,requester_id,request,input,status,result,finished_at)
        values (${workspaceId},${projectId},${randomUUID()},${owner.id},'{}',${JSON.stringify({ profile: { url: site } })}::jsonb,'completed','{"measured":4,"passed":1}',now())`);
    const first = await activity(owner);
    expect(first).toEqual(await activity(owner));
    expect(first.map((e) => e.title)).toEqual(
      expect.arrayContaining([
        "Website analysis completed",
        "Article written",
        "Topic selected",
        "Automatic retry scheduled",
        "Provider disconnected",
      ]),
    );
    expect(first.filter((e) => e.title === "Research completed")).toHaveLength(
      1,
    );
    expect(first.find((e) => e.retryAt)).toMatchObject({
      articleId: id,
      retryAt: nextAt,
      status: "pending",
    });
    expect(JSON.stringify(first)).not.toContain(secret);
    expect(new Set(first.map((e) => e.id)).size).toBe(first.length);
    const times = first.map((e) => Date.parse(e.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    await admin.db.execute(
      sql`update article_runs set status='uncertain',reason=${secret},next_at=null where id=${id}`,
    );
    const failed = await activity(owner);
    expect(failed.some((e) => e.retryAt)).toBe(false);
    expect(
      failed.find((e) => e.title === "Verification interrupted"),
    ).toMatchObject({ articleId: id, status: "attention" });
    expect(JSON.stringify(failed)).not.toContain(secret);
    expect(await activity(viewer)).toEqual([]);
    await expect(
      articleService(api, viewer, scope, undefined).detail(id),
    ).rejects.toMatchObject({ status: 404 });
    await admin.db
      .update(connections)
      .set({ status: "verified", sealed: secret })
      .where(eq(connections.projectId, projectId));
    await admin.db.execute(
      sql`update article_runs set status='completed',editorial=jsonb_set(editorial,'{state}','"approved"')||jsonb_build_object('revisions',(editorial->'revisions')||jsonb_build_array((editorial#>'{revisions,0}')||'{"origin":"repair","revision":2}'::jsonb)) where id=${id}`,
    );
    const openedAt = new Date(Date.now() - 40000).toISOString();
    const publishedAt = new Date(Date.now() - 30000).toISOString();
    const verifiedAt = new Date(Date.now() - 20000).toISOString();
    const checkedAt = new Date().toISOString();
    const publication = async (status: string) => {
      const view = {
        status: "merged",
        url: "https://github.com/example/books/pull/7",
        number: 7,
        openedAt,
      };
      const live = {
        status,
        url: url + "guide",
        publishedAt,
        verifiedAt,
        indexing: { status: "indexed", checkedAt },
      };
      await admin.db.execute(
        sql`update article_runs set context=context||${JSON.stringify({ publication: { view, live } })}::jsonb where id=${id}`,
      );
      return (await activity(owner)).filter(
        (e) => e.articleId === id || e.target === "connections",
      );
    };
    const interrupted = await publication("failed");
    expect(
      interrupted.some((e) => e.title === "Deployment verification failed"),
    ).toBe(true);
    expect(interrupted.some((e) => e.status === "success")).toBe(false);
    const recovered = await publication("live");
    expect(recovered.some((e) => e.status === "attention")).toBe(false);
    expect(
      recovered.find((e) => e.title === "Pull request opened · #7")?.at,
    ).toBe(openedAt);
    expect(recovered.find((e) => e.title === "Deployment verified")?.at).toBe(
      verifiedAt,
    );
    expect(
      recovered.find((e) => e.title === "Google indexed the article")?.at,
    ).toBe(checkedAt);
    expect(
      recovered.filter((e) => e.title === "Editorial repair completed"),
    ).toMatchObject([
      {
        detail: expect.stringContaining("Revision 2"),
        tab: "activity",
        articleId: id,
      },
    ]);
    await admin.db.execute(
      sql`update article_runs set context=jsonb_set(jsonb_set(context,'{publication,live,deployment}','"failure"'),'{publication,live,indexing,status}','"failed"'),editorial=jsonb_set(editorial,'{state}','"ready"') where id=${id}`,
    );
    const partial = await activity(owner);
    expect(partial.find((e) => e.title === "Public page verified")?.at).toBe(
      verifiedAt,
    );
    expect(
      partial.find((e) => e.title === "Google inspection failed"),
    ).toMatchObject({ target: "google", status: "attention" });
    expect(
      partial.some((e) =>
        [
          "Deployment verified",
          "Ready for approval",
          "Google indexed the article",
        ].includes(e.title),
      ),
    ).toBe(false);
    await admin.db.execute(
      sql`update verification_challenges set last_error='missing' where project_id=${projectId}`,
    );
    expect(await activity(owner)).toEqual([]);
    expect(await activity(viewer)).toEqual([]);
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(inArray(authSchema.user.id, [owner.id, viewer.id]));
    await Promise.all([api.close(), admin.close()]);
  }
});
