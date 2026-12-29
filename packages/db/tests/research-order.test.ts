import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { authSchema, openDatabase, workspaceService } from "../src";
import { connect } from "../src/connection";
import { compareIdeas, nextPick, reserveFor } from "../src/content-order";
import { readIdeas } from "../src/content-store";
import { researchService } from "../src/research-service";
import { required, tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Research evidence tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Research",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([db.close(), api.close()]);
});

function fixture(name: "report-data" | "research-data", ...args: string[]) {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/" + name + ".ts",
    id,
    ...args,
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as Record<string, string>;
}

test("SEO ranking, queue selection and reserve promotion are independent of saved answers and historical priorities", async () => {
  const report = fixture("report-data");
  const workspaceId = required(report.workspaceId);
  const monitored = required(report.projectId);
  const fresh = await workspaceService(api, actor).createProject(
    workspaceId,
    "Fresh",
  );
  async function results(projectId: string) {
    const scope = { workspaceId, projectId };
    const run = required(fixture("research-data", workspaceId, projectId).id);
    fixture("research-data", workspaceId, projectId, run);
    if (projectId === monitored) {
      await db`update research_runs
        set result = jsonb_set(result, '{candidates,1}', result#>'{candidates,1}' ||
          '{"priority":1,"signals":[{"kind":"question","text":"What software can reconcile transactions?"}]}'::jsonb)
        where id = ${run}`;
    }
    await db`insert into content_ideas (workspace_id, project_id, site, run_id, keyword, title, source, status, volume, difficulty, rank)
      select workspace_id, project_id, input#>>'{profile,url}', id, c->>'keyword', c->>'keyword', c->>'source', c->>'status', (c->>'volume')::int, (c->>'difficulty')::float, (c->>'rank')::int
      from research_runs cross join lateral jsonb_array_elements(result->'candidates') c
      where id = ${run} and c->>'status'='approved'`;
    const dashboard = await researchService(
      api,
      actor,
      scope,
      undefined,
    ).dashboard();
    const candidates = required(
      dashboard.runs.find((r) => r.id === run),
    ).candidates;
    const read = () =>
      tenant(api, actor).scoped(workspaceId, projectId, "read", (tx) =>
        readIdeas(tx, scope, "https://reports.invalid/"),
      );
    const queue = (await read()).sort(compareIdeas);
    const { next } = nextPick(queue, queue, new Date(), new Map(), 0);
    await db`update content_ideas set status='pending' where run_id=${run}`;
    const reserve = reserveFor(await read(), 1);
    return {
      candidates,
      next: next?.keyword,
      order: queue.map((i) => i.keyword),
      reserve: reserve.map((i) => i.keyword),
    };
  }
  const clean = await results(fresh.id);
  expect(clean.order).toEqual([
    "invoice reconciliation",
    "reconcile transactions",
  ]);
  expect(clean.next).toBe(clean.order[0]);
  expect(clean.reserve).toEqual(clean.order);
  expect(await results(monitored)).toEqual(clean);
}, 15000);
