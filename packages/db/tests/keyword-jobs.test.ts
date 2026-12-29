import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { KeywordInput, KeywordResponse } from "@repo/contracts";
import { eq } from "drizzle-orm";
import * as provider from "../../../apps/worker/src/keyword-provider";
import {
  authSchema,
  contentService,
  dueKeywordProjects,
  googleService,
  libraryService,
  keywordService,
  openDatabase,
  runKeywordJobs,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { confirmShallowMiss, scheduleKeywordTasks } from "../src/keyword-jobs";
import {
  articleSearchTerm,
  cacheMatch,
  day,
  fingerprint,
  nextRankCheck,
} from "../src/keyword-rules";
import {
  keywordMarkets,
  keywordTasks,
  type KeywordTask,
} from "../src/keyword-schema";
import { keywordAccount } from "../src/keyword-store";
import { required, tenant, type Tx } from "../src/tenant";
import { researchService } from "../src/research-service";
import { inventory, profile, url } from "./inventory-fixture";
import { projectCredential } from "./project-credential";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Keyword jobs require isolated local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const vault = randomBytes(32).toString("base64");
const owner = {
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const domain = "studio.example.org";
const market = { country: "IN", language: "en" } as const;
const competitor = "products.example.org";
const earlier = (now: Date, days: number) =>
  new Date(now.getTime() - days * day);

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await db`delete from "user" where id=${owner.id}`;
  await Promise.all([db.close(), api.close()]);
});

