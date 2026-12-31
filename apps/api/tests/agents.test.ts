import { afterAll, beforeEach, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readDatabaseConfig } from "@repo/config";
import {
  defaultNotifications,
  publicationProgress,
  searchSeries,
} from "@repo/contracts";
import {
  agentStore,
  googleService,
  businessContext,
  warmContextEncoder,
  claimContext,
  dueContext,
  finishContext,
  articleService,
  deliveryConfig,
  dispatchNotifications,
  inventoryService,
  libraryService,
  contentService,
  workflowProvider,
  openDatabase,
  reportService,
  siteService,
  workspaceService,
} from "@repo/db";
import {
  inventory,
  profile,
  url as studio,
} from "../../../packages/db/tests/inventory-fixture";
import { articleTraffic } from "../../../packages/db/tests/article-performance-data";
import { projectCredential } from "../../../packages/db/tests/project-credential";
import { localDatabase } from "./workflow-recovery/local";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { createWorkflows, type WorkflowControl } from "../src/workflows";
import { localInngest, until } from "../../../tests/inngest";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Agent tests require local PostgreSQL");
const database = openDatabase(config);
const origin = "https://app.example.org";
const rest = origin + "/api/v1";
const mcp = origin + "/api/mcp";
const oauth = origin + "/api/oauth";
const consent = rest + "/agents/consent";
const redirect = "http://127.0.0.1:42715/callback";
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
  },
  database,
);
const vault = randomBytes(32).toString("base64");
const createTestApp = (workflows?: WorkflowControl) =>
  createApp("agent-test", database).route(
    "/",
    authRoutes(
      auth,
      database,
      vault,
      undefined,
      undefined,
      undefined,
      workflows,
    ),
  );
let app: ReturnType<typeof createTestApp>;
async function withAgentWorkflows() {
  const engine = await localInngest();
  const previous = app;
  async function stop() {
    app = previous;
    await engine.close();
  }
  try {
    const workflows = createWorkflows(
      { interactive: database, jobs: database },
      vault,
      engine.settings,
      workflowProvider,
    );
    const worker = Bun.serve({
      hostname: "127.0.0.1",
      port: Number(engine.handler),
      fetch: (request) => workflows.handle(request),
    });
    try {
      await engine.register(() => true);
      await until(
        "Inngest heartbeat",
        async () => (await workflows.health()) === "ready",
      );
    } finally {
      await worker.stop(true);
    }
    app = createTestApp(workflows);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
beforeEach(() => {
  app = createTestApp();
});
const { test: accounts } = await betterAuth({
  ...auth.options,
  plugins: [testUtils()],
}).$context;
const owner = await accounts.saveUser(
  accounts.createUser({ emailVerified: true }),
);
afterAll(async () => {
  try {
    await accounts.deleteUser(owner.id);
  } finally {
    await database.close();
  }
});

function register(uri: string) {
  return app.request(oauth + "/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Agent test",
      redirect_uris: [uri],
      token_endpoint_auth_method: "none",
    }),
  });
}

function form(path: string, params: Record<string, string>) {
  return app.request(oauth + path, {
    method: "POST",
    body: new URLSearchParams(params),
  });
}

type Token = { access_token: string; refresh_token: string; scope: string };
const bearer = (token: Token) => ({
  Authorization: "Bearer " + token.access_token,
});

async function cli(
  url: URL,
  token: Token,
  operation: string,
  args: Record<string, unknown> | string[],
  expectedError?: string,
) {
  const input =
    operation === "writer"
      ? ["--", process.execPath]
      : ["--json", JSON.stringify(args)];
  const command = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/../../cli/src/index.ts",
      operation,
      ...(Array.isArray(args) ? args : ["--receipt", ...input]),
    ],
    {
      env: {
        NEATSEO_URL: url.origin,
        NEATSEO_TOKEN: token.access_token,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [status, result, receipt] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  if (expectedError) {
    expect(status).toBeGreaterThan(0);
    expect(status).toBeLessThanOrEqual(8);
    expect(result).toBe("");
    expect(receipt).toContain(expectedError);
    return;
  }
  expect(status, receipt).toBe(0);
  if (Array.isArray(args)) expect(receipt).toBe("");
  else expect(receipt.trim()).toMatch(/^Receipt [0-9a-f-]{36}$/);
  return JSON.parse(result);
}

test("discover both resources, require an audience-bound bearer and reject off-device redirects", async () => {
  for (const resource of [mcp, rest]) {
    const path =
      origin +
      "/.well-known/oauth-protected-resource" +
      new URL(resource).pathname;
    const challenge = await app.request(
      resource === mcp ? mcp : rest + "/agent",
    );
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("WWW-Authenticate")).toContain(path);
    expect(await (await app.request(path)).json()).toMatchObject({
      resource,
      authorization_servers: [origin],
    });
  }
  expect(
    await (
      await app.request(origin + "/.well-known/oauth-authorization-server")
    ).json(),
  ).toMatchObject({
    registration_endpoint: oauth + "/register",
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [
      "read",
      "prompts",
      "checks",
      "keywords",
      "research",
      "suggestions",
      "writer",
      "editorial",
      "automation",
      "publication",
      "discovery",
      "notifications",
      "search",
      "context",
      "sources",
      "proposals",
      "setup",
      "credentials",
    ],
  });
  expect((await register("http://example.org:42715/callback")).status).toBe(
    400,
  );
});

async function authorize(workspaceId: string, projectId: string) {
  const headers = await accounts.getAuthHeaders({ userId: owner.id });
  headers.set("Origin", origin);
  headers.set("Content-Type", "application/json");
  const registered = await register(redirect);
  expect(registered.status).toBe(201);
  const { client_id } = (await registered.json()) as { client_id: string };

  async function connect(resource: string, requested: string) {
    const allowed = [
      ...(requested === "prompts" ? [] : ["prompts"]),
      "checks",
      "keywords",
      "research",
      "suggestions",
      "writer",
      "editorial",
      "automation",
      "publication",
      "discovery",
      "notifications",
      "search",
      "context",
      "sources",
      "proposals",
      "setup",
      "credentials",
    ];
    const requestedScopes = requested.split(" ");
    const accepted = [
      "read",
      ...requestedScopes.filter((scope) => allowed.includes(scope)),
    ];
    const state = randomUUID();
    const verifier = randomBytes(32).toString("base64url");
    const params = new URLSearchParams({
      client_id,
      resource,
      state,
      redirect_uri: redirect,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      scope: "read " + requested,
    });
    const response = await app.request(oauth + "/authorize?" + params);
    expect(response.status).toBe(302);
    const request = new URL(response.headers.get("Location")!).searchParams.get(
      "request",
    );
    const view = consent + "?request=" + request;
    expect((await app.request(view)).status).toBe(401);
    expect(await (await app.request(view, { headers })).json()).toMatchObject({
      kind: "access",
      clientName: "Agent test",
      resource,
      scopes: ["read", ...requestedScopes],
      redirectUri: redirect,
    });
    const decide = (scopes: string[]) =>
      app.request(consent, {
        method: "POST",
        headers,
        body: JSON.stringify({
          request,
          workspaceId,
          projectId,
          scopes,
          allow: true,
        }),
      });
    const unrequested = allowed.find(
      (scope) => !requestedScopes.includes(scope),
    );
    expect((await decide(["read", unrequested ?? "unknown"])).status).toBe(400);
    const result = await decide(accepted);
    expect(result.status).toBe(200);
    expect((await decide(["read"])).status).toBe(404);
    const callback = new URL(
      ((await result.json()) as { redirect: string }).redirect,
    );
    expect(callback.origin + callback.pathname).toBe(redirect);
    expect(callback.searchParams.get("state")).toBe(state);
    const exchange = {
      grant_type: "authorization_code",
      client_id,
      resource,
      redirect_uri: redirect,
      code: callback.searchParams.get("code")!,
      code_verifier: verifier,
    };
    expect(
      (
        await form("/token", {
          ...exchange,
          code_verifier: randomBytes(32).toString("base64url"),
        })
      ).status,
    ).toBe(400);
    const issued = await form("/token", exchange);
    expect(issued.status).toBe(200);
    expect((await form("/token", exchange)).status).toBe(400);
    const token = (await issued.json()) as Token;
    expect(token.scope).toBe(accepted.join(" "));
    return token;
  }
  return { client_id, connect, headers };
}

test("PKCE, single-use consent, project isolation, REST and MCP parity, token rotation and revocation", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } =
    await service.createWorkspace("Agent integration");
  const project = await service.createProject(workspaceId, "Connected");
  const other = await service.createProject(workspaceId, "Other");
  const unshared = await reportService(
    database,
    owner,
    workspaceId,
    other.id,
  ).report({});
  const { client_id, connect, headers } = await authorize(
    workspaceId,
    project.id,
  );
  const apiToken = await connect(rest, "prompts");
  const mcpToken = await connect(mcp, "prompts");
  const get = (token: Token, method: string) =>
    app.request(rest + "/agent/" + method, { headers: bearer(token) });
  expect((await get(mcpToken, "get_project")).status).toBe(401);
  expect((await app.request(mcp, { headers: bearer(apiToken) })).status).toBe(
    401,
  );
  expect(
    (
      await app.request(mcp, {
        headers: { ...bearer(mcpToken), Origin: "https://foreign.example" },
      })
    ).status,
  ).toBe(403);
  expect(await (await get(apiToken, "list_projects")).json()).toEqual([
    { ...project, workspaceId },
  ]);
  expect(
    (await get(apiToken, "get_report?snapshotId=" + unshared.snapshotId))
      .status,
  ).toBe(404);
  expect(
    (await get(apiToken, "get_project?projectId=" + other.id)).status,
  ).toBe(400);
  const report = (await (await get(apiToken, "get_report")).json()) as {
    snapshotId: string;
  };
  expect(report.snapshotId).toBeTruthy();

  const message = (body: string, query = "") =>
    app.request(mcp + query, {
      method: "POST",
      headers: {
        ...bearer(mcpToken),
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body,
    });
  expect(
    (await message('[{"jsonrpc":"2.0","method":"tools/list","id":1}]')).status,
  ).toBe(400);
  expect((await message(" ".repeat(65537))).status).toBe(413);
  const client = new Client({ name: "Integration", version: "1.0.0" });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const transport = new StreamableHTTPClientTransport(
    new URL("/api/mcp", server.url),
    {
      requestInit: { headers: bearer(mcpToken) },
    },
  );
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    const names = (items: { name: string }[]) => items.map((item) => item.name);
    const catalog = async (query: string) => {
      const response = await app.request(rest + "/agent" + query, {
        headers: bearer(apiToken),
      });
      expect(response.status).toBe(200);
      return names((await response.json()).operations);
    };
    expect(await catalog("")).toEqual(tools);
    const legacy = await message(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/list",
        id: 2,
        params: {},
      }),
      "?include=legacy",
    );
    expect(legacy.status).toBe(200);
    const all = names((await legacy.json()).result.tools);
    expect(await catalog("?include=legacy")).toEqual(all);
    const listed = await cli(server.url, apiToken, "list", []);
    expect(names(listed.operations)).toEqual(tools);
    const archived = await cli(server.url, apiToken, "list", ["--legacy"]);
    expect(names(archived.operations)).toEqual(all);
    expect(await cli(server.url, apiToken, "permissions", [])).toMatchObject({
      operations: tools.length,
    });
    expect(
      await cli(server.url, apiToken, "permissions", ["--legacy"]),
    ).toMatchObject({ operations: all.length });
    expect(
      await cli(server.url, apiToken, "describe", ["get_content_activity"]),
    ).toMatchObject({
      name: "get_content_activity",
      scope: "read",
      write: false,
    });
    for (const name of [
      "get_overview",
      "get_site_profile",
      "get_content_activity",
      "get_search_performance",
    ]) {
      expect(tools).toContain(name);
      expect(all).toContain(name);
      expect(
        (await get(apiToken, name + "?projectId=" + other.id)).status,
      ).toBe(400);
    }
    for (const name of ["get_report", "list_prompts", "get_answer"]) {
      expect(tools).not.toContain(name);
      expect(all).toContain(name);
    }
    for (const name of [
      "create_prompt",
      "start_check",
      "get_article",
      "get_review",
      "review_article",
    ]) {
      expect(all).not.toContain(name);
      expect(tools).not.toContain(name);
    }
    expect(tools).toContain("get_rankings");
    expect(tools).toContain("get_research");
    expect(tools).toContain("get_content");
    expect(tools).not.toContain("propose_suggestion");
    expect(tools).not.toContain("run_research");
    expect(tools).not.toContain("track_keywords");
    expect(tools).not.toContain("suggest_keywords");
    expect(tools).not.toContain("keyword_ideas");
    expect(tools).not.toContain("check_serp");
    const snapshot = await client.callTool({
      name: "get_report",
      arguments: {},
    });
    const [block] = CallToolResultSchema.parse(snapshot).content;
    if (block?.type !== "text") throw new Error("Missing MCP report");
    expect(JSON.parse(block.text)).toEqual(report);
    expect(await cli(server.url, apiToken, "get_report", {})).toEqual(report);
    expect(
      (await client.callTool({ name: "create_prompt", arguments: {} })).isError,
    ).toBe(true);
  } finally {
    await client.close();
    await server.stop(true);
  }

  const keywordsMcp = await connect(mcp, "keywords");
  const keywordsRest = await connect(rest, "keywords");
  const researchRest = await connect(rest, "research");
  expect((await get(keywordsRest, "run_research")).status).toBe(403);
  expect((await get(researchRest, "run_research")).status).toBe(405);
  const data = await (await get(apiToken, "get_research")).json();
  expect(data).toMatchObject({ schedule: { enabled: false }, runs: [] });
  expect((await get(apiToken, "get_research?id=" + randomUUID())).status).toBe(
    404,
  );
  const start = (args: unknown) =>
    app.request(rest + "/agent/run_research", {
      method: "POST",
      headers: { ...bearer(researchRest), "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
  const request = {
    id: randomUUID(),
    policy: "default",
    shadow: false,
    ignoreDead: false,
  };
  expect((await start(request)).status).toBe(400);
  expect(
    (await start({ ...request, confirm: true, ignoreDead: true })).status,
  ).toBe(400);
  expect((await start({ ...request, confirm: true })).status).toBe(409);
  const keywordClient = new Client({ name: "Keyword tests", version: "1.0.0" });
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    await keywordClient.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", listener.url), {
        requestInit: { headers: bearer(keywordsMcp) },
      }),
    );
    const { tools } = await keywordClient.listTools();
    for (const name of [
      "suggest_keywords",
      "track_keywords",
      "check_serp",
      "keyword_ideas",
    ]) {
      expect(
        tools.find((t) => t.name === name)?.annotations?.readOnlyHint,
      ).toBe(false);
      expect((await get(apiToken, name)).status).toBe(403);
      expect((await get(keywordsRest, name)).status).toBe(405);
    }
    const request = { country: "IN", language: "en" };
    const researchResult = await keywordClient.callTool({
      name: "get_research",
      arguments: {},
    });
    const researchBlock = CallToolResultSchema.parse(researchResult).content[0];
    if (researchBlock?.type !== "text") throw Error("Missing MCP research");
    expect(JSON.parse(researchBlock.text)).toEqual(data);
    expect(await cli(listener.url, researchRest, "get_research", {})).toEqual(
      data,
    );
    const tracked = await keywordClient.callTool({
      name: "track_keywords",
      arguments: {
        ...request,
        keywords: [{ keyword: "Design tools", volume: 480, kd: 0 }],
      },
    });
    expect(tracked.isError).toBe(false);
    const body = await cli(listener.url, keywordsRest, "get_rankings", request);
    expect(body).toMatchObject({
      ...request,
      rows: [
        {
          keyword: "design tools",
          checked: false,
          current_position: null,
          search_volume: null,
          keyword_difficulty: null,
          reported: { source: "agent", volume: 480, kd: 0 },
        },
      ],
    });
    const response = await keywordClient.callTool({
      name: "get_rankings",
      arguments: request,
    });
    const [block] = CallToolResultSchema.parse(response).content;
    if (block?.type !== "text") throw new Error("Missing keyword response");
    expect(JSON.parse(block.text)).toEqual(body);
    expect(
      await (await get(apiToken, "get_rankings?country=IN&language=en")).json(),
    ).toEqual(body);
    for (const [name, input] of [
      ["keyword_ideas", { seeds: ["product photography"] }],
      ["check_serp", { keyword: "product photography" }],
    ] as const) {
      const denied = await keywordClient.callTool({ name, arguments: input });
      expect(denied.isError).toBe(true);
      const [error] = CallToolResultSchema.parse(denied).content;
      if (error?.type !== "text") throw new Error("Missing permission error");
      expect(JSON.parse(error.text)).toEqual({ code: "SITE_UNVERIFIED" });
    }
  } finally {
    await keywordClient.close();
    await listener.stop(true);
  }

  const settings =
    rest +
    "/agents?" +
    new URLSearchParams({ workspaceId, projectId: project.id });
  const history = (await (await app.request(settings, { headers })).json()) as {
    activity: { operation: string; status: number }[];
  };
  expect(history.activity).toContainEqual(
    expect.objectContaining({ operation: "create_prompt", status: 403 }),
  );
  expect(history.activity).toContainEqual(
    expect.objectContaining({ operation: "get_report", status: 200 }),
  );
  for (const issued of [apiToken, mcpToken]) {
    expect(JSON.stringify(history)).not.toContain(issued.access_token);
    expect(JSON.stringify(history)).not.toContain(issued.refresh_token);
  }

  const refresh = {
    client_id,
    grant_type: "refresh_token",
    resource: rest,
    refresh_token: apiToken.refresh_token,
  };
  expect(
    (await form("/token", { ...refresh, scope: "read checks" })).status,
  ).toBe(400);
  const rotated = await form("/token", refresh);
  expect(rotated.status).toBe(200);
  const next = (await rotated.json()) as Token;
  expect(next.refresh_token).not.toEqual(refresh.refresh_token);
  expect((await get(apiToken, "get_project")).status).toBe(401);
  expect((await form("/token", refresh)).status).toBe(400);
  expect((await get(next, "get_project")).status).toBe(200);
  expect((await form("/revoke", { token: next.refresh_token })).status).toBe(
    200,
  );
  expect((await get(next, "get_project")).status).toBe(401);
  expect(
    (await form("/token", { ...refresh, refresh_token: next.refresh_token }))
      .status,
  ).toBe(400);

  const successor = await accounts.saveUser(
    accounts.createUser({ emailVerified: true }),
  );
  try {
    const member = workspaceService(database, successor);
    const invite = await service.invite(workspaceId, {
      email: successor.email,
      role: "admin",
      projectIds: [project.id],
    });
    await member.accept(invite.token);
    await service.transfer(workspaceId, successor.id);
    const status = async () =>
      (await app.request(mcp, { headers: bearer(mcpToken) })).status;
    expect(await status()).toBe(401);
    expect(
      (
        await form("/token", {
          ...refresh,
          resource: mcp,
          refresh_token: mcpToken.refresh_token,
        })
      ).status,
    ).toBe(400);
    await member.removeMember(workspaceId, owner.id);
    expect(await status()).toBe(401);
  } finally {
    await accounts.deleteUser(successor.id);
  }
}, 30_000);

