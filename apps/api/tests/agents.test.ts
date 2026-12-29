import { afterAll, expect, test } from "bun:test";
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
  businessContext,
  warmContextEncoder,
  claimContext,
  dueContext,
  finishContext,
  articleService,
  deliveryConfig,
  dispatchNotifications,
  inventoryService,
  contentService,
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
import { localDatabase } from "./workflow-recovery/local";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";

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
const app = createApp("agent-test", database).route(
  "/",
  authRoutes(auth, database, vault),
);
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
    expect(status).toBe(1);
    expect(result).toBe("");
    expect(receipt).toContain(expectedError);
    return;
  }
  expect(status).toBe(0);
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
    const accepted = [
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
    ].includes(requested)
      ? ["read", requested]
      : ["read"];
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
      scopes: ["read", requested],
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
    expect((await decide(["read", "checks"])).status).toBe(400);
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
    expect(await submission.exited).toBe(1);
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
  state: "live" | "editorial" | "queue",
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

async function agentProject(state: "live" | "queue" | "editorial") {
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
      "change_live_page",
      "change_publication",
      "rescan_blog_store",
      "set_content_path_hint",
    ]);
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
      "approve_trend",
      "change_content",
      "change_writing",
      "decide_citation_gap",
      "queue_improvement",
      "reconcile_site_profile",
      "schedule_research",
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
    expect(await run(reader, "get_context_facts", translated)).toEqual(semantic);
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