async function project(keywords: string[]) {
  const agency = workspaceService(api, owner);
  const workspaceId = (await agency.createWorkspace("Studio")).id;
  const projectId = (await agency.createProject(workspaceId, "Site")).id;
  const scope = { workspaceId, projectId };
  const actor = { ...scope, actorId: owner.id };
  const sites = siteService(api, owner, workspaceId, projectId);
  await sites.add({ url: "https://" + domain + "/" });
  await sites.issue({ method: "dns", hostname: domain });
  await db`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
  const addCredential = () =>
    projectCredential(api, owner, workspaceId, projectId, "dataforseo", vault);
  const credential = await addCredential();
  const service = keywordService(api, owner, scope, vault, provider);
  await service.track({ ...market, tracked: true, keywords });
  const schedule = (enabled: boolean) =>
    service.schedule({ ...market, enabled, competitors: [competitor] });
  await schedule(true);
  const write = <T>(fn: (tx: Tx) => Promise<T>) =>
    tenant(api, owner).scoped(workspaceId, projectId, "write", fn);
  const where = eq(keywordMarkets.projectId, projectId);
  const settings = () =>
    write(async (tx) =>
      required((await tx.select().from(keywordMarkets).where(where))[0]),
    );
  const plan = (at: Date) =>
    write(async (tx) => {
      await tx.update(keywordMarkets).set({ nextAt: at }).where(where);
      await scheduleKeywordTasks(tx, actor, vault, at);
    });
  const rows = () =>
    write((tx) =>
      tx
        .select()
        .from(keywordTasks)
        .where(eq(keywordTasks.projectId, projectId)),
    );
  const insert = (...tasks: (typeof keywordTasks.$inferInsert)[]) =>
    write((tx) => tx.insert(keywordTasks).values(tasks).returning());
  function task(keyword: string | null, at: Date, depth: 30 | 100) {
    const id = randomUUID();
    const input: KeywordInput = {
      ...market,
      tag: id,
      operation: keyword ? "rank" : "domain",
      domain,
      keywords: keyword ? [keyword] : [],
      depth: keyword ? depth : 10,
      limit: 100,
      sweep: false,
    };
    return {
      ...scope,
      id,
      input,
      requesterId: owner.id,
      connectionId: credential.id,
      version: credential.version,
      source: "manual" as const,
      createdAt: at,
      postedAt: at,
      fingerprint: fingerprint(input),
    };
  }
  function settled(
    keyword: string | null,
    at: Date,
    depth: 30 | 100,
    position: number | null,
  ) {
    const result = (domain: string, position: number) => ({
      domain,
      position,
      url: "https://" + domain + "/",
      title: "Studio",
      publishedAt: null,
    });
    const response: KeywordResponse = {
      id: randomUUID(),
      code: 20000,
      costMicros: 600,
      status: "complete",
      ...(keyword
        ? {
            results: [
              result(competitor, 5),
              ...(position ? [result(domain, position)] : []),
            ],
          }
        : {
            strength: {
              rating: 12,
              backlinks: 50,
              referringDomains: 8,
              referringMainDomains: 7,
              spamScore: null,
            },
          }),
    };
    return {
      ...task(keyword, at, depth),
      status: "complete" as const,
      settledAt: at,
      response,
    };
  }
  const confirm = (row: KeywordTask) =>
    write(async (tx) => {
      const account = required(await keywordAccount(tx, scope, vault));
      await confirmShallowMiss(
        tx,
        actor,
        account,
        row,
        required(row.response),
        new Date(),
      );
    });
  return {
    workspaceId,
    projectId,
    addCredential,
    credential,
    service,
    content: contentService(api, owner, scope, vault),
    task,
    settled,
    rows,
    settings,
    insert,
    plan,
    schedule,
    confirm,
    run: () => runKeywordJobs(api, vault, projectId, provider, null),
    read: () => service.recorded(market),
  };
}

test("ranking suggestions match the current site before limiting by impressions and respect excluded topics", async () => {
  const { workspaceId, projectId, read } = await project(["classes"]);
  const google = googleService(api, owner, workspaceId, projectId, vault);
  const grant = await google.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  const link = await google.link(grant, {
    service: "search",
    id: "sc-domain:" + domain,
    name: profile.name,
    siteUrl: url,
    timeZone: "America/Los_Angeles",
    streamId: null,
  });
  const business = { ...profile, tags: ["tutoring"] };
  await db`insert into site_inventories(workspace_id,project_id,url,exclusions,profile)
    values (${workspaceId},${projectId},${url},'[]',${JSON.stringify(business)}::jsonb)
    on conflict(workspace_id,project_id) do update set profile=excluded.profile`;
  await db`update keyword_markets set research='{"enabled":false,"policy":"default","articlesPerWeek":1,"blockedTopics":["free tutoring"]}'::jsonb where project_id=${projectId}`;
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions)
    select ${workspaceId},${projectId},${link},current_date,'queries',phrase,'',phrase,ready,0,views
    from (
      select 'festival '||i as phrase,true as ready,1000 as views from generate_series(1,30) i
      union all values
        ('free tutoring classes',true,500),
        ('studio rental',false,100),
        ('languageschool',true,70),
        ('Languages   online',true,12),
        ('languages online',true,14),
        ('studio prices',true,8),
        ('private tutoring',true,22)
    ) reports`;
  expect((await read()).queries).toEqual([
    "languages online",
    "private tutoring",
    "studio prices",
  ]);
  await db`update site_profiles set market='India',language='en' where project_id=${projectId}`;
  const library = libraryService(api, owner, workspaceId, projectId);
  const scan = inventory();
  const article = required(scan.pages[0]);
  const buyerQuestion = "Can I practice speaking with an instructor?";
  scan.pages.push(
    {
      ...article,
      url: url + "notes",
      purpose: "article",
      h1: "Our training in numbers",
      headings: ["Course guide"],
    },
    {
      ...article,
      url: url + "practice",
      purpose: "article",
      h1: "Language practice",
      headings: [buyerQuestion],
    },
  );
  await db`update site_inventories set snapshot=${JSON.stringify(scan)}::jsonb where project_id=${projectId}`;
  const { suggestions } = await library.visibilitySetup();
  expect(suggestions.find((q) => q.targetUrl === url + "practice")?.text).toBe(
    buyerQuestion,
  );
  expect(suggestions.some((q) => q.targetUrl === url + "notes")).toBe(false);
  expect(
    suggestions.some((q) => q.evidence === "Search Console · languages online"),
  ).toBe(true);
  expect(
    suggestions.some((q) => q.evidence === "Keyword research · classes"),
  ).toBe(true);
  expect(JSON.stringify(suggestions)).not.toContain("free tutoring");
  await db`update site_inventories set url=url||'old' where project_id=${projectId}`;
  expect((await read()).queries).toEqual(["studio prices"]);
  await google.unlink(link);
  expect((await read()).queries).toEqual([]);
  expect(
    (await library.visibilitySetup()).suggestions.some((q) =>
      q.evidence.startsWith("Search Console"),
    ),
  ).toBe(false);
});

