import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { authSchema, googleService, openDatabase } from "../src";
import { googleAlerts } from "../src/alert-analysis";
import { connect } from "../src/connection";
import type { ProviderScope } from "../src/provider-targets";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Alert tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Alert owner",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
let scope: ProviderScope;
const { scoped } = tenant(api, actor);
const analyze = () =>
  scoped(scope.workspaceId, scope.projectId, "read", (tx) =>
    googleAlerts(tx, scope),
  );

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage22",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  scope = JSON.parse(result.stdout.toString()) as ProviderScope;
}, 30000);

afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), db.close()]);
});

test("45B · legacy visibility declines, missing captures and low coverage produce no Google alerts", async () => {
  expect(await analyze()).toEqual([]);
});

test("45B · loss of a Google grant is reported independently of provider quota and paused checks", async () => {
  const { workspaceId, projectId } = scope;
  const store = googleService(
    api,
    actor,
    workspaceId,
    projectId,
    randomBytes(32).toString("base64"),
  );
  const grant = await store.connect(
    {
      subject: randomUUID(),
      email: actor.email,
      services: ["search"],
      scopes: ["webmasters.readonly"],
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
    ["search"],
  );
  await store.link(grant, {
    service: "search",
    id: "https://reports.invalid/",
    siteUrl: "https://reports.invalid/",
    name: "Reports",
    timeZone: "America/Los_Angeles",
    streamId: null,
  });
  await db`update google_grants set reconnect=true where id=${grant}`;
  await db`insert into schedules(workspace_id,project_id,owner_id,hostname,quote_id,request_key,timing,missed,cap_micros,template,status,reason)
    select workspace_id,project_id,creator_id,'reports.invalid',id,gen_random_uuid(),
    '{"timeZone":"UTC","cadence":"weekly","time":"12:00"}','skip',100,'[]','paused','OPENAI_QUOTA_EXHAUSTED'
    from spend_quotes where project_id=${projectId} limit 1`;
  expect(await analyze()).toMatchObject([
    { kind: "grant", key: "grant:search", title: "Search Console access lost" },
  ]);
  await db`update google_grants set reconnect=false where id=${grant}`;
  await db`update schedules set reason=null where project_id=${projectId}`;
  expect(await analyze()).toEqual([]);
});
