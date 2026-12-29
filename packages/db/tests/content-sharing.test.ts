import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { eq, inArray, sql } from "drizzle-orm";
import {
  authSchema,
  contentService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { contentIdeas } from "../src/content-schema";
import { initialContent } from "../src/content-view";
import { siteProfiles } from "../src/site-schema";
import { keywordMarkets } from "../src/keyword-schema";
import { tenant } from "../src/tenant";
import { url } from "./inventory-fixture";

test("verified queues are readable before profile review without exposing private setup or spending authority", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const database of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(database).hostname))
      throw Error("Queue sharing requires isolated local PostgreSQL");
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
  const members = [person("Viewer"), person("Editor"), person("Admin")];
  const users = [owner, ...members];
  try {
    await api.db.insert(authSchema.user).values(users);
    const org = workspaceService(api, owner);
    const workspaceId = (await org.createWorkspace("Books")).id;
    const projectId = (await org.createProject(workspaceId, "Learning")).id;
    const other = (await org.createProject(workspaceId, "Other")).id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    await site.add({ url });
    await site.issue({ hostname: new URL(url).hostname, method: "dns" });
    const secret = randomUUID();
    const future = new Date(Date.now() + 3600000);
    await admin.db
      .update(siteProfiles)
      .set({
        reviewed: false,
        description: secret,
        market: "Canada",
        language: "fr",
        timeZone: "America/Toronto",
        contentAt: future,
        content: {
          ...initialContent(url, owner.id),
          authorization: secret,
          picture: { owner: owner.id, version: secret, sealed: secret },
          enabled: true,
          earliest: future.toISOString(),
          quietDays: [0, 6],
        },
      })
      .where(eq(siteProfiles.projectId, projectId));
    await admin.db.insert(keywordMarkets).values({
      ...scope,
      country: "CA",
      language: "fr",
      research: {
        enabled: true,
        articlesPerWeek: 3,
        owner: owner.id,
        authorization: secret,
        policy: "default",
      },
      researchAt: future,
    });
    await admin.db.insert(contentIdeas).values(
      [url, url + "retired/"].map((site) => ({
        ...scope,
        site,
        keyword: "verbs",
        title: "Conjugating verbs",
        status: "approved" as const,
        source: "discovery" as const,
      })),
    );
    const readers = members.map((member) =>
      contentService(api, member, scope, undefined),
    );
    const roles = ["viewer", "editor", "admin"] as const;
    for (const [i, member] of members.entries()) {
      const { token } = await org.invite(workspaceId, {
        email: member.email,
        role: roles[i]!,
        projectIds: [projectId],
      });
      await workspaceService(api, member).accept(token);
      expect((await readers[i]!.dashboard()).items).toHaveLength(0);
    }
    await admin.db.execute(
      sql`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`,
    );
    const ownerState = await contentService(
      api,
      owner,
      scope,
      undefined,
    ).dashboard();
    expect(ownerState.items).toHaveLength(1);
    expect(ownerState.schedule).toMatchObject({
      enabled: true,
      refill: true,
      articlesPerWeek: 3,
    });
    for (const [i, member] of members.entries()) {
      const reader = readers[i]!;
      const view = await reader.dashboard();
      expect(view.items).toEqual(ownerState.items);
      expect(view.counts).toEqual(ownerState.counts);
      expect(view).toMatchObject({
        canManage: false,
        nextId: ownerState.nextId,
        schedule: {
          enabled: true,
          refill: true,
          quietDays: [0, 6],
          timeZone: "America/Toronto",
          nextCheck: future.toISOString(),
          researchAt: future.toISOString(),
          articlesPerWeek: 3,
          blockers: [],
          cycle: { stage: "queue" },
        },
      });
      expect(JSON.stringify(view)).not.toContain(secret);
      await expect(
        reader.change({ action: "park", id: view.items[0]!.id }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        contentService(
          api,
          member,
          { workspaceId, projectId: other },
          undefined,
        ).dashboard(),
      ).rejects.toMatchObject({ status: 404 });
      if (roles[i] !== "admin")
        expect(
          await siteService(api, member, workspaceId, projectId).get(),
        ).toBeNull();
      await tenant(api, member).scoped(
        workspaceId,
        projectId,
        "read",
        async (tx) => {
          const { rows } = await tx.execute(
            sql`select * from neatseo.shared_content_schedule(${workspaceId},${projectId})`,
          );
          expect(rows).toHaveLength(1);
          expect(JSON.stringify(rows)).not.toContain(secret);
        },
      );
      await tenant(api, member).scoped(
        workspaceId,
        other,
        "read",
        async (tx) => {
          const { rows } = await tx.execute(
            sql`select * from neatseo.shared_content_schedule(${workspaceId},${projectId})`,
          );
          expect(rows).toHaveLength(0);
        },
      );
    }
    await admin.db.execute(
      sql`update verification_challenges set last_error='missing' where project_id=${projectId}`,
    );
    for (const reader of readers)
      expect((await reader.dashboard()).items).toHaveLength(0);
  } finally {
    await admin.db.delete(authSchema.user).where(
      inArray(
        authSchema.user.id,
        users.map((u) => u.id),
      ),
    );
    await Promise.all([api.close(), admin.close()]);
  }
});