test("concurrent recovery retains paid IDs, expires stale polls and leaves interrupted POSTs for explicit review", async () => {
  const p = await project(["photo editor", "background removal"]);
  const due = earlier(new Date(), 2);
  const pending = {
    id: randomUUID(),
    code: 20100,
    status: "pending" as const,
    costMicros: 6600,
  };
  const [sent, waiting] = await p.insert(
    { ...p.task("photo editor", due, 100), status: "running", nextAt: due },
    {
      ...p.task("background removal", due, 100),
      status: "pending",
      nextAt: due,
      response: pending,
    },
  );
  expect(await dueKeywordProjects(api)).toContain(p.projectId);
  await Promise.all([p.run(), p.run()]);
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
  expect(await p.run()).toBe(0);
  const report = await p.read();
  expect(report.costMicros).toBe(6600);
  expect(report.receipts).toHaveLength(2);
  expect(report.receipts.find((r) => r.id === waiting!.id)).toMatchObject({
    status: "expired",
    reason: "expired",
    response: pending,
  });
  expect(report.receipts.find((r) => r.id === sent!.id)).toMatchObject({
    status: "uncertain",
    reason: "interrupted",
  });
  expect(
    report.tracked.find((t) => t.keyword === "photo editor")?.pending,
  ).toBeTrue();
  await p.service.resolve(sent!.id, null);
  await p.service.collect(waiting!.id);
  expect((await p.read()).tracked.every((t) => !t.pending)).toBeTrue();
  expect((await p.rows()).map((r) => r.status).sort()).toEqual([
    "closed",
    "expired",
  ]);
  expect(await p.run()).toBe(0);
});

test("daily jobs plan discovery, top-30 checks and overdue authority once, then pause before any provider call", async () => {
  const p = await project([
    "new",
    "active",
    "outside",
    "stale",
    "unranked",
    "pending",
    "attempted",
  ]);
  const at = new Date("2025-03-04T06:00:00Z");
  const yesterday = earlier(at, 1);
  await p.insert(
    p.settled("active", yesterday, 100, 30),
    p.settled("outside", yesterday, 100, 31),
    p.settled("stale", earlier(at, 9), 100, 60),
    p.settled("unranked", yesterday, 100, null),
    p.settled(null, earlier(at, 28), 100, null),
    {
      ...p.task("pending", yesterday, 100),
      status: "queued",
      nextAt: earlier(new Date(), -1),
    },
    { ...p.task("attempted", at, 100), status: "failed", settledAt: at },
  );
  await p.plan(at);
  await p.plan(at);
  expect((await p.settings()).nextAt?.toISOString()).toBe(
    "2025-03-05T00:00:00.000Z",
  );
  const queue = (await p.rows()).filter(
    (row) => row.status === "queued" && row.source !== "manual",
  );
  expect(
    queue.map((r) => [r.source, r.input.keywords[0], r.input.depth]).sort(),
  ).toEqual([
    ["daily", "active", 30],
    ["daily", "new", 100],
    ["daily", "stale", 100],
    ["refresh", undefined, 10],
  ]);
  expect(queue.every((row) => !row.input.sweep)).toBeTrue();
  await p.schedule(false);
  expect(await p.run()).toBe(4);
  const stored = await p.rows();
  expect(stored.filter((r) => r.reason === "disabled")).toHaveLength(4);
  expect(stored.find((r) => r.input.keywords[0] === "pending")?.status).toBe(
    "queued",
  );
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
});

