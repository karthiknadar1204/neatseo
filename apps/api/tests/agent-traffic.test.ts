import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentStore,
  authSchema,
  openDatabase,
  siteEventService,
  workspaceService,
} from "@repo/db";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { siteIngest } from "../src/site-event-routes";
import { localDatabase } from "./workflow-recovery/local";

const { config, sql } = localDatabase();
const database = openDatabase(config);
const owner = {
  id: randomUUID(),
  name: "Traffic owner",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const origin = "https://app.example.org";
const hostname = "traffic.invalid";
const site = "https://" + hostname + "/";
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
  },
  database,
);
const app = createApp("traffic", database)
  .route("/api/ingest", siteIngest(database))
  .route("/", authRoutes(auth, database));
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
const directory = await mkdtemp(join(tmpdir(), "traffic-"));
const store = agentStore(database);
const redirectUri = "http://127.0.0.1:41685/callback";
const { id: clientId } = await store.register("Traffic test", [redirectUri]);
let workspaceId: string,
  projectId: string,
  read: string,
  admin: string,
  mcp: string;

async function grant(resource: string, scopes: string[]) {
  const request = await store.request({
    resource,
    clientId,
    redirectUri,
    challenge: randomBytes(32).toString("base64url"),
    state: "",
    scopes,
  });
  const { redirect } = await store.decide(owner, request, {
    workspaceId,
    projectId,
    scopes,
  });
  const code = new URL(redirect).searchParams.get("code")!;
  const row = await store.exchange("code", code, clientId, resource);
  const token = randomBytes(32).toString("base64url");
  await store.rotate(
    row!,
    "code",
    token,
    randomUUID(),
    scopes,
    new Date(Date.now() + 120000),
  );
  return token;
}

beforeAll(async () => {
  await database.db.insert(authSchema.user).values(owner);
  const agency = workspaceService(database, owner);
  workspaceId = (await agency.createWorkspace("Sites")).id;
  projectId = (await agency.createProject(workspaceId, "Traffic")).id;
  await sql`insert into site_profiles(workspace_id,project_id,hostname,url,reviewed,time_zone,exclusions)
    values (${workspaceId},${projectId},${hostname},${site},true,'UTC','["/private"]')`;
  await sql`insert into project_domains(workspace_id,project_id,hostname) values
    (${workspaceId},${projectId},${hostname}),(${workspaceId},${projectId},'unverified.invalid')`;
  await sql`insert into verification_challenges(workspace_id,project_id,hostname,value,method,verified_at)
    values (${workspaceId},${projectId},${hostname},${randomUUID()},'dns',now())`;
  read = await grant(origin + "/api/v1", ["read"]);
  admin = await grant(origin + "/api/v1", ["read", "setup", "credentials"]);
  mcp = await grant(origin + "/api/mcp", ["read", "setup"]);
});

afterAll(async () => {
  await server.stop(true);
  await rm(directory, { recursive: true, force: true });
  await sql`delete from agent_clients where id=${clientId}`;
  await sql`delete from "user" where id=${owner.id}`;
  await Promise.all([database.close(), sql.close()]);
});

