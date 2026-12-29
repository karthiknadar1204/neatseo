import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  authSchema,
  contentService,
  inventoryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { initialContent } from "../src/content-view";
import { setupService } from "../src/setup";
import { day } from "../src/keyword-rules";
import { researchInput } from "../src/research-input";
import { researchService } from "../src/research-service";
import {
  contentIdeas,
  inventories,
  keywordMarkets,
  researchRuns,
  siteProfiles,
} from "../src/schema";
import { required, tenant } from "../src/tenant";
import { articleRepository } from "./article-fixture";
import { inventory, profile, url } from "./inventory-fixture";
import { projectCredential } from "./project-credential";

test("A depleted queue gets one scheduled V2 attempt without changing its default policy", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const value of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(value).hostname))
      throw Error("Research refill tests require local PostgreSQL");
  const api = openDatabase(config);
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
  try {
    await api.db.insert(authSchema.user).values(owner);
    const ws = workspaceService(api, owner);
    const workspaceId = (await ws.createWorkspace("Studio")).id;
    const projectId = (await ws.createProject(workspaceId, "Classes")).id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    await site.add({ url });
    await site.issue({ method: "dns", hostname: new URL(url).hostname });
    await admin.db.execute(
      sql`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`,
    );
    await inventoryService(api, owner, scope).edit(null, profile);
    await admin.db
      .update(inventories)
      .set({ snapshot: inventory() })
      .where(eq(inventories.projectId, projectId));
    const setup = articleRepository(
      owner.id,
      url,
      21,
      "/articles/{slug}",
      true,
    );
    required(setup.repositoryReview.inspection).preview = {
      status: "complete",
      id: randomUUID(),
      expiresAt: new Date(Date.now() + day).toISOString(),
      captures: [],
    };
    await admin.db
      .update(siteProfiles)
      .set({ setup })
      .where(eq(siteProfiles.projectId, projectId));
    for (const supplier of ["openai", "dataforseo"] as const)
      await projectCredential(
        api,
        owner,
        workspaceId,
        projectId,
        supplier,
        vault,
      );
    const service = researchService(api, owner, scope, vault);
    const settings = {
      enabled: true,
      articlesPerWeek: 1,
      policy: "default",
    } as const;
    const read = () =>
      tenant(api, owner).scoped(workspaceId, projectId, "read", (tx) =>
        researchInput(tx, scope, owner.id, vault, new Date()),
      );
    const state = await read();
    expect(state.readiness.blockers).toEqual([]);
    const input = required(state.input);
    const content = {
      ...initialContent(url, owner.id),
      enabled: true,
      authorization: input.authorization,
    };
    const save = (earliest: string | null) =>
      admin.db
        .update(siteProfiles)
        .set({ content: { ...content, earliest } })
        .where(eq(siteProfiles.projectId, projectId));
    await save(null);
    const queue = contentService(api, owner, scope, vault);
    const empty = await queue.dashboard();
    expect(empty.counts.available).toBe(0);
    expect(empty.schedule.replenishment.state).toBe("off");
    const attempts = () =>
      admin.db
        .select()
        .from(researchRuns)
        .where(
          and(
            eq(researchRuns.projectId, projectId),
            sql`${researchRuns.request}->>'scheduled'='true'`,
          ),
        );
    for (const prior of [2, 1]) {
      const id = randomUUID();
      const at = new Date(Date.now() - prior * day);
      await admin.db.insert(researchRuns).values({
        ...scope,
        id,
        requesterId: owner.id,
        input,
        request: {
          id,
          policy: "default",
          scheduled: false,
          shadow: false,
          ignoreDead: false,
        },
        createdAt: at,
        finishedAt: at,
        status: "completed",
        result: sql`'{"engine":{},"passed":1,"measured":7,"shortlist":[],"searchRoom":0,"searchDays":0,"deadSeeds":[],"candidates":[{"source":"discovery","keyword":"grammar lessons","status":"deferred"}]}'::jsonb`,
      });
      await service.schedule(settings);
      if (prior === 2) {
        await service.due();
        expect(await attempts()).toHaveLength(0);
      }
    }
    expect((await read()).input?.backoff.recent_added).toEqual([0, 0]);
    await save(new Date(Date.now() + day).toISOString());
    await service.due();
    expect(await attempts()).toHaveLength(0);
    await save(null);
    await service.schedule({ ...settings, enabled: false });
    await service.due();
    expect(await attempts()).toHaveLength(0);
    await service.schedule(settings);
    await admin.db
      .update(keywordMarkets)
      .set({ research: sql`research || '{"authorization":"revoked"}'::jsonb` })
      .where(eq(keywordMarkets.projectId, projectId));
    await service.due();
    expect((await service.dashboard()).schedule.enabled).toBeFalse();
    expect(await attempts()).toHaveLength(0);
    await admin.db.insert(contentIdeas).values({
      ...scope,
      site: url,
      keyword: "excluded term",
      title: "Excluded term",
      source: "discovery",
      status: "pending",
    });
    await service.schedule({ ...settings, blockedTopics: ["excluded"] });
    expect((await read()).input?.stats.total).toBe(0);
    expect(
      (await queue.dashboard()).items.find((i) => i.keyword === "excluded term")
        ?.status,
    ).toBe("rejected");
    expect((await queue.dashboard()).schedule.replenishment.state).toBe("due");
    await Promise.all([service.due(), service.due()]);
    expect((await queue.dashboard()).schedule.replenishment.state).toBe(
      "running",
    );
    const first = await attempts();
    expect(first).toHaveLength(1);
    const run = required(first[0]);
    expect(run.request).toMatchObject({
      scheduled: true,
      policy: "v2",
      ignoreDead: false,
      shadow: false,
    });
    expect((await service.dashboard()).schedule.policy).toBe("default");
    await admin.db
      .update(researchRuns)
      .set({ status: "failed", finishedAt: new Date(), nextAt: null })
      .where(eq(researchRuns.id, run.id));
    await service.schedule(settings);
    await service.due();
    expect(await attempts()).toHaveLength(1);
    const keyword = "writing classes";
    const id = randomUUID();
    await service.run({ id, policy: "v2", shadow: false, ignoreDead: false });
    const [manual] = await admin.db
      .update(researchRuns)
      .set({
        status: "completed",
        finishedAt: new Date(),
        nextAt: null,
        result: sql`'{"engine":{},"passed":1,"measured":7,"shortlist":[],"searchRoom":0,"searchDays":0,"deadSeeds":[],"candidates":[{"source":"discovery","keyword":"writing classes","status":"approved"}]}'::jsonb`,
      })
      .where(eq(researchRuns.id, id))
      .returning();
    expect(required(manual).request).toMatchObject({
      scheduled: false,
      policy: "v2",
    });
    await admin.db.insert(contentIdeas).values({
      ...scope,
      site: url,
      runId: id,
      keyword,
      source: "discovery",
      status: "parked",
      title: "Writing classes",
    });
    await service.schedule(settings);
    await service.due();
    expect(await attempts()).toHaveLength(1);
    await admin.db
      .update(contentIdeas)
      .set({ status: "published", changedAt: new Date() })
      .where(eq(contentIdeas.runId, id));
    await service.schedule(settings);
    await Promise.all([service.due(), service.due()]);
    const after = await attempts();
    expect(after).toHaveLength(2);
    expect(after.find((r) => r.id !== run.id)?.request).toMatchObject({
      policy: "default",
      scheduled: true,
    });
    await service.due();
    expect(await attempts()).toHaveLength(2);
    const paused = await queue.change({ action: "pause" });
    expect(paused.schedule.replenishment.state).toBe("paused");
    expect(paused.schedule.open).toEqual([]);
    const hard = randomUUID();
    const easy = randomUUID();
    const last = randomUUID();
    const ideas = [
      { id: hard, keyword: "sentence structure", volume: 720, difficulty: 9 },
      { id: easy, keyword: "exam preparation", volume: 590, difficulty: 0 },
      { id: last, keyword: "language exchange", volume: 100, difficulty: 0 },
    ].map(({ id, keyword, volume, difficulty }, i) => ({
      ...scope,
      id,
      keyword,
      title: keyword,
      site: url,
      status: "pending" as const,
      source: "discovery" as const,
      volume,
      difficulty,
      rank: i + 1,
      createdAt: new Date(Date.now() - (3 - i) * day),
    }));
    await admin.db.insert(contentIdeas).values(ideas);
    const resumed = await queue.change({ action: "resume" });
    expect(resumed.counts.available).toBe(ideas.length);
    const approved = resumed.items.filter((i) => i.status === "approved");
    expect(approved.map((i) => i.id)).toEqual([easy, hard, last]);
    expect(resumed.nextId).toBe(easy);
    expect(approved.every((i) => i.expectedAt)).toBeTrue();
    const reordered = await queue.change({ action: "order", ids: [last] });
    expect(
      reordered.items.filter((i) => i.status === "approved").map((i) => i.id),
    ).toEqual([last, easy, hard]);
    expect(reordered.nextId).toBe(last);
    await expect(
      queue.change({
        action: "suggest",
        id: randomUUID(),
        keyword: " Exam preparation!",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_DUPLICATE" });
    const off = await queue.change({
      action: "settings",
      enabled: false,
      refill: false,
      quietDays: [],
      articlesPerWeek: 1,
    });
    expect(off.schedule.open).toEqual([]);
    expect(
      off.items
        .filter((i) => i.status === "approved")
        .every((i) => i.expectedAt === null),
    ).toBeTrue();
    await admin.db.insert(contentIdeas).values({
      ...scope,
      site: url,
      keyword: "additional topic",
      title: "Additional topic",
      source: "search",
      status: "pending",
    });
    const nextMarket = input.market.country === "GB" ? "US" : "GB";
    await setupService(api, owner, scope).edit({
      country: nextMarket,
      language: "en",
    });
    const switched = await queue.dashboard();
    expect(switched.nextId).toBeNull();
    expect(switched.counts.total).toBe(0);
    expect(switched.items.find((i) => i.id === easy)).toMatchObject({
      status: "failed",
      volume: null,
      difficulty: null,
      position: null,
    });
    expect(
      switched.items.find((i) => i.keyword === "additional topic")?.status,
    ).toBe("failed");
    expect(switched.items.find((i) => i.runId === id)?.status).toBe(
      "published",
    );
    expect(
      (await read()).input?.history.topics.map((t) => t.keyword),
    ).not.toContain("exam preparation");
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});