test("weekly rank scheduling only buys Monday sweeps and cancels stale daily work", async () => {
  const p = await project(["pending document", "received document"]);
  const tuesday = new Date("2026-03-03T09:30:00Z");
  await p.insert(
    p.settled("pending document", earlier(tuesday, 1), 100, 4),
    p.settled("received document", earlier(tuesday, 1), 100, 38),
    p.settled(null, earlier(tuesday, 1), 100, null),
  );
  await p.plan(tuesday);
  expect((await p.rows()).filter((r) => r.source === "daily")).toHaveLength(1);
  await db`update site_profiles set setup=coalesce(setup, '{}'::jsonb) || '{"rankCadence":{"IN:en":"weekly"}}'::jsonb where project_id=${p.projectId}`;
  await p.plan(new Date("2026-03-04T17:34:00Z"));
  expect((await p.settings()).nextAt?.toISOString()).toBe(
    "2026-03-09T00:00:00.000Z",
  );
  await db`update keyword_markets set next_at=now()+interval '7 days' where project_id=${p.projectId}`;
  expect(await p.run()).toBe(1);
  expect((await p.rows()).find((r) => r.source === "daily")?.reason).toBe(
    "disabled",
  );
  await db`update keyword_tasks set created_at=${tuesday} where project_id=${p.projectId} and source='daily'`;
  const monday = new Date("2026-03-09T05:30:00Z");
  await p.plan(monday);
  await p.plan(monday);
  const queue = (await p.rows()).filter((r) => r.status === "queued");
  expect(queue).toHaveLength(2);
  expect(
    queue.every(
      (r) => r.source === "sweep" && r.input.depth === 100 && r.input.sweep,
    ),
  ).toBeTrue();
  expect((await p.settings()).nextAt?.toISOString()).toBe(
    "2026-03-16T00:00:00.000Z",
  );
});

test("Monday sweeps request AI results for ranked terms and rotate dormant terms across four weeks", async () => {
  const p = await project(["ranked", "dormant"]);
  const term = (await p.settings()).tracked.find(
    (t) => t.keyword === "dormant",
  )!;
  const slot = parseInt(term.id.slice(-2), 16) % 4;
  const monday = new Date("2025-03-03T06:00:00Z");
  const start = earlier(
    monday,
    -7 * ((slot + 1 - (Math.floor(monday.getTime() / day / 7) % 4) + 4) % 4),
  );
  await p.insert(
    p.settled("ranked", earlier(start, 1), 100, 70),
    p.settled("dormant", earlier(start, 1), 100, null),
    p.settled(null, earlier(start, 1), 100, null),
  );
  for (let week = 0; week < 4; week++) {
    await p.plan(earlier(start, -7 * week));
    const queued = (await p.rows()).filter((r) => r.status === "queued");
    expect(queued.map((r) => r.input.keywords[0]).sort()).toEqual(
      week < 3 ? ["ranked"] : ["dormant", "ranked"],
    );
    expect(
      queued.every(
        (r) => r.source === "sweep" && r.input.depth === 100 && r.input.sweep,
      ),
    ).toBeTrue();
  }
  await p.schedule(false);
  expect(await p.run()).toBe(2);
});

test("a top-30 miss waits for a single deep confirmation before recording a loss and retaining competitor evidence", async () => {
  const p = await project(["product photos", "portraits"]);
  const now = new Date();
  const [, , , miss, hit] = await p.insert(
    p.settled("product photos", earlier(now, 31), 100, 29),
    p.settled("product photos", earlier(now, 8), 100, 13),
    p.settled("product photos", earlier(now, 1), 30, 10),
    { ...p.settled("product photos", now, 30, null), source: "daily" },
    { ...p.settled("portraits", now, 30, 7), source: "daily" },
  );
  await Promise.all([p.confirm(miss!), p.confirm(miss!), p.confirm(hit!)]);
  const before = (await p.read()).tracked.find(
    (t) => t.keyword === "product photos",
  )!;
  expect(before).toMatchObject({
    position: 10,
    pending: true,
    change7: 3,
    change30: 19,
  });
  expect(before.history).toHaveLength(3);
  const confirmations = (await p.rows()).filter((r) => r.source === "confirm");
  expect(confirmations).toHaveLength(1);
  const [deep] = confirmations;
  expect(deep!.input).toMatchObject({
    depth: 100,
    sweep: false,
    keywords: ["product photos"],
  });
  const receipt = p.settled("product photos", now, 100, null).response;
  await db`update keyword_tasks set response=${JSON.stringify(receipt)}::jsonb, status='complete',next_at=null,posted_at=now(),settled_at=now() where id=${deep!.id}`;
  await p.confirm(miss!);
  const after = (await p.read()).tracked.find(
    (t) => t.keyword === "product photos",
  )!;
  expect(after).toMatchObject({
    position: null,
    pending: false,
    change7: null,
    change30: null,
  });
  expect(after.history.at(-1)).toMatchObject({
    depth: 100,
    position: null,
    competitors: [{ domain: competitor, position: 5 }],
  });
  expect((await p.rows()).filter((r) => r.source === "confirm")).toHaveLength(
    1,
  );
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
});