test("31 · scoped proposals stay pending across REST, MCP and CLI retries", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Editorial desk");
  const { id: projectId } = await service.createProject(workspaceId, "Studio");
  const { connect } = await authorize(workspaceId, projectId);
  const read = await connect(rest, "prompts");
  const proposals = await connect(rest, "suggestions");
  const tools = await connect(mcp, "suggestions");
  const propose = async (token: Token, data: unknown) =>
    app.request(rest + "/agent/propose_suggestion", {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const queue = (params: string) =>
    app.request(rest + "/agent/get_content" + params, {
      headers: bearer(read),
    });
  const topic = {
    id: randomUUID(),
    type: "guide",
    title: "How to choose colors for your logo",
    primary_keyword: "Logo color schemes",
    rationale: "Learn how contrast affects a small business logo.",
    volume: 90,
    kd: 0,
    source: "research",
    approved: true,
  };
  expect(await (await queue("")).json()).toMatchObject({
    nextId: null,
    rows: [],
  });
  expect((await queue("?projectId=" + randomUUID())).status).toBe(400);
  expect((await propose(read, topic)).status).toBe(403);
  expect(
    (
      await app.request(rest + "/agent/propose_suggestion", {
        headers: bearer(proposals),
      })
    ).status,
  ).toBe(405);
  for (const extra of [
    { source: "manual" },
    { status: "approved" },
    { position: "front" },
    { projectId: randomUUID() },
    { kd: 101 },
    { volume: 2 ** 31 },
  ])
    expect((await propose(proposals, { ...topic, ...extra })).status).toBe(400);
  const site = siteService(database, owner, workspaceId, projectId);
  const hostname = "studio-" + projectId + ".example.org";
  await site.add({ url: "https://" + hostname + "/" });
  const { domains } = await site.issue({ hostname, method: "dns" });
  expect((await propose(proposals, topic)).status).toBe(409);
  const { sql } = localDatabase();
  const client = new Client({ name: "Content tests", version: "1.0.0" });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where id=${domains[0]!.challenge!.id}`;
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(tools) },
      }),
    );
    const catalog = (await client.listTools()).tools;
    expect(
      catalog.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
    ).toEqual(["propose_suggestion"]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBeFalse();
      const [block] = CallToolResultSchema.parse(response).content;
      if (block?.type !== "text") throw new Error("Missing MCP content");
      return JSON.parse(block.text);
    };
    const result = await call("propose_suggestion", topic);
    expect(result).toMatchObject({ status: "pending", duplicate: false });
    const existing = await propose(proposals, {
      ...topic,
      id: randomUUID(),
      primary_keyword: " logo  COLOR   schemes ",
    });
    expect(await existing.json()).toMatchObject({
      id: result.id,
      status: "pending",
      duplicate: true,
    });
    expect(
      await cli(server.url, proposals, "propose_suggestion", topic),
    ).toMatchObject({
      id: result.id,
      status: "pending",
    });
    const pending = await call("get_content", { status: "pending" });
    expect(pending).toMatchObject({
      rows: [
        {
          id: result.id,
          title: topic.title,
          source: "agent",
          rationale: topic.rationale,
          status: "pending",
          volume: 90,
          difficulty: 0,
        },
      ],
      total: 1,
    });
    expect(await (await queue("?status=pending")).json()).toMatchObject({
      rows: pending.rows,
      counts: pending.counts,
      activity: pending.activity,
      nextId: null,
    });
    expect(
      await (await queue("?status=pending&offset=1")).json(),
    ).toMatchObject({ rows: [], total: 1 });
    const editorial = contentService(
      database,
      owner,
      { workspaceId, projectId },
      undefined,
    );
    const accepted = await editorial.change({
      action: "approve",
      id: result.id,
    });
    expect(accepted.nextId).toBe(result.id);
    expect(await call("get_content", {})).toMatchObject({
      rows: [{ id: result.id, status: "approved" }],
      nextId: accepted.nextId,
      next: { id: result.id },
      counts: accepted.counts,
      schedule: { quota: accepted.schedule.quota, enabled: false },
    });
    await editorial.change({ action: "park", id: result.id });
    expect(await (await queue("")).json()).toMatchObject({
      rows: [],
      nextId: null,
    });
    expect(
      await call("propose_suggestion", { ...topic, id: randomUUID() }),
    ).toMatchObject({ id: result.id, status: "parked", duplicate: true });
    const add = () =>
      propose(proposals, {
        ...topic,
        id: randomUUID(),
        primary_keyword: "Brand font pairings",
        title: "Choosing type",
      }).then((r) => r.json());
    const raced = await Promise.all([add(), add()]);
    expect(raced.map((r) => r.duplicate).sort()).toEqual([false, true]);
    expect(raced[0].id).toBe(raced[1].id);
    await sql`insert into content_ideas (workspace_id,project_id,site,keyword,title,source,status)
      select ${workspaceId},${projectId},${"https://" + hostname + "/"},'typography '||i,'Title '||i,'agent','pending' from generate_series(1,499) as i`;
    expect(await add()).toMatchObject({ id: raced[0].id, duplicate: true });
    expect(
      (
        await propose(proposals, {
          ...topic,
          id: randomUUID(),
          primary_keyword: "letter spacing",
        })
      ).status,
    ).toBe(429);
    const [charges] =
      await sql`select exists(select from keyword_tasks where project_id=${projectId}) or exists(select from model_executions where project_id=${projectId}) as started`;
    expect(charges.started).toBeFalse();
  } finally {
    await client.close();
    await server.stop(true);
    await sql.close();
  }
}, 30_000);

test("33 · article and delegated task data require the writer grant in REST, CLI and MCP", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Article access");
  const { id: projectId } = await service.createProject(workspaceId, "Edition");
  const { connect } = await authorize(workspaceId, projectId);
  const limited = await connect(rest, "suggestions");
  const writer = await connect(rest, "writer");
  const tools = await connect(mcp, "writer");
  const get = (token: Token, method: string) =>
    app.request(rest + "/agent/" + method, { headers: bearer(token) });
  const post = (token: Token, data: unknown) =>
    app.request(rest + "/agent/submit_writer_task", {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const names = [
    "get_articles",
    "get_article",
    "get_writer_tasks",
    "submit_article",
    "submit_writer_task",
  ];
  for (const name of names) expect((await get(limited, name)).status).toBe(403);
  const missing = randomUUID();
  expect((await post(limited, { id: missing, text: "draft" })).status).toBe(
    403,
  );
  expect((await get(writer, "submit_writer_task")).status).toBe(405);
  expect((await post(writer, { id: missing, text: "  " })).status).toBe(400);
  expect(
    (await post(writer, { id: missing, text: "draft", projectId })).status,
  ).toBe(400);
  expect(
    (await get(writer, "get_writer_tasks?projectId=" + projectId)).status,
  ).toBe(400);
  expect((await get(writer, "get_article?id=" + missing)).status).toBe(404);
  expect(await (await get(writer, "get_writer_tasks")).json()).toEqual([]);
  const client = new Client({ name: "Writer integration", version: "1.0.0" });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(tools) },
      }),
    );
    expect(await cli(server.url, writer, "writer", {})).toEqual({
      status: "idle",
    });
    const catalog = (await client.listTools()).tools;
    expect(
      catalog.filter((t) => names.includes(t.name)).map((t) => t.name),
    ).toEqual(names);
    expect(
      catalog.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
    ).toEqual(["submit_article", "submit_writer_task"]);
    const articles = await cli(server.url, writer, "get_articles", {});
    expect(articles).toEqual({ rows: [], offset: 0, total: 0 });
    const [response] = CallToolResultSchema.parse(
      await client.callTool({ name: "get_articles", arguments: {} }),
    ).content;
    if (response?.type !== "text") throw new Error("Missing article response");
    expect(JSON.parse(response.text)).toEqual(articles);
    const answer = { id: missing, text: "À".repeat(40000) };
    const stale = CallToolResultSchema.parse(
      await client.callTool({ name: "submit_writer_task", arguments: answer }),
    );
    expect(stale.isError).toBeTrue();
    expect(stale.content[0]).toMatchObject({
      type: "text",
      text: JSON.stringify({ code: "CONTENT_CHANGED" }),
    });
    const submission = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        import.meta.dir + "/../../cli/src/index.ts",
        "submit_writer_task",
        "--json",
        "-",
      ],
      {
        env: {
          NEATSEO_URL: server.url.origin,
          NEATSEO_TOKEN: writer.access_token,
        },
        stdin: new Blob([JSON.stringify(answer)]),
        stderr: "pipe",
      },
    );
    expect(await new Response(submission.stderr).text()).toContain(
      "HTTP 409 CONTENT_CHANGED",
    );
    expect(await submission.exited).toBe(5);
  } finally {
    await client.close();
    await server.stop(true);
  }
}, 30_000);

test("33 · standalone article validation reports corrections before creating a run or paying for research", async () => {
  const workspace = workspaceService(database, owner);
  const { id: workspaceId } = await workspace.createWorkspace("Manuscripts");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Studio",
  );
  const scope = { workspaceId, projectId };
  const { connect } = await authorize(workspaceId, projectId);
  const writer = await connect(rest, "writer");
  const { sql } = localDatabase();
  const site = siteService(database, owner, workspaceId, projectId);
  const { hostname } = new URL(studio);
  await site.add({ url: studio });
  await site.issue({ method: "dns", hostname });
  const article = {
    title: "Choosing language courses",
    slug: "language-courses",
    primary_keyword: "language courses",
    markdown: "# Choosing language courses\n\nTBD",
    confirm: true,
  };
  const submit = () =>
    app.request(rest + "/agent/submit_article", {
      method: "POST",
      headers: { ...bearer(writer), "Content-Type": "application/json" },
      body: JSON.stringify(article),
    });
  try {
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
    await inventoryService(database, owner, scope).edit(null, profile);
    await sql`update site_inventories set snapshot=${JSON.stringify(inventory())}::jsonb where project_id=${projectId}`;
    await sql`insert into content_ideas(workspace_id,project_id,site,keyword,title,source,status) values (${workspaceId},${projectId},${studio},${article.primary_keyword},${article.title},'agent','approved')`;
    expect((await submit()).status).toBe(409);
    await articleService(database, owner, scope, vault).change({
      action: "settings",
      settings: {
        mode: "agent",
        delegate: ["writer"],
        latinSlugs: false,
        internalLinks: true,
        requireSources: true,
      },
    });
    const result = await submit();
    expect(result.status).toBe(200);
    const data = await result.json();
    expect(data).toMatchObject({
      status: "rejected",
      blocking: expect.arrayContaining([
        expect.objectContaining({ id: "no-placeholder-text" }),
        expect.objectContaining({ id: "sources-present" }),
      ]),
    });
    const [check] =
      await sql`select exists(select from article_runs where project_id=${projectId}) or exists(select from keyword_tasks where project_id=${projectId}) or exists(select from model_executions where project_id=${projectId}) as started`;
    expect(check.started).toBeFalse();
  } finally {
    await sql.close();
  }
}, 30000);

async function contentFixture(
  workspaceId: string,
  projectId: string,
  state: "live" | "editorial" | "queue" | "interrupted" | "publication",
) {
  const seed = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/../../../packages/db/tests/content-data.ts",
      workspaceId,
      projectId,
      state,
      owner.id,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const rows = await new Response(seed.stdout).text();
  expect(await seed.exited).toBe(0);
  return JSON.parse(rows);
}

test("34 · editorial decisions require explicit consent and share a version across REST, CLI and MCP", async () => {
  const workspace = workspaceService(database, owner);
  const { id: workspaceId } =
    await workspace.createWorkspace("Editorial access");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Drafts",
  );
  const { connect, headers } = await authorize(workspaceId, projectId);
  const writer = await connect(rest, "writer");
  const reviewer = await connect(rest, "editorial");
  const mcpGrant = await connect(mcp, "editorial");
  const site = siteService(database, owner, workspaceId, projectId);
  await site.add({ url: studio });
  const [first, second] = await contentFixture(
    workspaceId,
    projectId,
    "editorial",
  );
  const post = (grant: Token, change: unknown) =>
    app.request(rest + "/agent/review_article", {
      method: "POST",
      headers: { ...bearer(grant), "Content-Type": "application/json" },
      body: JSON.stringify({ change }),
    });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const client = new Client({
    name: "Editorial integration",
    version: "1.0.0",
  });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(mcpGrant) },
      }),
    );
    const reviews = (await client.listTools()).tools;
    expect(
      reviews.find((tool) => tool.name === "review_article")?.annotations,
    ).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(
      reviews.find((tool) => tool.name === "get_review")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    const list = await cli(server.url, reviewer, "get_reviews", {});
    expect(list).toMatchObject({ total: 2 });
    const article = (await cli(server.url, reviewer, "get_review", {
      id: first.id,
    })) as { updatedAt: string };
    expect(article).toMatchObject({
      id: first.id,
      review: "ready",
      workflow: { label: "Awaiting approval" },
    });
    const approval = {
      id: first.id,
      action: "approve",
      updatedAt: article.updatedAt,
    };
    expect((await post(writer, approval)).status).toBe(403);
    const result = CallToolResultSchema.parse(
      await client.callTool({
        name: "review_article",
        arguments: { change: approval },
      }),
    );
    expect(result.isError).not.toBeTrue();
    const [confirmation] = result.content;
    if (confirmation?.type !== "text") throw Error("Missing approval receipt");
    expect((await post(reviewer, approval)).status).toBe(409);
    const path = `${rest}/workspaces/${workspaceId}/projects/${projectId}/content/articles/${first.id}`;
    const dashboard = await app.request(path, { headers });
    expect(dashboard.status).toBe(200);
    const approved = await dashboard.json();
    expect(approved).toMatchObject({ id: first.id, review: "approved" });
    expect(approved.updatedAt).not.toBe(article.updatedAt);
    const detail = await app.request(
      rest + "/agent/get_article?id=" + first.id,
      {
        headers: bearer(writer),
      },
    );
    expect(detail.status).toBe(200);
    for (const current of [
      JSON.parse(confirmation.text),
      await detail.json(),
      await cli(server.url, reviewer, "get_review", { id: first.id }),
    ]) {
      expect(current).toMatchObject({
        id: approved.id,
        review: approved.review,
        updatedAt: approved.updatedAt,
        workflow: { label: "Approved" },
      });
    }
    const articles = await cli(server.url, writer, "get_articles", {});
    expect(articles).toMatchObject({
      rows: expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          workflow: expect.objectContaining({ label: "Approved" }),
        }),
      ]),
    });
    const blocked = (await cli(server.url, reviewer, "get_review", {
      id: second.id,
    })) as { updatedAt: string };
    const identity = { id: second.id, updatedAt: blocked.updatedAt };
    expect(
      (await post(reviewer, { ...identity, action: "approve" })).status,
    ).toBe(409);
    expect(
      (await post(reviewer, { ...identity, action: "discard" })).status,
    ).toBe(200);
    expect(await cli(server.url, reviewer, "get_reviews", {})).toMatchObject({
      total: 0,
    });
    expect(
      await cli(server.url, reviewer, "set_editorial_preferences", {
        review: true,
        author: { name: "Ava Chen", url: "https://example.org/about" },
        houseRules: "Use the terminology in our support guides.",
      }),
    ).toMatchObject({
      review: true,
      author: { name: "Ava Chen", url: "https://example.org/about" },
      houseRules: "Use the terminology in our support guides.",
    });
    expect(
      (
        await app.request(rest + "/agent/review_article", {
          headers: bearer(reviewer),
        })
      ).status,
    ).toBe(405);
  } finally {
    await client.close();
    await server.stop(true);
  }
}, 30000);

test("a temporarily locked grant lookup retries with the original resource and owner", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Grant recovery");
  const { id: projectId } = await service.createProject(
    workspaceId,
    "Recovery",
  );
  const { connect } = await authorize(workspaceId, projectId);
  const token = await connect(rest, "prompts");
  const { sql } = localDatabase();
  const reader = openDatabase({ ...config, DATABASE_POOL_MAX: 1 });
  const store = agentStore(reader);
  try {
    await reader.db.$client.query("set lock_timeout = '100ms'");
    const attempt = await sql.begin(async (tx) => {
      await tx`lock table agent_grants in access exclusive mode`;
      const result = store.authenticate(token.access_token, rest);
      await tx`select pg_sleep(0.2)`;
      return { result };
    });
    expect(await attempt.result).toMatchObject({
      workspaceId,
      projectId,
      actor: { id: owner.id },
    });
    expect(await store.authenticate(token.access_token, mcp)).toBeNull();
    await store.revokeToken(token.access_token);
    expect(await store.authenticate(token.access_token, rest)).toBeNull();
  } finally {
    await Promise.all([reader.close(), sql.close()]);
  }
});

test("REST and MCP report unavailable database writes with one receipt per request", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Write recovery");
  const { id: projectId } = await service.createProject(workspaceId, "Studio");
  await siteService(database, owner, workspaceId, projectId).add({
    url: studio,
  });
  const { sql } = localDatabase();
  const writer = openDatabase({ ...config, DATABASE_POOL_MAX: 1 });
  writer.db.$client.options.lock_timeout = 100;
  const isolated = createApp("write-test", writer).route(
    "/",
    authRoutes(auth, writer, vault),
  );
  const session = await agentSession(isolated, workspaceId, projectId);
  try {
    const grant = await session.connect(rest, "editorial");
    const { call } = await session.tools("editorial");
    const name = "set_editorial_preferences";
    const change = { houseRules: "Prefer short sentences." };
    const before = await session.post(grant, "get_reviews", {}, 200);
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`;
      const failure = await session.post(grant, name, change, 503);
      expect(failure).toEqual({ code: "DATABASE_UNAVAILABLE" });
      expect((await call(name, change, 503)).result).toEqual(failure);
    });
    const receipts = await sql`select a.status from agent_activity a
      join agent_grants g on a.grant_id = g.id
      where g.project_id = ${projectId} and a.operation = ${name}`;
    expect(receipts).toEqual([{ status: 503 }, { status: 503 }]);
    const after = await session.post(grant, "get_reviews", {}, 200);
    expect(after.preferences).toEqual(before.preferences);
  } finally {
    await session.close();
    await Promise.all([writer.close(), sql.close()]);
  }
}, 10_000);

test("MCP overview recovers a disconnected read with one operation receipt", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } =
    await service.createWorkspace("Overview recovery");
  const { id: projectId } = await service.createProject(workspaceId, "Studio");
  await siteService(database, owner, workspaceId, projectId).add({
    url: studio,
  });
  const { sql } = localDatabase();
  const reader = openDatabase({ ...config, DATABASE_POOL_MAX: 1 });
  const isolated = createApp("overview-test", reader).route(
    "/",
    authRoutes(auth, reader, vault),
  );
  const session = await agentSession(isolated, workspaceId, projectId);
  try {
    const { call } = await session.tools("prompts");
    const { rows } = await reader.db.$client.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const pid = rows[0]!.pid;
    const attempt = await sql.begin(async (tx) => {
      await tx`lock table site_profiles in access exclusive mode`;
      const response = call("get_overview", {}, 200);
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const [row] = await tx`select pg_terminate_backend(${pid}) as terminated
          where pg_backend_pid() = any(pg_blocking_pids(${pid}))`;
        if (row?.terminated) return { response };
        await Bun.sleep(10);
      }
      throw Error("Overview did not reach the locked site profile");
    });
    const { result, id } = await attempt.response;
    expect(result.site).toMatchObject({ verified: false, active: false });
    const receipts = await sql`select a.id, a.status from agent_activity a
      join agent_grants g on a.grant_id = g.id
      where g.project_id = ${projectId} and a.operation = 'get_overview'`;
    expect(receipts).toEqual([{ id, status: 200 }]);
  } finally {
    await session.close();
    await Promise.all([reader.close(), sql.close()]);
  }
}, 10_000);

test("43 · agent operation receipts preserve project boundaries and stable history across requests", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Agent ledger");
  const { id: projectId } = await service.createProject(
    workspaceId,
    "Receipts",
  );
  const { connect, headers } = await authorize(workspaceId, projectId);
  const token = await connect(rest, "prompts");
  const get = (name: string, grant = token) =>
    app.request(rest + "/agent/" + name, { headers: bearer(grant) });
  const denied = await get("submit_writer_task");
  expect(denied.status).toBe(403);
  const id = denied.headers.get("X-Neatseo-Receipt");
  expect(id).toBeTruthy();
  const following = await get("get_project");
  const pointer = following.headers.get("X-Neatseo-Receipt");
  expect(pointer).toBeTruthy();
  expect(pointer).not.toBe(id);
  const first = await (await get("get_operation_history?limit=1")).json();
  expect(first).toMatchObject({
    activity: [
      { id: pointer, operation: "get_project", status: 200, transport: "REST" },
    ],
    next: pointer,
  });
  await get("get_project");
  const second = await (
    await get("get_operation_history?before=" + pointer)
  ).json();
  expect(second).toMatchObject({
    activity: [{ id, operation: "submit_writer_task", status: 403 }],
    next: null,
  });
  expect(
    await (
      await app.request(
        rest +
          "/agents/history?" +
          new URLSearchParams({ workspaceId, projectId, before: pointer! }),
        { headers },
      )
    ).json(),
  ).toEqual(second);
  expect(await (await get("get_operation_history?id=" + id)).json()).toEqual(
    second,
  );
  const other = await service.createProject(workspaceId, "Separate");
  const isolated = await (
    await authorize(workspaceId, other.id)
  ).connect(rest, "prompts");
  for (const key of ["id", "before"]) {
    expect(
      await (
        await get("get_operation_history?" + key + "=" + id, isolated)
      ).json(),
    ).toEqual({ activity: [], next: null });
  }
}, 30_000);

async function agentProject(
  state: "live" | "queue" | "editorial" | "interrupted" | "publication",
) {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace(
    "Editorial operations",
  );
  const { id: projectId } = await service.createProject(workspaceId, "Studio");
  await siteService(database, owner, workspaceId, projectId).add({
    url: studio,
  });
  const fixtures = await contentFixture(workspaceId, projectId, state);
  const session = await agentSession(app, workspaceId, projectId);
  return {
    ...session,
    fixtures,
    async close() {
      await session.close();
      await service.deleteProject(
        workspaceId,
        projectId,
        new URL(studio).hostname,
      );
    },
  };
}
async function agentSession(
  serverApp: typeof app,
  workspaceId: string,
  projectId: string,
) {
  const { connect, headers } = await authorize(workspaceId, projectId);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: serverApp.fetch,
  });
  const clients: Client[] = [];
  async function tools(scope: string) {
    const grant = await connect(mcp, scope);
    const client = new Client({ name: "Operations", version: "1.0.0" });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(grant) },
      }),
    );
    const call = async (
      name: string,
      args: Record<string, unknown>,
      status: number,
    ) => {
      const response = CallToolResultSchema.parse(
        await client.callTool({ name, arguments: args }),
      );
      const [block] = response.content;
      if (block?.type !== "text") throw Error("Missing tool content");
      expect(response._meta?.status).toBe(status);
      expect(response._meta?.receipt).toBeString();
      expect(response.isError).toBe(status >= 400);
      return { result: JSON.parse(block.text), id: response._meta?.receipt };
    };
    return { call, client, grant };
  }
  const post = async (
    token: Token,
    name: string,
    args: unknown,
    status: number,
  ) => {
    const result = await serverApp.request(rest + "/agent/" + name, {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    expect(result.status).toBe(status);
    return result.json();
  };
  return {
    connect,
    tools,
    headers,
    projectId,
    workspaceId,
    post,
    run: (
      token: Token,
      name: string,
      args: Record<string, unknown> | string[],
      expectedError?: string,
    ) => cli(server.url, token, name, args, expectedError),
    close: async () => {
      for (const client of clients) await client.close();
      await server.stop(true);
    },
  };
}

test("56 · article history pages past 100 runs and isolates workspaces sharing a site", async () => {
  const session = await agentProject("editorial");
  const other = await agentProject("editorial");
  const { sql } = localDatabase();
  try {
    const { connect, post, run, tools, fixtures } = session;
    const writer = await connect(rest, "writer");
    const { call } = await tools("writer");
    const original = await post(writer, "get_articles", {}, 200);
    expect(original.total).toBe(fixtures.length);
    await sql`insert into article_runs(id, workspace_id, project_id, idea_id, requester_id, context, input, memo, status, stage, step)
      select gen_random_uuid(), workspace_id, project_id, idea_id, requester_id, context, input, '{}', 'cancelled', 'research', 'Cancelled'
      from article_runs cross join generate_series(1,100)
      where id=${fixtures[1].id}`;
    const total = original.total + 100;
    const page = await post(
      writer,
      "get_articles",
      { limit: 2, offset: 100 },
      200,
    );
    expect(page).toEqual({ total, offset: 100, rows: original.rows });
    expect(page.rows).toContainEqual(
      expect.objectContaining({
        id: fixtures[0].id,
        workflow: expect.objectContaining({ label: "Awaiting approval" }),
      }),
    );
    const { result } = await call(
      "get_articles",
      { limit: 1, offset: 100 },
      200,
    );
    expect(result).toEqual({
      total,
      offset: 100,
      rows: original.rows.slice(0, 1),
    });
    expect(
      await run(writer, "get_articles", { limit: 1, offset: 101 }),
    ).toEqual({
      total,
      offset: 101,
      rows: original.rows.slice(1, 2),
    });
    await post(writer, "get_article", { id: other.fixtures[0].id }, 404);
  } finally {
    await sql.close();
    await other.close();
    await session.close();
  }
}, 30_000);

test("56 · read-only REST, CLI and MCP match the project overview, activity, profile and filtered search dashboard", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("SEO dashboard");
  const { id: projectId } = await service.createProject(workspaceId, "Reports");
  const scope = { workspaceId, projectId };
  const page = new URL("https://reports.invalid/accounting");
  await siteService(database, owner, workspaceId, projectId).add({
    url: page.origin + "/",
  });
  const [article] = await contentFixture(workspaceId, projectId, "editorial");
  await inventoryService(database, owner, scope).edit(null, profile);
  const { sql } = localDatabase();
  try {
    await articleTraffic(database, sql, owner, scope, page.href);
  } finally {
    await sql.close();
  }

  const session = await agentSession(app, workspaceId, projectId);
  try {
    const { connect, tools, post, run, headers } = session;
    const read = await connect(rest, "prompts");
    const { call } = await tools("prompts");
    const denied = { code: "INSUFFICIENT_SCOPE", requiredScope: "publication" };
    expect(await post(read, "get_publication", {}, 403)).toEqual(denied);
    expect((await call("get_publication", {}, 403)).result).toEqual(denied);
    await run(read, "publish", ["status", article.id], "login --scopes publication");
    const dashboard = async (path: string) => {
      const response = await app.request(
        `${rest}/workspaces/${workspaceId}/projects/${projectId}${path}`,
        { headers },
      );
      expect(response.status).toBe(200);
      return response.json();
    };
    const compare = async (
      name: string,
      args: Record<string, unknown>,
      expected: object,
    ) => {
      const api = await post(read, name, args, 200);
      const { result } = await call(name, args, 200);
      const command = await run(read, name, args);
      for (const value of [api, result, command])
        expect(value).toMatchObject(expected);
      return api;
    };
    const { inventory } = await dashboard("/inventory");
    expect(inventory.profile).toEqual(profile);
    await compare(
      "get_site_profile",
      {},
      {
        id: inventory.id,
        status: inventory.status,
        profileStatus: inventory.profileStatus,
        profile: inventory.profile,
      },
    );

    const overview = await dashboard("/content/overview");
    const data = await dashboard("/content");
    const writing = await dashboard("/content/articles");
    const { action, steps } = publicationProgress({
      data,
      writing,
      site: overview.site,
      base: "",
    });
    const { cycle, enabled, paused } = data.schedule;
    expect(cycle.verified).toBe(0);
    const summary = await compare(
      "get_overview",
      {},
      {
        site: overview.site,
        seo: overview.seo,
        posts: overview.posts,
        activity: overview.activity,
        workflow: { action: { label: action.label, step: action.step }, steps },
        counts: data.counts,
        nextId: data.nextId,
        schedule: {
          enabled,
          paused,
          cycle: { articleId: cycle.articleId, verified: cycle.verified },
        },
      },
    );
    expect(summary).not.toHaveProperty("writing");
    const rankings = await post(read, "get_rankings", {}, 200);
    expect(summary.rankings).toEqual({
      ...rankings,
      rows: rankings.rows.map(
        ({ checks, ...rank }: { checks: unknown }) => rank,
      ),
    });
    const series = searchSeries(overview.seo, 7);
    await compare(
      "get_overview",
      { range: "7" },
      {
        performance: series && {
          from: series.from,
          to: series.to,
          counts: series.counts,
          previous: series.previous,
        },
      },
    );
    await post(read, "get_overview", { range: "invalid" }, 400);
    await post(read, "get_article", { id: article.id }, 403);
    await call("get_review", { id: article.id }, 403);

    const { activity } = overview;
    expect(activity.length).toBeGreaterThan(1);
    await compare(
      "get_content_activity",
      { limit: 1, offset: 1 },
      {
        rows: activity.slice(1, 2),
        total: activity.length,
        offset: 1,
      },
    );
    expect(
      await run(read, "get_content_activity", ["--limit=1", "--offset", "1"]),
    ).toMatchObject({
      rows: activity.slice(1, 2),
      total: activity.length,
      offset: 1,
    });
    const [latest] = activity;
    const filtered = await post(
      read,
      "get_content_activity",
      { status: latest.status, q: latest.title },
      200,
    );
    expect(filtered.rows).toContainEqual(latest);
    expect(
      await post(read, "get_content_activity", { q: randomUUID() }, 200),
    ).toMatchObject({ rows: [], total: 0 });

    const filters = {
      from: "2026-02-01",
      to: "2026-02-10",
      country: "usa",
      device: "DESKTOP",
    };
    const { report } = await dashboard(
      "/google/search?" + new URLSearchParams(filters),
    );
    expect(report.metrics.clicks).toBeGreaterThan(0);
    expect(report.queries.length).toBeGreaterThan(1);
    const { from, to, metrics, previous, segmented } = report;
    await compare("get_search_performance", filters, {
      report: { from, to, metrics, previous, segmented },
    });
    await compare(
      "get_search_performance",
      { ...filters, section: "queries", limit: 1, offset: 1 },
      {
        rows: report.queries.slice(1, 2),
        offset: 1,
        total: report.queries.length,
      },
    );
    await post(
      read,
      "get_search_performance",
      { ...filters, range: "30" },
      400,
    );
    await call(
      "get_search_performance",
      { ...filters, projectId: randomUUID() },
      400,
    );
  } finally {
    await session.close();
  }
}, 30_000);

