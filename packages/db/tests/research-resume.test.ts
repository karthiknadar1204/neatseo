import { randomBytes, randomUUID } from "node:crypto";
import { test, expect } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { candidateTask, jevModel, researchResume } from "@repo/contracts";
import * as provider from "../../../apps/worker/src/keyword-provider";
import { researchProvider, requestId } from "../src/research-provider";
import { ResearchWaiting } from "../src/research-pause";
import { modelExecutions } from "../src/model-schema";
import { readModelAttempt } from "../src/model-provider";
import { authSchema, openDatabase, workspaceService } from "../src";
import { initialContent } from "../src/content-view";
import {
  keywordTasks,
  memberships,
  projectAccess,
  researchRuns,
  siteProfiles,
} from "../src/schema";
import { researchService } from "../src/research-service";
import { required } from "../src/tenant";
import { url } from "./inventory-fixture";
import { prepareResearchResume } from "./research-resume-fixture";

async function setup() {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const value of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(value).hostname))
      throw Error("Research recovery tests require local PostgreSQL");
  const api = openDatabase(config);
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const owner = {
    id: randomUUID(),
    name: "Owner",
    email: randomUUID() + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const adminUser = {
    ...owner,
    id: randomUUID(),
    email: randomUUID() + "@example.org",
  };
  const vault = randomBytes(32).toString("base64");
  async function close() {
    await admin.db
      .delete(authSchema.user)
      .where(inArray(authSchema.user.id, [owner.id, adminUser.id]));
    await Promise.all([api.close(), admin.close()]);
  }
  try {
    await api.db.insert(authSchema.user).values([owner, adminUser]);
    const workspace = workspaceService(api, owner);
    const workspaceId = (await workspace.createWorkspace("Team")).id;
    const projectId = (await workspace.createProject(workspaceId, "Site")).id;
    const scope = { workspaceId, projectId };
    const { id, finishedAt, taskId } = await prepareResearchResume(
      api,
      admin,
      owner,
      scope,
      vault,
    );
    const service = researchService(api, owner, scope, vault);
    return {
      api,
      admin,
      owner,
      adminUser,
      workspace,
      scope,
      vault,
      service,
      id,
      finishedAt,
      taskId,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

test("Only the current owner can resume the most recent safe paid checkpoint once", async () => {
  const {
    api,
    admin,
    owner,
    adminUser,
    workspace,
    scope,
    vault,
    service,
    id,
    finishedAt,
    taskId,
    close,
  } = await setup();
  const { workspaceId, projectId } = scope;
  try {
    expect(researchResume.safeParse({ finishedAt }).success).toBe(false);
    expect(
      researchResume.safeParse({ finishedAt, confirmed: true }).success,
    ).toBe(true);
    const canResume = async () =>
      (await service.dashboard(id)).runs.find((r) => r.id === id)?.canResume;
    const blocked = { code: "RESEARCH_NOT_READY" };
    const resume = () => service.resume(id, finishedAt);
    expect(await canResume()).toBe(true);
    await admin.db
      .insert(memberships)
      .values({ workspaceId, userId: adminUser.id, role: "admin" });
    await admin.db
      .insert(projectAccess)
      .values({ ...scope, userId: adminUser.id });
    const other = researchService(api, adminUser, scope, vault);
    expect((await other.dashboard()).runs[0]?.canResume).toBeUndefined();
    await expect(other.resume(id, finishedAt)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const otherProject = await workspace.createProject(workspaceId, "Other");
    await expect(
      researchService(
        api,
        owner,
        { workspaceId, projectId: otherProject.id },
        vault,
      ).resume(id, finishedAt),
    ).rejects.toMatchObject(blocked);
    await expect(
      service.resume(id, new Date(0).toISOString()),
    ).rejects.toMatchObject(blocked);
    const pause = {
      at: new Date().toISOString(),
      rule: "manual",
      reason: "Paused",
    };
    await admin.db
      .update(siteProfiles)
      .set({ content: { ...initialContent(url, owner.id), pause } })
      .where(eq(siteProfiles.projectId, projectId));
    expect(await canResume()).toBeUndefined();
    await expect(resume()).rejects.toMatchObject(blocked);
    await admin.db
      .update(siteProfiles)
      .set({ content: null })
      .where(eq(siteProfiles.projectId, projectId));
    await admin.db
      .update(keywordTasks)
      .set({ status: "uncertain" })
      .where(eq(keywordTasks.id, taskId));
    expect(await canResume()).toBeUndefined();
    await expect(resume()).rejects.toMatchObject(blocked);
    await admin.db
      .update(keywordTasks)
      .set({ status: "complete" })
      .where(eq(keywordTasks.id, taskId));
    const [failed] = await admin.db
      .select()
      .from(researchRuns)
      .where(eq(researchRuns.id, id));
    const attempts = await Promise.allSettled([resume(), resume()]);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    const [queued] = await admin.db
      .select()
      .from(researchRuns)
      .where(eq(researchRuns.id, id));
    expect(queued).toMatchObject({
      status: "queued",
      reason: null,
      finishedAt: null,
    });
    expect(queued?.checkpoints["suggestions-1"]?.receipts).toMatchObject([
      { id: taskId, costMicros: 1400 },
    ]);
    expect(
      await admin.db
        .select({ id: keywordTasks.id })
        .from(keywordTasks)
        .where(eq(keywordTasks.projectId, projectId)),
    ).toEqual([{ id: taskId }]);
    await admin.db
      .update(researchRuns)
      .set(required(failed))
      .where(eq(researchRuns.id, id));
    const later = randomUUID();
    await service.run({
      id: later,
      policy: "default",
      shadow: false,
      ignoreDead: false,
    });
    await admin.db
      .update(researchRuns)
      .set({ status: "failed", nextAt: null, finishedAt: new Date() })
      .where(eq(researchRuns.id, later));
    expect(await canResume()).toBeUndefined();
    await expect(resume()).rejects.toMatchObject(blocked);
  } finally {
    await close();
  }
});

test("A competing judge delays research, preserves the paid checkpoint and keeps mismatched model requests blocked", async () => {
  const {
    api,
    admin,
    owner,
    scope,
    vault,
    service,
    id,
    finishedAt,
    taskId,
    close,
  } = await setup();
  try {
    const cause =
      "Research stopped while saving progress for Qualifying opportunities. REQUEST_CONFLICT";
    const [failed] = await admin.db
      .update(researchRuns)
      .set({ reason: cause })
      .where(eq(researchRuns.id, id))
      .returning();
    const canResume = async () =>
      (await service.dashboard(id)).runs[0]?.canResume;
    expect(await canResume()).toBeUndefined();
    const task = candidateTask(required(failed).input.profile, [
      { keyword: "language classes", volume: 20, kd: 0 },
    ]);
    const route = { ...jevModel, connectionId: randomUUID(), version: 1 };
    const competing = randomUUID();
    const pending = {
      ...scope,
      role: "judge" as const,
      requesterId: owner.id,
      plan: { primary: route, fallback: null, effort: "low" as const },
      task,
      attempts: [],
      status: "running" as const,
    };
    await admin.db.insert(modelExecutions).values({
      ...pending,
      requestKey: competing,
      createdAt: new Date(+new Date(finishedAt) - 1000),
    });
    expect(await canResume()).toBe(true);
    await service.resume(id, finishedAt);
    const [claimed] = await admin.db
      .update(researchRuns)
      .set({ status: "running", nextAt: new Date(Date.now() + 60000) })
      .where(eq(researchRuns.id, id))
      .returning();
    const run = required(claimed);
    const io = researchProvider(api, owner, scope, vault, provider, run);
    const qualify = () => io.model("judge", task, "judge-1");
    const before = Date.now();
    const waiting = await qualify().catch((error: unknown) => error);
    if (!(waiting instanceof ResearchWaiting))
      throw Error("Expected a scheduled retry");
    expect(+waiting.nextAt).toBeGreaterThan(before);
    expect(run.checkpoints["suggestions-1"]?.receipts).toMatchObject([
      { id: taskId, costMicros: 1400 },
    ]);
    expect(run.checkpoints["judge-1"]).toEqual({
      ids: [],
      reused: [],
      receipts: [],
      retries: 1,
    });
    await admin.db
      .update(modelExecutions)
      .set({ status: "completed" })
      .where(eq(modelExecutions.requestKey, competing));
    const key = requestId(id, "judge-1");
    await admin.db
      .insert(modelExecutions)
      .values({ ...pending, requestKey: key });
    await expect(qualify()).rejects.toBeInstanceOf(ResearchWaiting);
    const attempt = readModelAttempt(
      route,
      task,
      200,
      {
        model: route.model,
        usage: { input_tokens: 55, output_tokens: 0 },
        answers: {
          fit_0: { noul: 0.92 },
          intent_0: { choice: "commercial" },
          format_0: { choice: "guide" },
          evergreen_0: { noul: 0.9 },
          pitch_0: { noul: 0 },
        },
      },
      200,
    );
    await admin.db
      .update(modelExecutions)
      .set({ status: "completed", attempts: [attempt] })
      .where(eq(modelExecutions.requestKey, key));
    expect((await qualify()).answers).toEqual(attempt.answers);
    expect((await qualify()).answers).toEqual(attempt.answers);
    expect(run.checkpoints["judge-1"]?.receipts).toMatchObject([
      { id: key, status: "complete" },
    ]);
    const different = candidateTask(run.input.profile, [
      { keyword: "full immersion", volume: 40, kd: 2 },
    ]);
    await expect(io.model("judge", different, "judge-1")).rejects.toThrow(
      "REQUEST_CONFLICT",
    );
  } finally {
    await close();
  }
});