test("revocation disables scheduling and prevents queued work from migrating to another verified key", async () => {
  const p = await project(["photos"]);
  const due = earlier(new Date(), 1);
  await p.insert({
    ...p.task("photos", due, 100),
    status: "queued",
    nextAt: due,
  });
  await p.credential.service.credentials.revoke(p.credential.id, {
    version: p.credential.version,
  });
  expect((await p.addCredential()).id).not.toBe(p.credential.id);
  await db`update keyword_markets set next_at=${due} where project_id=${p.projectId}`;
  expect(await p.run()).toBe(1);
  expect(await p.settings()).toMatchObject({ enabled: false, nextAt: null });
  expect(await p.rows()).toMatchObject([
    { status: "failed", reason: "credentials" },
  ]);
  expect(await p.run()).toBe(0);
});

test("manual confirmation carries only the remaining approved amount and stops on untracking", async () => {
  const p = await project(["photo tools", "listing photos"]);
  await p.schedule(false);
  const manual = p.settled("photo tools", new Date(), 30, null);
  manual.input.maxCostMicros = 9000;
  const [miss, daily] = await p.insert(manual, {
    ...p.settled("listing photos", new Date(), 30, null),
    source: "daily",
  });
  await p.confirm(miss!);
  await p.confirm(daily!);
  const confirmations = (await p.rows()).filter(
    (row) => row.source === "confirm",
  );
  expect(confirmations).toHaveLength(1);
  expect(confirmations[0]!.input).toMatchObject({
    keywords: ["photo tools"],
    depth: 100,
    scheduled: false,
    maxCostMicros: 8400,
  });
  await p.service.track({
    ...market,
    tracked: false,
    keywords: ["photo tools"],
  });
  expect(await p.run()).toBe(1);
  const closed = (await p.rows()).find((row) => row.source === "confirm");
  expect(closed).toMatchObject({
    status: "failed",
    reason: "untracked",
    nextAt: null,
  });
});

test("disabling tracking cancels an already queued confirmation from a daily check", async () => {
  const p = await project(["catalog photos"]);
  const [miss] = await p.insert({
    ...p.settled("catalog photos", new Date(), 30, null),
    source: "daily",
  });
  await p.confirm(miss!);
  const followup = (await p.rows()).find((row) => row.source === "confirm");
  expect(followup).toMatchObject({
    status: "queued",
    input: { depth: 100, scheduled: true },
  });
  await p.schedule(false);
  expect(await p.run()).toBe(1);
  const closed = (await p.rows()).find((row) => row.id === followup!.id);
  expect(closed).toMatchObject({
    status: "failed",
    reason: "disabled",
    postedAt: null,
    nextAt: null,
  });
  expect(await p.run()).toBe(0);
});

test("Topic details use recent tracked intent in the same market and keep the saved classification", async () => {
  const keyword = "studio lighting";
  const p = await project([keyword]);
  const { workspaceId, projectId } = p;
  await db`update site_profiles set market=${market.country},language=${market.language} where project_id=${projectId}`;
  await db`insert into content_ideas(workspace_id,project_id,site,keyword,title,source,status)
    values (${workspaceId},${projectId},${url},${keyword},${keyword},'agent','published')`;
  const dashboard = async () =>
    required((await p.content.dashboard()).items[0]);
  for (const [age, country, intent, expected] of [
    [31, market.country, "commercial", null],
    [1, "GB", "transactional", null],
    [3, market.country, "informational", "informational"],
    [2, market.country, " ", "informational"],
    [4, market.country, "commercial", "informational"],
  ] as const) {
    const at = earlier(new Date(), age);
    const task = p.task(keyword, at, 100);
    const input: KeywordInput = {
      ...task.input,
      country,
      operation: "overview",
      depth: 10,
    };
    const metric = {
      keyword,
      volume: 20,
      difficulty: 0,
      cpc: null,
      competition: null,
      intent,
      otherLanguage: false,
      detectedLanguage: "en",
    };
    await p.insert({
      ...task,
      input,
      fingerprint: fingerprint(input),
      status: "complete",
      settledAt: at,
      response: {
        id: randomUUID(),
        code: 20000,
        status: "complete",
        costMicros: 0,
        metrics: [metric],
      },
    });
    expect((await dashboard()).intent).toBe(expected);
  }
  expect(await dashboard()).toMatchObject({
    volume: 20,
    difficulty: 0,
    score: 20,
  });
  await db`update content_ideas set intent='commercial' where project_id=${projectId}`;
  expect((await dashboard()).intent).toBe("commercial");
});