test("43 · content, alerts, build state and verified article performance agree across the dashboard, REST, MCP and CLI", async () => {
  const session = await agentProject("live");
  try {
    const {
      connect,
      post,
      run,
      tools,
      fixtures,
      workspaceId,
      projectId,
      headers,
    } = session;
    const [article] = fixtures;
    const read = await connect(rest, "prompts");
    const publication = await connect(rest, "publication");
    const { call, client } = await tools("publication");
    const reference = await app.request(
      rest +
        "/workspaces/" +
        workspaceId +
        "/projects/" +
        projectId +
        "/reports/notifications/content",
      { headers },
    );
    expect(reference.status).toBe(200);
    const report = await reference.json();
    const { generatedAt, ...dashboard } = report;
    expect(generatedAt).toBeTruthy();
    expect(dashboard.articles).toContainEqual(
      expect.objectContaining({ id: article.id }),
    );
    for (const name of [
      "get_content_report",
      "get_notifications",
      "get_article_performance",
      "get_pages",
      "get_improvements",
      "get_automation",
      "get_publication",
    ]) {
      const params = ["get_article_performance", "get_publication"].includes(
        name,
      )
        ? { id: article.id }
        : {};
      const token = name === "get_publication" ? publication : read;
      const fromApi = await post(token, name, params, 200);
      const { result, id } = await call(name, params, 200);
      const fromCli = await run(token, name, params);
      const history = await post(read, "get_operation_history", { id }, 200);
      expect(history).toMatchObject({
        activity: [{ operation: name, status: 200, transport: "MCP", id }],
      });
      if (name === "get_content_report") {
        for (const current of [fromCli, fromApi, result])
          expect(current).toMatchObject(dashboard);
      } else if (name === "get_article_performance") {
        const { asOf, ...performance } = fromApi;
        expect(asOf).toBeTruthy();
        expect(result).toMatchObject(performance);
        expect(fromCli).toMatchObject(performance);
      } else if (name === "get_automation") {
        const {
          content: { nextAt, asOf, ...content },
          ...automation
        } = fromApi;
        expect(nextAt).toBeTruthy();
        for (const current of [fromCli, result]) {
          expect(current).toMatchObject({ ...automation, content });
          expect(
            Math.abs(Date.parse(current.content.asOf) - Date.parse(asOf)),
          ).toBeLessThan(30_000);
          expect(
            Math.abs(Date.parse(current.content.nextAt) - Date.parse(nextAt)),
          ).toBeLessThan(30_000);
        }
      } else {
        expect(result).toEqual(fromApi);
        expect(fromCli).toEqual(fromApi);
      }
      if (name === "get_notifications") {
        expect(fromApi).not.toHaveProperty("email");
        expect(fromApi).not.toHaveProperty("slackTeam");
      }
    }
    const actions = (await client.listTools()).tools
      .filter((t) => !t.annotations?.readOnlyHint)
      .map((t) => t.name);
    expect(actions.sort()).toEqual([
      "build_setup_repository",
      "change_live_page",
      "change_publication",
      "rescan_blog_store",
      "select_setup_repository",
      "set_content_path_hint",
      "update_release_preferences",
    ]);
    for (const action of actions) await post(read, action, {}, 403);
    for (const name of [
      "get_live_pages",
      "get_blog_store",
      "get_repo_layout",
      "rescan_blog_store",
      "set_content_path_hint",
      "change_live_page",
      "get_publication",
      "change_publication",
      "get_article_capture",
    ])
      await post(read, name, {}, 403);
    const current = await post(
      publication,
      "get_publication",
      { id: article.id },
      200,
    );
    expect(current.live.status).toBe("live");
    expect(current).not.toHaveProperty("draft");
    const change = {
      action: "implement",
      id: article.id,
      updatedAt: current.updatedAt,
    };
    await post(publication, "change_publication", { change }, 400);
    const failure = await post(
      publication,
      "change_publication",
      { change, confirm: true },
      409,
    );
    expect(failure).toEqual({ code: "WORKFLOW_UNAVAILABLE" });
    expect(
      (await call("change_publication", { change, confirm: true }, 409)).result,
    ).toEqual(failure);
    await post(
      publication,
      "change_publication",
      { change: { action: "cancel", id: article.id }, confirm: true },
      400,
    );
    await post(
      publication,
      "get_article_capture",
      { id: article.id, build: randomUUID(), index: 0 },
      404,
    );
  } finally {
    await session.close();
  }
}, 30000);

test("published AI revisions require publication permission, explicit consent and a page in the project across REST, CLI and MCP", async () => {
  const session = await agentProject("live");
  try {
    const { connect, post, run, tools } = session;
    const editor = await connect(rest, "editorial");
    const publisher = await connect(rest, "publication");
    const { call, client } = await tools("publication");
    const name = "change_live_page";
    const operation = await run(publisher, "describe", [name]);
    const tool = (await client.listTools()).tools.find((t) => t.name === name);
    expect(operation).toMatchObject({
      scope: "publication",
      write: true,
      destructive: true,
      inputSchema: tool?.inputSchema,
    });
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(operation.inputSchema.properties.change.oneOf).toContainEqual(
      expect.objectContaining({
        properties: expect.objectContaining({
          action: expect.objectContaining({ const: "rewrite" }),
          feedback: expect.objectContaining({ minLength: 1, maxLength: 2000 }),
          confirm: expect.objectContaining({ const: true }),
        }),
      }),
    );
    const change = {
      action: "rewrite",
      url: "https://other.invalid/articles/another-site",
      head: randomBytes(20).toString("hex"),
      sha: randomBytes(20).toString("hex"),
      feedback: "Remove the repeated example from the introduction.",
      confirm: true,
    };
    await post(editor, name, { change }, 403);
    await run(editor, name, { change }, "HTTP 403");
    await (await tools("editorial")).call(name, { change }, 403);
    for (const invalid of [
      { confirm: false },
      { feedback: "  " },
      { feedback: "a".repeat(2001) },
      { body: "Unreviewed replacement" },
      { head: undefined },
      { sha: undefined },
    ]) {
      const input = { change: { ...change, ...invalid } };
      await post(publisher, name, input, 400);
      await call(name, input, 400);
    }
    const inventory = await post(publisher, "get_live_pages", {}, 200);
    const failure = await post(publisher, name, { change }, 409);
    expect(failure).toEqual({ code: "CONTENT_CHANGED" });
    expect((await call(name, { change }, 409)).result).toEqual(failure);
    await run(publisher, name, { change }, "HTTP 409");
    expect(await run(publisher, "get_live_pages", {})).toEqual(inventory);
    expect((await call("get_live_pages", {}, 200)).result).toEqual(inventory);
  } finally {
    await session.close();
  }
}, 30000);

test("56 · REST, CLI and MCP distinguish queue selection, page updates and delegated submissions", async () => {
  const session = await agentProject("queue");
  try {
    const guidance = {
      automation: {
        change_content: [
          "action=check",
          "next eligible topic",
          "weekly limits",
        ],
        change_writing: [
          "approved idea requires a target URL from get_pages",
          "target=null only for scheduled or review ideas",
          "change_content with action=check",
        ],
      },
      writer: {
        submit_article: [
          "approved suggestion",
          "agent mode",
          "writer role delegated",
        ],
      },
    };
    for (const [scope, expected] of Object.entries(guidance)) {
      const grant = await session.connect(rest, scope);
      const { client } = await session.tools(scope);
      const { tools } = await client.listTools();
      const response = await app.request(rest + "/agent", {
        headers: bearer(grant),
      });
      expect(response.status).toBe(200);
      const { operations } = await response.json();
      for (const [name, requirements] of Object.entries(expected)) {
        const { description } = await session.run(grant, "describe", [name]);
        for (const requirement of requirements)
          expect(description).toContain(requirement);
        expect(operations).toContainEqual(
          expect.objectContaining({ name, scope, description, write: true }),
        );
        expect(tools.find((tool) => tool.name === name)?.description).toBe(
          description,
        );
      }
    }
  } finally {
    await session.close();
  }
}, 30000);

test("43 · explicit automation consent controls the queue, writing settings and research cadence across transports", async () => {
  const session = await agentProject("queue");
  try {
    const { post, connect, tools, fixtures, run } = session;
    const [first, second, pending] = fixtures;
    const read = await connect(rest, "suggestions");
    const grant = await connect(rest, "automation");
    const { call, client } = await tools("automation");
    const actions = (await client.listTools()).tools
      .filter((t) => !t.annotations?.readOnlyHint)
      .map((t) => t.name)
      .sort();
    expect(actions).toEqual([
      "activate_project",
      "approve_trend",
      "change_automation_plan",
      "change_content",
      "change_writing",
      "control_job",
      "decide_citation_gap",
      "queue_improvement",
      "reconcile_provider_job",
      "reconcile_site_profile",
      "schedule_research",
      "update_writer_preferences",
    ]);
    for (const name of actions) await post(read, name, {}, 403);
    await post(grant, "approve_trend", { id: pending.id, confirm: true }, 400);
    await post(
      grant,
      "approve_trend",
      { id: pending.id, confirm: true, decided_by: "agent" },
      400,
    );
    const researcher = await connect(rest, "research");
    const notesClient = await tools("research");
    const note = {
      suggestion_id: pending.id,
      notes: {
        angle: "Owner interviews",
        sources: ["https://example.org/guide"],
      },
    };
    await post(read, "get_research_notes", { suggestion_id: pending.id }, 403);
    await post(researcher, "save_research_notes", note, 400);
    expect(
      (
        await notesClient.call(
          "save_research_notes",
          { ...note, confirm: true },
          200,
        )
      ).result,
    ).toMatchObject({ saved: true });
    expect(
      await run(researcher, "get_research_notes", {
        suggestion_id: pending.id,
      }),
    ).toMatchObject({ ...note, found: true });
    expect(
      await post(
        researcher,
        "get_research_notes",
        { suggestion_id: pending.id },
        200,
      ),
    ).toMatchObject({ ...note, found: true });
    await post(researcher, "rescan_site", { confirm: true }, 409);
    const recover = { id: randomUUID(), responseId: "resp_" + randomUUID() };
    await post(grant, "reconcile_site_profile", recover, 400);
    await post(
      grant,
      "reconcile_site_profile",
      { id: recover.id, confirm: true },
      400,
    );
    await post(
      grant,
      "reconcile_site_profile",
      { ...recover, confirm: true },
      409,
    );
    const command = { action: "approve", id: pending.id };
    await post(grant, "change_content", { change: command }, 400);
    await post(
      grant,
      "change_content",
      { change: command, confirm: false },
      400,
    );
    await post(
      grant,
      "change_content",
      { change: command, confirm: true, projectId: randomUUID() },
      400,
    );
    const accepted = await post(
      grant,
      "change_content",
      { change: command, confirm: true },
      200,
    );
    expect(accepted.item).toMatchObject({ id: pending.id, status: "approved" });
    const order = [pending.id, second.id, first.id];
    const ordered = await call(
      "change_content",
      { change: { action: "order", ids: order }, confirm: true },
      200,
    );
    expect(ordered.result.order).toEqual(order);
    const queue = await run(read, "get_content", {});
    expect(queue.rows.map((r: { id: string }) => r.id)).toEqual(order);
    const parked = await run(grant, "change_content", {
      change: { action: "park", id: pending.id },
      confirm: true,
    });
    expect(parked.item.status).toBe("parked");
    expect(
      (await call("get_content", { status: "parked" }, 200)).result.rows,
    ).toContainEqual(expect.objectContaining({ id: pending.id }));
    const { settings } = await post(read, "get_automation", {}, 200);
    const next = {
      ...settings,
      mode: "agent",
      delegate: ["planner", "writer"],
    };
    expect(
      (
        await call(
          "change_writing",
          { change: { action: "settings", settings: next }, confirm: true },
          200,
        )
      ).result.settings,
    ).toEqual(next);
    expect((await run(grant, "get_automation", {})).settings).toEqual(next);
    const schedule = {
      policy: "default",
      enabled: false,
      articlesPerWeek: 2,
      blockedTopics: [],
    };
    await run(grant, "schedule_research", { change: schedule, confirm: true });
    expect(
      (await call("get_automation", {}, 200)).result.research,
    ).toMatchObject(schedule);
    await post(
      grant,
      "schedule_research",
      { change: { ...schedule, enabled: true }, confirm: true },
      409,
    );
    await post(
      grant,
      "change_writing",
      {
        change: {
          action: "implement",
          id: first.id,
          updatedAt: new Date().toISOString(),
        },
        confirm: true,
      },
      400,
    );
    await post(grant, "change_publication", {}, 403);
    await post(grant, "review_article", {}, 403);
    await post(
      grant,
      "change_writing",
      {
        change: { action: "start", ideaId: first.id, target: null },
        confirm: true,
      },
      409,
    );
    expect((await form("/revoke", { token: grant.refresh_token })).status).toBe(
      200,
    );
    await post(
      grant,
      "change_content",
      { change: command, confirm: true },
      401,
    );
  } finally {
    await session.close();
  }
}, 30000);

test("43 · discovery supports trends, requires owner approval and rejects backlink operations", async () => {
  const session = await agentProject("queue");
  try {
    const { post, connect, tools, run, headers, workspaceId, projectId } =
      session;
    const read = await connect(rest, "research");
    const grant = await connect(rest, "discovery");
    const { call, client } = await tools("discovery");
    const operations = (await client.listTools()).tools;
    expect(
      operations.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
    ).toEqual(["change_discovery"]);
    expect(operations.map((t) => t.name)).not.toContain("get_prospects");
    await post(grant, "get_prospects", {}, 404);
    await call("get_prospects", {}, 404);
    await run(grant, "get_prospects", {}, "HTTP 404 NOT_FOUND");

    const path = `${rest}/workspaces/${workspaceId}/projects/${projectId}/discovery`;
    for (const change of [
      { action: "prospect", mode: "keyword", target: "accounting" },
      {
        action: "add",
        kind: "directory",
        url: "https://directory.example.net/finance",
        reason: "Covers monthly bookkeeping tools",
        angle: "A guide for matching invoices and payments.",
      },
      {
        action: "update",
        id: randomUUID(),
        revision: randomUUID(),
        draft: "Proposed directory note.",
        notes: "Internal review",
        externalUrl: null,
        status: "new",
      },
      { action: "verify", id: randomUUID() },
    ]) {
      const response = await app.request(path, {
        method: "POST",
        headers,
        body: JSON.stringify(change),
      });
      expect(response.status).toBe(400);
      const invalid = { code: "INVALID_INPUT" };
      expect(await response.json()).toEqual(invalid);
      const args = { change, confirm: true };
      expect(await post(grant, "change_discovery", args, 400)).toEqual(invalid);
      expect((await call("change_discovery", args, 400)).result).toEqual(
        invalid,
      );
    }

    const trends = await post(read, "get_discovery", {}, 200);
    expect(trends).toMatchObject({ topics: [], history: [], active: null });
    expect(trends).not.toHaveProperty("prospects");
    expect(trends).toEqual((await call("get_discovery", {}, 200)).result);
    expect(trends).toEqual(await run(grant, "get_discovery", {}));
    const scan = { action: "scan" };
    await post(read, "change_discovery", { change: scan, confirm: true }, 403);
    await post(grant, "change_discovery", { change: scan }, 400);
    for (const change of [scan, { action: "expand", id: randomUUID() }]) {
      const args = { change, confirm: true };
      expect(await post(grant, "change_discovery", args, 409)).toEqual({
        code: "WORKFLOW_UNAVAILABLE",
      });
    }
    await post(
      grant,
      "change_discovery",
      {
        change: { action: "decide", id: randomUUID(), decision: "queue" },
        confirm: true,
      },
      403,
    );
  } finally {
    await session.close();
  }
}, 30000);

test("45B · project notifications isolate archived checks and deliver a single Google alert across repeated requests", async () => {
  const seed = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/../../../packages/db/tests/report-data.ts",
    owner.id,
    "single-miss",
    new Date().toISOString().slice(0, 10),
    "archive",
  ]);
  if (seed.exitCode) throw new Error(seed.stderr.toString());
  const { workspaceId, projectId } = JSON.parse(seed.stdout.toString());
  const { sql } = localDatabase();
  await articleTraffic(
    database,
    sql,
    owner,
    { workspaceId, projectId },
    "https://reports.invalid/accounting",
  );
  await sql`update google_grants set reconnect=true where workspace_id=${workspaceId}`;
  await sql.close();
  const received: { subject: string; to: string[] }[] = [];
  const inbox = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      received.push(await req.json());
      return Response.json({ id: randomUUID() });
    },
  });
  const channels = deliveryConfig(
    { REPORT_INBOX_URL: new URL("/emails", inbox.url).href },
    "http://127.0.0.1:3100",
    undefined,
  );
  const local = createApp("agent-inbox", database).route(
    "/",
    authRoutes(auth, database, vault, undefined, null, channels),
  );
  const session = await agentSession(local, workspaceId, projectId);
  try {
    const { post, connect, tools, run } = session;
    const read = await connect(rest, "prompts");
    const grant = await connect(rest, "notifications");
    const { call, client } = await tools("notifications");
    const actions = (await client.listTools()).tools
      .filter((t) => !t.annotations?.readOnlyHint)
      .map((t) => t.name)
      .sort();
    expect(actions).toEqual([
      "refresh_notifications",
      "set_notification_settings",
    ]);
    for (const name of actions) await post(read, name, {}, 403);
    const settings = { ...defaultNotifications, email: true, alerts: true };
    await post(
      grant,
      "set_notification_settings",
      { settings, confirm: true, scope: "workspace" },
      400,
    );
    expect(
      await run(grant, "set_notification_settings", {
        settings,
        confirm: true,
      }),
    ).toEqual({
      settings,
      inherited: false,
      available: { email: true, slack: false },
    });
    expect(
      (await call("get_notification_settings", {}, 200)).result.settings,
    ).toEqual(settings);
    const refreshed = (
      await call("refresh_notifications", { confirm: true }, 200)
    ).result;
    expect(refreshed.reports).toEqual([]);
    expect(refreshed.alerts).toHaveLength(2);
    const archived = await post(
      read,
      "get_notifications",
      { archive: true },
      200,
    );
    const [report] = archived.reports;
    expect(report.id).toBeTruthy();
    const edition = await post(
      read,
      "get_notifications",
      { id: report.id },
      200,
    );
    expect(edition.reports[0].targets.length).toBe(report.total);
    const exported = await run(read, "get_report_csv", { id: report.id });
    expect(exported.csv).toContain(edition.reports[0].targets[0].question);
    const sent = await post(
      grant,
      "refresh_notifications",
      { confirm: true },
      200,
    );
    expect(sent.deliveries).toHaveLength(1);
    expect(sent.deliveries).toEqual(refreshed.deliveries);
    await dispatchNotifications(database, channels);
    await dispatchNotifications(database, channels);
    expect(received).toHaveLength(1);
    expect(received[0]?.to).toEqual([owner.email]);
    expect(received[0]?.subject).toContain("Google connection alert");
    const receipt = await run(read, "get_notifications", {});
    expect(receipt.deliveries).toMatchObject([
      { id: sent.deliveries[0].id, status: "sent" },
    ]);
    expect(receipt.deliveries[0]).not.toHaveProperty("externalId");
    expect(
      (
        await call(
          "set_notification_settings",
          { settings: null, confirm: true },
          200,
        )
      ).result.inherited,
    ).toBe(true);
  } finally {
    await session.close();
    await inbox.stop(true);
  }
}, 30000);

test("44M · search settings require a distinct grant and confirmation across API, CLI and MCP", async () => {
  const session = await agentProject("queue");
  try {
    const { connect, post, run, tools } = session;
    const grant = await connect(rest, "search");
    const read = await connect(rest, "automation");
    const { call, client } = await tools("search");
    const writes = (await client.listTools()).tools
      .filter((t) => !t.annotations?.readOnlyHint)
      .map((t) => t.name)
      .sort();
    expect(writes).toEqual([
      "mark_indexing_requested",
      "set_gsc_property",
      "set_market",
    ]);
    for (const action of writes) await post(read, action, {}, 403);
    const market = { location_code: 2124, language_code: "fr" };
    await post(grant, "set_market", market, 400);
    await call(
      "set_market",
      { ...market, language_code: "de", confirm: true },
      400,
    );
    expect(
      await run(grant, "set_market", { ...market, confirm: true }),
    ).toMatchObject(market);
    expect((await call("get_search_settings", {}, 200)).result).toMatchObject({
      country: "CA",
      language_code: "fr",
    });
    await call(
      "set_gsc_property",
      { site_url: "sc-domain:example.org", confirm: true },
      409,
    );
    await post(grant, "mark_indexing_requested", { confirm: true }, 400);
    await call(
      "mark_indexing_requested",
      {
        requested_urls: [studio],
        already_indexed_urls: [studio],
        confirm: true,
      },
      400,
    );
    await call(
      "mark_indexing_requested",
      { requested_urls: [studio], confirm: true },
      409,
    );
  } finally {
    await session.close();
  }
});

test("59B · grants isolate private evidence, exact versions and review requests across REST, CLI and MCP", async () => {
  const session = await agentProject("editorial");
  const other = await agentProject("editorial");
  try {
    const { workspaceId, projectId, connect, post, tools, run, headers } =
      session;
    const reader = await connect(rest, "context");
    const proposals = await connect(rest, "proposals");
    const noAccess = await connect(rest, "prompts");
    const { call, client } = await tools("context");
    const writer = await tools("proposals");
    const text = "Le forfait annuel comprend trois formations en français.";
    const reason = "Limite du forfait confirmée par le responsable.";
    const submit = "propose_context_statement";
    expect(
      (await client.listTools()).tools.some((tool) => tool.name === submit),
    ).toBe(false);
    await post(noAccess, "get_context_facts", {}, 403);
    await post(proposals, "get_context_facts", {}, 403);
    await call(submit, { text, reason }, 403);
    await writer.call(submit, { text, reason, decision: "approve" }, 400);
    await post(proposals, submit, { text, reason }, 200);
    const search = { query: "trois formations" };
    const direct = await post(reader, "get_context_facts", search, 200);
    expect(direct.total).toBe(1);
    expect(typeof direct.semanticAvailable).toBe("boolean");
    expect(["keyword", "both"]).toContain(direct.rows[0]?.via);
    expect(direct.rows[0]).toMatchObject({ text, status: "suggested" });
    const id = direct.rows[0].id;
    expect(await run(reader, "get_context_facts", search)).toEqual(direct);
    expect((await call("get_context_facts", search, 200)).result).toEqual(
      direct,
    );
    await warmContextEncoder();
    const translated = {
      query: "Im Jahrestarif sind drei Schulungen auf Französisch enthalten.",
      status: "suggested",
    };
    const semantic = await post(reader, "get_context_facts", translated, 200);
    expect(semantic.semanticAvailable).toBe(true);
    expect(semantic.rows[0]).toMatchObject({ id, via: "semantic" });
    expect(await run(reader, "get_context_facts", translated)).toEqual(
      semantic,
    );
    expect((await call("get_context_facts", translated, 200)).result).toEqual(
      semantic,
    );
    const dashboard =
      rest +
      "/workspaces/" +
      workspaceId +
      "/projects/" +
      projectId +
      "/business-context";
    const response = await app.request(dashboard, { headers });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.facts).toContainEqual(
      expect.objectContaining({ text, id, status: "suggested" }),
    );
    expect(await post(reader, "get_context_fact", { id }, 200)).toMatchObject({
      id,
      selectedVersion: id,
      text,
    });
    const review = await app.request(dashboard, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "review",
        decision: "correct",
        id,
        detail: {
          proposal: "Le forfait annuel inclut quatre formations.",
          reason,
        },
      }),
    });
    expect(review.status).toBe(200);
    const updated = await post(reader, "get_context_fact", { id }, 200);
    expect(updated).toMatchObject({
      selectedVersion: id,
      status: "approved",
      history: expect.arrayContaining([expect.objectContaining({ id, text })]),
    });
    expect(updated.id).not.toBe(id);
    const day = updated.at.slice(0, 10);
    const filter = {
      from: day,
      to: day,
      status: "approved",
      factId: updated.id,
    };
    const activity = await post(reader, "get_context_activity", filter, 200);
    expect(activity.total).toBe(1);
    expect(await run(reader, "get_context_activity", filter)).toEqual(activity);
    expect((await call("get_context_activity", filter, 200)).result).toEqual(
      activity,
    );
    const event = { id: activity.rows[0].id };
    const trace = await post(reader, "get_context_trace", event, 200);
    expect(trace).toMatchObject({
      version: { id: updated.id },
      previous: { id },
      articles: updated.articles,
    });
    expect((await call("get_context_trace", event, 200)).result).toEqual(trace);
    expect(await run(reader, "get_context_trace", event)).toEqual(trace);
    const isolated = await other.connect(rest, "context");
    const elsewhere = await other.post(
      isolated,
      "get_context_facts",
      translated,
      200,
    );
    expect(JSON.stringify(elsewhere)).not.toContain(id);
    expect(JSON.stringify(elsewhere)).not.toContain(text);
    await other.post(isolated, "get_context_trace", event, 404);
    await other.post(isolated, "get_context_fact", { id }, 404);
    await writer.call("request_context_review", { id, reason }, 409);
    await writer.call(
      "request_context_review",
      { id: updated.id, reason },
      409,
    );
    const revision = "Le forfait annuel inclut cinq formations, hors taxes.";
    await writer.call(submit, { id: updated.id, text: revision, reason }, 200);
    const { rows } = await post(
      reader,
      "get_context_facts",
      { query: revision },
      200,
    );
    expect(rows[0]).toMatchObject({
      detail: { relatedId: updated.id },
      status: "suggested",
    });
    await writer.call(
      "request_context_review",
      { id: rows[0].id, reason },
      200,
    );
    expect(
      (await call("get_context_fact", { id: rows[0].id }, 200)).result,
    ).toMatchObject({ status: "requested", detail: { relatedId: updated.id } });
    expect((await call("get_context_fact", { id }, 200)).result).toMatchObject({
      status: "approved",
    });
    await agentStore(database).revokeToken(reader.access_token);
    await post(reader, "get_context_fact", { id }, 401);
    await post(reader, "get_context_facts", translated, 401);
  } finally {
    await other.close();
    await session.close();
  }
}, 30000);

