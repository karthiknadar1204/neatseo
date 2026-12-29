import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { eq, sql } from "drizzle-orm";
import {
  articleService,
  authSchema,
  inventoryService,
  openDatabase,
  siteService,
  submitArticle,
  workspaceService,
} from "../src";
import { databaseFailure } from "../src/checkpoint";
import { contentIdeas } from "../src/content-schema";
import { inventories } from "../src/inventory-schema";
import { inventory, profile, url } from "./inventory-fixture";

test("article preflight can validate while a workspace write holds the lock, but confirmation must wait", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const database of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(database).hostname))
      throw Error("Article submission requires isolated local PostgreSQL");
  const api = openDatabase({ ...config, DATABASE_POOL_MAX: 1 });
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const owner = {
    id: randomUUID(),
    name: "Publisher",
    email: randomUUID() + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const vault = randomBytes(32).toString("base64");
  const draft = {
    title: "Choosing language courses",
    slug: "language-courses",
    primary_keyword: "language courses",
    markdown: "# Choosing language courses\n\nTBD",
  };
  try {
    await api.db.insert(authSchema.user).values(owner);
    const org = workspaceService(api, owner);
    const workspaceId = (await org.createWorkspace("Courses")).id;
    const projectId = (await org.createProject(workspaceId, "Learning")).id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    await site.add({ url });
    await site.issue({ hostname: new URL(url).hostname, method: "dns" });
    await admin.db.execute(
      sql`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`,
    );
    await inventoryService(api, owner, scope).edit(null, profile);
    await admin.db
      .update(inventories)
      .set({ snapshot: inventory() })
      .where(eq(inventories.projectId, projectId));
    await admin.db.insert(contentIdeas).values({
      ...scope,
      site: url,
      keyword: draft.primary_keyword,
      title: draft.title,
      source: "agent",
      status: "approved",
    });
    const articles = articleService(api, owner, scope, vault);
    await articles.change({
      action: "settings",
      settings: {
        mode: "agent",
        delegate: ["writer"],
        latinSlugs: false,
        internalLinks: true,
        requireSources: true,
      },
    });
    for (const format of ["comparison", "audience"] as const) {
      await admin.db
        .update(contentIdeas)
        .set({
          verification: {
            format,
            owner: owner.id,
            authorization: null,
            request: randomUUID(),
          },
        })
        .where(eq(contentIdeas.projectId, projectId));
      for (const confirm of [false, true])
        expect(
          await submitArticle(
            api,
            owner,
            scope,
            vault,
            { ...draft, format: "guide" },
            confirm,
          ),
        ).toMatchObject({
          status: "rejected",
          blocking: expect.arrayContaining([
            expect.objectContaining({
              id: "format",
              fix: expect.stringContaining(format),
            }),
          ]),
        });
    }
    await api.db.execute(sql`set lock_timeout = '50ms'`);
    await admin.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`,
      );
      const submit = (confirm: boolean) =>
        submitArticle(api, owner, scope, vault, draft, confirm);
      expect(await submit(false)).toMatchObject({
        status: "rejected",
        blocking: expect.arrayContaining([
          expect.objectContaining({ id: "no-placeholder-text" }),
        ]),
      });
      expect(await submit(true).catch(databaseFailure)).toBe("55P03");
    });
    expect((await articles.dashboard()).articles).toHaveLength(0);
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});
