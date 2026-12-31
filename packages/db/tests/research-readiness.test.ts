import { compareIdeas } from "../src/content-order";
import { contentService } from "../src/content-service";
import { contentIdeas } from "../src/content-schema";
import { recordResearchIdeas } from "../src/content-store";
import * as provider from "../../../apps/worker/src/keyword-provider";
import { researchMeasurements } from "../src/research-engine-measurements";
import { ResearchPaused, ResearchWaiting } from "../src/research-pause";
import { executionPlan } from "../src/automation";
import {
  mergedDifficulty,
  requestId,
  researchProvider,
} from "../src/research-provider";
import { modelExecutions } from "../src/model-schema";
import { readModelAttempt } from "../src/model-provider";
import { expect, test } from "bun:test";
import { randomUUID, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  candidateTask,
  defaultAutomationModel,
  jevModel,
  websiteProfile,
  type KeywordInput,
  type ResearchCandidate,
} from "@repo/contracts";
import {
  authSchema,
  discoveryService,
  runDiscoveryJob,
  inventoryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { day, fingerprint } from "../src/keyword-rules";
import { keywordMarkets, keywordTasks } from "../src/keyword-schema";
import { countIndexedPublications, researchInput } from "../src/research-input";
import {
  nextResearchCheck,
  replenishment,
  researchService,
} from "../src/research-service";
import { researchRuns } from "../src/research-schema";
import { required, tenant } from "../src/tenant";
import { projectCredential } from "./project-credential";

test("30A · Morning research observes early, normal and empty-run intervals", () => {
  const anchor = new Date("2026-01-01T05:30:00Z");
  const after = (days: number) => new Date(+anchor + days * day);
  expect(nextResearchCheck(after(1), anchor, 4 * day)).toEqual({
    due: false,
    next: after(4),
  });
  expect(nextResearchCheck(after(4), anchor, 4 * day)).toEqual({
    due: true,
    next: after(5),
  });
  expect(nextResearchCheck(after(6.5), anchor, 6.5 * day)).toEqual({
    due: false,
    next: after(7),
  });
  expect(nextResearchCheck(after(6.5), undefined, 6.5 * day).due).toBe(true);
  expect(nextResearchCheck(after(7), anchor, 28 * day)).toEqual({
    due: false,
    next: after(28),
  });
});

test("30A · Only verified newly published articles indexed after publication count toward expansion", () => {
  const publishedAt = new Date("2026-01-01T00:00:00Z");
  const proof = { newPage: true, rollback: false, afterHash: "verified" };
  const publication = {
    proof,
    publishedAt,
    url: "https://www.example.org/article/",
  };
  const indexed = new Map(
    ["article", "preexisting", "withdrawn", "revision", "old-index"].map(
      (path) => [
        "example.org/" + path,
        +publishedAt + (path === "old-index" ? -1 : 1),
      ],
    ),
  );
  expect(
    countIndexedPublications(indexed, [
      {
        ...publication,
        url: "https://example.org/withdrawn",
        proof: { ...proof, rollback: true },
      },
      { ...publication, url: "https://example.org/withdrawn" },
      publication,
      { ...publication, url: "https://example.org/article" },
      {
        ...publication,
        url: "https://example.org/revision",
        proof: { ...proof, newPage: false },
      },
      { ...publication, url: "https://example.org/old-index" },
    ]),
  ).toBe(1);
});

async function createResearchProject() {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [DATABASE_URL_UNPOOLED, config.DATABASE_URL])
    if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
      throw new Error("Research tests require local PostgreSQL");
  const api = openDatabase(config),
    admin = openDatabase({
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
  const vault = randomBytes(32).toString("base64");
  async function close() {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
  try {
    await api.db.insert(authSchema.user).values(owner);
    const app = workspaceService(api, owner);
    const workspaceId = (await app.createWorkspace("Studio")).id;
    const projectId = (await app.createProject(workspaceId, "Site")).id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    const hostname = "studio.example.org";
    await site.add({ url: "https://" + hostname + "/" });
    await site.issue({ method: "dns", hostname });
    await admin.db.execute(
      sql`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`,
    );
    const state = required(await site.get());
    await site.save({ ...state.profile, exclusions: ["/internal"] });
    await inventoryService(api, owner, scope).edit(
      null,
      websiteProfile.parse({
        name: "Studio",
        short: "Language classes for professionals.",
        tagline: "",
        long: "",
        language: "en",
        categories: ["Education"],
        tags: [],
        problems: [],
        offerings: [],
        differentiators: [],
        writingStyle: "",
        audience: "",
        claims: [],
      }),
    );
    const credential = await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      "dataforseo",
      vault,
    );
    return {
      api,
      admin,
      owner,
      scope,
      vault,
      hostname,
      credential,
      config,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

test("Research and trend scans wait for a busy model without accepting mismatched requests", async () => {
  const { api, admin, owner, scope, vault, close } =
    await createResearchProject();
  try {
    const { workspaceId, projectId } = scope;
    await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      defaultAutomationModel.supplier,
      vault,
    );
    const { input, plan } = await tenant(api, owner).scoped(
      workspaceId,
      projectId,
      "read",
      async (tx) => ({
        input: required(
          (await researchInput(tx, scope, owner.id, vault, new Date())).input,
        ),
        plan: required(await executionPlan(tx, scope, "researcher")),
      }),
    );
    const id = randomUUID();
    const running = {
      ...scope,
      requesterId: owner.id,
      role: "researcher" as const,
      task: {
        kind: "generate" as const,
        instructions: "Suggest related searches.",
        state: {},
        format: "json" as const,
        maxOutputTokens: 100,
        search: false,
      },
      plan,
      attempts: [],
    };
    await admin.db.insert(modelExecutions).values({
      ...running,
      requestKey: randomUUID(),
      status: "running",
    });
    const scan = discoveryService(api, owner, scope, vault);
    const started = required((await scan.change({ action: "scan" })).active);
    await runDiscoveryJob(api, vault, projectId, provider);
    expect((await scan.dashboard()).active).toMatchObject({
      id: started.id,
      status: "queued",
      step: "Waiting for the research model",
      receipts: [],
    });
    await admin.db.insert(researchRuns).values({
      ...scope,
      id,
      requesterId: owner.id,
      input,
      status: "running",
      nextAt: new Date(Date.now() + 60000),
      request: {
        id,
        policy: "default",
        ignoreDead: false,
        shadow: false,
        scheduled: false,
      },
    });
    async function saved() {
      const [run] = await admin.db
        .select()
        .from(researchRuns)
        .where(eq(researchRuns.id, id));
      return required(run);
    }
    async function widen() {
      const io = researchProvider(
        api,
        owner,
        scope,
        vault,
        provider,
        await saved(),
      );
      return io.model("researcher", running.task, "widen");
    }
    for (let retries = 1; retries <= 7; retries++) {
      await expect(widen()).rejects.toBeInstanceOf(ResearchWaiting);
      expect((await saved()).checkpoints.widen).toEqual({
        ids: [],
        reused: [],
        receipts: [],
        retries,
      });
    }
    await expect(widen()).rejects.toThrow("The research model stayed busy");
    expect(
      await admin.db
        .select()
        .from(modelExecutions)
        .where(eq(modelExecutions.projectId, projectId)),
    ).toHaveLength(1);
    await admin.db.insert(modelExecutions).values({
      ...running,
      requestKey: requestId(id, "widen"),
      status: "completed",
      task: { ...running.task, instructions: "A different request." },
    });
    await expect(widen()).rejects.toThrow("REQUEST_CONFLICT");
  } finally {
    await close();
  }
});

test("Research pauses on workspace lock timeouts and replays the same seed without purchasing it again", async () => {
  const { api, admin, owner, scope, vault, credential, config, close } =
    await createResearchProject();
  const { workspaceId, projectId } = scope;
  const worker = openDatabase({ ...config, DATABASE_POOL_MAX: 1 });
  worker.db.$client.options.lock_timeout = 100;
  try {
    const project = tenant(api, owner);
    const state = await project.scoped(workspaceId, projectId, "read", (tx) =>
      researchInput(tx, scope, owner.id, vault, new Date()),
    );
    const input = required(state.input);
    const id = randomUUID();
    const [row] = await admin.db
      .insert(researchRuns)
      .values({
        ...scope,
        id,
        requesterId: owner.id,
        request: {
          id,
          policy: "default",
          ignoreDead: false,
          shadow: false,
          scheduled: false,
        },
        input,
        status: "running",
        nextAt: new Date(Date.now() + 60000),
      })
      .returning();
    const run = required(row);
    const keywords = ["language classes"];
    const request: KeywordInput = {
      ...input.market,
      domain: input.profile.domain,
      tag: randomUUID(),
      operation: "suggestions",
      requireDifficulty: true,
      keywords,
      depth: 10,
      limit: 100,
      sweep: false,
    };
    await admin.db.insert(keywordTasks).values({
      ...scope,
      id: request.tag,
      input: request,
      requesterId: owner.id,
      connectionId: credential.id,
      version: credential.version,
      source: "research",
      fingerprint: fingerprint(request),
      status: "complete",
      settledAt: new Date(),
      response: {
        id: randomUUID(),
        code: 20000,
        status: "complete",
        costMicros: 0,
        metrics: [],
      },
    });
    expect(fingerprint(request)).not.toBe(
      fingerprint({ ...request, requireDifficulty: undefined }),
    );
    const io = researchProvider(worker, owner, scope, vault, provider, run);
    const expand = () =>
      researchMeasurements(io.purchase).expand(keywords, "seeds");
    const task = candidateTask(
      input.profile,
      keywords.map((keyword) => ({ keyword, volume: null, kd: null })),
    );
    await project.scoped(workspaceId, projectId, "write", async () => {
      await expect(expand()).rejects.toBeInstanceOf(ResearchPaused);
      await expect(io.model("judge", task, "judge-1")).rejects.toBeInstanceOf(
        ResearchPaused,
      );
    });
    expect(run.checkpoints).toEqual({});
    expect((await expand()).errors).toEqual([]);
    const [saved] = await admin.db
      .select()
      .from(researchRuns)
      .where(eq(researchRuns.id, id));
    expect(saved?.checkpoints["suggestions-1"]?.receipts).toMatchObject([
      { id: request.tag, cached: true, costMicros: 0, status: "complete" },
    ]);
    const service = researchService(api, owner, scope, vault);
    const receipt = required(
      (await service.dashboard(id)).runs[0]?.receipts[0],
    );
    expect(receipt.preview).toBe(keywords[0]!);
    const trace = await service.trace(id, {
      step: receipt.key,
      receipt: request.tag,
    });
    expect(trace).toMatchObject({
      cached: true,
      costMicros: 0,
      durationMs: null,
      unavailable: null,
    });
    expect(trace.sections[0]?.items).toContainEqual({
      label: "Query",
      value: keywords[0],
    });
  } finally {
    await worker.close();
    await close();
  }
});

test("A late paid keyword receipt appears in history and resumes the same checkpoint without reordering a task", async () => {
  const { api, admin, owner, scope, vault, credential, close } =
    await createResearchProject();
  try {
    const { workspaceId, projectId } = scope;
    const input = required(
      (
        await tenant(api, owner).scoped(workspaceId, projectId, "read", (tx) =>
          researchInput(tx, scope, owner.id, vault, new Date()),
        )
      ).input,
    );
    const id = randomUUID();
    const keywords = ["professional classes"];
    const request: KeywordInput = {
      ...input.market,
      domain: input.profile.domain,
      tag: randomUUID(),
      operation: "suggestions",
      keywords,
      depth: 10,
      limit: 100,
      sweep: false,
    };
    const lease = new Date(Date.now() + 60_000);
    await admin.db.insert(keywordTasks).values({
      ...scope,
      id: request.tag,
      input: request,
      requesterId: owner.id,
      connectionId: credential.id,
      version: credential.version,
      source: "research",
      fingerprint: fingerprint(request),
      status: "queued",
      nextAt: lease,
    });
    const [row] = await admin.db
      .insert(researchRuns)
      .values({
        ...scope,
        id,
        requesterId: owner.id,
        request: {
          id,
          policy: "default",
          ignoreDead: false,
          shadow: false,
          scheduled: false,
        },
        input,
        status: "running",
        nextAt: lease,
        checkpoints: {
          "suggestions-1": { ids: [request.tag], reused: [], receipts: [] },
        },
      })
      .returning();
    const expand = () =>
      researchMeasurements(
        researchProvider(
          api,
          owner,
          scope,
          vault,
          provider,
          structuredClone(required(row)),
        ).purchase,
      ).expand(keywords, "seeds");
    await expect(expand()).rejects.toMatchObject({ nextAt: lease });
    const service = researchService(api, owner, scope, vault);
    expect((await service.dashboard(id)).runs[0]?.receipts).toEqual([]);
    await admin.db
      .update(keywordTasks)
      .set({
        nextAt: null,
        status: "complete",
        settledAt: new Date(),
        response: {
          id: randomUUID(),
          code: 20000,
          status: "complete",
          costMicros: 1400,
          metrics: [],
        },
      })
      .where(eq(keywordTasks.id, request.tag));
    const receipt = required(
      (await service.dashboard(id)).runs[0]?.receipts[0],
    );
    expect(receipt).toMatchObject({
      id: request.tag,
      cached: false,
      costMicros: 1400,
      status: "complete",
    });
    expect(
      await service.trace(id, { step: receipt.key, receipt: request.tag }),
    ).toMatchObject({ status: "complete", costMicros: 1400 });
    expect((await expand()).errors).toEqual([]);
    const [saved] = await admin.db
      .select()
      .from(researchRuns)
      .where(eq(researchRuns.id, id));
    expect(saved?.checkpoints["suggestions-1"]?.receipts).toMatchObject([
      { id: request.tag, cached: false, costMicros: 1400 },
    ]);
    expect(
      await admin.db
        .select({ id: keywordTasks.id })
        .from(keywordTasks)
        .where(eq(keywordTasks.projectId, projectId)),
    ).toEqual([{ id: request.tag }]);
  } finally {
    await close();
  }
});

test("A research trace resolves duplicate receipt IDs to the saved attempts and shows only that attempt's judgments", async () => {
  const { api, admin, owner, scope, vault, close } =
    await createResearchProject();
  try {
    const service = researchService(api, owner, scope, vault);
    const input = required(
      (
        await tenant(api, owner).scoped(
          scope.workspaceId,
          scope.projectId,
          "read",
          (tx) => researchInput(tx, scope, owner.id, vault, new Date()),
        )
      ).input,
    );
    const id = randomUUID(),
      requestKey = requestId(id, "judge-1");
    const task = candidateTask(input.profile, [
      { keyword: "evening classes", volume: 10, kd: 0 },
    ]);
    const route = { ...jevModel, connectionId: randomUUID(), version: 1 };
    const attempts = [
      readModelAttempt(route, task, 429, { error: "Rate limited" }, 100),
      readModelAttempt(
        route,
        task,
        200,
        {
          model: "jev-1.16.0",
          usage: { input_tokens: 50, output_tokens: 0 },
          answers: {
            fit_0: { noul: 0.3 },
            intent_0: { choice: "commercial" },
            format_0: { choice: "guide" },
            evergreen_0: { noul: 0.9 },
            pitch_0: { noul: 0 },
          },
        },
        220,
      ),
    ];
    const step = "Qualifying opportunities";
    await admin.db.insert(researchRuns).values({
      ...scope,
      id,
      requesterId: owner.id,
      request: {
        id,
        policy: "default",
        ignoreDead: false,
        shadow: false,
        scheduled: false,
      },
      input,
      status: "running",
      nextAt: new Date(Date.now() + 60000),
      checkpoints: {
        "judge-1": {
          ids: [requestKey],
          reused: [],
          receipts: attempts.map((a) => ({
            key: step,
            id: requestKey,
            status: a.failure ?? "complete",
            costMicros: a.usage?.costMicros ?? null,
            provider: a.actualModel ?? a.route.model,
            cached: false,
          })),
        },
      },
    });
    const query = { step, receipt: requestKey };
    expect((await service.trace(id, query)).unavailable).toBeTruthy();
    await admin.db.insert(modelExecutions).values({
      ...scope,
      requestKey,
      requesterId: owner.id,
      role: "judge",
      plan: { primary: route, fallback: null, effort: "low" },
      task,
      attempts,
      status: "completed",
    });
    const first = await service.trace(id, query);
    expect(first).toMatchObject({
      status: "rejected",
      durationMs: 100,
      inputTokens: null,
    });
    expect(JSON.stringify(first.sections)).not.toContain("below 0.70");
    const second = await service.trace(id, { ...query, attempt: "1" });
    expect(second).toMatchObject({
      status: "complete",
      durationMs: 220,
      inputTokens: 50,
      searchCalls: 0,
    });
    expect(
      second.sections.find((row) => row.kind === "output")?.items,
    ).toMatchObject([
      {
        label: "evening classes",
        status: "rejected",
        value: "Audience fit 0.30 below 0.70",
        detail: expect.stringContaining("Page format · guide"),
      },
    ]);
    expect(JSON.stringify(second)).not.toContain(route.connectionId);
    await expect(
      service.trace(id, { ...query, attempt: "2" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  } finally {
    await close();
  }
});

test("30A · Readiness isolates project history, remembers policy without recurrence and orders seeds by measured volume", async () => {
  const { api, admin, owner, scope, vault, hostname, credential, close } =
    await createResearchProject();
  const { workspaceId, projectId } = scope;
  try {
    const service = researchService(api, owner, scope, vault);
    const plan = {
      enabled: false,
      articlesPerWeek: 3,
      blockedTopics: ["Coupon codes"],
      policy: "v2",
    } as const;
    await service.schedule({ ...plan, blockedTopics: [...plan.blockedTopics] });
    const read = () =>
      tenant(api, owner).scoped(workspaceId, projectId, "read", (tx) =>
        researchInput(tx, scope, owner.id, vault, new Date()),
      );
    const { market, input: current } = await read();
    const input = required(current);
    expect(input.profile.blockedTopics).toEqual(["Coupon codes"]);
    const keywords = [
      "subject unknown",
      "low volume",
      "high volume",
      "no searches",
    ];
    const id = randomUUID();
    const request: KeywordInput = {
      ...market,
      tag: id,
      operation: "overview",
      depth: 10,
      limit: 100,
      sweep: false,
      domain: hostname,
      keywords,
    };
    await admin.db
      .update(keywordMarkets)
      .set({
        tracked: keywords.map((keyword) => ({
          id: randomUUID(),
          keyword,
          createdAt: new Date().toISOString(),
        })),
      })
      .where(eq(keywordMarkets.projectId, projectId));
    await admin.db.insert(keywordTasks).values({
      ...scope,
      id,
      input: request,
      version: credential.version,
      connectionId: credential.id,
      requesterId: owner.id,
      source: "manual",
      fingerprint: fingerprint(request),
      status: "complete",
      settledAt: new Date(),
      response: {
        id: randomUUID(),
        code: 20000,
        status: "complete",
        costMicros: 0,
        metrics: keywords.map((keyword, index) => ({
          keyword,
          volume: [null, 25, 70, 0][index]!,
          difficulty: null,
          competition: null,
          cpc: null,
          otherLanguage: null,
          detectedLanguage: null,
          intent: null,
        })),
      },
    });
    const difficulty = { ...request, operation: "difficulty" as const };
    const scored = {
      keyword: keywords[0]!,
      volume: null,
      difficulty: 12,
      otherLanguage: null,
      competition: null,
      cpc: null,
      detectedLanguage: null,
      intent: null,
    };
    const base = {
      id: randomUUID(),
      code: 20000,
      costMicros: 0,
      status: "complete" as const,
    };
    const newest = {
      input: { ...difficulty, keywords: [scored.keyword] },
      response: { ...base, metrics: [] },
    };
    const other = { ...scored, keyword: keywords[1]!, difficulty: 0 };
    const old = {
      input: difficulty,
      response: { ...base, metrics: [scored, other] },
    };
    expect(mergedDifficulty([newest, old], keywords)).toEqual([other]);
    const dr = {
      ...request,
      operation: "domain" as const,
      keywords: [],
      tag: randomUUID(),
    };
    await admin.db.insert(keywordTasks).values({
      ...scope,
      id: dr.tag,
      input: dr,
      version: credential.version,
      connectionId: credential.id,
      requesterId: owner.id,
      source: "research",
      fingerprint: fingerprint(dr),
      status: "complete",
      settledAt: new Date(Date.now() - 31 * day),
      response: {
        ...base,
        strength: {
          rating: 41,
          backlinks: 10,
          referringDomains: 3,
          referringMainDomains: 3,
          spamScore: null,
        },
      },
    });
    expect((await read()).input?.lastRating).toBe(41);
    const idea: ResearchCandidate = {
      keyword: "language classes",
      source: "discovery",
      status: "approved",
      reason: "Relevant",
      volume: 120,
      difficulty: 0,
      position: null,
      impressions: null,
      days: null,
      fit: 0.9,
      evergreen: 0.7,
      competitor: 0.2,
      intent: "commercial",
      cluster: "education",
      shortlist: 1,
      rank: 1,
      worth: 2.1,
      competition: {
        results: [
          {
            title: "Grammar and pronunciation",
            url: "https://school.example.org/classes",
          },
        ],
        forums: 1,
        outdated: 0,
        aiOverview: false,
      },
    };
    const now = Date.now();
    for (const [index, kind] of [
      "completed",
      "skipped",
      "comparison",
      "folder",
    ].entries()) {
      const runId = randomUUID();
      const skipped = kind === "skipped";
      await admin.db.insert(researchRuns).values({
        ...scope,
        id: runId,
        requesterId: owner.id,
        request: {
          id: runId,
          policy: "default",
          ignoreDead: false,
          scheduled: false,
          shadow: kind === "comparison",
        },
        input:
          kind === "folder"
            ? {
                ...input,
                profile: {
                  ...input.profile,
                  url: input.profile.url + "docs/",
                },
              }
            : input,
        createdAt: new Date(now - (4 - index) * day),
        finishedAt: new Date(),
        status: skipped ? "skipped" : "completed",
        result: {
          engine: null,
          searchDays: 0,
          searchRoom: 0,
          passed: 1,
          measured: 1,
          deadSeeds: [],
          shortlist: [],
          candidates: skipped
            ? []
            : [
                idea,
                {
                  ...idea,
                  keyword: "English words",
                  status: "rejected",
                  source: "search",
                },
                { ...idea, keyword: "language deals", status: "rejected" },
              ],
        },
      });
    }
    const interrupted = randomUUID();
    await admin.db.insert(researchRuns).values({
      ...scope,
      id: interrupted,
      requesterId: owner.id,
      request: {
        id: interrupted,
        policy: "default",
        ignoreDead: false,
        scheduled: false,
        shadow: false,
      },
      input,
      createdAt: new Date(now),
      finishedAt: new Date(),
      status: "failed",
      result: {
        engine: null,
        searchDays: 27,
        searchRoom: 3,
        passed: 0,
        measured: 0,
        deadSeeds: [],
        shortlist: [],
        candidates: [
          {
            ...idea,
            source: "search",
            keyword: "search console opportunity",
            volume: 1,
          },
        ],
      },
    });
    const project = tenant(api, owner);
    await project.scoped(workspaceId, projectId, "write", async (tx) => {
      const runs = await tx
        .select()
        .from(researchRuns)
        .where(eq(researchRuns.projectId, projectId));
      for (const run of runs)
        await recordResearchIdeas(tx, run, run.result!.candidates);
    });
    const inventory = () =>
      admin.db
        .select({
          site: contentIdeas.site,
          keyword: contentIdeas.keyword,
          status: contentIdeas.status,
        })
        .from(contentIdeas)
        .where(eq(contentIdeas.projectId, projectId))
        .orderBy(contentIdeas.keyword);
    const rows = await inventory();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.site === input.profile.url)).toBeTrue();
    const loaded = await read();
    const topic = required(
      loaded.ideas.find((i) => i.keyword === idea.keyword),
    );
    const topicDetail = await contentService(api, owner, scope, vault).evidence(
      topic.id,
    );
    expect(topicDetail.opportunity).toMatchObject({
      competition: idea.competition,
      worth: idea.worth,
      evergreen: idea.evergreen,
    });
    expect(topicDetail.researchedAt).toBe(topic.createdAt.toISOString());
    expect(JSON.stringify(topicDetail)).not.toContain("authorization");
    expect(loaded.input?.stats.fromSearch).toBe(1);
    expect(
      loaded.ideas.filter((i) => i.status === "approved").sort(compareIdeas)[0]
        ?.keyword,
    ).toBe("language classes");
    expect(loaded.input?.backoff.recent_added).toEqual([]);
    expect(loaded.latest?.getTime()).toBe(now - 3 * day);
    expect(loaded.input?.history.tracked).toEqual([
      "high volume",
      "low volume",
      "no searches",
      "subject unknown",
    ]);
    expect(loaded.input?.history.rejected).toEqual([
      { keyword: "language deals", reason: "Relevant" },
    ]);
    expect(loaded.readiness).toMatchObject({
      measured: 4,
      inventory: 2,
      approved: 2,
      rejected: 1,
      backlog: 24,
    });
    await expect(
      service.schedule({ ...plan, enabled: true, blockedTopics: [] }),
    ).rejects.toMatchObject({ code: "RESEARCH_NOT_READY" });
    await admin.db.execute(sql`
      update keyword_markets set research_at=now()-interval '1 hour',
      research=research || '{"enabled":true,"authorization":"revoked"}'::jsonb
      where project_id=${projectId} and research is not null
    `);
    expect((await service.dashboard()).schedule.enabled).toBe(true);
    await service.due();
    await service.due();
    const dashboard = await service.dashboard();
    expect(dashboard.schedule).toMatchObject({ ...plan, nextAt: null });
    expect(dashboard.runs).toHaveLength(5);
    const run = required(
      dashboard.runs.find((r) => r.queue?.approved && r.status === "completed"),
    );
    expect(run.queue).toEqual({ approved: 1, pending: 0 });
    expect(dashboard.runs.find((r) => r.shadow)?.queue).toBeNull();
    expect(dashboard.runs.find((r) => r.id === interrupted)?.queue).toEqual({
      approved: 1,
      pending: 0,
    });

    const late = required(
      (
        await admin.db
          .select()
          .from(researchRuns)
          .where(eq(researchRuns.id, interrupted))
      )[0],
    );
    const publish = (candidates: ResearchCandidate[]) =>
      project.scoped(workspaceId, projectId, "write", (tx) =>
        recordResearchIdeas(tx, late, candidates),
      );
    await service.schedule({
      ...plan,
      blockedTopics: ["Language classes", "Student discounts"],
    });
    await publish([
      { ...idea, keyword: "online student discounts" },
      { ...idea, keyword: "student travel discounts", status: "pending" },
      { ...idea, keyword: "business writing", status: "pending" },
    ]);
    const afterPolicy = await inventory();
    const history = (await service.dashboard()).runs;
    const original = required(history.find((r) => r.id === run.id));
    expect(original.queue).toEqual({ approved: 0, pending: 0 });
    expect(original.candidates).toEqual(run.candidates);
    expect(history.find((r) => r.id === interrupted)?.queue).toEqual({
      approved: 2,
      pending: 0,
    });
    expect(afterPolicy.map(({ keyword, status }) => [keyword, status])).toEqual(
      [
        ["business writing", "approved"],
        ["language classes", "rejected"],
        ["language deals", "rejected"],
        ["search console opportunity", "approved"],
      ],
    );
    const nextMarket = market.country === "US" ? "GB" : "US";
    await admin.db.execute(
      sql`update site_profiles set market=${nextMarket} where project_id=${projectId}`,
    );
    expect((await read()).market.country).toBe(nextMarket);
    await publish([{ ...idea, keyword: "international classes" }]);
    expect(await inventory()).toEqual(afterPolicy);
    await admin.db.execute(
      sql`update site_profiles set market=${market.country} where project_id=${projectId}`,
    );
    expect((await read()).market.country).toBe(market.country);
    await admin.db
      .update(contentIdeas)
      .set({ status: "published", cluster: "lessons" })
      .where(
        and(
          eq(contentIdeas.projectId, projectId),
          eq(contentIdeas.status, "approved"),
        ),
      );
    await admin.db
      .update(contentIdeas)
      .set({ status: "parked", cluster: "writing" })
      .where(
        and(
          eq(contentIdeas.projectId, projectId),
          eq(contentIdeas.keyword, "business writing"),
        ),
      );
    const archived = await inventory();
    const past = await read();
    expect(past.readiness.inventory).toBe(0);
    expect(past.input?.history.approved).toContain(
      "search console opportunity",
    );
    expect(past.input?.recent.map((row) => row.keyword)).toContain(
      "business writing",
    );
    expect(past.input?.open).toEqual(["lessons"]);
    expect(past.input?.pillar).toBe("lessons");
    expect(past.input?.stats).toMatchObject({
      approved: 0,
      total: 0,
      searchTotal: 2,
      fromSearch: 1,
    });
    await admin.db.execute(
      sql`delete from verification_challenges where project_id=${projectId}`,
    );
    await publish([{ ...idea, keyword: "evening seminars" }]);
    expect(await inventory()).toEqual(archived);
  } finally {
    await close();
  }
});

test("40 · A falling reserve advances the next eligible research run and two empty cycles extend it", () => {
  const last = new Date("2026-05-12T05:30:00Z");
  const due = (elapsed: number, total: number, recent_added: number[]) =>
    replenishment(new Date(+last + elapsed * day), last, {
      stats: { total, approved: total, fromSearch: 0 },
      articlesPerWeek: 2,
      backoff: { research_backoff_until: null, recent_added },
    });
  expect(due(4, 8, [5, 1]).due).toBeFalse();
  expect(due(4, 7, [5, 1]).due).toBeTrue();
  expect(due(4, 7, [0, 1]).due).toBeFalse();
  expect(due(7, 7, [0, 1]).due).toBeTrue();
  expect(due(7, 0, [0, 0]).due).toBeFalse();
  expect(due(28, 0, [0, 0]).due).toBeTrue();
  expect(due(4.5, 0, [5, 1]).due).toBeFalse();
});