test("59B · one source operation survives a cross-client replay after completion", async () => {
  const session = await agentProject("editorial");
  const { workspaceId, projectId, connect, run, post, tools } = session;
  const service = businessContext(
    database,
    owner,
    { workspaceId, projectId },
    vault,
  );
  try {
    const grant = { accountId: randomUUID(), userId: randomUUID() };
    const document = (title: string) => {
      const externalId = randomUUID();
      return {
        status: "ok" as const,
        account: owner.email,
        accountId: grant.accountId,
        externalId,
        url: "https://docs.google.com/document/d/" + externalId,
        title,
        author: owner.name,
        modifiedAt: new Date().toISOString(),
        cursor: null,
        passages: [
          { location: title, text: "The annual plan includes coaching." },
        ],
      };
    };
    const initial = document("Annual plan");
    await service.connect("google-docs", grant, [
      initial,
      document("Training"),
    ]);
    const source = (await service.get()).sources.find(
      (s) => s.title === initial.title,
    );
    if (!source) throw new Error("Expected a connected document");
    const reader = await connect(rest, "context");
    const controller = await connect(rest, "sources");
    const { call } = await tools("sources");
    const id = source.id;
    const change = "change_context_source";
    const req = { action: "sync", id, operationId: randomUUID() };
    await post(reader, change, req, 403);
    await post(controller, change, { id, action: "processing" }, 400);
    await post(controller, change, { id, action: "sync" }, 400);
    expect(await run(controller, change, req)).toMatchObject({
      id,
      status: "syncing",
      operationId: req.operationId,
    });
    const [job] = await dueContext(database, id);
    if (!job) throw new Error("Expected one pending sync");
    const lease = await claimContext(database, job, vault);
    if (!lease) throw new Error("Expected an active lease");
    await finishContext(database, lease, initial);
    const completed = await post(reader, "get_context_source", { id }, 200);
    expect(completed).toMatchObject({
      source: { id, status: "current" },
      mayIncurCharges: false,
    });
    await call(change, req, 200);
    expect(await dueContext(database, id)).toEqual([]);
    expect(await run(reader, "get_context_source", { id })).toEqual(completed);
    await call(change, { id, action: "pause" }, 200);
    expect(
      (await post(reader, "get_context_source", { id }, 200)).source.status,
    ).toBe("paused");
    await post(controller, change, { id, action: "resume" }, 200);
    await call("disconnect_context_source", { id }, 400);
    await call("disconnect_context_source", { id, confirm: true }, 200);
    await post(reader, "get_context_source", { id }, 404);
  } finally {
    await session.close();
  }
}, 30000);

test("60I and 60L · direct research is bounded and hands an authorized public finding from the CLI to a queue item and MCP", async () => {
  const session = await agentProject("queue");
  try {
    const grant = await session.connect(rest, "research");
    const keywordGrant = await session.connect(rest, "keywords");
    const notesClient = await session.tools("research");
    const invoke = async (token: Token, name: string, ...args: string[]) => {
      const response = await session.run(token, name, [
        ...args,
        "--format",
        "json",
      ]);
      return response.data ?? response;
    };
    const research = (...args: string[]) => invoke(grant, "research", ...args);
    const query = "monthly bank reconciliation";
    const fixture = session.fixtures[0];
    const diagnosis = await invoke(grant, "doctor", "--for", "research");
    expect(diagnosis.ready).toBe(true);
    expect(diagnosis.findings).toContainEqual(
      expect.objectContaining({
        component: "saved research",
        required: true,
        status: "pass",
      }),
    );
    expect(diagnosis.findings).toContainEqual(
      expect.objectContaining({
        component: "provider dataforseo",
        required: false,
        status: "blocked",
      }),
    );
    const savedOnly = await invoke(
      grant,
      "doctor",
      "--for",
      "research",
      "--saved-only",
      "--sources",
      "openseo",
    );
    expect(savedOnly).toMatchObject({
      ready: true,
      sources: ["openseo"],
      savedOnly: true,
    });
    expect(savedOnly.findings).toContainEqual(
      expect.objectContaining({ component: "OpenSEO", required: false }),
    );
    expect(savedOnly.findings).not.toContainEqual(
      expect.objectContaining({ component: "provider dataforseo" }),
    );
    const plan = await research(
      "plan",
      "--topic",
      query,
      "--sources",
      "openseo",
      "--competitor",
      "public.example.org",
      "--saved-only",
      "--stop-after",
      "outline",
    );
    expect(plan).toMatchObject({
      plan: {
        projectId: session.projectId,
        site: studio,
        savedOnly: true,
        topic: query,
      },
      costMicros: 0,
    });
    const { country, language } = plan.plan;
    await session.run(
      grant,
      "research",
      ["run", "--plan", plan.id],
      "matching OpenSEO report",
    );
    expect((await research("notes")).notes).toHaveLength(1);
    const observedAt = new Date().toISOString();
    const report = {
      kind: "neatseo.import.v1",
      projectId: session.projectId,
      site: studio,
      source: "openseo",
      reportId: randomUUID(),
      country,
      language,
      device: "all",
      observedAt,
      usage: "public",
      requested: [query, "invoice"],
      findings: [
        {
          query,
          reference: "inspection",
          source: "openseo",
          status: "estimated",
          url: "https://public.example.org/guide",
          observedAt,
          volume: 0,
          difficulty: null,
        },
      ],
    };
    const preview = await research("import", "--json", JSON.stringify(report));
    expect(preview).toMatchObject({
      saved: false,
      coverage: { missing: ["invoice"] },
    });
    const save = () =>
      research("import", "--json", JSON.stringify(report), "--confirm");
    const imported = await save();
    expect(await save()).toMatchObject({ id: imported.id, reused: true });
    const hybrid = await research(
      "plan",
      "--topic",
      query,
      "--sources",
      "auto",
      "--saved-only",
    );
    const combined = await research(
      "run",
      "--plan",
      hybrid.id,
      "--reports",
      imported.id,
    );
    expect(combined.reportIds).toEqual([imported.id]);
    expect(combined.findings).toContainEqual(report.findings[0]);
    expect(combined.coverage.native).toMatchObject({ matching: 0 });
    expect(combined.coverage.importedUsage).toMatchObject({ reports: 1 });
    expect((await research("inspect", combined.id)).notes.findings).toEqual(
      combined.findings,
    );
    const restrictedPlan = await research(
      "plan",
      "--topic",
      query,
      "--sources",
      "inventory",
      "--saved-only",
    );
    await session.run(
      grant,
      "research",
      ["run", "--plan", restrictedPlan.id, "--reports", imported.id],
      "Report scope or dates differ from the plan",
    );
    const run = await research(
      "run",
      "--plan",
      plan.id,
      "--reports",
      imported.id,
    );
    expect(run.findings).toMatchObject(report.findings);
    expect(await research("inspect", plan.id)).toMatchObject({
      found: true,
      notes: plan.plan,
    });
    expect(await research("evidence", run.id)).toMatchObject({
      notes: { findings: report.findings },
    });
    expect(await research("export", run.id)).toMatchObject({ id: run.id });
    expect(
      await research("export", run.id, "--view", "shortlist"),
    ).toMatchObject({
      rows: [
        {
          query,
          action: "gather",
          priority: null,
          volume: 0,
          difficulty: null,
        },
      ],
    });
    expect(
      await research(
        "export",
        run.id,
        "--view",
        "strategy",
        "--owner",
        "Editorial",
      ),
    ).toMatchObject({
      strategy: {
        days: 60,
        owner: "Editorial",
        scheduled: false,
        actions: [],
        review: [{ query }],
      },
    });
    expect(
      await research("export", run.id, "--view", "evidence"),
    ).toMatchObject({ findings: report.findings });
    const original = (await research("inspect", run.id)).notes;
    const altered = [{ ...report.findings[0], volume: 1000 }];
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...original, findings: altered }, confirm: true },
      409,
    );
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...original, planId: randomUUID() }, confirm: true },
      409,
    );
    expect(
      await research("compare", "--left", run.id, "--right", run.id),
    ).toMatchObject({
      rows: [{ query, left: report.findings, right: report.findings }],
    });
    const args = [
      "brief",
      "--run",
      run.id,
      "--candidate",
      query,
      "--audience",
      "Accountants",
    ];
    const saved = await research(...args);
    expect(saved.brief).toMatchObject({
      keyword: query,
      stopAfter: "outline",
      audience: "Accountants",
      evidence: report.findings,
    });
    expect(
      await research(
        ...args,
        "--target",
        studio,
        "--sections",
        "First,Second",
        "--dry-run",
      ),
    ).toMatchObject({
      brief: { sections: ["First", "Second"] },
      pendingChecks: expect.any(Array),
    });
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...saved.brief, stopAfter: "live" }, confirm: true },
      409,
    );
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...saved.brief, evidence: altered }, confirm: true },
      409,
    );
    await session.post(
      grant,
      "save_research_notes",
      {
        notes: { ...saved.brief, recommendation: "observe" },
        suggestion_id: fixture.id,
        confirm: true,
      },
      409,
    );
    expect(await research(...args, "--idea", fixture.id)).toMatchObject({
      expected: null,
    });
    const attached = await research(...args, "--idea", fixture.id, "--confirm");
    const result = await notesClient.call(
      "get_research_notes",
      { suggestion_id: fixture.id },
      200,
    );
    expect(result.result).toMatchObject({
      id: attached.id,
      notes: saved.brief,
    });
    expect(await research("notes", "--idea", fixture.id)).toMatchObject({
      notes: saved.brief,
    });
    const previewArticle = await invoke(
      grant,
      "articles",
      "create",
      "--brief",
      attached.id,
      "--dry-run",
    );
    expect(previewArticle).toMatchObject({ idea: fixture.id });
    const extra = {
      ...report,
      reportId: randomUUID(),
      findings: [
        { ...report.findings[0], volume: 140, difficulty: null },
        {
          ...report.findings[0],
          query: "invoice",
          status: "failed",
          volume: null,
        },
      ],
    };
    const other = await research(
      "import",
      "--json",
      JSON.stringify(extra),
      "--confirm",
    );
    const automatic = await research(
      "plan",
      "--topic",
      query,
      "--sources",
      "openseo",
      "--authority",
      "eligible",
      "--saved-only",
    );
    const eligible = await research(
      "run",
      "--plan",
      automatic.id,
      "--reports",
      other.id,
    );
    expect(
      await research("brief", "--run", eligible.id, "--dry-run"),
    ).toMatchObject({
      automatic: true,
      brief: { keyword: query, recommendation: "create", stopAfter: "brief" },
    });
    const fresh = await research(
      "run",
      "--plan",
      plan.id,
      "--reports",
      other.id,
    );
    expect(fresh.candidates).toMatchObject([
      {
        query,
        action: "create",
        priority: 1,
        estimatedPriority: 40,
        difficultyFallback: true,
        competitors: ["https://public.example.org/guide"],
      },
      { query: "invoice", action: "gather", priority: null },
    ]);
    const restricted = await research(
      "import",
      "--json",
      JSON.stringify({ ...extra, usage: "research", reportId: randomUUID() }),
      "--confirm",
    );
    const privateRun = await research(
      "run",
      "--plan",
      plan.id,
      "--reports",
      restricted.id,
    );
    expect(privateRun.candidates[0].priority).toBeNull();
    const privateRecord = (await research("inspect", privateRun.id)).notes;
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...privateRecord, usage: "public" }, confirm: true },
      409,
    );
    await session.post(
      grant,
      "save_research_notes",
      {
        suggestion_id: fixture.id,
        notes: { new: true },
        confirm: true,
        expected: null,
      },
      409,
    );
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...report, projectId: randomUUID() }, confirm: true },
      400,
    );
    await session.post(
      grant,
      "save_research_notes",
      { notes: { ...report, usage: "research" }, confirm: true },
      409,
    );
    expect((await research("status")).readiness).toBeDefined();
    expect(await research("history")).toMatchObject({ rows: [] });
    expect((await research("run", "--shadow")).request.shadow).toBe(true);
    expect((await invoke(keywordGrant, "keywords", "list")).rows).toEqual([]);
    expect(
      (await invoke(keywordGrant, "keywords", "inspect", query)).rows,
    ).toEqual([]);
    expect(
      (await invoke(keywordGrant, "competitors", "research")).rows,
    ).toEqual([]);
    expect(
      (await invoke(keywordGrant, "keywords", "track", query)).dryRun,
    ).toBe(true);
    expect(
      (await invoke(keywordGrant, "keywords", "untrack", query)).dryRun,
    ).toBe(true);
    expect(
      (await invoke(keywordGrant, "keywords", "related", query, "--dry-run"))
        .request.related,
    ).toBe(true);
    expect(
      (await invoke(keywordGrant, "keywords", "discover", query, "--dry-run"))
        .request.seeds,
    ).toEqual([query]);
    expect(
      (await invoke(keywordGrant, "serp", query, "--dry-run")).request.keyword,
    ).toBe(query);
    expect((await invoke(grant, "trends", "discover")).next).toContain(
      "--confirm",
    );
  } finally {
    await session.close();
  }
}, 60000);

test("60M-Q · grouped CLI, REST and MCP pin named template decisions and keep editorial changes separate from publication", async () => {
  const ws = workspaceService(database, owner);
  const { id: workspaceId } = await ws.createWorkspace("Editorial directions");
  const { id: projectId } = await ws.createProject(
    workspaceId,
    "Named outlines",
  );
  const { connect } = await authorize(workspaceId, projectId);
  const reviewer = await connect(rest, "editorial");
  const writer = await connect(rest, "writer");
  const publisher = await connect(rest, "publication");
  const mcpGrant = await connect(mcp, "editorial");
  await siteService(database, owner, workspaceId, projectId).add({
    url: studio,
  });
  const [article] = await contentFixture(workspaceId, projectId, "editorial");
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const client = new Client({ name: "Template integration", version: "1.0.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(mcpGrant) },
      }),
    );
    const templates = (...args: string[]) =>
      cli(server.url, reviewer, "templates", args);
    const presets = await templates("presets");
    expect(presets).toHaveLength(14);
    for (const preset of presets) {
      const inspection = await templates("preview", "--preset", preset.name);
      expect(inspection).toMatchObject({
        format: preset.format,
        evidence: preset.evidence,
        purpose: preset.purpose,
        sections: preset.sections,
        paid: false,
      });
      expect(
        (
          await templates(
            "create",
            "First draft",
            "--preset",
            preset.name,
            "--language",
            "en",
          )
        ).dryRun,
      ).toBe(true);
    }
    const create = [
      "create",
      "Investigations",
      "--preset",
      "explainer",
      "--language",
      "en",
    ];
    expect(await templates(...create)).toMatchObject({ dryRun: true });
    expect(await templates("versions")).toEqual([]);
    const saved = await templates(...create, "--confirm");
    const tutorial = await templates(
      "create",
      "First steps",
      "--preset",
      "tutorial",
      "--depth",
      "One complete worked example",
      "--faq",
      "prohibited",
      "--visuals",
      "optional",
      "--language",
      "en",
      "--confirm",
    );
    const signed = tutorial.library.entries.find(
      (e: { name: string }) => e.name === "First steps",
    ).versions[0];
    expect(signed).toMatchObject({
      archetype: "tutorial",
      depth: "One complete worked example",
      prohibitedBlocks: expect.arrayContaining(["faq"]),
      optionalBlocks: expect.arrayContaining(["visuals"]),
    });
    const opinion = await templates(
      "create",
      "Viewpoint",
      "--preset",
      "opinion",
      "--language",
      "en",
      "--confirm",
    );
    expect(opinion.library.entries).toHaveLength(3);
    await templates(
      "create",
      "Viewpoint",
      "--language",
      "fr",
      "--json",
      JSON.stringify({
        sections: ["Définition", "Arguments", "Conclusion"],
        cta: "Découvrez le produit.",
      }),
      "--confirm",
    );
    expect(
      (await templates("show", "Viewpoint", "--language", "fr")).template
        .sections[0],
    ).toBe("Définition");
    const exported = await templates(
      "export",
      "First steps",
      "--language",
      "en",
    );
    const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const folder = await mkdtemp(tmpdir() + "/neatseo-template-");
    try {
      const file = folder + "/copy.json";
      await writeFile(file, JSON.stringify(exported));
      await templates("import", file, "--name", "Reused outline", "--confirm");
      expect(
        (await templates("show", "Reused outline", "--language", "en"))
          .template,
      ).toEqual(exported.template);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    expect(saved.library.entries[0].versions[0]).toMatchObject({
      approvedAt: null,
      version: 1,
      format: "guide",
    });
    expect(
      (await templates("validate", "Investigations", "--language", "en")).valid,
    ).toBe(true);
    const approval = await client.callTool({
      name: "manage_template",
      arguments: {
        change: {
          action: "approve",
          name: "Investigations",
          language: "en",
          version: 1,
        },
        confirm: true,
      },
    });
    expect(approval.isError).toBeFalsy();
    const approved = (
      await templates("show", "Investigations", "--language", "en")
    ).template;
    expect(approved.approvedAt).toBeTruthy();
    expect(
      (
        await templates(
          "default",
          "Investigations",
          "--language",
          "en",
          "--confirm",
        )
      ).library.defaults.en.version,
    ).toBe(1);
    const edit = { version: 1, language: "en", voice: "Use concise examples." };
    await templates(
      "edit",
      "Investigations",
      "--json",
      JSON.stringify(edit),
      "--confirm",
    );
    expect(
      (await templates("diff", "Investigations", "--language", "en")).patch,
    ).toContain("Use concise examples.");
    await templates(
      "restore",
      "Investigations",
      "--version",
      "1",
      "--language",
      "en",
      "--confirm",
    );
    const restored = (
      await templates("show", "Investigations", "--language", "en")
    ).template;
    expect(restored).toMatchObject({
      ...approved,
      version: 3,
      approvedAt: null,
    });
    const snapshot = await app.request(rest + "/agent/get_templates", {
      headers: bearer(reviewer),
    });
    expect(await snapshot.json()).toMatchObject({
      library: { defaults: { en: { version: 1 } } },
    });
    const denied = await app.request(rest + "/agent/get_templates", {
      headers: bearer(writer),
    });
    expect(denied.status).toBe(403);
    expect(
      (await templates("default", "auto", "--language", "en", "--confirm"))
        .library.defaults,
    ).toEqual({});
    const selected = await cli(server.url, writer, "articles", [
      "show",
      article.id,
    ]);
    expect(selected.id).toBe(article.id);
    expect(
      (
        await cli(server.url, reviewer, "articles", [
          "reject",
          article.id,
          "--feedback",
          "Revise the introduction",
        ])
      ).dryRun,
    ).toBe(true);
    const rejected = await cli(server.url, reviewer, "articles", [
      "reject",
      article.id,
      "--feedback",
      "Revise the introduction",
      "--updated-at",
      selected.updatedAt,
      "--confirm",
    ]);
    expect(rejected.editorial.state).toBe("blocked");
    expect(rejected.editorial.decisions.at(-1)).toMatchObject({
      action: "reject",
      feedback: "Revise the introduction",
    });
    expect(rejected.draft.markdown).toEqual(selected.draft.markdown);
    expect(
      (await cli(server.url, reviewer, "articles", ["issues", article.id]))
        .state,
    ).toBe("blocked");
    expect(
      (await cli(server.url, publisher, "publish", ["status", article.id]))
        .publication,
    ).toBeNull();
  } finally {
    await client.close();
    server.stop(true);
  }
}, 30000);

test("60D · CLI scan cancellation, retry and business profile receipts survive client restarts", async () => {
  const stop = await withAgentWorkflows();
  const workspaces = workspaceService(database, owner);
  const { id: workspaceId } = await workspaces.createWorkspace("Site scan");
  const { id: projectId } = await workspaces.createProject(
    workspaceId,
    "Studio",
  );
  const site = siteService(database, owner, workspaceId, projectId);
  await site.add({ url: studio });
  const session = await agentSession(app, workspaceId, projectId);
  const { sql } = localDatabase();
  try {
    const token = await session.connect(
      rest,
      "setup research automation credentials",
    );
    const run = (name: string, ...args: string[]) =>
      session.run(token, name, [...args, "--format", "json"]);
    const change = (...args: string[]) => run("site", ...args, "--confirm");
    expect(await change("add", studio)).toMatchObject({
      resumed: true,
      site: { url: studio },
    });
    const challenge = await change("verify", "--method", "dns");
    expect(challenge.status).toBe("pending");
    expect((await change("verify", "--check")).checking).toBe(true);
    await sql`update verification_challenges set checked_at=now(),verified_at=now() where id=${challenge.challenge.id}`;
    expect((await run("site", "verify")).status).toBe("verified");
    const data = JSON.stringify({ profile });
    expect((await run("site", "profile")).id).toBeNull();
    await session.run(
      token,
      "site",
      ["profile", "edit", "--confirm"],
      "Supply a complete profile",
    );
    const initial = await change("profile", "edit", "--json", data);
    await session.run(
      token,
      "site",
      ["profile", "edit", "--json", data, "--confirm"],
      "Supply --id",
    );
    expect(await run("site", "profile")).toMatchObject({
      id: initial.id,
      profileLocked: true,
      profile,
    });
    const scan = await change("scan");
    expect((await run("site", "audit")).status).toBe("running");
    await change("scan", "cancel", "--id", scan.id);
    expect((await run("site", "audit")).status).toBe("cancelled");
    const retry = await change("scan", "retry");
    expect(retry.id).not.toBe(scan.id);
    expect(await run("site", "audit")).toMatchObject({
      id: retry.id,
      status: "running",
    });
    await session.run(
      token,
      "site",
      ["scan", "cancel", "--id", scan.id, "--confirm"],
      "saved version has changed",
    );
    const snapshot = inventory();
    await sql`update site_inventories set snapshot=${JSON.stringify(snapshot)}::jsonb, status='completed',profile_locked=false,profile_status='idle' where project_id=${projectId}`;
    const { defaultAutomationModel } = await import("@repo/contracts");
    const credential = await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      "openai",
      vault,
    );
    const primary = {
      connectionId: credential.id,
      model: defaultAutomationModel.model,
    };
    const roles = { onboarding: { primary } };
    const configured = await run(
      "models",
      "configure",
      "--json",
      JSON.stringify({ roles }),
      "--expected",
      "0",
      "--confirm",
    );
    expect(configured.version).toBe(1);
    expect(await run("models", "roles")).toMatchObject({ version: 1, roles });
    await change("profile", "generate", "--id", retry.id);
    expect((await run("site", "profile")).profileStatus).toBe("queued");
    const job = {
      id: randomUUID(),
      pin: { ...primary, supplier: "openai", version: credential.version },
      priceId: randomUUID(),
      snapshotId: snapshot.id,
      submittedAt: new Date().toISOString(),
      responseId: null,
    };
    await sql`update site_inventories set profile_status='uncertain',profile_job=${JSON.stringify(job)}::jsonb where project_id=${projectId}`;
    expect((await run("site", "profile")).canReconcile).toBe(true);
    await session.run(
      token,
      "site",
      ["profile", "reconcile", "--id", retry.id, "--confirm"],
      "Supply --response-id",
    );
    const responseId = "resp_" + randomUUID();
    await change(
      "profile",
      "reconcile",
      "--id",
      retry.id,
      "--response-id",
      responseId,
    );
    expect((await run("site", "profile")).profileStatus).toBe("running");
    const [saved] =
      await sql`select profile_job from site_inventories where project_id=${projectId}`;
    expect(saved.profile_job).toEqual({ ...job, responseId });
    await change("profile", "edit", "--id", retry.id, "--json", data);
    expect(await run("site", "profile")).toMatchObject({
      id: retry.id,
      profileLocked: true,
      profile,
    });
  } finally {
    await session.close();
    await sql.close();
    await stop();
  }
}, 60000);