test("market evidence survives 91 intervening checks and concurrent edits without crossing projects", async () => {
  const keyword = "studio portraits";
  const p = await project([keyword]);
  const other = await project(["headshots"]);
  const at = new Date();
  const recent = earlier(at, 29);
  const task = p.task(keyword, recent, 100);
  const input: KeywordInput = {
    ...task.input,
    operation: "overview",
    depth: 10,
  };
  const metric = {
    keyword,
    volume: 500,
    difficulty: 0,
    cpc: null,
    competition: null,
    intent: null,
    otherLanguage: false,
    detectedLanguage: "en",
  };
  const overview = {
    ...task,
    input,
    fingerprint: fingerprint(input),
    status: "complete" as const,
    settledAt: recent,
    response: {
      id: randomUUID(),
      code: 20000,
      status: "complete" as const,
      costMicros: 12120,
      metrics: [metric],
    },
  };
  const checks = Array.from({ length: 91 }, (_, i) =>
    p.settled(
      keyword,
      new Date(at.getTime() - (91 - i) * 60000),
      100,
      i === 90 ? 10 : 11,
    ),
  );
  await p.insert(overview, ...checks);
  const request = {
    ...market,
    operation: "volume" as const,
    keywords: [" Studio   Portraits ", keyword],
    depth: 10 as const,
    limit: 100,
    fresh: false,
  };
  const quote = await p.service.quote(request);
  expect(quote).toMatchObject({
    costMicros: 0,
    cached: true,
    receiptIds: [task.id],
  });
  await Promise.all([p.service.run(quote), p.service.run(quote)]);
  await expect(other.service.run(quote)).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  await expect(
    p.service.run({ ...quote, request: { ...quote.request, language: "hi" } }),
  ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  await expect(
    p.service.recorded({ country: "IL", language: "ar" }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(
    (await p.service.recorded({ ...market, language: "hi" })).receipts,
  ).toHaveLength(0);
  expect((await other.read()).receipts).toHaveLength(0);
  const track = (terms: string[]) =>
    p.service.track({ ...market, tracked: true, keywords: terms });
  await Promise.all([
    track(["headshots", keyword]),
    track(["backgrounds", "portraits"]),
    track(["products"]),
  ]);
  const result = await p.read();
  expect(result.tracked).toHaveLength(5);
  expect(result.tracked[0]).toMatchObject({ keyword, position: 10 });
  expect(result.tracked[0]?.history).toHaveLength(91);
  expect(result.metrics).toEqual([metric]);
  expect(result.receipts).toHaveLength(92);
  expect(result.costMicros).toBe(12120 + 91 * 600);
  const secondMarket = await p.service.recorded({ ...market, language: "hi" });
  expect(secondMarket.costMicros).toBe(0);
  expect(secondMarket.projectCostMicros).toBe(result.costMicros);
  expect((await other.read()).projectCostMicros).toBe(0);
  const another = p.task("new term", recent, 100);
  const additional = { ...input, keywords: ["new term", "additional term"] };
  await p.insert({
    ...another,
    input: additional,
    fingerprint: fingerprint(additional),
    status: "complete",
    settledAt: recent,
    response: {
      ...overview.response,
      id: randomUUID(),
      metrics: additional.keywords.map((keyword) => ({ ...metric, keyword })),
    },
  });
  const combined = await p.service.quote({
    ...request,
    keywords: [keyword, "new term"],
  });
  expect(combined).toMatchObject({ cached: true, count: 0, costMicros: 0 });
  expect([...combined.receiptIds].sort()).toEqual([task.id, another.id].sort());
  await p.service.run(combined);
});

test("a wider expansion requires coverage or exhaustion and a snapshot expires after one day", async () => {
  const p = await project(["design"]);
  const at = new Date();
  const row = p.settled("design", at, 100, 2);
  const input: KeywordInput = {
    ...row.input,
    operation: "suggestions",
    limit: 20,
    depth: 10,
  };
  const summary = {
    ...row,
    input,
    fingerprint: fingerprint(input),
    response: { ...row.response, returned: 20 },
  };
  const [saved] = await p.insert(summary);
  const full = required(saved);
  const coverage = (limit: number) => ({ ...input, limit });
  expect(cacheMatch(full, coverage(20), at)).toBe(true);
  expect(cacheMatch(full, coverage(100), at)).toBe(false);
  expect(
    cacheMatch(
      { ...full, response: { ...required(full.response), returned: 19 } },
      coverage(100),
      at,
    ),
  ).toBe(true);
  expect(cacheMatch(full, { ...input, operation: "related" }, at)).toBe(false);
  expect(
    cacheMatch(full, coverage(10), new Date(at.getTime() + 30 * day)),
  ).toBe(false);
  const snapshot: KeywordInput = { ...input, operation: "snapshot" };
  const page = { ...full, input: snapshot, fingerprint: fingerprint(snapshot) };
  expect(cacheMatch(page, snapshot, new Date(at.getTime() + day - 1))).toBe(
    true,
  );
  expect(cacheMatch(page, snapshot, new Date(at.getTime() + day))).toBe(false);
});

test("a recovered result settles by its original task after a restart and repeated collection is free", async () => {
  const p = await project(["print design"]);
  const posted = new Date(Date.now() - 23 * 3600000);
  const receipt = p.settled("print design", posted, 100, 32);
  await p.insert({
    ...receipt,
    status: "pending",
    settledAt: null,
    createdAt: earlier(posted, 1),
    nextAt: new Date(Date.now() + 60000),
  });
  await p.service.collect(receipt.id);
  expect(await p.run()).toBe(1);
  await p.service.collect(receipt.id);
  expect(await p.run()).toBe(0);
  const data = await p.read();
  expect(data.tracked[0]?.history).toHaveLength(1);
  expect(data.tracked[0]?.position).toBe(32);
  expect(data.receipts).toHaveLength(1);
  expect(data.receipts[0]?.response?.id).toBe(receipt.response.id);
  expect(data.projectCostMicros).toBe(receipt.response.costMicros);
});

test("article headlines produce a bounded search phrase without changing operator restrictions on direct searches", () => {
  const input: KeywordInput = {
    tag: randomUUID(),
    domain: "example.org",
    operation: "snapshot",
    depth: 20,
    sweep: false,
    limit: 100,
    country: "IN",
    language: "en",
    keywords: ["Portrait lighting: setup and tips"],
  };
  expect(() => provider.keywordPlan(input)).toThrow("Invalid SERP request");
  for (const [title, term] of [
    ["Portrait lighting: setup and tips", "portrait lighting"],
    ["50％ fewer delays ｜ logistics", "50 fewer delays"],
    [
      "Architectural techniques for rendering a realistic afternoon scene with all the details",
      "architectural techniques for rendering a realistic afternoon scene with all",
    ],
    ["東京観光：おすすめ", "東京観光"],
  ] as const) {
    const query = articleSearchTerm(title);
    expect(query).toBe(term);
    expect(
      provider.keywordPlan({ ...input, keywords: [query] }).task?.keyword,
    ).toBe(term);
  }
});

test("a lost proof between dispatch and claim preserves ranking and research schedules until verification returns", async () => {
  const p = await project(["lesson guides"]);
  const due = earlier(new Date(), 1);
  const research = {
    enabled: true,
    articlesPerWeek: 1,
    policy: "default",
    owner: owner.id,
  };
  await db`update keyword_markets set next_at=${due},research_at=${due},research=${JSON.stringify(research)}::jsonb where project_id=${p.projectId}`;
  const before = await p.settings();
  expect(await dueKeywordProjects(api)).toContain(p.projectId);
  await db`update verification_challenges set last_error='missing' where project_id=${p.projectId}`;
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
  await p.plan(due);
  await researchService(
    api,
    owner,
    { workspaceId: p.workspaceId, projectId: p.projectId },
    vault,
  ).due();
  expect(await p.settings()).toEqual(before);
  expect(await p.rows()).toHaveLength(0);
  await db`update verification_challenges set last_error=null,verified_at=now() where project_id=${p.projectId}`;
  expect(await dueKeywordProjects(api)).toContain(p.projectId);
  await p.plan(due);
  expect(
    (await p.rows()).some((row) => row.input.operation === "rank"),
  ).toBeTrue();
});

test("content pause skips due rank sweeps and domain purchases without disabling the market", async () => {
  const p = await project(["accounting software"]);
  await p.service.schedule({
    ...market,
    enabled: true,
    cadence: "weekly",
    competitors: [],
  });
  await p.content.change({ action: "pause" });
  const monday = nextRankCheck(earlier(new Date(), 14), "weekly");
  await p.plan(monday);
  expect((await p.settings()).nextAt).toEqual(earlier(monday, -7));
  expect((await p.read()).schedule).toMatchObject({
    enabled: true,
    paused: true,
    cadence: "weekly",
  });
  expect(await p.run()).toBe(0);
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
  expect(await p.rows()).toHaveLength(0);
  await p.content.change({ action: "resume" });
  expect((await p.read()).schedule).toMatchObject({
    enabled: true,
    paused: false,
  });
  await db`update keyword_markets set next_at=${monday} where project_id=${p.projectId}`;
  expect(await p.run()).toBe(0);
  expect(await p.rows()).toHaveLength(0);
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
  await p.plan(required((await p.settings()).nextAt));
  expect((await p.rows()).map((t) => t.source).sort()).toEqual([
    "refresh",
    "sweep",
  ]);
});

test("pause closes unpaid checks, settles existing receipts and avoids new deep confirmations", async () => {
  const p = await project(["base", "deep", "stale", "posted"]);
  const due = new Date(Date.now() - 60_000);
  const deep = p.task("deep", due, 100);
  const posted = p.settled("posted", due, 30, null);
  await p.insert(
    {
      ...p.task("base", due, 30),
      source: "daily",
      postedAt: null,
      status: "queued",
      nextAt: due,
    },
    {
      ...p.task("stale", due, 100),
      source: "sweep",
      postedAt: null,
      status: "queued",
      nextAt: due,
    },
    {
      ...p.task(null, due, 100),
      source: "refresh",
      postedAt: null,
      status: "queued",
      nextAt: due,
    },
    {
      ...deep,
      source: "confirm",
      input: { ...deep.input, scheduled: true },
      postedAt: null,
      status: "queued",
      nextAt: due,
    },
    {
      ...posted,
      source: "daily",
      status: "pending",
      settledAt: null,
      nextAt: due,
    },
  );
  await p.content.change({ action: "pause" });
  expect(await p.run()).toBe(5);
  expect(await p.run()).toBe(0);
  const rows = await p.rows();
  expect(rows).toHaveLength(5);
  expect(
    rows.filter(
      (row) =>
        row.status === "closed" && row.reason === "paused" && !row.postedAt,
    ),
  ).toHaveLength(4);
  expect(rows.find((row) => row.id === posted.id)?.status).toBe("complete");
  expect((await p.read()).costMicros).toBe(posted.response.costMicros);
  await p.schedule(false);
  await p.content.change({ action: "resume" });
  expect((await p.read()).schedule).toMatchObject({
    enabled: false,
    paused: false,
  });
  expect(await p.run()).toBe(0);
});

test("automatic research waits for resume, while old rank requests never catch up", async () => {
  const p = await project(["accounting software"]);
  const due = earlier(new Date(), 1);
  const task = p.task(null, due, 100);
  await p.insert({
    ...task,
    source: "research",
    input: { ...task.input, scheduled: true },
    postedAt: null,
    status: "queued",
    nextAt: due,
  });
  await p.content.change({ action: "pause" });
  expect(await p.run()).toBe(1);
  expect(await p.run()).toBe(0);
  expect((await p.rows())[0]).toMatchObject({
    status: "queued",
    reason: "paused",
    postedAt: null,
  });
  expect(await dueKeywordProjects(api)).not.toContain(p.projectId);
  await p.insert({
    ...p.task("accounting software", due, 100),
    source: "sweep",
    postedAt: null,
    status: "queued",
    nextAt: due,
  });
  await p.content.change({ action: "resume" });
  expect(await dueKeywordProjects(api)).toContain(p.projectId);
  const research = required((await p.rows()).find((r) => r.id === task.id));
  expect(research.reason).toBeNull();
  expect(+required(research.nextAt)).toBeLessThanOrEqual(Date.now());
  await db`update keyword_tasks set next_at=now()+interval '1 day' where id=${task.id}`;
  expect(await p.run()).toBe(1);
  expect((await p.rows()).find((r) => r.source === "sweep")).toMatchObject({
    status: "closed",
    reason: "paused",
    postedAt: null,
  });
});