const headers = (token: string) => ({
  Authorization: "Bearer " + token,
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
});
async function post(
  token: string,
  name: string,
  input: object,
  status: number,
) {
  const response = await app.request(origin + "/api/v1/agent/" + name, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  return response.json();
}
async function tool(name: string, args: object, status: number) {
  const response = await app.request(origin + "/api/mcp", {
    method: "POST",
    headers: headers(mcp),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const { result } = await response.json();
  expect(result._meta.status).toBe(status);
  return JSON.parse(result.content[0].text);
}
async function cli(token: string, args: string[], status: number) {
  const command = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/../../cli/src/index.ts",
      ...args,
      "--format",
      "json",
    ],
    {
      env: {
        NEATSEO_URL: server.url.origin,
        NEATSEO_TOKEN: token,
        NEATSEO_CONFIG_DIR: directory,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [code, output, errors] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  expect([output, errors].some((v) => v.includes("ped_site_"))).toBeFalse();
  expect(code, errors || output).toBe(status);
  return JSON.parse(output);
}

test("collector keys stay private, stale operations fail, and only sanitized log imports reach reports", async () => {
  const initial = {
    hostname,
    collection: "logs",
    issuedAt: null,
    confirm: true,
  };
  const issue = "issue_site_collector";
  await post(read, issue, initial, 403);
  await tool(issue, initial, 403);
  await post(admin, issue, { ...initial, confirm: false }, 400);
  await post(admin, issue, { ...initial, hostname: "unverified.invalid" }, 409);
  await cli(admin, [issue, "--json", JSON.stringify(initial)], 1);
  const file = join(directory, "key");
  const flags = [
    "traffic",
    "issue",
    "--hostname",
    hostname,
    "--collection",
    "logs",
  ];
  expect(await cli(admin, flags, 0)).toMatchObject({ dryRun: true });
  await cli(admin, [...flags, "--confirm"], 1);
  await cli(admin, [...flags, "--key-out", file, "--out", file, "--confirm"], 1);
  expect(
    await cli(admin, [...flags, "--key-out", file, "--confirm"], 0),
  ).toMatchObject({ saved: true });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  const key = await Bun.file(file).text();
  expect(/^ped_site_[A-Za-z0-9_-]{43}$/.test(key)).toBeTrue();
  await post(admin, issue, initial, 409);
  const state = await post(read, "get_site_collectors", {}, 200);
  expect(await tool("get_site_collectors", {}, 200)).toEqual(state);
  expect((await cli(read, ["traffic", "collectors"], 0)).collectors).toEqual(
    state.collectors,
  );
  const { issuedAt } = state.collectors[0];
  const event = {
    id: randomUUID(),
    at: new Date().toISOString(),
    path: "/pricing",
    status: 200,
    source: "GPTBot",
    kind: "crawler",
    confidence: "claimed",
  };
  const batch = { hostname, collection: "logs", events: [event], gaps: [] };
  const input = { batch, confirm: true };
  const name = "import_site_events";
  await post(read, name, input, 403);
  await post(admin, name, { batch }, 400);
  for (const invalid of [
    { confidence: "verified" },
    { path: "/login/secret" },
    { source: "Unknown" },
  ])
    await tool(
      name,
      {
        batch: { ...batch, events: [{ ...event, ...invalid }] },
        confirm: true,
      },
      400,
    );
  const logs = join(directory, "batch.json");
  const importing = ["traffic", "import", "--file", logs];
  await Bun.write(logs, JSON.stringify({ ...batch, confirm: true }));
  await cli(admin, importing, 1);
  await Bun.write(logs, JSON.stringify(batch));
  expect(await cli(admin, importing, 0)).toMatchObject({
    dryRun: true,
    events: 1,
  });
  expect(await cli(admin, [...importing, "--confirm"], 0)).toMatchObject({
    accepted: 1,
  });
  expect(await tool(name, input, 200)).toMatchObject({
    accepted: 0,
    duplicates: 1,
  });
  const report = await post(read, "get_site_traffic", { days: 2 }, 200);
  expect(report).toMatchObject({
    total: 1,
    rows: [{ path: "/pricing", count: 1 }],
  });
  expect(await tool("get_site_traffic", { days: 2 }, 200)).toEqual(report);
  expect(await cli(read, ["traffic", "report", "--days", "2"], 0)).toEqual(
    report,
  );
  expect(
    await cli(
      admin,
      ["traffic", "import", "--json", JSON.stringify(batch), "--confirm"],
      0,
    ),
  ).toEqual({ accepted: 0, duplicates: 1, gaps: 0 });
  const records = Array.from({ length: 101 }, () =>
    JSON.stringify({
      id: randomUUID(),
      at: event.at,
      path: "/pricing",
      status: 200,
      userAgent: "GPTBot",
    }),
  );
  const converter = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "../collector/worker.js"),
      hostname,
      "-",
    ],
    { stdin: new Blob([records.join("\n")]), stdout: "pipe" },
  );
  const converted = await new Response(converter.stdout).json();
  expect(await converter.exited).toBe(0);
  await Bun.write(
    logs,
    JSON.stringify([
      converted[0],
      { ...converted[1], hostname: "other.invalid" },
    ]),
  );
  await cli(admin, [...importing, "--confirm"], 1);
  await Bun.write(logs, JSON.stringify(converted));
  expect(await cli(admin, importing, 0)).toMatchObject({
    dryRun: true,
    batches: 2,
    events: 101,
  });
  expect(await cli(admin, [...importing, "--confirm"], 0)).toEqual({
    accepted: 101,
    duplicates: 0,
    gaps: 0,
  });
  const rotate = [
    "traffic",
    "rotate",
    "--hostname",
    hostname,
    "--issued-at",
    issuedAt,
    "--confirm",
    "--key-out",
  ];
  await cli(admin, [...rotate, file], 1);
  await cli(admin, [...rotate, join(directory, "rotated")], 0);
  await post(admin, issue, { ...initial, issuedAt }, 409);
  await post(
    admin,
    "revoke_site_collector",
    { hostname, issuedAt, confirm: true },
    409,
  );
  const old = await app.request(origin + "/api/ingest/site-events", {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify(batch),
  });
  expect(old.status).toBe(403);
  const service = siteEventService(database, owner, workspaceId, projectId);
  const current = (await service.collectors())[0]!;
  await cli(
    admin,
    [
      "traffic",
      "revoke",
      "--hostname",
      hostname,
      "--issued-at",
      current.issuedAt!,
      "--confirm",
    ],
    0,
  );
  expect((await service.collectors())[0]?.collection).toBeNull();
  const history = await post(read, "get_operation_history", {}, 200);
  expect(
    JSON.stringify([history, report, state]).includes("ped_site_"),
  ).toBeFalse();
}, 30000);

test("live screenshot reads and refreshes honor article identity, verification and exclusions across clients", async () => {
  const id = randomUUID();
  const idea = randomUUID();
  const input = { keyword: "pricing", profile: { url: site } };
  const live = {
    status: "live",
    verifiedAt: new Date().toISOString(),
    url: site + "private/article",
  };
  await sql`insert into content_ideas(id,workspace_id,project_id,site,title,keyword,source,status)
    values(${idea},${workspaceId},${projectId},${site},'Pricing','pricing','search','published')`;
  await sql`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,draft)
    values(${id},${workspaceId},${projectId},${idea},${owner.id},${JSON.stringify({ publication: { live } })}::text::jsonb,
      ${JSON.stringify(input)}::text::jsonb,'{}','completed','verify','ready','{}')`;
  const name = "get_article_live_screenshot";
  await post(read, name, { id, url: site }, 400);
  await post(read, name, { id: randomUUID() }, 404);
  expect(await post(read, name, { id }, 200)).toEqual({ shot: null });
  expect(await tool(name, { id, refresh: true }, 200)).toEqual({ shot: null });
  expect(
    await cli(read, ["publish", "screenshot", id, "--refresh"], 0),
  ).toEqual({ shot: null });
  await sql`update article_runs set context='{}' where id=${id}`;
  await post(read, name, { id, refresh: true }, 404);
}, 30000);