async function googleSession() {
  const work = workspaceService(database, owner);
  const { id: workspaceId } = await work.createWorkspace("Google reporting");
  const { id: projectId } = await work.createProject(workspaceId, "Studio");
  await siteService(database, owner, workspaceId, projectId).add({
    url: studio,
  });
  const session = await agentSession(app, workspaceId, projectId);
  const google = googleService(database, owner, workspaceId, projectId, vault);
  const secret = randomUUID();
  const grantId = await google.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: secret,
      expiresAt: new Date(Date.now() + 60_000),
      services: ["search", "analytics"],
      scopes: ["webmasters.readonly", "analytics.readonly"],
    },
    ["search", "analytics"],
  );
  const property = {
    id: studio,
    name: "Studio",
    siteUrl: studio,
    timeZone: "America/Los_Angeles",
    streamId: null,
    service: "search" as const,
  };
  const linkId = await google.link(grantId, property);
  return { ...session, work, google, grantId, secret, property, linkId };
}

test("60R · live Search Console reads share dashboard validation, access and private receipts", async () => {
  const s = await googleSession();
  try {
    const read = await s.connect(rest, "prompts");
    const { call, client } = await s.tools("prompts");
    const name = "get_live_search_performance";
    const tools = (await client.listTools()).tools;
    expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject(
      {
        readOnlyHint: true,
      },
    );
    const base =
      rest + "/workspaces/" + s.workspaceId + "/projects/" + s.projectId;
    for (const page of [
      undefined,
      studio + "guide",
      "https://other.invalid/guide",
    ]) {
      const filters = {
        country: "usa",
        device: "MOBILE",
        ...(page && { page, from: "2026-01-01" }),
      };
      const query = "?" + new URLSearchParams(filters);
      const dashboard = await app.request(
        base + "/google/search/live" + query,
        { headers: s.headers },
      );
      const response = await app.request(rest + "/agent/" + name + query, {
        headers: bearer(read),
      });
      const status = page && !page.startsWith(studio) ? 400 : 409;
      expect(response.status).toBe(status);
      expect(dashboard.status).toBe(status);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("X-Neatseo-Receipt")).toBeString();
      const result = await dashboard.json();
      expect(await response.json()).toEqual(result);
      expect((await call(name, filters, status)).result).toEqual(result);
    }
    await s.post(read, name, { from: "2026-01-01" }, 400);
    await s.post(read, name, { country: "US" }, 400);
    await s.post(read, name, { range: "30" }, 400);
    await s.run(
      read,
      "analytics",
      ["live", "--device", "MOBILE"],
      "GOOGLE_RECONNECT",
    );
    await s.run(
      read,
      "analytics",
      ["search", "--live", "--page", "https://other.invalid/guide"],
      "INVALID_INPUT",
    );
  } finally {
    await s.close();
  }
}, 30000);

test("60E · Google consent pins replacements and revocation to reviewed project links", async () => {
  const s = await googleSession();
  try {
    const { google, grantId, linkId } = s;
    const setup = await s.connect(rest, "setup");
    const reader = await s.connect(rest, "search");
    const { call, client } = await s.tools("setup");
    const tools = (await client.listTools()).tools;
    for (const name of [
      "select_google_property",
      "unlink_google_property",
      "revoke_google_grant",
    ]) {
      expect(
        tools.find((tool) => tool.name === name)?.annotations,
      ).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      });
      await s.post(reader, name, {}, 403);
      await call(name, {}, 400);
    }
    const analytics = {
      ...s.property,
      service: "analytics" as const,
      id: "42",
      streamId: "54",
    };
    const stream = await google.link(grantId, analytics);
    const select = [
      "analytics",
      "select",
      "--grant-id",
      grantId,
      "--id",
      analytics.id,
      "--stream-id",
      "98",
    ];
    const preview = await s.run(setup, "google", select);
    expect(preview).toMatchObject({
      dryRun: true,
      current: { id: stream },
      input: { confirmedLinkId: stream, grantId, service: "analytics" },
    });
    await s.run(
      setup,
      "google",
      [...select, "--confirm"],
      "--confirmed-link-id",
    );
    const changed = await call(
      "select_google_property",
      { ...preview.input, confirmedLinkId: linkId },
      409,
    );
    expect(changed.result.code).toBe("GOOGLE_LINKS_CHANGED");
    expect(
      (await s.post(setup, "select_google_property", preview.input, 409)).code,
    ).toBe("GOOGLE_RECONNECT");

    const revoke = ["revoke", "--grant-id", grantId];
    const review = await s.run(setup, "google", revoke);
    expect(review.dryRun).toBeTrue();
    expect(review.input.confirmedLinkIds.sort()).toEqual(
      [linkId, stream].sort(),
    );
    expect(JSON.stringify(review)).not.toContain(s.secret);
    await s.run(
      setup,
      "google",
      [...revoke, "--confirm"],
      "--confirmed-link-ids",
    );
    await s.run(
      setup,
      "google",
      [...revoke, "--confirmed-link-ids", linkId, "--confirm"],
      "links have changed",
    );
    await s.post(
      setup,
      "revoke_google_grant",
      { grantId, confirmedLinkIds: [stream], confirm: true },
      409,
    );
    await call(
      "revoke_google_grant",
      { grantId, confirmedLinkIds: [stream, stream], confirm: true },
      400,
    );

    const other = await s.work.createProject(s.workspaceId, "Private project");
    const outside = googleService(
      database,
      owner,
      s.workspaceId,
      other.id,
      vault,
    );
    const hidden = await outside.link(grantId, s.property);
    const status = await s.run(setup, "google", ["status"]);
    expect(status.grants).toMatchObject([{ id: grantId, canRevoke: false }]);
    for (const value of [s.secret, hidden, other.name])
      expect(JSON.stringify(status)).not.toContain(value);
    await s.run(setup, "google", revoke, "exclusively by this project");
    const shared = await call(
      "revoke_google_grant",
      {
        ...review.input,
        confirmedLinkIds: [linkId, stream, hidden],
      },
      409,
    );
    expect(shared.result.code).toBe("GOOGLE_GRANT_SHARED");
    await s.post(
      setup,
      "unlink_google_property",
      { linkId: hidden, confirm: true },
      404,
    );
    const unlink = ["unlink", "--link-id", stream];
    expect(await s.run(setup, "google", unlink)).toMatchObject({
      dryRun: true,
      current: { id: stream },
    });
    expect((await google.status()).links).toHaveLength(2);
    expect(await s.run(setup, "google", [...unlink, "--confirm"])).toEqual({
      unlinked: true,
      linkId: stream,
    });
    const replacement = await google.link(grantId, analytics);
    const replay = await call(
      "unlink_google_property",
      { linkId: stream, confirm: true },
      200,
    );
    expect(replay.result).toEqual({ unlinked: true, linkId: stream });
    expect((await google.status()).links).toMatchObject([
      { id: replacement },
      { id: linkId },
    ]);
    expect((await outside.status()).links).toMatchObject([{ id: hidden }]);
    const history = await s.post(
      setup,
      "get_operation_history",
      { id: shared.id },
      200,
    );
    expect(history.activity).toMatchObject([
      { operation: "revoke_google_grant", status: 409, transport: "MCP" },
    ]);
    expect(JSON.stringify(history)).not.toContain(hidden);
  } finally {
    await s.close();
  }
}, 30000);

test("60E · CLI checks missing installations, Google access and duplicate reporting requests", async () => {
  const stop = await withAgentWorkflows();
  const s = await agentProject("live");
  const { workspaceId, projectId } = s;
  const { sql } = localDatabase();
  try {
    const token = await s.connect(rest, "setup publication automation");
    const run = (command: string, ...args: string[]) =>
      s.run(token, command, [...args, "--format", "json"]);
    const google = googleService(
      database,
      owner,
      workspaceId,
      projectId,
      vault,
    );
    const grantId = await google.connect(
      {
        subject: randomUUID(),
        email: owner.email,
        accessToken: randomUUID(),
        refreshToken: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        services: ["search", "analytics"],
        scopes: ["webmasters.readonly", "analytics.readonly"],
      },
      ["search", "analytics"],
    );
    const search = {
      id: studio,
      name: "Studio",
      siteUrl: studio,
      timeZone: "America/Los_Angeles",
      streamId: null,
      service: "search" as const,
    };
    const id = await google.link(grantId, search);
    const linkArgs = ["--grant-id", grantId, "--confirm"];
    await s.run(
      token,
      "google",
      ["analytics", "select", "--id", "123", ...linkArgs],
      "--stream-id",
    );
    await s.run(
      token,
      "google",
      [
        "search-console",
        "select",
        "--id",
        search.id,
        "--stream-id",
        "456",
        ...linkArgs,
      ],
      "only to Google Analytics",
    );
    await s.run(
      token,
      "google",
      ["search-console", "select", "--id", search.id, ...linkArgs],
      "GOOGLE_RECONNECT",
    );
    await s.run(
      token,
      "google",
      ["analytics", "select", "--id", "123", "--stream-id", "456", ...linkArgs],
      "GOOGLE_RECONNECT",
    );
    await s.run(
      token,
      "google",
      ["search-console", "setup", "--site-url", studio, ...linkArgs],
      "GOOGLE_RECONNECT",
    );
    expect((await run("google", "status")).links).toHaveLength(1);
    await sql`update sync_cursors set status='ready' where link_id=${id}`;
    const sync = () => run("google", "sync", "--link-id", id, "--confirm");
    expect(await sync()).toMatchObject({ requested: true, linkId: id });
    expect(await sync()).toMatchObject({
      existing: true,
      requested: false,
      linkId: id,
      current: { status: "queued" },
    });
    await google.unlink(id);
    await s.run(
      token,
      "sitemap",
      [
        "submit",
        "--link-id",
        id,
        "--sitemap",
        studio + "sitemap.xml",
        "--confirm",
      ],
      "GOOGLE_LINKS_CHANGED",
    );
    const repo = (await run("github", "inspect")).repository;
    const selection = [
      "select",
      "--installation-id",
      String(repo.installationId),
      "--repository-id",
      String(repo.repositoryId),
      "--full-name",
      repo.fullName,
      "--confirm",
    ];
    await s.run(
      token,
      "github",
      [...selection, "--expected-sha", randomBytes(20).toString("hex")],
      "saved version has changed",
    );
    await s.run(
      token,
      "github",
      [...selection, "--expected-sha", repo.sha],
      "GITHUB_UNAVAILABLE",
    );
    await s.run(token, "sandbox", ["build", "--confirm"], "GITHUB_UNAVAILABLE");
    const current = await run("setup", "status");
    expect(current.canActivate).toBe(false);
    await s.run(
      token,
      "setup",
      ["activate", "--revision", current.revision, "--confirm"],
      "Finish setup first",
    );
    await run("github", "rescan", "--confirm");
    expect((await run("github", "inspect")).status).toBe("checking");
  } finally {
    await s.close();
    await sql.close();
    await stop();
  }
}, 60000);

test("60U · threshold changes round-trip across CLI, REST and MCP without losing delivery preferences", async () => {
  const workspace = workspaceService(database, owner);
  const { id: workspaceId } = await workspace.createWorkspace("Alert settings");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Website",
  );
  const session = await agentSession(app, workspaceId, projectId);
  try {
    const { connect, run, post, tools } = session;
    const grant = await connect(rest, "notifications");
    const { call } = await tools("notifications");
    const settings = (...args: string[]) =>
      run(grant, "notifications", ["settings", ...args]);
    const original = await settings();
    const disabled = [
      "--threshold",
      "37",
      "--frequency",
      "off",
      "--email",
      "false",
      "--slack",
      "false",
      "--alerts",
      "false",
    ];
    const preview = await settings(...disabled);
    expect(preview).toMatchObject({
      dryRun: true,
      input: { settings: { threshold: 37 }, expected: { inherited: true } },
    });
    expect(await settings()).toEqual(original);
    await settings(...disabled, "--confirm");
    const expected = { ...defaultNotifications, threshold: 37 };
    expect((await settings()).settings).toEqual(expected);
    expect(
      (await call("get_notification_settings", {}, 200)).result.settings,
    ).toEqual(expected);
    await settings("--inherit", "--confirm");
    const quiet = { ...expected, quietStart: "21:15", quietEnd: "06:45" };
    expect(
      await settings(
        "--threshold",
        "37",
        "--quiet-start",
        quiet.quietStart,
        "--quiet-end",
        quiet.quietEnd,
        "--confirm",
      ),
    ).toMatchObject({ inherited: false, settings: quiet });
    expect((await settings()).settings).toEqual(quiet);
    expect(
      (await post(grant, "get_notification_settings", {}, 200)).settings,
    ).toEqual(quiet);
    for (const threshold of [14, 101, 30.5]) {
      await run(
        grant,
        "notifications",
        ["settings", "--threshold", String(threshold), "--confirm"],
        "--threshold",
      );
      await post(
        grant,
        "set_notification_settings",
        { settings: { ...quiet, threshold }, confirm: true },
        400,
      );
    }
    expect((await settings()).settings).toEqual(quiet);
    const changed = await settings(
      "--json",
      JSON.stringify({ settings: { threshold: 15 } }),
      "--confirm",
    );
    expect(changed.settings).toEqual({ ...quiet, threshold: 15 });
    await post(
      grant,
      "set_notification_settings",
      {
        settings: null,
        expected: { inherited: false, settings: quiet },
        confirm: true,
      },
      409,
    );
    await call(
      "set_notification_settings",
      {
        settings: { ...quiet, threshold: 100 },
        expected: { inherited: false, settings: changed.settings },
        confirm: true,
      },
      200,
    );
    await settings("--frequency", "weekly", "--confirm");
    expect((await settings()).settings).toEqual({
      ...quiet,
      threshold: 100,
      frequency: "weekly",
    });
    await settings("--threshold", "off", "--confirm");
    const cleared = (await settings()).settings;
    expect(cleared).not.toHaveProperty("threshold");
    expect(cleared).toMatchObject({
      frequency: "weekly",
      quietStart: quiet.quietStart,
      quietEnd: quiet.quietEnd,
    });
    await settings("--inherit", "--confirm");
    expect(await settings()).toEqual(original);
  } finally {
    await session.close();
  }
}, 30_000);

