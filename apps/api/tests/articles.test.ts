import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  acceptInput,
  canLockTemplate,
  pageFormats,
  setupMarkets,
  starterTemplate,
  type ArticleDetail,
  type PageTemplates,
  type KeywordInput,
  type KeywordResponse,
  type ModelAttempt,
  type ProviderTrace,
} from "@repo/contracts";
import {
  articleService,
  openDatabase,
  siteService,
  setupService,
  workspaceService,
} from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { resolvePageTemplate } from "../../../packages/db/src/page-templates";
import { writingSkill } from "../../../packages/db/src/writing-skill";
import { inventory } from "../../../packages/db/tests/inventory-fixture";
import { fingerprint } from "../../../packages/db/src/keyword-rules";
import { requestId } from "../../../packages/db/src/research-provider";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { projectCredential } from "./byok-fixture";
import { localDatabase } from "./workflow-recovery/local";

const { config, sql } = localDatabase();
const db = openDatabase(config);
const origin = "https://app.example.org";
const vault = randomBytes(32).toString("base64");
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
  },
  db,
);
const { test: accounts } = await betterAuth({
  ...auth.options,
  plugins: [testUtils()],
}).$context;
const app = createApp("article-tests", db).route(
  "/",
  authRoutes(auth, db, vault),
);
const users: string[] = [];
afterAll(async () => {
  try {
    for (const user of users) await accounts.deleteUser(user);
  } finally {
    await Promise.all([db.close(), sql.close()]);
  }
});
async function session() {
  const user = await accounts.saveUser(
    accounts.createUser({ emailVerified: true }),
  );
  users.push(user.id);
  const cookie = (await accounts.getAuthHeaders({ userId: user.id })).get(
    "cookie",
  )!;
  const request = (url: string, data?: object) =>
    app.request(url, {
      method: data ? "POST" : "GET",
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  return { user, request, cookie };
}

const settings = {
  mode: "agent",
  delegate: ["writer", "illustrator"],
  requireSources: true,
  internalLinks: true,
  latinSlugs: false,
};
const command = { action: "settings", settings };
async function project() {
  const owner = await session();
  const workspace = workspaceService(db, owner.user);
  const { id: workspaceId } = await workspace.createWorkspace("Editorial team");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Guides",
  );
  const base = origin + "/api/v1/workspaces/" + workspaceId;
  const path = base + "/projects/" + projectId + "/content/articles";
  const scope = { workspaceId, projectId };
  async function verify(id: string) {
    const site = siteService(db, owner.user, workspaceId, id);
    const hostname = "articles-" + id + ".example.org";
    const url = "https://" + hostname + "/";
    const { profile } = await site.add({ url });
    await site.save({
      ...profile,
      company: "School",
      market: "US",
      language: "en",
      reviewed: true,
    });
    const { domains } = await site.issue({ hostname, method: "dns" });
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where id=${domains[0]!.challenge!.id}`;
    return url;
  }
  return { owner, workspace, base, path, scope, verify };
}

test("Article routes require a verified session, a verified site, valid settings, and an available workflow for new work", async () => {
  const {
    owner,
    path,
    verify,
    scope: { projectId },
  } = await project();
  expect((await app.request(path)).status).toBe(401);
  expect(
    (
      await app.request(path, {
        method: "POST",
        headers: {
          cookie: owner.cookie,
          Origin: "https://foreign.example.org",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
      })
    ).status,
  ).toBe(403);
  expect((await owner.request(path, command)).status).toBe(409);
  await verify(projectId);
  const response = await owner.request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toMatchObject({
    editable: true,
    articles: [],
    settings: { mode: "immediate", requireSources: true },
  });
  for (const invalid of [
    { ...command, projectId: randomUUID() },
    { action: "settings", settings: { ...settings, delegate: [] } },
    { action: "settings", settings: { ...settings, requireSources: "false" } },
    {
      action: "start",
      ideaId: randomUUID(),
      target: null,
      keyword: "manual override",
    },
  ])
    expect((await owner.request(path, invalid)).status).toBe(400);
  expect((await owner.request(path + "/bad-id")).status).toBe(404);
  expect((await owner.request(path + "/" + randomUUID())).status).toBe(404);
  for (const input of [
    { action: "start", ideaId: randomUUID(), target: null },
    { action: "resume", id: randomUUID() },
  ]) {
    const unavailable = await owner.request(path, input);
    expect(unavailable.status).toBe(409);
    expect(await unavailable.json()).toMatchObject({
      code: "WORKFLOW_UNAVAILABLE",
    });
  }
  expect((await owner.request(path, command)).status).toBe(200);
  expect(await (await owner.request(path)).json()).toMatchObject({ settings });
}, 30_000);

type Project = Awaited<ReturnType<typeof project>>;
async function assignedViewer({ owner, base, scope: { projectId } }: Project) {
  const viewer = await session();
  const invite = await owner.request(base + "/invitations", {
    email: viewer.user.email,
    role: "viewer",
    projectIds: [projectId],
  });
  const ticket = acceptInput.parse(await invite.json());
  expect(
    (await viewer.request(origin + "/api/v1/invitations/accept", ticket))
      .status,
  ).toBe(200);
  return viewer;
}

test("Assigned viewers can inspect writing settings only in their granted projects", async () => {
  const team = await project();
  const {
    owner,
    base,
    path,
    verify,
    workspace,
    scope: { workspaceId, projectId },
  } = team;
  await verify(projectId);
  const viewer = await assignedViewer(team),
    outsider = await session();
  const { id: other } = await workspace.createProject(workspaceId, "Separate");
  const otherPath = base + "/projects/" + other + "/content/articles";
  expect((await outsider.request(path)).status).toBe(404);
  expect((await viewer.request(otherPath)).status).toBe(404);
  expect(await (await viewer.request(path)).json()).toMatchObject({
    editable: false,
  });
  expect((await viewer.request(path, command)).status).toBe(403);
  expect((await owner.request(path, command)).status).toBe(200);
  expect(await (await viewer.request(path)).json()).toMatchObject({
    editable: false,
    settings,
  });
  expect(await (await owner.request(otherPath)).json()).toMatchObject({
    articles: [],
    settings: { mode: "immediate" },
  });
}, 30_000);

const course = {
  keyword: "evening language courses",
  title: "Class timetable",
  url: "https://school.example.org/classes",
};

async function recordedSearch(
  { owner, scope: { workspaceId, projectId } }: Project,
  site: string,
) {
  const { keyword, title, url } = course;
  const connectionId = await projectCredential(
    db,
    owner.user,
    workspaceId,
    projectId,
    vault,
    undefined,
    "dataforseo",
  );
  const researchId = randomUUID();
  const searchId = randomUUID();
  const input: KeywordInput = {
    operation: "snapshot",
    keywords: [keyword],
    country: "US",
    language: "en",
    domain: new URL(site).hostname,
    depth: 10,
    limit: 10,
    tag: searchId,
    sweep: false,
  };
  const search: KeywordResponse = {
    id: randomUUID(),
    code: 20000,
    costMicros: 6000,
    status: "complete",
    results: [
      {
        position: 1,
        domain: new URL(url).hostname,
        url,
        title,
        publishedAt: null,
      },
      {
        position: 2,
        domain: new URL(url).hostname,
        url: url + "?token=Private#session",
        title: "Registration",
        publishedAt: null,
      },
    ],
    relatedSearches: ["night classes for beginners"],
  };
  const ranking = {
    key: "Comparing ranking pages",
    id: searchId,
    provider: "DataForSEO",
    status: search.status,
    costMicros: search.costMicros,
    cached: false,
  };
  const checkpoints = {
    "snapshot-1": { ids: [searchId], reused: [], receipts: [ranking] },
    "snapshot-2": {
      ids: [searchId],
      reused: [searchId],
      receipts: [{ ...ranking, cached: true, costMicros: 0 }],
    },
  };
  await sql`insert into keyword_tasks(workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
    values (${workspaceId},${projectId},${searchId},${owner.user.id},${connectionId},1,${fingerprint(input)},${JSON.stringify(input)}::text::jsonb,'manual','complete',${JSON.stringify(search)}::text::jsonb,now())`;
  await sql`insert into research_runs(id,workspace_id,project_id,requester_id,request,input,status,checkpoints,next_at)
    values (${researchId},${workspaceId},${projectId},${owner.user.id},'{}','{}','running',${JSON.stringify(checkpoints)}::text::jsonb,now())`;

  return {
    path: "/research/",
    run: researchId,
    step: ranking.key,
    receipt: ranking,
    results: [title, "night classes for beginners"],
    connectionId,
  };
}

async function recordedExtraction(
  { owner, scope: { workspaceId, projectId } }: Project,
  site: string,
) {
  const { keyword, title, url } = course;
  const articleId = randomUUID();
  const ideaId = randomUUID();
  const step = "evidence-0-0-extract";
  const weekday = {
    kind: "spec",
    claim: "Classes take place on weekdays.",
    quote: "Classes are held Monday through Friday.",
  };
  const unrelated = {
    kind: "spec",
    claim: "The school has a garden.",
    quote: "There is a garden behind the school.",
  };
  const facts = [weekday, unrelated];
  const receipt = {
    step,
    id: "resp_" + randomUUID(),
    provider: "gpt-5.4-mini",
    status: "complete",
    costMicros: 400,
  };
  const review = {
    ...receipt,
    step: "evidence-0-0-review-0",
    id: "resp_" + randomUUID(),
  };
  const memo = {
    [step]: { receipts: [receipt] },
    [review.step]: { receipts: [review] },
  };
  const task = {
    kind: "generate",
    format: "json",
    search: false,
    maxOutputTokens: 5200,
    instructions: "Private extraction instructions",
    state: {
      keyword,
      title,
      url,
      text: facts.map((f) => f.quote).join(" ") + " Private unquoted page body",
    },
  };
  const attempt: ModelAttempt = {
    route: {
      supplier: "openai",
      model: receipt.provider,
      connectionId: randomUUID(),
      version: 1,
    },
    actualModel: receipt.provider,
    responseId: receipt.id,
    durationMs: 300,
    usage: {
      inputTokens: 240,
      outputTokens: 40,
      cachedTokens: 0,
      searchCalls: 0,
      costMicros: receipt.costMicros,
    },
    status: 200,
    text: JSON.stringify({ facts, internal: "Private response field" }),
    answers: null,
    question: null,
    failure: null,
    sources: [],
  };
  const answers = {
    useful_0: { type: "noul", noul: 0.9 },
    useful_1: { type: "noul", noul: 0.1 },
    faithful_0: { type: "noul", noul: 1 },
    faithful_1: { type: "noul", noul: 1 },
    injection_0: { type: "noul", noul: 0 },
    injection_1: { type: "noul", noul: 0 },
  } satisfies ModelAttempt["answers"];
  const judge = {
    kind: "judge",
    questions: Object.fromEntries(
      Object.keys(answers).map((key) => [
        key,
        { type: "noul", instructions: "Private review instructions" },
      ]),
    ),
    state: { keyword, facts: facts.map((fact, i) => ({ ...fact, i })) },
  };
  const judgment = { ...attempt, responseId: review.id, text: null, answers };
  await sql`insert into content_ideas(id,workspace_id,project_id,site,keyword,title,source,status,started_at)
    values (${ideaId},${workspaceId},${projectId},${site},${keyword},'Classes','owner','scheduled',now())`;
  await sql`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,next_at)
    values (${articleId},${workspaceId},${projectId},${ideaId},${owner.user.id},'{}',${JSON.stringify({ keyword, profile: { url: site } })}::text::jsonb,${JSON.stringify(memo)}::text::jsonb,'running','research',${step},now())`;
  await sql`insert into model_executions(workspace_id,project_id,request_key,requester_id,role,plan,task,attempts,status)
    values (${workspaceId},${projectId},${requestId(articleId, step)},${owner.user.id},'extractor','{}',${JSON.stringify(task)}::text::jsonb,${JSON.stringify([attempt])}::text::jsonb,'completed'),
           (${workspaceId},${projectId},${requestId(articleId, review.step)},${owner.user.id},'judge','{}',${JSON.stringify(judge)}::text::jsonb,${JSON.stringify([judgment])}::text::jsonb,'completed')`;

  const extraction = {
    path: "/content/articles/",
    run: articleId,
    step,
    receipt,
    results: [weekday.claim, weekday.quote],
    connectionId: attempt.route.connectionId,
  };
  return {
    extraction,
    review: {
      ...extraction,
      step: review.step,
      receipt: review,
      results: [weekday.claim, unrelated.claim],
    },
  };
}

test("Research and article traces expose selected results only to their project owner", async () => {
  const team = await project();
  const {
    owner,
    base,
    workspace,
    verify,
    scope: { workspaceId, projectId },
  } = team;
  const site = await verify(projectId);
  const viewer = await assignedViewer(team);
  const other = await workspace.createProject(workspaceId, "Other school");
  await verify(other.id);
  const search = await recordedSearch(team, site);
  const { extraction, review } = await recordedExtraction(team, site);
  for (const trace of [search, extraction, review]) {
    const root = base + "/projects/" + projectId + trace.path;
    const query = new URLSearchParams({
      step: trace.step,
      receipt: trace.receipt.id,
    });
    const route = root + trace.run + "/trace";
    const link = route + "?" + query;
    const response = await owner.request(link);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body: ProviderTrace = await response.json();
    expect(body).toMatchObject({
      step: trace.step,
      receipt: trace.receipt.id,
      provider: trace.receipt.provider,
      costMicros: trace.receipt.costMicros,
      status: "complete",
      unavailable: null,
    });
    const sections = (kind: string) =>
      JSON.stringify(body.sections.filter((s) => s.kind === kind));
    expect(sections("input")).toContain(course.keyword);
    for (const value of trace.results)
      expect(sections("output")).toContain(value);
    expect(
      body.sections.flatMap((s) => s.items.map((item) => item.url)),
    ).toContain(course.url);
    if (trace === review) {
      expect(
        body.sections.find((s) => s.kind === "output")?.items,
      ).toMatchObject([
        { label: review.results[0], status: "accepted" },
        {
          label: review.results[1],
          status: "rejected",
          value: "Low relevance",
        },
      ]);
    } else if (trace === extraction) {
      expect(body).toMatchObject({
        durationMs: 300,
        inputTokens: 240,
        outputTokens: 40,
        searchCalls: 0,
      });
    } else {
      const reused = await owner.request(link + "&attempt=1");
      expect(await reused.json()).toMatchObject({
        cached: true,
        costMicros: 0,
        durationMs: null,
      });
    }
    expect(JSON.stringify(body)).not.toContain("Private");
    expect(JSON.stringify(body)).not.toContain(trace.connectionId);
    expect((await app.request(link)).status).toBe(401);
    expect((await viewer.request(link)).status).toBe(403);
    expect(
      (await owner.request(link.replace(projectId, other.id))).status,
    ).toBe(404);
    expect(
      (await owner.request(link.replace(trace.run, "bad-id"))).status,
    ).toBe(404);
    expect((await owner.request(route)).status).toBe(400);
    expect((await owner.request(link + "&attempt=-1")).status).toBe(400);
    expect((await owner.request(link + "&attempt=9")).status).toBe(404);
    expect(
      (await owner.request(link.replace(trace.receipt.id, randomUUID())))
        .status,
    ).toBe(404);
  }
}, 30_000);

test("Expired writer work cannot be submitted, and cancellation restores the queue exactly once", async () => {
  const { owner, path, scope, verify, workspace, base } = await project();
  const url = await verify(scope.projectId);
  const { workspaceId, projectId } = scope;
  const id = randomUUID(),
    ideaId = randomUUID(),
    taskId = randomUUID();
  const context = {
    settings,
    previous: "approved",
    earliest: null,
    authorization: randomUUID(),
    check: null,
  };
  const input = {
    profile: { url },
    keyword: "language courses",
    target: null,
    ownerFacts: ["Private instruction"],
  };
  const task = {
    id: taskId,
    step: "write",
    role: "writer",
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
    error: null,
    task: {
      kind: "generate",
      format: "json",
      search: false,
      state: { message: "Private prompt" },
      instructions: "Draft",
      maxOutputTokens: 800,
    },
  };
  const receipt = {
    id: randomUUID(),
    step: "extract",
    status: "complete",
    provider: "extractor",
    costMicros: 45,
  };
  const memo = {
    extract: {
      receipts: [receipt],
      read: { ok: true, page: { text: "Private raw page" } },
    },
  };
  await sql`insert into content_ideas(id,workspace_id,project_id,site,keyword,title,source,status,started_at)
 values(${ideaId},${workspaceId},${projectId},${url},${input.keyword},'Courses','owner','scheduled',now())`;
  await sql`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,task,next_at)
 values(${id},${workspaceId},${projectId},${ideaId},${owner.user.id},${JSON.stringify(context)}::text::jsonb,${JSON.stringify(input)}::text::jsonb,${JSON.stringify(memo)}::text::jsonb,'waiting','write','write',${JSON.stringify(task)}::text::jsonb,now()-interval '1 minute')`;
  const service = articleService(db, owner.user, scope, vault);
  expect(await service.tasks()).toEqual([]);
  await expect(
    service.submit({ id: taskId, text: "draft" }),
  ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
  const detail = await owner.request(path + "/" + id);
  expect(detail.status).toBe(200);
  const row = await detail.json();
  expect(row).toMatchObject({
    id,
    ideaId,
    status: "waiting",
    costMicros: 45,
    receipts: [receipt],
  });
  expect(JSON.stringify(row)).not.toContain("Private");
  const outsider = await session();
  expect((await outsider.request(path + "/" + id)).status).toBe(404);
  const sibling = await workspace.createProject(workspaceId, "Other site");
  await verify(sibling.id);
  const siblingPath = base + "/projects/" + sibling.id + "/content/articles";
  expect((await owner.request(siblingPath + "/" + id)).status).toBe(404);
  expect(
    (await owner.request(siblingPath, { action: "cancel", id })).status,
  ).toBe(404);
  expect(await (await owner.request(siblingPath)).json()).toMatchObject({
    articles: [],
  });
  expect(await (await owner.request(path)).json()).toMatchObject({
    articles: [{ id, step: "write", costMicros: 45 }],
  });
  const cancel = { action: "cancel", id };
  const stopped = await owner.request(path, cancel);
  expect(stopped.status).toBe(200);
  expect(await (await owner.request(path + "/" + id)).json()).toMatchObject({
    status: "cancelled",
    nextAt: null,
    taskId: null,
  });
  expect((await owner.request(path, cancel)).status).toBe(404);
  const [restored] =
    await sql`select status,started_at from content_ideas where id=${ideaId}`;
  expect(restored).toMatchObject({ status: "approved", started_at: null });
  const [count] =
    await sql`select exists(select from keyword_tasks where project_id=${projectId}) or exists(select from model_executions where project_id=${projectId}) as started`;
  expect(count.started).toBe(false);
}, 30_000);

test("owner stores, retains and revokes encrypted picture access independently of ordinary writing settings", async () => {
  const { owner, path, scope, verify } = await project();
  const site = await verify(scope.projectId);
  const cloudflare = {
    account: randomBytes(16).toString("hex"),
    token: randomBytes(32).toString("base64url"),
  };
  const custom = {
    ...settings,
    delegate: ["writer", "patcher"],
    maxFigures: 4,
    figureBrief: "Use high contrast steps.",
    coverBrief: "Use simple objects.",
    coverPalette: {
      base: "#f2f9ff",
      ink: "#424242",
      accent: "#123456",
      deep: "#081024",
      neutral: "#EFEFEF",
      paper: "#FFFFFF",
    },
  };
  for (const invalid of [
    { ...command, settings: { ...custom, maxFigures: 5 } },
    { ...command, settings: { ...custom, coverPalette: { base: "blue" } } },
    { ...command, cloudflare: { ...cloudflare, account: "wrong" } },
    { ...command, settings: { ...custom, cloudflare } },
  ])
    expect((await owner.request(path, invalid)).status).toBe(400);
  const response = await owner.request(path, {
    ...command,
    settings: custom,
    cloudflare,
  });
  expect(response.status).toBe(200);
  expect(await response.text()).not.toContain(cloudflare.token);
  const dashboard = await (await owner.request(path)).json();
  expect(dashboard).toMatchObject({ settings: custom, pictureCovers: true });
  expect(JSON.stringify(dashboard)).not.toContain(cloudflare.account);
  expect(JSON.stringify(dashboard)).not.toContain(cloudflare.token);
  const stored = async () =>
    (
      await sql`select content from site_profiles where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}`
    )[0]!.content;
  const config = await stored();
  expect(config.picture.owner).toBe(owner.user.id);
  expect(JSON.stringify(config)).not.toContain(cloudflare.token);
  expect(JSON.stringify(config)).not.toContain(cloudflare.account);
  const { openPictureAccount } =
    await import("../../../packages/db/src/article-picture");
  expect(openPictureAccount(scope, site, config.picture, vault)).toEqual(
    cloudflare,
  );
  expect(() =>
    openPictureAccount(
      { ...scope, projectId: randomUUID() },
      site,
      config.picture,
      vault,
    ),
  ).toThrow();
  expect((await owner.request(path, command)).status).toBe(200);
  expect((await stored()).picture).toEqual(config.picture);
  expect(
    (await owner.request(path, { ...command, cloudflare: null })).status,
  ).toBe(200);
  expect((await stored()).picture).toBeUndefined();
  expect(await (await owner.request(path)).json()).toMatchObject({
    pictureCovers: false,
  });
}, 30000);

test("every article language receives an Eve starter without fixed English copy", () => {
  const languages = new Set(setupMarkets.flatMap((market) => market.languages));
  for (const format of pageFormats) {
    const defaults = starterTemplate(format, "en");
    for (const language of languages) {
      const resolved = resolvePageTemplate(null, format, language, [], true);
      expect(resolved).toMatchObject({ format, language, version: 0 });
      const skill = writingSkill(resolved!);
      expect(skill.metadata).toMatchObject({ format, language });
      expect(skill.content).toContain(
        new Intl.DisplayNames(["en"], { type: "language" }).of(language)!,
      );
      if (language === "en") continue;
      expect(skill.content).not.toContain(defaults.cta);
      expect(skill.content).not.toContain(defaults.sample);
      for (const heading of defaults.sections)
        expect(skill.content).not.toContain(heading);
    }
  }
});

test("existing approved templates remain available only in the matching language", () => {
  const landing = {
    ...starterTemplate("landing", "en"),
    version: 3,
    approvedAt: new Date().toISOString(),
    locked: true,
  };
  const setup = { pageTemplates: { landing } };
  expect(
    resolvePageTemplate(setup, "landing", "en-GB", [], true),
  ).toMatchObject(landing);
  expect(
    resolvePageTemplate(setup, "landing", "fr-CA", [], false),
  ).toBeUndefined();
  const french = resolvePageTemplate(setup, "landing", "fr-CA", [], true)!;
  expect(french).toMatchObject({ language: "fr", version: 0, locked: false });
  french.sections.unshift("Tarifs et conditions");
  const skill = writingSkill(french);
  expect(skill.content).toContain("Tarifs et conditions");
  expect(skill.content).not.toContain(landing.cta);
});

test("template approval is scoped, preserves site edits, and detects concurrent versions", async () => {
  const team = await project();
  const { owner, verify, scope, base, workspace } = team;
  const { workspaceId, projectId } = scope;
  const path = base + "/projects/" + projectId + "/content/templates";
  const read = async (): Promise<PageTemplates> => {
    const response = await owner.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    return response.json();
  };
  expect((await app.request(path)).status).toBe(401);
  expect((await owner.request(path)).status).toBe(409);
  const site = await verify(projectId);
  const starts = await read();
  expect(starts.templates.map((t) => t.template.format)).toEqual([
    ...pageFormats,
  ]);
  expect(
    starts.templates.every((t) => t.template.version === 0 && !t.articles),
  ).toBe(true);
  expect(starts.examples).toEqual([]);
  const guide = starterTemplate("guide", "en");
  const approve = { action: "approve", template: guide };
  const viewer = await assignedViewer(team);
  expect((await viewer.request(path)).status).toBe(403);
  expect((await viewer.request(path, approve)).status).toBe(403);
  expect((await (await session()).request(path, approve)).status).toBe(404);
  expect((await owner.request(path, { ...approve, projectId })).status).toBe(
    400,
  );
  const setup = setupService(db, owner.user, scope);
  await setup.edit({
    houseRules: "Cite primary sources.",
    disabledBlocks: ["faq"],
  });
  const snapshot = inventory();
  const article = site + "guide";
  snapshot.url = site;
  snapshot.pages = [
    { ...snapshot.pages[0]!, url: site },
    {
      ...snapshot.pages[0]!,
      url: article,
      purpose: "article",
      language: "en-US",
      h1: "Booking",
      headings: ["Dates"],
      text: "Navigation Booking Dates Choose a class that fits your schedule. Check the start date.",
    },
    {
      ...snapshot.pages[0]!,
      url: site + "autre",
      purpose: "article",
      language: "fr",
    },
    {
      ...snapshot.pages[0]!,
      url: "https://unrelated.example.org/guide",
      purpose: "article",
    },
  ];
  await sql`insert into site_inventories(workspace_id,project_id,url,exclusions,snapshot,status,next_at)
  values(${workspaceId},${projectId},${site},'[]',${JSON.stringify(snapshot)}::text::jsonb,'completed',null)
  on conflict(workspace_id,project_id) do update set snapshot=excluded.snapshot,status='completed',next_at=null`;
  const options = await read();
  expect(options.examples.map((e) => e.url)).toEqual([article, site + "autre"]);
  expect(options.examples[0]?.excerpt).toBe(
    "Choose a class that fits your schedule.",
  );
  expect(options.examples[1]?.excerpt).toBeUndefined();
  for (const url of [
    site,
    site + "autre",
    "https://unrelated.example.org/guide",
    site + "missing",
  ]) {
    const result = await owner.request(path, {
      ...approve,
      template: { ...guide, examples: [url] },
    });
    expect(await result.json()).toEqual({ code: "TEMPLATE_EXAMPLE" });
  }
  const conflict = await owner.request(path, {
    ...approve,
    template: {
      ...guide,
      requiredBlocks: ["cta", "faq"],
      optionalBlocks: guide.optionalBlocks.filter((b) => b !== "faq"),
    },
  });
  expect(await conflict.json()).toEqual({ code: "TEMPLATE_CONFLICT" });
  const first = { ...guide, examples: [article] };
  const concurrent = await Promise.all(
    ["First", "Second"].map((reader) =>
      owner.request(path, { ...approve, template: { ...first, reader } }),
    ),
  );
  expect(concurrent.map((response) => response.status).sort()).toEqual([
    200, 409,
  ]);
  expect(await concurrent.find((r) => r.status === 409)!.json()).toEqual({
    code: "TEMPLATE_CHANGED",
  });
  const current = (await read()).templates[0]!.template;
  expect(current).toMatchObject({ version: 1, examples: [article] });
  expect(current.approvedAt).not.toBeNull();
  expect(await setup.preferences()).toMatchObject({
    houseRules: "Cite primary sources.",
    disabledBlocks: ["faq"],
  });
  await setup.edit({ disabledBlocks: ["cover", "faq"] });
  const pinned = resolvePageTemplate(
    (await setup.current()).setup,
    "guide",
    "en-US",
    ["cover", "faq"],
    false,
  )!;
  expect(pinned.prohibitedBlocks).toEqual(["cover", "faq"]);
  expect(pinned.requiredBlocks).toEqual(["cta"]);
  expect(
    resolvePageTemplate(
      (await setup.current()).setup,
      "guide",
      "fr",
      [],
      false,
    ),
  ).toBeUndefined();
  const comparison = starterTemplate("comparison", "en");
  const saves = await Promise.all(
    [{ ...current, voice: "Explain one step at a time." }, comparison].map(
      (template) => owner.request(path, { ...approve, template }),
    ),
  );
  expect(saves.map((r) => r.status)).toEqual([200, 200]);
  expect((await read()).templates.map((t) => t.template.version)).toEqual([
    2, 1, 0, 0,
  ]);
  expect(pinned.version).toBe(1);
  expect(pinned.voice).toBe(guide.voice);
  const french = {
    ...starterTemplate("guide", "fr"),
    sections: [
      "Préparer le cours",
      "Choisir une date",
      "Confirmer la réservation",
    ],
    cta: "Choisissez une date.",
    locked: true,
    examples: [site + "autre"],
  };
  const result = await owner.request(path, { ...approve, template: french });
  expect(result.status).toBe(200);
  const languages = await read();
  expect(languages.templates[0]?.template).toMatchObject({
    language: "en",
    version: 2,
  });
  expect(languages.variants[0]?.template).toMatchObject({
    language: "fr",
    version: 1,
  });
  expect(
    (await owner.request(path, { ...approve, template: french })).status,
  ).toBe(409);
  const configured = (await setup.current()).setup;
  const localized = resolvePageTemplate(configured, "guide", "fr-CA", [], true);
  expect(localized).toMatchObject({
    ...french,
    approvedAt: expect.any(String),
    version: 1,
  });
  expect(writingSkill(localized!).content).toContain(french.cta);
  expect(
    resolvePageTemplate(configured, "guide", "en", [], false)?.version,
  ).toBe(2);
  expect(
    resolvePageTemplate(configured, "guide", "hi_IN", [], true),
  ).toMatchObject({ language: "hi", version: 0, examples: [] });
  await setup.edit({ disabledBlocks: ["comparison_table"] });
  const resolved = resolvePageTemplate(
    (await setup.current()).setup,
    "comparison",
    "en",
    ["comparison_table"],
    false,
  )!;
  expect(resolved.requiredBlocks).toEqual(["cta"]);
  expect(resolved.prohibitedBlocks).toContain("comparison_table");
  expect(resolved.conflicts[0]).toContain("comparison_table");
  const sibling = await workspace.createProject(workspaceId, "Other site");
  await verify(sibling.id);
  const other = await owner.request(
    base + "/projects/" + sibling.id + "/content/templates",
  );
  expect(
    ((await other.json()) as PageTemplates).templates.every(
      (t) => t.template.version === 0,
    ),
  ).toBe(true);
}, 30000);

test("locking requires the current approved article revision and keeps the original brief intact", async () => {
  const team = await project();
  const { owner, verify, scope, base, workspace } = team;
  const { projectId, workspaceId } = scope;
  const site = await verify(projectId);
  const path = base + "/projects/" + projectId + "/content/templates";
  const articleId = randomUUID();
  const ideaId = randomUUID();
  const command = { action: "lock", articleId, version: 0, revision: 1 };
  const template = resolvePageTemplate(null, "guide", "en", [], true);
  const input = {
    profile: { url: site },
    market: { language: "en" },
    format: "guide",
    ownerFacts: [],
    instructions: "Private house rule",
    keyword: "visits",
    template,
  };
  const plan = {
    title: "A first visit",
    slug: "first-visit",
    avoidTerms: ["Private phrase"],
    description: "How to prepare",
    reader: "First-time visitors",
    introduction: "Start with the timetable.",
  };
  const markdown =
    "# A first visit\n\nStart with the timetable.\n\n## Find a date\nCheck.\n\n## Reserve a seat\nBook.\n\n## Visit\nAttend.\n\n## Questions\n\n**What time?**\n\nNoon.";
  const draft = {
    markdown,
    faqHeading: "Questions",
    faq: [{ question: "What time?", answer: "Noon." }],
  };
  const revision = {
    revision: 1,
    title: plan.title,
    description: plan.description,
    markdown,
    report: { issues: [], claims: [], scores: {} },
  };
  const evidence = {
    site: { url: site, name: "Studio" },
    facts: [],
    sources: [],
  };
  const editorial = { state: "ready", revisions: [revision], decisions: [] };
  await sql`insert into content_ideas(id,workspace_id,project_id,site,keyword,title,source,status)
  values(${ideaId},${workspaceId},${projectId},${site},'visits',${plan.title},'owner','review')`;
  await sql`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,next_at,editorial,plan,draft,evidence)
  values(${articleId},${workspaceId},${projectId},${ideaId},${owner.user.id},'{}',${JSON.stringify(input)}::text::jsonb,'{}','completed','verify','Review',null,${JSON.stringify(editorial)}::text::jsonb,${JSON.stringify(plan)}::text::jsonb,${JSON.stringify(draft)}::text::jsonb,${JSON.stringify(evidence)}::text::jsonb)`;
  expect(await (await owner.request(path, command)).json()).toEqual({
    code: "TEMPLATE_OUTLINE",
  });
  const history = {
    ...editorial,
    state: "approved",
    decisions: [
      { revision: 1, action: "approve", at: new Date().toISOString() },
    ],
  };
  await sql`update article_runs set editorial=${JSON.stringify(history)}::text::jsonb where id=${articleId}`;
  const other = await workspace.createProject(workspaceId, "Sibling");
  await verify(other.id);
  expect(
    (
      await owner.request(
        base + "/projects/" + other.id + "/content/templates",
        command,
      )
    ).status,
  ).toBe(404);
  expect((await owner.request(path, { ...command, revision: 2 })).status).toBe(
    409,
  );
  const detail = team.path + "/" + articleId;
  const viewer = await assignedViewer(team);
  const redacted = (await (
    await viewer.request(detail)
  ).json()) as ArticleDetail;
  expect(redacted).toMatchObject({ template: null, writing: null });
  expect(redacted.plan?.avoidTerms).toBeUndefined();
  expect(redacted.currentTemplateVersion).toBeUndefined();
  const article = (await (await owner.request(detail)).json()) as ArticleDetail;
  expect(article).toMatchObject({ template, currentTemplateVersion: 0 });
  expect(canLockTemplate(article)).toBe(true);
  const result = await owner.request(path, command);
  expect(result.status).toBe(200);
  const saved = ((await result.json()) as PageTemplates).templates[0]!;
  expect(saved).toMatchObject({
    articles: 1,
    template: {
      format: "guide",
      version: 1,
      locked: true,
      sections: ["Find a date", "Reserve a seat", "Visit"],
    },
  });
  expect((await owner.request(path, command)).status).toBe(409);
  const edited = {
    ...saved.template,
    sections: ["Choose a date", "Reserve a seat", "Visit"],
  };
  expect(
    (await owner.request(path, { action: "approve", template: edited })).status,
  ).toBe(409);
  expect(
    (
      await owner.request(path, {
        action: "approve",
        template: { ...edited, locked: false },
      })
    ).status,
  ).toBe(200);
  const after = (await (await owner.request(detail)).json()) as ArticleDetail;
  expect(after).toMatchObject({ template, currentTemplateVersion: 2 });
  expect(canLockTemplate(after)).toBe(false);
  const [original] =
    await sql`select input from article_runs where id=${articleId}`;
  expect(original!.input).toEqual(input);
}, 30000);