test("60 setup CLI verifies scopes, versioned preferences and provider secrecy", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } =
    await service.createWorkspace("Setup diagnostics");
  const { id: projectId } = await service.createProject(
    workspaceId,
    "Untitled",
  );
  const { connect } = await authorize(workspaceId, projectId);
  const read = await connect(rest, "prompts");
  const setup = await connect(rest, "setup");
  const keyManager = await connect(rest, "credentials");
  const editor = await connect(rest, "editorial");
  const manager = await connect(rest, "automation keywords checks");
  const host = "www.study-" + projectId + ".example.org";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const secret = randomBytes(32).toString("hex");
  async function run(token: Token, args: string[], expectError?: string) {
    const proc = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        import.meta.dir + "/../../cli/src/index.ts",
        ...args,
        ...(args.includes("--format") ? [] : ["--format", "json"]),
      ],
      {
        env: {
          NEATSEO_URL: server.url.origin,
          NEATSEO_TOKEN: token.access_token,
        },
        stdin: args.includes("--key-stdin")
          ? new Blob([secret + "\n"])
          : "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [status, out, err] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    expect(out + err).not.toContain(secret);
    if (expectError) {
      expect(status).not.toBe(0);
      expect(out + err).toContain(expectError);
      return;
    }
    if (status !== 0) throw new Error(args.join(" ") + " " + out + err);
    return args.includes("--format") ? out : JSON.parse(out);
  }
  try {
    expect(await run(read, ["setup", "status"])).toMatchObject({
      projectId,
      url: null,
      step: "website",
    });
    expect(await run(setup, ["team", "list"])).toContainEqual({
      role: "owner",
      name: owner.name,
    });
    await run(
      read,
      ["project", "rename", "No", "--confirm"],
      "INSUFFICIENT_SCOPE",
    );
    expect(
      await run(setup, ["project", "rename", "Published", "--confirm"]),
    ).toMatchObject({ id: projectId, name: "Published" });
    const site = siteService(database, owner, workspaceId, projectId);
    await site.add({ url: "https://" + host + "/" });
    expect(await run(setup, ["setup", "resume"])).toMatchObject({
      step: "website",
      verified: false,
    });
    const dns = await run(setup, ["site", "verify", "--method", "dns"]);
    expect(dns).toMatchObject({
      hostname: host,
      status: "pending",
      instructions: {
        recordName: "_neatseo." + host,
        relativeName: "_neatseo.www.study-" + projectId,
      },
    });
    expect(
      await run(setup, ["site", "verify", "--method", "dns"]),
    ).toMatchObject({ challenge: { id: dns.challenge.id } });
    await run(setup, ["site", "verify", "--method", "file"], "--replace");
    const file = await run(setup, [
      "site",
      "verify",
      "--method",
      "file",
      "--replace",
    ]);
    expect(file.challenge.id).not.toBe(dns.challenge.id);
    expect(file.instructions.url).toBe(
      "https://" + host + "/.well-known/neatseo-verification.txt",
    );
    expect(await run(setup, ["site", "verify", "--check"])).toMatchObject({
      checking: true,
    });
    expect(await run(read, ["site", "pages"])).toMatchObject({ total: 0 });
    for (const action of ["overview", "search", "queries", "pages"]) {
      const result = await run(read, ["analytics", action, "--explain"]);
      expect(result).toMatchObject({
        report: { reportedDays: 0 },
        section: action === "pages" || action === "queries" ? action : "daily",
      });
      expect(result.explanation).toContain("CTR");
    }
    expect(await run(read, ["analytics", "traffic"])).toMatchObject({
      data: null,
    });
    expect(await run(read, ["rankings"])).toMatchObject({ rows: [] });
    expect(
      await run(read, ["rankings", "history", "term", "--days", "7"]),
    ).toMatchObject({ days: 7 });
    expect(await run(read, ["performance", "compare"])).toMatchObject({
      section: "releases",
    });
    expect(await run(read, ["indexing", "status"])).toMatchObject({ rows: [] });
    expect(
      await run(read, [
        "indexing",
        "inspect",
        "https://" + host + "/",
        "--saved-only",
      ]),
    ).toMatchObject({ rows: [] });
    await run(
      read,
      ["indexing", "inspect", "https://" + host + "/"],
      "INSUFFICIENT_SCOPE",
    );
    const weekly = await run(read, ["reports", "weekly"]);
    expect(Date.parse(weekly.to) - Date.parse(weekly.from)).toBe(6 * 86400000);
    const monthly = await run(read, ["reports", "monthly"]);
    expect(Date.parse(monthly.to) - Date.parse(monthly.from)).toBe(
      29 * 86400000,
    );
    const custom = await run(read, [
      "reports",
      "overview",
      "--from",
      weekly.from,
      "--to",
      weekly.to,
    ]);
    expect(custom.rows).toContainEqual(
      expect.objectContaining({
        section: "Search Console",
        item: "clicks",
        value: null,
      }),
    );
    expect(
      await run(read, ["reports", "generate", "--format", "markdown"]),
    ).toContain("| section | item | value | note | source |");
    expect(await run(read, ["reports", "export", "--format", "csv"])).toContain(
      '"section","item","value","note","source"',
    );
    expect(await run(read, ["costs", "--period", "month"])).toMatchObject({
      timeZone: "UTC",
    });
    const breakdown = await run(read, ["costs", "breakdown"]);
    expect(breakdown).toMatchObject({
      currency: "USD",
      rows: [],
      outstanding: { activeHolds: 0, reservedMicros: 0 },
      providerBalance: null,
    });
    await run(read, ["costs", "breakdown", "--live"], "INSUFFICIENT_SCOPE");
    for (const cmd of ["list", "history"])
      expect(await run(read, ["notifications", cmd])).toMatchObject({
        reports: [],
        deliveries: [],
      });
    const notify = await connect(rest, "notifications");
    await run(read, ["notifications", "settings"], "INSUFFICIENT_SCOPE");
    const original = await run(notify, ["notifications", "settings"]);
    expect(original).toMatchObject({
      inherited: true,
      recipients: { email: owner.email },
    });
    expect(
      await run(notify, ["notifications", "settings", "--frequency", "weekly"]),
    ).toMatchObject({ dryRun: true, input: { expected: { inherited: true } } });
    expect(
      await run(notify, [
        "notifications",
        "settings",
        "--frequency",
        "weekly",
        "--confirm",
      ]),
    ).toMatchObject({ inherited: false, settings: { frequency: "weekly" } });
    expect(
      await run(notify, [
        "notifications",
        "settings",
        "--inherit",
        "--confirm",
      ]),
    ).toMatchObject({ inherited: true, settings: original.settings });
    expect(await run(notify, ["notifications", "refresh"])).toMatchObject({
      dryRun: true,
    });
    expect(await run(read, ["models", "roles"])).toMatchObject({
      roles: {},
      version: 0,
    });
    expect(await run(read, ["providers", "list"])).toEqual([]);
    await run(
      read,
      ["providers", "connect", "openai", "--key-stdin", "--confirm"],
      "INSUFFICIENT_SCOPE",
    );
    const created = await run(keyManager, [
      "providers",
      "connect",
      "openai",
      "--key-stdin",
      "--confirm",
    ]);
    expect(created).toMatchObject({
      supplier: "openai",
      version: 1,
      status: "unverified",
    });
    expect(await run(keyManager, ["get_provider_health"])).toMatchObject([
      { status: "skipped" },
    ]);
    await run(
      keyManager,
      [
        "providers",
        "verify",
        created.id,
        "--expected",
        "1",
        "--target-id",
        randomUUID(),
        "--confirm",
      ],
      "INVALID_INPUT",
    );
    expect((await run(read, ["providers", "list"]))[0].status).toBe(
      "unverified",
    );
    expect(
      await run(keyManager, [
        "providers",
        "remove",
        created.id,
        "--expected",
        "1",
        "--confirm",
      ]),
    ).toMatchObject({ status: "revoked" });
    expect(
      (await run(setup, ["access", "list"])).grants.length,
    ).toBeGreaterThan(0);
    const change = [
      "settings",
      "editorial",
      "--house-rules",
      "Explain unusual terms.",
    ];
    const preview = await run(editor, change);
    expect(preview.dryRun).toBe(true);
    expect(
      await run(editor, [
        ...change,
        "--expected",
        preview.expected,
        "--confirm",
      ]),
    ).toMatchObject({ editorial: { houseRules: "Explain unusual terms." } });
    await run(
      editor,
      [
        "settings",
        "editorial",
        "--house-rules",
        "Another style",
        "--expected",
        preview.expected,
        "--confirm",
      ],
      "changed",
    );
    expect(await run(setup, ["google", "status"])).toMatchObject({
      grants: [],
      links: [],
    });
    const property = ["google", "search-console", "setup"];
    await run(setup, property, "--grant-id");
    await run(
      setup,
      [
        ...property,
        "--grant-id",
        randomUUID(),
        "--site-url",
        "https://other.example.org/",
      ],
      "exact current website",
    );
    await run(
      setup,
      [
        ...property,
        "--grant-id",
        randomUUID(),
        "--site-url",
        (await run(read, ["setup", "status"])).url,
      ],
      "active Search Console grant",
    );
    await run(setup, ["sitemap", "submit"], "--link-id");
    expect((await run(setup, ["google", "connect"])).continueAt).toContain(
      "step=google",
    );
    expect((await run(setup, ["github", "connect"])).continueAt).toContain(
      "step=github",
    );
    const grants = await run(setup, ["access", "list"]);
    const granted = grants.grants[0].id;
    expect((await run(setup, ["access", "revoke", granted])).url).toContain(
      "/settings/agents?workspace=" +
        workspaceId +
        "&project=" +
        projectId +
        "#grant-" +
        granted,
    );
    const { sql } = localDatabase();
    try {
      await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where id=${file.challenge.id}`;
    } finally {
      await sql.close();
    }
    await site.save({
      company: "Studio",
      market: "India",
      language: "en",
      timeZone: "UTC",
      products: ["Photography"],
      exclusions: [],
      subdomains: [],
      description: "",
      reviewed: true,
    });
    for (const args of [
      ["writing", "--mode", "batch"],
      ["design", "--cover-brief", "Use warm colors."],
    ]) {
      const command = ["settings", ...args];
      const prev = await run(manager, command);
      expect(prev.dryRun).toBe(true);
      expect(
        (
          await run(manager, [
            ...command,
            "--expected",
            prev.expected,
            "--confirm",
          ])
        ).writer.mode,
      ).toBe("batch");
    }
    expect((await run(read, ["settings", "show"])).writer.coverBrief).toBe(
      "Use warm colors.",
    );
    const status = await run(read, ["automation", "status"]);
    expect(status.project).toMatchObject({ projectId, workspaceId });
    expect((await run(read, ["automation", "explain"])).permissions).toContain(
      "approval",
    );
    expect((await run(read, ["calendar"])).timeZone).toBe("UTC");
    const changePlan = [
      "automation",
      "setup",
      "--workflow",
      "writing",
      "--time-zone",
      "America/New_York",
      "--quiet-days",
      "0,6",
    ];
    const policy = await run(manager, changePlan);
    expect(policy.dryRun).toBe(true);
    await run(
      read,
      [...changePlan, "--expected", policy.expected, "--confirm"],
      "INSUFFICIENT_SCOPE",
    );
    expect(
      (
        await run(manager, [
          ...changePlan,
          "--expected",
          policy.expected,
          "--confirm",
        ])
      ).schedule.quietDays,
    ).toEqual([0, 6]);
    expect((await run(read, ["calendar"])).timeZone).toBe("America/New_York");
    await run(
      manager,
      ["automation", "pause", "--expected", policy.expected, "--confirm"],
      "changed",
    );
    expect(
      (await run(read, ["schedules", "list"])).settings.scheduleBlocked,
    ).toBe("MONITORING_REQUIRED");
    expect(
      await run(manager, [
        "automation",
        "enable",
        "--workflow",
        "access",
        "--confirm",
      ]),
    ).toMatchObject({ scheduled: true });
    const library = libraryService(database, owner, workspaceId, projectId);
    const buyer = await library.saveLabel("buyers", null, {
      name: "Creators",
      evidence: "",
    });
    const topic = await library.saveLabel("topics", null, {
      name: "Lighting",
      evidence: "",
    });
    const item = await library.create({
      text: "How should I light portraits?",
      productId: (await library.products())[0]!.id,
      buyerId: buyer.id,
      topicId: topic.id,
      market: "India",
      language: "en",
      journey: "decision",
      intent: "Purchase",
      constraints: "",
      targetUrl: "https://" + host + "/",
      source: "manual",
      track: "monitoring",
      evidence: "",
    });
    await library.review({
      items: [{ id: item.id, revision: item.revision }],
      status: "approved",
    });
    const set = await library.freeze();
    const linked = await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      "openai",
      vault,
    );
    async function scheduleInputs() {
      const quote = await linked.service.preview({
        connectionId: linked.id,
        setId: set.id,
        targetIds: ["nano"],
        markets: ["India"],
        language: "en",
        repeats: 1,
        inputTokens: 4096,
        outputTokens: 512,
        retries: 0,
        judgment: false,
        rendering: false,
        funding: "customer",
      });
      return {
        quoteId: quote.id,
        requestKey: randomUUID(),
        setVersion: quote.setVersion,
        timing: {
          time: "09:00",
          timeZone: "America/New_York",
          cadence: "weekly",
          weekday: 1,
        },
        monthlyLimitMicros: quote.cost.total,
        missed: "skip",
      };
    }
    const initial = await scheduleInputs();
    const create = ["schedules", "create", "--json", JSON.stringify(initial)];
    expect((await run(manager, create)).scheduledDates).toHaveLength(4);
    const visibilityCreate = ["visibility", "schedule", ...create.slice(2)];
    expect((await run(manager, visibilityCreate)).scheduledDates).toHaveLength(
      4,
    );
    const approved = await run(manager, [...create, "--confirm"]);
    expect(approved.status).toBe("active");
    expect((await run(manager, [...visibilityCreate, "--confirm"])).id).toBe(
      approved.id,
    );
    expect(
      (await run(manager, ["visibility", "pause", approved.id, "--confirm"]))
        .status,
    ).toBe("paused");
    expect(
      (
        await run(manager, [
          "visibility",
          "resume",
          approved.id,
          "--monthly-limit-micros",
          String(approved.monthlyLimitMicros),
          "--confirm",
        ])
      ).status,
    ).toBe("active");
    expect(
      (await run(manager, ["schedules", "pause", approved.id, "--confirm"]))
        .status,
    ).toBe("paused");
    await run(
      manager,
      ["schedules", "resume", approved.id, "--confirm"],
      "--monthly-limit-micros",
    );
    expect(
      (
        await run(manager, [
          "schedules",
          "resume",
          approved.id,
          "--monthly-limit-micros",
          String(approved.monthlyLimitMicros),
          "--confirm",
        ])
      ).status,
    ).toBe("active");
    const replacement = await scheduleInputs();
    const changed = await run(manager, [
      "schedules",
      "edit",
      approved.id,
      "--json",
      JSON.stringify(replacement),
      "--confirm",
    ]);
    expect(changed.previous.status).toBe("canceled");
    expect(changed.replacement.status).toBe("active");
    expect(
      (await run(read, ["schedules", "list"])).schedules.filter(
        (row: { canRun: boolean }) => row.canRun,
      ),
    ).toHaveLength(1);
    const pause = await run(manager, ["automation", "pause"]);
    expect(
      (
        await run(manager, [
          "automation",
          "pause",
          "--expected",
          pause.expected,
          "--confirm",
        ])
      ).schedule.paused,
    ).toBe(true);
    expect(
      (await run(read, ["schedules", "list"])).settings.scheduleBlocked,
    ).toBe("GLOBAL_PAUSE");
    expect(
      (
        await run(manager, [
          "schedules",
          "cancel",
          changed.replacement.id,
          "--confirm",
        ])
      ).status,
    ).toBe("canceled");
  } finally {
    await server.stop(true);
  }
}, 60000);

test("60R · tracking waits for verification across REST, CLI and MCP", async () => {
  const session = await agentProject("editorial");
  try {
    const { run, connect, fixtures, post, tools } = session;
    const read = await connect(rest, "prompts");
    const { call } = await tools("prompts");
    const id = fixtures[0].id;
    const name = "get_article_performance";
    const expected = { id, available: false, verifiedAt: null };
    expect(await post(read, name, { id }, 200)).toMatchObject(expected);
    expect((await call(name, { id }, 200)).result).toMatchObject(expected);
    expect(await run(read, "performance", ["article", id])).toMatchObject(
      expected,
    );
    await post(read, name, { id: crypto.randomUUID() }, 404);
  } finally {
    await session.close();
  }
});

test("60M-Q · release history and verification use the saved live article", async () => {
  const session = await agentProject("live");
  try {
    const { run, connect, fixtures } = session;
    const publication = await connect(rest, "publication");
    const [article] = fixtures;
    const detail = await run(publication, "publish", ["status", article.id]);
    expect(detail.live.status).toBe("live");
    expect(detail.live.verifiedAt).toBeTruthy();
    const checks = await run(publication, "publish", ["checks", article.id]);
    expect(checks.live.url).toBe(detail.live.url);
    const preview = await run(publication, "publish", ["preview", article.id]);
    expect(preview).toMatchObject({ existing: true, live: detail.live });
    expect(preview).not.toHaveProperty("operation");
    await run(
      publication,
      "publish",
      ["capture", article.id, "--index", "0"],
      "The preview has expired.",
    );
    const history = await run(publication, "pages", [
      "history",
      detail.live.url,
    ]);
    expect(history.rows).toContainEqual(
      expect.objectContaining({
        id: article.id,
        verifiedAt: detail.live.verifiedAt,
      }),
    );
    expect(history.rows[0]).not.toHaveProperty("body");
    const source = await run(publication, "get_page_history", {
      url: detail.live.url,
      id: article.id,
    });
    expect(source.rows[0].body).toBeTruthy();
    const result = await run(publication, "publish", [
      "request",
      article.id,
      "--dry-run",
    ]);
    expect(result.existing).toBe(true);
  } finally {
    await session.close();
  }
}, 30000);

test("60G · grouped source controls, consent, evidence, exact approvals and sync replay", async () => {
  const s = await agentProject("editorial");
  const { workspaceId, projectId, post } = s;
  const service = businessContext(
    database,
    owner,
    { workspaceId, projectId },
    vault,
  );
  try {
    const reader = await s.connect(rest, "context");
    const limited = await s.connect(rest, "context sources");
    const all = await s.connect(rest, "context sources setup proposals");
    const mcpContext = await s.tools("context");
    const invoke = async (...args: string[]) => {
      const result = await s.run(all, "context", [...args, "--format", "json"]);
      return result.data ?? result;
    };
    const reason = "The product team confirmed the plan.";
    const text = "Annual training includes thirty lessons.";
    expect((await invoke("connect", "notion")).continueAt).toContain(
      "#connect-notion",
    );
    const grant = {
      accountId: randomUUID(),
      userId: randomUUID(),
      drive: true,
      comments: true,
    };
    const makeDoc = (title: string) => {
      const externalId = randomUUID();
      return {
        status: "ok" as const,
        account: owner.email,
        accountId: grant.accountId,
        externalId,
        url: "https://docs.google.com/document/d/" + externalId + "/edit",
        title,
        author: owner.name,
        modifiedAt: new Date().toISOString(),
        cursor: null,
        passages: [
          { location: title, text: "A refundable deposit covers materials." },
        ],
      };
    };
    const first = makeDoc("Course terms");
    await service.connect("google-docs", grant, [first]);
    const { connections: initial, configured } = await invoke(
      "connect",
      "google-docs",
    );
    expect(initial).toHaveLength(1);
    const sourceId = initial[0].sourceId;
    const second = makeDoc("Coaching policy");
    const link = { sourceId, url: second.url };
    await post(reader, "preview_context_source", link, 403);
    await post(limited, "preview_context_source", link, 403);
    await post(
      all,
      "preview_context_source",
      { ...link, url: "https://example.org/" },
      400,
    );
    await post(
      all,
      "preview_context_source",
      { ...link, sourceId: randomUUID() },
      409,
    );
    await post(all, "add_context_source", { ...link, confirm: true }, 400);
    await post(
      all,
      "add_context_source",
      { ...link, confirm: true, proof: "1." + "x".repeat(43) },
      409,
    );
    await s.run(
      all,
      "context",
      [
        "add",
        second.url,
        "--source",
        sourceId,
        "--proof",
        "1." + "x".repeat(43),
        "--confirm",
      ],
      "CONTEXT_PREVIEW_EXPIRED",
    );
    expect(
      (await invoke("sources")).rows.filter(
        (s: { connectionId?: string }) => s.connectionId,
      ),
    ).toHaveLength(1);
    if (!configured) {
      const checked = await invoke("add", second.url, "--source", sourceId);
      expect(checked).toMatchObject({
        sourceId,
        dryRun: true,
        provider: "google-docs",
      });
      expect(checked.status).not.toBe("ok");
    }
    await service.connect("google-docs", grant, [second], sourceId);
    const list = (await invoke("sources")).rows;
    expect(
      list.filter((r: { connectionId?: string }) => r.connectionId),
    ).toHaveLength(2);
    expect((await invoke("connect", "google-docs")).connections).toHaveLength(
      1,
    );
    const source = list.find((r: { id: string }) => r.id === sourceId);
    expect(source).toMatchObject({ comments: true, ai: null });
    expect((await invoke("status", sourceId)).source.id).toBe(sourceId);
    const preview = await invoke("sync", sourceId);
    const operation = preview.input.operationId;
    expect(preview.dryRun).toBe(true);
    const sync = () =>
      invoke("sync", sourceId, "--operation-id", operation, "--confirm");
    expect(await sync()).toMatchObject({
      id: sourceId,
      status: "syncing",
      operationId: operation,
    });
    const [job] = await dueContext(database, sourceId);
    const lease = job && (await claimContext(database, job, vault));
    if (!lease) throw new Error("Expected a sync lease");
    const revised = {
      ...first,
      modifiedAt: new Date().toISOString(),
      passages: [
        ...first.passages,
        {
          kind: "feedback" as const,
          location: "discussion",
          text: "Can we borrow the textbooks?",
          discussionId: randomUUID(),
          messageId: randomUUID(),
        },
      ],
    };
    await finishContext(database, lease, revised);
    expect((await sync()).status).toBe("current");
    expect(await dueContext(database, sourceId)).toEqual([]);
    expect((await invoke("pause", sourceId, "--confirm")).status).toBe(
      "paused",
    );
    expect((await invoke("resume", sourceId, "--confirm")).status).toBe(
      "syncing",
    );
    expect((await invoke("disconnect", sourceId)).dryRun).toBe(true);
    expect(
      (await invoke("disconnect", sourceId, "--confirm")).disconnected,
    ).toBe(true);
    await post(reader, "get_context_source", { id: sourceId }, 404);
    expect((await invoke("connect", "google-docs")).connections).toHaveLength(
      1,
    );
    expect(
      (await invoke("propose", "--text", text, "--reason", reason)).dryRun,
    ).toBe(true);
    const proposal = await invoke(
      "propose",
      "--text",
      text,
      "--reason",
      reason,
      "--confirm",
    );
    const id = proposal.id;
    expect(proposal.continueAt).toContain("compare=" + id);
    expect((await invoke("search", "thirty lessons")).rows[0].id).toBe(id);
    expect((await invoke("facts", id)).text).toBe(text);
    expect((await invoke("disputes")).rows).toBeArray();
    expect((await invoke("affected-pages", id)).articles).toBeArray();
    const evidence = await invoke("evidence", "--topic", "annual training");
    expect(evidence.excluded.rows).toContainEqual({ id, reason: "suggested" });
    expect(JSON.stringify(evidence)).not.toContain(text);
    expect(
      (
        await mcpContext.call(
          "preview_context_evidence",
          { topic: "annual training" },
          200,
        )
      ).result.selected,
    ).toEqual(evidence.selected);
    const requested = await invoke(
      "review",
      id,
      "--reason",
      reason,
      "--confirm",
    );
    expect(requested.requested).toBe(id);
    expect((await invoke("review", id)).status).toBe("requested");
    const version = (await invoke("evidence", id)).id;
    const events = (await invoke("history", version)).rows;
    expect((await invoke("trace", events[0].id)).version.id).toBe(version);
    await post(
      all,
      "request_context_review",
      { id: version, reason, decision: "approve" },
      400,
    );
    await post(
      all,
      "change_context_source",
      { id: sourceId, action: "processing" },
      400,
    );
  } finally {
    await s.close();
  }
}, 60000);

test("60H · follow saved article and provider jobs, review scoped traces, cancel before dispatch and retain unresolved work", async () => {
  const session = await agentProject("interrupted");
  const { sql } = localDatabase();
  try {
    const { workspaceId, projectId, post, connect } = session;
    const { projectCredential } = await import("./byok-fixture");
    const { workflowService } = await import("@repo/db");
    const { defaultUtilityModel } = await import("@repo/contracts");
    const connectionId = await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      vault,
      undefined,
      defaultUtilityModel.supplier,
    );
    const workflow = workflowService(database, owner, {
      workspaceId,
      projectId,
    });
    const start = () =>
      workflow.start({
        connectionId,
        requestKey: randomUUID(),
        mode: "test",
        role: "assessment",
        version: 1,
        model: defaultUtilityModel.model,
      });
    const full = await connect(rest, "automation writer research");
    const limited = await connect(rest, "context");
    const invoke = (name: string, ...args: string[]) =>
      session.run(full, name, [...args, "--format", "json"]);
    const id = session.fixtures[0].id;
    const job = await invoke("jobs", "show", id);
    expect(job).toMatchObject({
      id,
      kind: "article",
      status: "uncertain",
      actorId: owner.id,
    });
    expect((await invoke("jobs", "watch", id, "--timeout", "0")).id).toBe(id);
    expect(
      (await invoke("jobs", "list", "--kind", "article")).rows,
    ).toContainEqual(expect.objectContaining({ id }));
    expect((await invoke("recovery", "list")).rows).toContainEqual(
      expect.objectContaining({ id }),
    );
    expect((await post(limited, "get_job_timeline", { id }, 200)).total).toBe(
      0,
    );
    const events = (await invoke("activity", "--article", id)).rows;
    expect(events.length).toBeGreaterThan(0);
    const event = events[0];
    const day = event.at.slice(0, 10);
    expect(
      (
        await invoke(
          "activity",
          "--event",
          event.id,
          "--from",
          day,
          "--to",
          day,
        )
      ).rows,
    ).toEqual([event]);
    const listing = await invoke("traces", id);
    expect(listing.receipts).toHaveLength(1);
    const receipt = listing.receipts[0].id;
    const step = listing.receipts[0].step;
    const trace = await invoke("traces", receipt, "--article", id);
    expect(trace).toMatchObject({ receipt, step, status: "uncertain" });
    expect(await invoke("traces", id, "--receipt-id", receipt, "--step", step)).toEqual(trace);
    expect(
      await post(full, "get_article_trace", { id, receipt, step }, 200),
    ).toEqual(trace);
    await post(limited, "get_article_trace", { id, receipt, step }, 403);
    const mcpWriter = await session.tools("writer");
    expect(
      (await mcpWriter.call("get_article_trace", { id, receipt, step }, 200))
        .result,
    ).toEqual(trace);
    await post(
      full,
      "get_article_trace",
      { id, receipt: randomUUID(), step },
      404,
    );
    const first = await start();
    const inspect = (task: string) =>
      invoke("jobs", "show", task, "--kind", "provider");
    expect((await inspect(first.id)).details.canCancel).toBe(true);
    await post(
      limited,
      "control_job",
      { id: first.id, action: "cancel", confirm: true },
      403,
    );
    expect((await invoke("jobs", "cancel", first.id)).dryRun).toBe(true);
    expect((await invoke("jobs", "cancel", first.id, "--confirm")).id).toBe(
      first.id,
    );
    expect((await inspect(first.id)).status).toBe("cancelled");
    const retry = await start();
    await sql`update workflow_operations set status='failed', next_at=null where id=${retry.id}`;
    expect((await invoke("jobs", "retry", retry.id)).input.action).toBe(
      "retry",
    );
    await sql`update workflow_operations set status='uncertain', stage='submit',submitted_at=now() where id=${retry.id}`;
    expect((await inspect(retry.id)).details.canCancel).toBe(false);
    await post(
      full,
      "control_job",
      { id: retry.id, action: "cancel", confirm: true },
      409,
    );
    expect(
      (
        await invoke(
          "recovery",
          "resume",
          retry.id,
          "--response-id",
          "resp_" + randomUUID(),
        )
      ).operation,
    ).toBe("reconcile_provider_job");
    expect((await inspect(retry.id)).status).toBe("uncertain");
  } finally {
    await sql.close();
    await session.close();
  }
}, 60000);

test("60K · queue operations preserve original IDs, demand, holds and owner order across CLI, MCP and REST", async () => {
  const session = await agentProject("queue");
  try {
    const { connect, run, tools } = session;
    const read = await connect(rest, "prompts");
    const write = await connect(rest, "automation");
    const proposals = await connect(rest, "suggestions");
    const { call } = await tools("suggestions");
    const queue = (...args: string[]) => run(write, "queue", args);
    const initial = await run(read, "queue", ["list"]);
    expect(initial.byStatus.approved).toBeGreaterThan(0);
    expect(initial.schedule.spacingDays).toBeGreaterThan(0);
    const keyword = "supplier reconciliation report";
    const arg = ["add", keyword, "--volume", "1000", "--difficulty", "20"];
    expect(await run(proposals, "queue", arg)).toMatchObject({ dryRun: true });
    const added = await run(proposals, "queue", [...arg, "--confirm"]);
    expect(added.status).toBe("pending");
    const duplicate = await call(
      "propose_suggestion",
      { id: randomUUID(), title: keyword, primary_keyword: keyword },
      200,
    );
    expect(duplicate.result).toMatchObject({ id: added.id, duplicate: true });
    const data = await run(read, "queue", ["explain", added.id]);
    expect(data.priorityScore).toMatchObject({
      monthlySearches: 1000,
      difficulty: 20,
      score: 500,
    });
    expect(data.evidence.language).toBeTruthy();
    expect(await queue("approve", added.id)).toMatchObject({ dryRun: true });
    expect((await queue("approve", added.id, "--confirm")).item.status).toBe(
      "approved",
    );
    expect((await queue("prioritize", added.id, "--confirm")).order[0]).toBe(
      added.id,
    );
    const missing = await run(proposals, "queue", [
      "add",
      "bank statement exception handling",
      "--volume",
      "350",
      "--confirm",
    ]);
    expect((await queue("explain", missing.id)).priorityScore).toMatchObject({
      difficulty: null,
      usedDifficulty: 50,
      score: 100,
    });
    await queue("approve", missing.id, "--confirm");
    const order = await queue(
      "reorder",
      "--ids",
      [missing.id, added.id].join(","),
      "--confirm",
    );
    expect(order.order.slice(0, 2)).toEqual([missing.id, added.id]);
    const restPage = await run(read, "get_content", { status: "approved" });
    expect(restPage.rows.slice(0, 2).map((i: { id: string }) => i.id)).toEqual(
      order.order.slice(0, 2),
    );
    expect((await queue("park", missing.id, "--confirm")).item.status).toBe(
      "parked",
    );
    expect((await queue("restore", missing.id, "--confirm")).item.status).toBe(
      "approved",
    );
    expect((await queue("reject", missing.id, "--confirm")).item.status).toBe(
      "rejected",
    );
    expect((await queue("start", missing.id, "--confirm")).held).toBe(true);
    expect((await queue("next")).nextId).not.toBe(missing.id);
    expect((await queue("calendar")).schedule).toHaveProperty("timeZone");
    expect((await queue("check", keyword)).dryRun).toBe(true);
    expect((await queue("refill")).readiness).toHaveProperty("blockers");
    for (const cmd of ["opportunities", "internal-links", "improvements"]) {
      expect(await run(read, cmd, [])).toHaveProperty("rows");
    }
    expect(await run(read, "opportunities", ["gaps"])).toHaveProperty("rows");
  } finally {
    await session.close();
  }
}, 45000);

test("60K · release a reserved topic and preview retrying a failed owner check", async () => {
  const session = await agentProject("queue");
  const { sql } = localDatabase();
  try {
    const { projectId, connect, run } = session;
    const token = await connect(rest, "automation");
    const queue = (...args: string[]) => run(token, "queue", args);
    const [reserved] =
      await sql`update content_ideas set status='scheduled', started_at=now()
      where project_id=${projectId} and source='discovery' and status='approved' returning id`;
    const [failed] = await sql`update content_ideas set status='failed'
      where project_id=${projectId} and source='owner' and status='approved' returning id`;
    expect(await queue("release", reserved.id, "--dry-run")).toMatchObject({
      dryRun: true,
      item: { id: reserved.id, status: "scheduled" },
      input: { change: { action: "release", id: reserved.id } },
    });
    expect(await queue("release", reserved.id, "--confirm")).toMatchObject({
      item: { id: reserved.id, status: "approved" },
      schedule: { paused: true },
    });
    expect(await queue("retry", failed.id, "--dry-run")).toMatchObject({
      dryRun: true,
      item: { id: failed.id, source: "owner", status: "failed" },
      input: { change: { action: "retry", id: failed.id } },
    });
    await run(
      token,
      "queue",
      ["retry", failed.id, "--confirm"],
      "WORKFLOW_UNAVAILABLE",
    );
    expect((await queue("explain", failed.id)).item.status).toBe("failed");
  } finally {
    await sql.close();
    await session.close();
  }
}, 30000);

test("60R · CLI compares observed outcomes for the saved live release", async () => {
  const session = await agentProject("live");
  try {
    const token = await session.connect(rest, "prompts");
    const [article] = session.fixtures;
    for (const cmd of ["article", "compare"]) {
      const result = await session.run(token, "performance", [
        cmd,
        article.id,
        "--explain",
      ]);
      expect(result).toMatchObject({ release: { id: article.id } });
      expect(result.explanation).toContain("28");
    }
  } finally {
    await session.close();
  }
}, 30000);

test("60I and 60L · native history IDs load all pages for inspection, export and shortlist", async () => {
  const session = await agentProject("queue");
  const { sql } = localDatabase();
  try {
    const token = await session.connect(rest, "research");
    const runId = randomUUID();
    const request = {
      id: runId,
      scheduled: true,
      policy: "default",
      shadow: true,
    };
    const input = {
      profile: { url: studio },
      market: { country: "US", language: "en" },
      history: { search: [] },
    };
    const candidates = Array.from({ length: 109 }, (_, i) => ({
      keyword: "Reconciliation method " + i,
      source: "discovery",
      rank: i + 1,
      status: ["approved", "rejected", "deferred", "pending"][i % 4],
      reason: "Candidate " + i,
      volume: i,
      difficulty: null,
    }));
    const result = {
      passed: 1,
      measured: candidates.length,
      candidates,
      shortlist: [candidates.at(-1)!.keyword],
    };
    await sql`insert into research_runs (workspace_id,project_id,id,requester_id,request,input,status,result,finished_at)
      values (${session.workspaceId},${session.projectId},${runId},${owner.id},${JSON.stringify(request)}::text::jsonb,${JSON.stringify(input)}::text::jsonb,'completed',${JSON.stringify(result)}::text::jsonb,now())`;
    async function research(...args: string[]) {
      const response = await session.run(token, "research", [
        ...args,
        "--format",
        "json",
      ]);
      return response.data ?? response;
    }
    expect(await research("history")).toMatchObject({ rows: [{ id: runId }] });
    await sql`insert into research_runs (workspace_id,project_id,id,requester_id,request,input,status,result,created_at,finished_at)
      select workspace_id,project_id,gen_random_uuid(),requester_id,request,input,status,result,
        created_at - n * interval '1 day', finished_at - n * interval '1 day'
      from research_runs cross join generate_series(1, 11) n where id=${runId}`;
    const old = await research("history", "--offset", "10", "--limit", "2");
    expect(old).toMatchObject({ total: 12, offset: 10 });
    expect(old.rows).toHaveLength(2);
    expect(old.rows[0].id).not.toBe(old.rows[1].id);
    expect(old.rows[0].count).toEqual(candidates.length);
    for (const action of ["inspect", "evidence", "export"]) {
      const native = await research(action, runId);
      expect(native).toMatchObject({
        id: runId,
        kind: "native",
        total: candidates.length,
      });
      expect(native.rows).toEqual(candidates);
    }
    expect(
      await research("export", runId, "--view", "shortlist"),
    ).toMatchObject({ rows: candidates.slice(-1) });
    expect(await research("export", runId, "--view", "strategy")).toMatchObject(
      { strategy: { scheduled: false, actions: [] } },
    );
    const topic = candidates.at(-1)!.keyword;
    const plan = await research(
      "plan",
      "--topic",
      topic,
      "--market",
      input.market.country,
      "--language",
      input.market.language,
      "--saved-only",
    );
    const automatic = () => research("run", "--plan", plan.id, "--dry-run");
    expect((await automatic()).coverage.native).toMatchObject({ matching: 0 });
    await sql`update research_runs set request=jsonb_set(request,'{shadow}','false') where id=${runId}`;
    const saved = await automatic();
    expect(saved.coverage.native).toMatchObject({ id: runId });
    expect(saved.findings).toMatchObject([
      { query: topic, volume: candidates.at(-1)!.volume, reference: runId },
    ]);
    const observedAt = new Date().toISOString();
    const reportId = randomUUID();
    const report = await research(
      "import",
      "--json",
      JSON.stringify({
        kind: "neatseo.import.v1",
        projectId: session.projectId,
        site: studio,
        ...input.market,
        device: "all",
        source: "openseo",
        reportId,
        usage: "public",
        credits: 2,
        observedAt,
        requested: [topic],
        findings: [
          {
            query: topic,
            source: "openseo",
            reference: reportId,
            observedAt,
            status: "observed",
            url: "https://public.example.org/method",
            position: 1,
          },
        ],
      }),
      "--confirm",
    );
    const combined = await research("run", "--plan", plan.id, "--reports", report.id);
    expect(combined.coverage.native).toMatchObject({ id: runId });
    expect(combined.coverage.importedUsage).toMatchObject({
      recordedOpenSeoCredits: 2,
      unreportedCosts: 1,
    });
    expect(combined.candidates).toMatchObject([
      {
        query: topic,
        volume: candidates.at(-1)!.volume,
        external: ["https://public.example.org/method"],
        action: "create",
      },
    ]);
    expect(combined.findings).toHaveLength(2);
    expect(combined.receipts).toEqual([]);
  } finally {
    await session.close();
    await sql.close();
  }
}, 60000);
test("60J and 60S · visibility separates questions, quotes, single checks, comparisons and citation decisions", async () => {
  const work = workspaceService(database, owner);
  const { id: workspaceId } = await work.createWorkspace("Question research");
  const { id: projectId } = await work.createProject(workspaceId, "Filing");
  const url = "https://" + projectId + ".example.org/";
  const site = siteService(database, owner, workspaceId, projectId);
  await site.add({ url });
  await site.save({
    company: "Filing",
    market: "United States",
    language: "en",
    timeZone: "UTC",
    products: ["Accounting"],
    exclusions: [],
    subdomains: [],
    description: "",
    reviewed: true,
  });
  const session = await agentSession(app, workspaceId, projectId);
  try {
    const grant = await session.connect(rest, "checks prompts");
    const reader = await session.connect(rest, "prompts");
    const protocol = await session.tools("checks prompts");
    const visibility = (...args: string[]) =>
      session.run(grant, "visibility", args);
    const lib = libraryService(database, owner, workspaceId, projectId);
    const buyer = await lib.saveLabel("buyers", null, {
      name: "Founders",
      evidence: "",
    });
    const topic = await lib.saveLabel("topics", null, {
      name: "Expense reports",
      evidence: "",
    });
    const q = {
      text: "How do you track operating expenses?",
      buyerId: buyer.id,
      topicId: topic.id,
      productId: (await lib.products())[0]!.id,
      market: "United States",
      language: "en",
      journey: "decision",
      intent: "Purchase",
      constraints: "",
      targetUrl: url,
      source: "manual",
      track: "monitoring",
      evidence: "",
    };
    const file = JSON.stringify({ questions: [q] });
    expect((await visibility("questions", "generate")).dryRun).toBe(true);
    expect(
      (await visibility("questions", "import", "--json", file)).dryRun,
    ).toBe(true);
    expect(await lib.prompts()).toHaveLength(0);
    await visibility("questions", "import", "--json", file, "--confirm");
    const first = (await lib.prompts())[0]!;
    const edit = {
      ...q,
      text: "How do founders track receipts?",
      revision: first.revision,
    };
    await visibility(
      "questions",
      "edit",
      first.id,
      "--json",
      JSON.stringify(edit),
      "--confirm",
    );
    const item = (await lib.prompts())[0]!;
    expect(item.text).toBe(edit.text);
    await lib.review({
      items: [{ id: item.id, revision: item.revision }],
      status: "approved",
    });
    const set = await lib.freeze();
    const args = ["--set", set.id, "--channels", "all"];
    expect(
      (await visibility("questions", "show", set.id)).questions[0].text,
    ).toBe(edit.text);
    expect((await visibility("plan", ...args, "--dry-run")).planned).toEqual(0);
    await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      "dataforseo",
      vault,
    );
    const status = await visibility("channels", ...args);
    expect(status.planned).toBeGreaterThan(0);
    const plan = await visibility("plan", ...args);
    expect(plan.quote.eligible).toEqual(status.planned);
    expect((await visibility("status")).total).toEqual(0);
    const quoteId = plan.quote.id,
      requestKey = randomUUID();
    const check = [
      "run",
      "--quote",
      quoteId,
      "--request-key",
      requestKey,
      "--channels",
      "all",
    ];
    const preview = await visibility(...check, "--dry-run");
    expect(preview.dryRun).toBe(true);
    expect((await visibility("status")).total).toEqual(0);
    await session.post(reader, "run_visibility", preview.input, 403);
    await visibility(...check, "--confirm");
    await protocol.call("run_visibility", preview.input, 200);
    const runs = await visibility("status");
    expect(runs.total).toEqual(1);
    const run = runs.rows[0].run;
    const comparison = await visibility("results", "--run", run);
    expect(comparison.progress.planned).toBe(plan.quote.eligible);
    expect(comparison.matched).toBe(plan.quote.eligible);
    expect(comparison.rows[0]).not.toHaveProperty("instructions");
    expect(
      (await visibility("answers", "--run", run, "--question", item.id))
        .matched,
    ).toBe(plan.quote.eligible);
    expect(
      (await visibility("citations", "--run", run, "--market", "India"))
        .matched,
    ).toBe(0);
    expect((await visibility("competitors", "--run", run)).matched).toBe(
      plan.quote.eligible,
    );
    expect((await visibility("gaps")).total).toEqual(0);
    expect(
      (await visibility("outcomes", "--release", randomUUID())).rows,
    ).toEqual([]);
    const got = await protocol.call("get_visibility_run", { id: run }, 200);
    expect(got.result.progress.planned).toBe(status.planned);
    expect(await session.run(grant, "jobs", ["watch", run, "--timeout", "0"])).toMatchObject({
      timedOut: true,
      latest: { id: run, kind: "visibility", details: { progress: comparison.progress } },
    });
    await session.post(grant, "get_visibility_channels", { repeatCheckId: randomUUID() }, 409);
    await session.post(grant, "get_visibility_channels", { repeatCheckId: randomUUID(), setId: set.id }, 400);
  } finally {
    await session.close();
    await work.deleteProject(workspaceId, projectId, new URL(url).hostname);
  }
}, 60_000);

test("60O · CLI revisions require fresh checks, decisions bind to a version, and stale changes fail", async () => {
  const session = await agentProject("editorial");
  try {
    const { connect, run, fixtures, tools } = session;
    const editor = await connect(rest, "editorial");
    const { call } = await tools("editorial");
    const [ready, blocked] = fixtures;
    const invoke = (...args: string[]) => run(editor, "articles", args);
    const approve = await invoke("approve", ready.id);
    expect(approve.dryRun).toBe(true);
    const commit = (
      id: string,
      version: string,
      action: string,
      ...args: string[]
    ) => invoke(action, id, ...args, "--updated-at", version, "--confirm");
    const approved = await commit(
      ready.id,
      approve.input.change.updatedAt,
      "approve",
    );
    expect(approved.review).toBe("approved");
    expect(approved.publication).toBeNull();
    const { result: current } = await call("get_review", { id: ready.id }, 200);
    expect(current.updatedAt).toBe(approved.updatedAt);
    const issues = await invoke("issues", blocked.id);
    expect(issues.state).toBe("blocked");
    expect(
      issues.claims.some((c: { verdict: string }) => c.verdict === "unjudged"),
    ).toBeTrue();
    await run(
      editor,
      "articles",
      ["approve", blocked.id, "--updated-at", issues.updatedAt, "--confirm"],
      "CONTENT_CHANGED",
    );
    const initial = await invoke("review", blocked.id);
    const markdown =
      initial.draft.markdown + "\n\nKeep a record of each correction.";
    const edit = await invoke("edit", blocked.id, "--markdown", markdown);
    expect(edit.patch).toContain("+Keep a record of each correction.");
    const changed = await commit(
      blocked.id,
      initial.updatedAt,
      "edit",
      "--markdown",
      markdown,
    );
    expect(changed.revision).toBe(initial.revision + 1);
    expect(changed.review).toBe("blocked");
    expect(changed.editorial.revisions.at(-1).report).toBeNull();
    expect((await invoke("diff", blocked.id)).patch).toContain(
      "+Keep a record",
    );
    await run(
      editor,
      "articles",
      ["discard", blocked.id, "--updated-at", initial.updatedAt, "--confirm"],
      "saved version has changed",
    );
    const restored = await commit(
      blocked.id,
      changed.updatedAt,
      "restore",
      "--revision",
      String(initial.revision),
    );
    expect(restored.review).toBe("blocked");
    expect(restored.draft.markdown).toBe(initial.draft.markdown);
    expect(restored.revision).toBe(changed.revision + 1);
    const revise = await invoke(
      "revise",
      blocked.id,
      "--feedback",
      "Remove the unsupported claim.",
    );
    expect(revise.input.change).toMatchObject({
      action: "rewrite",
      feedback: "Remove the unsupported claim.",
      updatedAt: restored.updatedAt,
    });
    expect((await invoke("verify", blocked.id)).input.change.action).toBe(
      "verify",
    );
    await run(
      editor,
      "articles",
      [
        "revise",
        blocked.id,
        "--feedback",
        "Remove the unsupported claim.",
        "--updated-at",
        restored.updatedAt,
        "--confirm",
      ],
      "WORKFLOW_UNAVAILABLE",
    );
    await run(
      editor,
      "articles",
      ["verify", blocked.id, "--updated-at", restored.updatedAt, "--confirm"],
      "WORKFLOW_UNAVAILABLE",
    );
    const rejected = await commit(
      blocked.id,
      restored.updatedAt,
      "reject",
      "--feedback",
      "Fix this claim.",
    );
    expect(rejected.review).toBe("blocked");
    expect(rejected.draft.markdown).toBe(restored.draft.markdown);
    const discarded = await commit(blocked.id, rejected.updatedAt, "discard");
    expect(discarded.review).toBe("discarded");
  } finally {
    await session.close();
  }
}, 45000);

test("60N · directed outlines preserve references across terminal edits, approval and generation", async () => {
  const session = await agentProject("editorial");
  const { sql } = localDatabase();
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const directory = await mkdtemp(
    (await import("node:os")).tmpdir() + "/neatseo-outline-",
  );
  try {
    const { projectId, connect, run, fixtures, tools } = session;
    const [{ id }] = fixtures;
    const token = await connect(rest, "writer editorial");
    const { call } = await tools("editorial");
    const runArticle = (...args: string[]) => run(token, "articles", args);
    await sql`update content_ideas set status='scheduled',started_at=now() where project_id=${projectId} and id=(select idea_id from article_runs where id=${id})`;
    await sql`update article_runs set status='paused',stage='write',draft=null,editorial=null,next_at=null,
      context=context||'{"draftOnly":true,"outlineReview":{"history":[],"approvedAt":null}}'::jsonb,
      input=input||'{"prior":[],"crossSite":[]}'::jsonb,
      plan=jsonb_set(plan,'{sections}',jsonb_build_array(plan#>'{sections,0}',jsonb_set(plan#>'{sections,0}','{heading}','"Reconcile missing entries"'),jsonb_set(plan#>'{sections,0}','{heading}','"Confirm each correction"')))
      where project_id=${projectId} and id=${id}`;
    const before = await runArticle("outline", id);
    expect(before.review.approvedAt).toBeNull();
    await run(token, "articles", ["generate", id], "Approve this outline");
    const approve = (version: string) =>
      runArticle(
        "outline",
        "approve",
        id,
        "--updated-at",
        version,
        "--confirm",
      );
    const approved = await approve(before.updatedAt);
    expect(approved.outlineReview.approvedAt).toBeTruthy();
    const path = directory + "/outline.md";
    const text = await runArticle(
      "outline",
      id,
      "--outline-markdown",
      "--format",
      "json",
    );
    expect(text).toContain("## Confirm each correction");
    await writeFile(
      path,
      text.replace("Confirm each correction", "Save the corrected ledger"),
    );
    const preview = await runArticle("outline", "edit", id, "--file", path);
    expect(preview.patch).toContain("Save the corrected ledger");
    const edited = await runArticle(
      "outline",
      "edit",
      id,
      "--file",
      path,
      "--updated-at",
      approved.updatedAt,
      "--confirm",
    );
    expect(edited.outlineReview.approvedAt).toBeNull();
    expect(edited.plan.sections[2].factIds).toEqual(
      before.plan.sections[2].factIds,
    );
    expect((await runArticle("outline", "diff", id)).patch).toContain(
      "Save the corrected ledger",
    );
    await run(token, "articles", ["generate", id], "Approve this outline");
    await run(
      token,
      "articles",
      [
        "outline",
        "approve",
        id,
        "--updated-at",
        approved.updatedAt,
        "--confirm",
      ],
      "saved version has changed",
    );
    const reviewed = await approve(edited.updatedAt);
    const shared = await call("get_review", { id }, 200);
    expect(shared.result.outlineReview).toEqual(reviewed.outlineReview);
    await run(
      token,
      "articles",
      ["generate", id, "--mode", "unexpected"],
      "Choose --mode",
    );
    for (const mode of ["immediate", "batch", "agent"]) {
      const proposed = await runArticle("generate", id, "--mode", mode);
      expect(proposed.input).toMatchObject({
        id,
        updatedAt: reviewed.updatedAt,
        change: { action: "generate", mode },
      });
    }
    await run(
      token,
      "articles",
      [
        "generate",
        id,
        "--mode",
        "immediate",
        "--updated-at",
        reviewed.updatedAt,
        "--confirm",
      ],
      "WORKFLOW_UNAVAILABLE",
    );
    const unchanged = await runArticle("show", id);
    expect(unchanged.status).toBe("paused");
    expect(unchanged.draftOnly).toBeTrue();
    expect(unchanged.draft).toBeNull();
  } finally {
    await rm(directory, { recursive: true, force: true });
    await sql.close();
    await session.close();
  }
}, 45000);

test("60N · Markdown metadata, submission preflight and idempotent acceptance", async () => {
  const session = await agentProject("queue");
  const { sql } = localDatabase();
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const directory = await mkdtemp(
    (await import("node:os")).tmpdir() + "/neatseo-submit-",
  );
  try {
    const { projectId, workspaceId, fixtures, connect, run } = session;
    const scope = { projectId, workspaceId };
    const token = await connect(rest, "writer");
    await inventoryService(database, owner, scope).edit(null, profile);
    await sql`update site_inventories set snapshot=${JSON.stringify(inventory())}::jsonb where project_id=${projectId}`;
    const { defaultAutomationModel, defaultUtilityModel } =
      await import("@repo/contracts");
    for (const supplier of new Set([
      "dataforseo",
      defaultAutomationModel.supplier,
      defaultUtilityModel.supplier,
    ] as const))
      await projectCredential(
        database,
        owner,
        workspaceId,
        projectId,
        supplier,
        vault,
      );
    await articleService(database, owner, scope, vault).change({
      action: "settings",
      settings: {
        mode: "agent",
        delegate: ["writer"],
        latinSlugs: false,
        internalLinks: false,
        requireSources: true,
      },
    });
    const { articleRepository } =
      await import("../../../packages/db/tests/article-fixture");
    const setup = articleRepository(
      owner.id,
      studio,
      32,
      "/articles/{slug}",
      true,
    );
    setup.repositoryReview.inspection!.preview = {
      status: "complete",
      id: randomUUID(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      captures: [],
    };
    await sql`update site_profiles set setup=${JSON.stringify(setup)}::jsonb where project_id=${projectId}`;
    const issue = fixtures[0];
    const [idea] =
      await sql`select keyword from content_ideas where project_id=${projectId} and id=${issue.id}`;
    const title = "A guide to " + idea.keyword;
    const path = directory + "/draft.md";
    const args = [
      "submit",
      path,
      "--title",
      title,
      "--primary-keyword",
      idea.keyword,
      "--slug",
      "bank-reconciliation",
      "--suggestion-id",
      issue.id,
      "--meta-description",
      "Match payments with ledger entries.",
    ];
    await writeFile(path, "# " + title + "\n\nTBD");
    const rejected = await run(token, "articles", args);
    expect(rejected.status).toBe("rejected");
    expect(rejected.blocking).toContainEqual(
      expect.objectContaining({ id: "no-placeholder-text" }),
    );
    const body =
      "Evaluate the transaction amount and date before you compare the reference code. ";
    const headings = [
      "Check each transaction",
      "Match the references",
      "Confirm the closing balance",
    ];
    const markdown = [
      "# " + title,
      "Start by inspecting each entry for " + idea.keyword + ".",
      ...headings.map(
        (h, i) => "## " + h + "\n\n" + body.repeat(27) + "[" + (i + 1) + "]",
      ),
    ].join("\n\n");
    const sources = [
      {
        url: "https://www.accountingcoach.com/bank-reconciliation/explanation",
      },
      { url: "https://www.investopedia.com/terms/b/bankreconciliation.asp" },
      { url: "https://www.xero.com/us/guides/what-is-bank-reconciliation/" },
    ];
    await writeFile(path, markdown);
    args.push("--json", JSON.stringify({ sources }));
    await run(
      token,
      "articles",
      [
        ...args.slice(0, -1),
        JSON.stringify({ sources, primary_keyword: idea.keyword }),
      ],
      "Supply primary_keyword only once.",
    );
    const preview = await run(token, "articles", [
      "submit",
      "--file",
      ...args.slice(1),
    ]);
    expect(preview).toMatchObject({ status: "ready", suggestion_id: issue.id });
    const submit = () => run(token, "articles", [...args, "--confirm"]);
    const first = await submit();
    expect(first).toMatchObject({ status: "queued", duplicate: false });
    expect(await submit()).toMatchObject({
      id: first.id,
      status: "queued",
      duplicate: true,
    });
    const [count] =
      await sql`select count(*)::int as n from article_runs where project_id=${projectId}`;
    expect(count.n).toBe(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
    await sql.close();
    await session.close();
  }
}, 30000);

test("60O · parked recovery reuses the exact saved draft and checks for a worker", async () => {
  const session = await agentProject("editorial");
  const { sql } = localDatabase();
  try {
    const { projectId, fixtures, connect, run } = session;
    const token = await connect(rest, "editorial");
    const id = fixtures[1].id;
    await run(token, "articles", ["recover", id], "cannot be recovered");
    await sql`update content_ideas set status='parked' where project_id=${projectId} and id=(select idea_id from article_runs where id=${id})`;
    await sql`update article_runs set status='parked', context=context||'{"recovery":{"failure":"quality"}}'::jsonb where project_id=${projectId} and id=${id}`;
    const before = await run(token, "articles", ["review", id]);
    expect(before.canRecover).toBeTrue();
    const preview = await run(token, "articles", ["recover", id]);
    expect(preview).toMatchObject({
      dryRun: true,
      revision: before.revision,
      input: { change: { action: "verify", id, updatedAt: before.updatedAt } },
    });
    await run(
      token,
      "articles",
      ["recover", id, "--updated-at", before.updatedAt, "--confirm"],
      "WORKFLOW_UNAVAILABLE",
    );
    const after = await run(token, "articles", ["review", id]);
    expect(after.draft).toEqual(before.draft);
    expect(after.updatedAt).toBe(before.updatedAt);
  } finally {
    await sql.close();
    await session.close();
  }
}, 30000);

test("60M · lock an approved outline and keep the original article unchanged", async () => {
  const session = await agentProject("editorial");
  const { sql } = localDatabase();
  try {
    const { projectId, fixtures, connect, run } = session;
    const id = fixtures[0].id;
    const token = await connect(rest, "editorial");
    const templates = (...args: string[]) => run(token, "templates", args);
    const original = await run(token, "articles", ["review", id]);
    const markdown =
      original.draft.markdown +
      "\n\n## Match the ledger\n\nCompare the account totals.\n\n## Close the statement\n\nRecord each difference.";
    await sql`update article_runs set input=input||'{"format":"guide"}'::jsonb, draft=jsonb_set(draft,'{markdown}',to_jsonb(${markdown}::text)), editorial=jsonb_set(editorial,'{revisions,-1,markdown}',to_jsonb(${markdown}::text)) where id=${id} and project_id=${projectId}`;
    await run(token, "templates", ["lock", id], "Choose an approved");
    const saved = await run(token, "articles", ["review", id]);
    const approved = await run(token, "articles", [
      "approve",
      id,
      "--updated-at",
      saved.updatedAt,
      "--confirm",
    ]);
    const preview = await templates("lock", id);
    expect(preview.sections).toHaveLength(3);
    await run(
      token,
      "templates",
      ["lock", id, "--revision", String(approved.revision - 1), "--confirm"],
      "saved version has changed",
    );
    await templates(
      "lock",
      id,
      "--revision",
      String(approved.revision),
      "--confirm",
    );
    const pinned = await templates("show", "guide", "--language", "en");
    expect(pinned.template).toMatchObject({
      locked: true,
      sections: preview.sections,
    });
    expect((await run(token, "articles", ["review", id])).draft.markdown).toBe(
      markdown,
    );
  } finally {
    await sql.close();
    await session.close();
  }
}, 30000);

test("60Q · affected pages join saved references to verified releases without exposing private evidence", async () => {
  const session = await agentProject("live");
  const { sql } = localDatabase();
  try {
    const { projectId, fixtures, connect, post, run } = session;
    const token = await connect(rest, "context proposals publication");
    const text = "Bank transfers can require two approvals.";
    const { id } = await post(
      token,
      "propose_context_statement",
      { text, reason: "The finance team confirmed this rule." },
      200,
    );
    const args = ["affected", "--fact", id];
    const affected = (...extra: string[]) =>
      run(token, "pages", [...args, ...extra]);
    expect((await affected()).pages).toEqual([]);
    const [fact] =
      await sql`select id,key,proofs from context_facts where project_id=${projectId} and id=${id}`;
    const support = {
      rules: randomUUID(),
      routes: [],
      uses: ["Verification", "Approvals", "Approvals"].map((section) => ({
        section,
        quote: text,
        owner: false,
        fact,
      })),
    };
    await sql`update article_runs set editorial=jsonb_set(editorial,'{revisions,-1,support}',${JSON.stringify(support)}::text::jsonb) where project_id=${projectId}`;
    const [live, draft] = fixtures;
    const release = await post(token, "get_publication", { id: live.id }, 200);
    const url = release.live.url;
    const data = await affected();
    expect(data.pages).toEqual([
      expect.objectContaining({
        url,
        articleIds: [live.id],
        sections: ["Verification", "Approvals"],
      }),
    ]);
    expect(data.withheld).toEqual([
      expect.objectContaining({ articleId: draft.id }),
    ]);
    expect(JSON.stringify(data)).not.toContain(text);
    const limited = await run(await connect(rest, "context"), "pages", args);
    expect(limited.pages).toHaveLength(0);
    expect(limited.withheld).toHaveLength(2);
    const second = new URL("/articles/additional", url).href;
    await run(
      token,
      "pages",
      [...args, "--page", second],
      "Select an exact verified URL",
    );
    await sql`update article_runs set context=jsonb_set(context,'{publication}',(select jsonb_set(context->'publication','{live,url}',to_jsonb(${second}::text)) from article_runs where id=${live.id})) where project_id=${projectId} and id=${draft.id}`;
    const narrowed = await affected("--page", url);
    expect(narrowed.pages).toEqual(data.pages);
    expect(narrowed.unchanged).toEqual([
      expect.objectContaining({ url: second }),
    ]);
    expect(
      (await post(token, "get_publication", { id: live.id }, 200)).updatedAt,
    ).toBe(release.updatedAt);
  } finally {
    await sql.close();
    await session.close();
  }
}, 30000);

test("60 confirmed · template choice, article proposal and alert refresh survive CLI reconnect", async () => {
  const session = await agentProject("queue");
  const { sql } = localDatabase();
  try {
    const { connect, run, workspaceId, projectId } = session;
    const reviewer = await connect(rest, "editorial");
    const templates = (...args: string[]) => run(reviewer, "templates", args);
    const name = "Case research";
    const saved = await templates(
      "create",
      name,
      "--preset",
      "case-study",
      "--language",
      "en",
      "--confirm",
    );
    const v = saved.library.entries[0].versions[0];
    const approved = await templates(
      "approve",
      name,
      "--version",
      String(v.version),
      "--language",
      "en",
      "--confirm",
    );
    expect(approved.library.entries[0].versions[0].approvedAt).toBeTruthy();
    const other = await connect(rest, "editorial");
    const inspected = await run(other, "templates", [
      "show",
      name,
      "--language",
      "en",
    ]);
    expect(inspected.template).toEqual(approved.library.entries[0].versions[0]);
    const preview = await templates(
      "preview",
      "--preset",
      "case-study",
      "--confirm",
    );
    expect(preview.sections).toEqual(v.sections);
    await run(
      reviewer,
      "templates",
      [
        "preview",
        "--topic",
        "How to evaluate an invoice processor",
        "--confirm",
      ],
      "SITE_UNVERIFIED",
    );
    const grant = await connect(rest, "suggestions");
    const keyword = "reconcile invoice entries";
    const proposal = ["create", "--topic", keyword, "--confirm"];
    const submitted = await run(grant, "articles", proposal);
    expect(submitted).toMatchObject({ status: "pending" });
    expect((await run(grant, "articles", proposal)).id).toBe(submitted.id);
    const details = await run(grant, "queue", ["explain", submitted.id]);
    expect(details.item).toMatchObject({
      id: submitted.id,
      keyword,
      status: "pending",
    });
    const google = googleService(
      database,
      owner,
      workspaceId,
      projectId,
      vault,
    );
    const account = await google.connect(
      {
        subject: randomUUID(),
        email: owner.email,
        services: ["search"],
        scopes: ["webmasters.readonly"],
        accessToken: randomUUID(),
        refreshToken: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      },
      ["search"],
    );
    await google.link(account, {
      siteUrl: studio,
      name: "Search",
      timeZone: "UTC",
      service: "search",
      id: studio,
      streamId: null,
    });
    await sql`update google_grants set reconnect=true where workspace_id=${workspaceId} and id=${account}`;
    const alerts = await connect(rest, "notifications");
    const refresh = () =>
      run(alerts, "notifications", ["refresh", "--confirm"]);
    const first = await refresh();
    expect(first.alerts.length).toBeGreaterThan(0);
    const again = await refresh();
    expect(again.alerts).toEqual(first.alerts);
    const persisted = await run(alerts, "notifications", ["list"]);
    expect(persisted.alerts).toEqual(first.alerts);
  } finally {
    await sql.close();
    await session.close();
  }
}, 30000);

test("60 confirmed · closed GitHub access prevents all published page changes", async () => {
  const session = await agentProject("live");
  try {
    const {
      connect,
      run,
      fixtures: [article],
    } = session;
    const grant = await connect(rest, "publication");
    const read = () => run(grant, "publish", ["status", article.id]);
    const current = await read();
    const url = current.live.url;
    await run(
      grant,
      "pages",
      ["adopt", url, "--title", "Change"],
      "Unknown arguments",
    );
    for (const args of [
      ["adopt", url],
      ["edit", url, "--title", "Clarified title"],
      ["restore", url, "--article", article.id],
      ["revise", url, "--feedback", "Explain the opening with one example."],
    ]) {
      await run(grant, "pages", [...args, "--confirm"], "GITHUB_ACCESS");
    }
    expect((await read()).updatedAt).toEqual(current.updatedAt);
  } finally {
    await session.close();
  }
}, 30000);

test("60 confirmed · automation access, pause and resume persist independently through Inngest", async () => {
  const stop = await withAgentWorkflows();
  try {
    const session = await citationProject(true);
    try {
      const { connect, run } = session;
      const grant = await connect(rest, "automation checks");
      const automate = (...args: string[]) => run(grant, "automation", args);
      const state = () => run(grant, "get_automation_plan", {});
      if ((await state()).scheduledAccess)
        await automate("pause", "--workflow", "access", "--confirm");
      expect(
        (await automate("enable", "--workflow", "access", "--confirm"))
          .scheduled,
      ).toBe(true);
      const initial = await state();
      expect(initial.writing.enabled).toBe(false);
      await automate(
        "enable",
        "--workflow",
        "writing",
        "--expected",
        initial.version,
        "--confirm",
      );
      const before = await state();
      expect(before.writing.enabled).toBe(true);
      expect(before.research).toEqual(initial.research);
      expect(before.rankings).toEqual(initial.rankings);
      expect(before.scheduledAccess).toBe(true);
      expect(before.paused).toBe(false);
      await automate("pause", "--expected", before.version, "--confirm");
      const paused = await state();
      expect(paused.paused).toBe(true);
      expect(paused.scheduledAccess).toBe(true);
      await automate("resume", "--expected", paused.version, "--confirm");
      const resumed = await state();
      expect(resumed.paused).toBe(false);
      expect(resumed.scheduledAccess).toBe(true);
      expect(resumed.writing.enabled).toBe(true);
      await automate(
        "pause",
        "--workflow",
        "writing",
        "--expected",
        resumed.version,
        "--confirm",
      );
      expect((await state()).writing).toEqual(initial.writing);
      expect(
        (await automate("pause", "--workflow", "access", "--confirm"))
          .scheduled,
      ).toBe(false);
    } finally {
      await session.close();
    }
  } finally {
    await stop();
  }
}, 120000);

test("60 confirmed · publication request and rollback queue exactly once through Inngest", async () => {
  const stop = await withAgentWorkflows();
  try {
    for (const state of ["publication", "live"] as const) {
      const session = await agentProject(state);
      try {
        const {
          connect,
          run,
          fixtures: [article],
        } = session;
        const grant = await connect(rest, "publication");
        const publish = (action: string, ...args: string[]) =>
          run(grant, "publish", [action, article.id, ...args]);
        const before = await publish("status");
        const attestation = [
          "--updated-at",
          before.updatedAt,
          "--build",
          before.implementation.id,
          "--confirm",
        ];
        if (state === "publication") {
          const policy = await run(grant, "settings", ["publishing"]);
          expect((await publish("request")).held).toBe(true);
          await run(grant, "settings", [
            "publishing",
            "--mode",
            "request",
            "--expected",
            policy.expected,
            "--confirm",
          ]);
          const fresh = await publish("status");
          const args = [
            "--updated-at",
            fresh.updatedAt,
            "--build",
            fresh.implementation.id,
            "--policy",
            "request",
            "--confirm",
          ];
          const queued = await publish("request", ...args);
          expect(queued.publication.status).toBe("queued");
          expect(queued.publication.autoMerge).toBe(false);
          expect((await publish("request", ...args)).existing).toBe(true);
          expect((await publish("status")).publication.id).toBe(
            queued.publication.id,
          );
        } else {
          const queued = await publish(
            "rollback",
            "--head",
            before.publication.headSha,
            ...attestation,
          );
          expect(queued.publication.status).toBe("queued");
          expect(queued.publication.autoMerge).toBe(false);
          const { number, url, mergeSha } = before.publication;
          expect(queued.publication.rollbackOf).toEqual({
            number,
            url,
            mergeSha,
          });
          await run(
            grant,
            "publish",
            [
              "rollback",
              article.id,
              "--head",
              before.publication.headSha,
              ...attestation,
            ],
            "unavailable",
          );
          expect((await publish("status")).publication.id).toBe(
            queued.publication.id,
          );
        }
      } finally {
        await session.close();
      }
    }
  } finally {
    await stop();
  }
}, 120000);

test("60 confirmed · approved article creation pins the selected outline and stops before publication", async () => {
  const stop = await withAgentWorkflows();
  const { sql } = localDatabase();
  try {
    const session = await citationProject(true);
    try {
      const { connect, run, projectId } = session;
      const token = await connect(rest, "automation editorial suggestions");
      const directive = [
        "--template",
        "guide",
        "--language",
        "en",
        "--outline-only",
        "--confirm",
      ];
      const keyword = "bookkeeping approval policies";
      const idea = await run(token, "articles", [
        "create",
        "--topic",
        keyword,
        ...directive,
      ]);
      expect(idea.status).toBe("pending");
      await run(token, "queue", ["approve", idea.id, "--confirm"]);
      for (const [command, args] of [
        ["articles", ["create", "--idea", idea.id, "--write-now"]],
        ["queue", ["start", idea.id, "--write-now"]],
      ] as const) {
        expect(await run(token, command, [...args])).toMatchObject({
          dryRun: true,
          input: {
            change: {
              action: "write-now",
              ideaId: idea.id,
              direction: { draftOnly: true },
            },
          },
        });
      }
      const start = await run(token, "articles", [
        "create",
        "--idea",
        idea.id,
        ...directive,
      ]);
      expect(start.held).toBeUndefined();
      expect(start.schedule.nextCheck).toBeTruthy();
      const [site] =
        await sql`select content from site_profiles where project_id=${projectId}`;
      expect(site.content.check.page).toMatchObject({
        ideaId: idea.id,
        format: "guide",
        direction: { draftOnly: true, outlineOnly: true, language: "en" },
      });
    } finally {
      await session.close();
    }
  } finally {
    await sql.close();
    await stop();
  }
}, 120000);

test("60P · CLI release previews bind to the current build and pull request head", async () => {
  const session = await agentProject("live");
  const { sql } = localDatabase();
  try {
    const { connect, fixtures, projectId, run } = session;
    const token = await connect(rest, "publication");
    const [{ id }] = fixtures;
    const publish = (command: string) =>
      run(token, "publish", [command, id, "--dry-run"]);
    const release = await run(token, "publish", ["status", id]);
    const expected = {
      id,
      updatedAt: release.updatedAt,
      publication: release.publication.id,
      build: release.implementation.id,
      head: release.publication.headSha,
    };
    expect(await publish("rollback")).toMatchObject({
      dryRun: true,
      operation: "change_publication",
      input: { change: { ...expected, action: "rollback-pr" } },
    });
    await run(token, "publish", ["close", id, "--dry-run"], "unavailable");
    await sql`update article_runs set context=jsonb_set(
      context #- '{publication,live}', '{publication,view}',
      (context#>'{publication,view}') - 'mergedAt' ||
      '{"status":"failed","autoMerge":true,"mergeSha":null}'::jsonb
    ) where project_id=${projectId} and id=${id}`;
    const before = await run(token, "publish", ["checks", id]);
    for (const [command, action] of [
      ["close", "close-pr"],
      ["retry", "retry-pr"],
      ["stop-auto-merge", "stop-auto-merge"],
    ] as const) {
      expect(before.available).toContain(action);
      expect(await publish(command)).toMatchObject({
        dryRun: true,
        operation: "change_publication",
        input: { change: { ...expected, action } },
      });
      await run(
        token,
        "publish",
        [command, id, "--dry-run", "--head", randomBytes(20).toString("hex")],
        "saved version has changed",
      );
    }
    expect(await run(token, "publish", ["checks", id])).toEqual(before);
  } finally {
    await sql.close();
    await session.close();
  }
}, 30000);

async function citationProject(proposals: boolean) {
  const seed = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/../../../packages/db/tests/report-data.ts",
    owner.id,
    "citation-gaps",
    ...(proposals ? ["proposals"] : []),
  ]);
  expect(seed.exitCode).toBe(0);
  const { workspaceId, projectId } = JSON.parse(seed.stdout.toString());
  const { defaultAutomationModel, defaultUtilityModel } =
    await import("@repo/contracts");
  for (const supplier of new Set([
    "dataforseo",
    defaultAutomationModel.supplier,
    defaultUtilityModel.supplier,
  ] as const))
    await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      supplier,
      vault,
    );
  return agentSession(app, workspaceId, projectId);
}

test("60S · confirmed decisions bind to a gap revision and only approved changes reach the queue", async () => {
  for (const proposals of [false, true]) {
    const session = await citationProject(proposals);
    try {
      const token = await session.connect(rest, "automation");
      const visibility = (...args: string[]) =>
        session.run(token, "visibility", args);
      const { rows } = await visibility("gaps");
      expect(rows).toHaveLength(2);
      const select = (name: string, gap: { id: string; version: string }) =>
        visibility(name, gap.id, "--version", gap.version, "--confirm");
      const [left, right] = rows;

      if (!proposals) {
        expect(await select("analyze", left)).toMatchObject({
          status: "analyzing",
        });
        expect((await visibility("gap", left.id)).stage).toBe("analyzing");
        expect(await select("monitor", right)).toMatchObject({
          status: "monitoring",
        });
        expect((await visibility("gap", right.id)).stage).toBe("monitoring");
      } else {
        expect(await select("dismiss", left)).toMatchObject({
          status: "rejected",
        });
        expect((await visibility("gap", left.id)).stage).toBe("dismissed");
        const result = await select("improve", right);
        expect(result.status).toBe("approved");
        expect((await visibility("gap", right.id)).ideaId).toBe(result.id);
        expect(
          (await session.run(token, "queue", ["explain", result.id])).item
            .status,
        ).toBe("approved");
      }
    } finally {
      await session.close();
    }
  }
}, 40000);

test("60I and 60K · keyword tracking, discovery and queue changes survive separate CLI calls", async () => {
  const stop = await withAgentWorkflows();
  try {
    const session = await citationProject(true);
    try {
      const { run, connect } = session;
      const token = await connect(
        rest,
        "keywords discovery research automation",
      );
      const keywords = (...args: string[]) => run(token, "keywords", args);
      const term = "reconcile invoices";
      await keywords("track", term, "--confirm");
      expect((await keywords("inspect", term)).rows).toMatchObject([
        { keyword: term },
      ]);
      await keywords("untrack", term, "--confirm");
      expect((await keywords("inspect", term)).rows).toEqual([]);
      const scan = await run(token, "trends", ["discover", "--confirm"]);
      expect(scan.active.status).toBe("queued");
      expect((await run(token, "trends", ["discover"])).active.id).toBe(
        scan.active.id,
      );
      const check = [
        "check",
        "owner payment splits",
        "--request",
        randomUUID(),
        "--confirm",
      ];
      const checked = await run(token, "queue", check);
      expect(checked.item.status).toBe("checking");
      expect((await run(token, "queue", check)).item.id).toBe(checked.item.id);
      const { sql } = localDatabase();
      try {
        await sql`update content_ideas set status='failed' where project_id=${session.projectId} and id=${checked.item.id}`;
      } finally {
        await sql.close();
      }
      const retried = await run(token, "queue", [
        "retry",
        checked.item.id,
        "--confirm",
      ]);
      expect(retried.item).toMatchObject({
        id: checked.item.id,
        status: "checking",
      });
      expect(
        (await run(token, "queue", ["explain", checked.item.id])).item.status,
      ).toBe("checking");
      const id = randomUUID();
      const refill = await run(token, "queue", [
        "refill",
        "--request",
        id,
        "--confirm",
      ]);
      expect(refill).toEqual({ id });
      expect((await run(token, "research", ["status"])).current.id).toBe(id);
    } finally {
      await session.close();
    }
    const queued = await citationProject(true);
    try {
      const { run, connect } = queued;
      const token = await connect(rest, "automation suggestions");
      const item = await run(token, "queue", [
        "add",
        "bank balance transfers",
        "--volume",
        "210",
        "--confirm",
      ]);
      await run(token, "queue", ["approve", item.id, "--confirm"]);
      const started = await run(token, "queue", [
        "start",
        item.id,
        "--confirm",
      ]);
      expect(started.schedule.busy).toBe(true);
      expect(started.held).toBeUndefined();
      expect(
        (await run(token, "queue", ["next"])).schedule.nextCheck,
      ).toBeTruthy();
    } finally {
      await queued.close();
    }
  } finally {
    await stop();
  }
}, 90000);

test("60K · queue a specific page and preserve the reviewed improvement on readback", async () => {
  const prep = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/../../../packages/db/tests/report-data.ts",
    owner.id,
    "sources",
  ]);
  expect(prep.exitCode).toBe(0);
  const { workspaceId, projectId } = JSON.parse(prep.stdout.toString());
  const improve = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/../../../packages/db/tests/improvement-data.ts",
    workspaceId,
    projectId,
    owner.id,
  ]);
  expect(improve.exitCode).toBe(0);
  const session = await agentSession(app, workspaceId, projectId);
  try {
    const token = await session.connect(rest, "automation");
    const { rows } = await session.run(token, "improvements", []);
    const proposal = rows.find(
      (row: { blocked: string | null }) => !row.blocked,
    );
    expect(proposal).toBeDefined();
    const add = await session.run(token, "improvements", [
      "queue",
      proposal.id,
      "--fingerprint",
      proposal.fingerprint,
      "--confirm",
    ]);
    expect(add.item.improvement.id).toBe(proposal.id);
    const detail = await session.run(token, "queue", ["explain", add.item.id]);
    expect(detail.item.improvement.url).toBe(proposal.url);
  } finally {
    await session.close();
  }
}, 20000);
test("60J · a confirmed save survives missing credentials and recovery of a completed generation", async () => {
  const work = workspaceService(database, owner);
  const { id: workspaceId } = await work.createWorkspace("Question research");
  const { id: projectId } = await work.createProject(workspaceId, "Filing");
  const url = "https://" + projectId + ".example.org/";
  const site = siteService(database, owner, workspaceId, projectId);
  await site.add({ url });
  await site.save({
    company: "Filing",
    market: "United States",
    language: "en",
    timeZone: "UTC",
    products: ["Accounting"],
    exclusions: [],
    subdomains: [],
    description: "",
    reviewed: true,
  });
  const session = await agentSession(app, workspaceId, projectId);
  try {
    const token = await session.connect(rest, "checks prompts");
    const { revision, catalog, suggestions } = await session.run(
      token,
      "visibility",
      ["setup"],
    );
    const input = {
      revision,
      company: catalog.company,
      brandNames: catalog.brandNames ?? { aliases: [], exclusions: [] },
      competitors: catalog.competitors,
      track: "experiment",
      questions: [
        { ...suggestions[0], text: "How do I audit matching expenses?" },
      ],
    };
    const saved = await session.run(token, "visibility", [
      "questions",
      "save",
      "--json",
      JSON.stringify(input),
      "--confirm",
    ]);
    const selected = await session.run(token, "visibility", [
      "questions",
      "show",
      saved.id,
    ]);
    expect(selected.questions[0].text).toBe(input.questions[0]!.text);
    await session.run(
      token,
      "visibility",
      ["questions", "generate", "--request-key", randomUUID(), "--confirm"],
      "CONNECTION_UNAVAILABLE",
    );

    const { defaultAutomationModel } = await import("@repo/contracts");
    const { tenant, required } =
      await import("../../../packages/db/src/tenant");
    const { executionPlan } =
      await import("../../../packages/db/src/automation");
    const { modelExecutions } =
      await import("../../../packages/db/src/model-schema");
    const { prepareVisibilityDiscovery } =
      await import("../../../packages/db/src/visibility-discovery");
    await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      defaultAutomationModel.supplier,
      vault,
    );
    const requestKey = randomUUID();
    const generate = [
      "questions",
      "generate",
      "--request-key",
      requestKey,
      "--confirm",
    ];
    const question = "How can contractors track overdue bills?";
    const topic = {
      name: "Overdue bills",
      buyer: "Contractors",
      intent: "Review invoices",
      journey: "awareness",
      source: 0,
      prompts: [question, question.toUpperCase()],
    };
    const library = libraryService(database, owner, workspaceId, projectId);
    const scope = { workspaceId, projectId };
    await tenant(database, owner).scoped(
      workspaceId,
      projectId,
      "write",
      async (tx) => {
        const plan = required(await executionPlan(tx, scope, "extractor"));
        const { task } = await prepareVisibilityDiscovery(
          tx,
          scope,
          library,
          "initial",
        );
        await tx.insert(modelExecutions).values({
          ...scope,
          requesterId: owner.id,
          requestKey,
          role: "extractor",
          task,
          plan,
          status: "completed",
          attempts: [
            {
              route: plan.primary,
              actualModel: plan.primary.model,
              responseId: randomUUID(),
              usage: null,
              durationMs: 150,
              status: 200,
              failure: null,
              question: null,
              answers: null,
              text: JSON.stringify({ topics: [topic], competitors: [] }),
              sources: [],
            },
          ],
        });
      },
    );
    const recovered = await session.run(token, "visibility", generate);
    expect(recovered.suggestions.map((q: { text: string }) => q.text)).toEqual([
      question,
    ]);
    expect(await session.run(token, "visibility", generate)).toEqual(recovered);
    expect(
      (await session.run(token, "visibility", ["questions", "show", saved.id]))
        .questions,
    ).toEqual(selected.questions);
  } finally {
    await session.close();
  }
}, 20000);

test("60I · approved keyword and SERP requests use the matching signed receipts and reject substitution", async () => {
  const { keywordService } = await import("@repo/db");
  const provider = await import("worker/keywords");
  const { fingerprint } =
    await import("../../../packages/db/src/keyword-rules");
  const session = await citationProject(true);
  const { sql } = localDatabase();
  try {
    const { run, connect, workspaceId, projectId } = session;
    const token = await connect(rest, "research keywords");
    const term = "reconcile invoices";
    const { id, plan } = await run(token, "research", [
      "plan",
      "--topic",
      term,
      "--sources",
      "dataforseo",
      "--limit",
      "100",
    ]);
    const service = keywordService(
      database,
      owner,
      { workspaceId, projectId },
      vault,
      provider,
    );
    const domain = new URL(plan.site).hostname;
    const { country, language } = await service.projectMarket();
    const [connection] =
      await sql`select id,version from provider_connections where project_id=${projectId} and supplier='dataforseo'`;
    for (const [operation, group, action] of [
      ["suggestions", "keywords", "discover"],
      ["related", "keywords", "related"],
      ["live", "serp", null],
    ] as const) {
      const planId = operation === "related" ? undefined : id;
      const request = {
        country,
        language,
        keywords: [term],
        limit: 100,
        depth: 10 as const,
        operation,
      };
      const input = { ...request, domain, tag: randomUUID(), sweep: false };
      const result = {
        id: randomUUID(),
        code: 20000,
        status: "complete",
        costMicros: 1200,
        ...(action
          ? {
              metrics: [
                {
                  keyword: "reconcile bank transfers",
                  volume: 90,
                  difficulty: 33,
                  detectedLanguage: language,
                  otherLanguage: false,
                },
              ],
            }
          : {
              results: [
                { position: 1, title: "Invoices", url: plan.site, domain },
              ],
            }),
      };
      await sql`insert into keyword_tasks(workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
 values (${workspaceId},${projectId},${input.tag},${owner.id},${connection.id},${connection.version},${fingerprint(input)},${JSON.stringify(input)}::text::jsonb,'manual','complete',${JSON.stringify(result)}::text::jsonb,now())`;
      const quote = await service.quote(
        { ...request, fresh: operation === "live" },
        planId,
      );
      expect(quote).toMatchObject({
        cached: true,
        costMicros: 0,
        receiptIds: [input.tag],
      });
      const options = [
        ...(action ? [action] : []),
        term,
        ...(planId ? ["--plan", planId] : []),
      ];
      const approval = { quotes: [quote], costMicros: quote.costMicros };
      const submit = ["--json", JSON.stringify({ approval }), "--confirm"];
      const saved = await run(token, group, [...options, ...submit]);
      expect(saved).toMatchObject({
        status: "complete",
        costMicros: 0,
        receipts: [{ id: input.tag, operation, keyword: term }],
      });
      if (action) expect(saved.ideas[0].volume).toBe(90);
      else expect(saved.receipts[0].results[0].url).toBe(plan.site);
      const fetched = await run(token, "keywords", [
        "results",
        "--receipts",
        input.tag,
        "--country",
        saved.country,
        "--language",
        saved.language,
        "--limit",
        String(saved.limit),
        "--watch",
      ]);
      expect(fetched.receipts).toEqual(saved.receipts);
      expect(fetched.ideas).toEqual(saved.ideas);
      await run(
        token,
        group,
        [
          ...options.map((value) => (value === term ? "another topic" : value)),
          ...submit,
        ],
        "QUOTE_CHANGED",
      );
    }
    const [total] =
      await sql`select count(*)::int as n from keyword_tasks where project_id=${projectId}`;
    expect(total.n).toBe(3);
  } finally {
    await session.close();
    await sql.close();
  }
}, 30000);
