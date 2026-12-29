import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { connect } from "../src/connection";
import * as provider from "../../../apps/worker/src/keyword-provider";
import {
  authSchema,
  openDatabase,
  workspaceService,
  siteService,
  discoveryService,
  dueDiscoveryProjects,
  runDiscoveryJob,
} from "../src";

test("Trends still work when an earlier directory job is queued or leased", async () => {
  const cfg = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [cfg.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw Error("Discovery tests require isolated local PostgreSQL");
  const db = connect(DATABASE_URL_UNPOOLED, 1),
    api = openDatabase(cfg);
  const owner = {
    id: randomUUID(),
    name: "Publisher",
    email: randomUUID() + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  try {
    await api.db.insert(authSchema.user).values(owner);
    const agency = workspaceService(api, owner);
    const workspaceId = (await agency.createWorkspace("Studio")).id;
    const projectId = (await agency.createProject(workspaceId, "Site")).id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    const discovery = discoveryService(api, owner, scope, undefined);
    const host = "studio.example.org";
    await site.add({ url: "https://" + host + "/" });

    await site.issue({ method: "dns", hostname: host });
    await db`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
    const { country, language, site: url } = await discovery.dashboard();
    const at = new Date().toISOString();
    const topicId = randomUUID();
    const prospects = [{ id: randomUUID(), notes: "Saved listing" }];
    const job = {
      id: randomUUID(),
      action: "prospect",
      subject: "directories",
      status: "running",
      step: "Waiting",
      createdAt: at,
      finishedAt: null,
      notes: [],
      receipts: [],
    };
    const pending = {
      owner: owner.id,
      command: { action: "prospect", mode: "directories", target: "" },
      authorization: "",
      due: at,
      lease: randomUUID(),
      started: [],
      saved: {},
      job,
    };
    const history = ["scan", "prospect"].map((action) => ({
      ...job,
      id: randomUUID(),
      action,
      status: "completed",
      finishedAt: at,
    }));
    const state = {
      site: url,
      topics: [
        {
          id: topicId,
          title: "Design reports",
          whyNow: "New report",
          status: "new",
          createdAt: at,
          seed: null,
          notes: [],
          evidence: [],
          takes: [],
          expandAfter: null,
        },
      ],
      prospects,
      lastScan: at,
      scanAfter: null,
      history,
      pending,
    };
    await db`insert into keyword_markets(workspace_id,project_id,country,language,discovery) values (${workspaceId},${projectId},${country},${language},${JSON.stringify(state)}::text::jsonb)`;
    const before = await discovery.dashboard();
    expect(before.active).toBeNull();
    expect(before.history.map((entry) => entry.action)).toEqual(["scan"]);
    expect(before).not.toHaveProperty("prospects");
    expect(await dueDiscoveryProjects(api)).toContain(projectId);
    const run = () => runDiscoveryJob(api, undefined, projectId, provider);
    await Promise.all([run(), run()]);
    expect(await dueDiscoveryProjects(api)).not.toContain(projectId);
    const read = async () => {
      const [row] =
        await db`select discovery from keyword_markets where project_id=${projectId}`;
      return row.discovery;
    };
    const stopped = await read();
    expect(stopped.pending).toBeNull();
    expect(stopped.history).toHaveLength(3);
    expect(stopped.history[0]).toMatchObject({
      id: job.id,
      status: "failed",
      step: "Feature retired",
      receipts: [],
    });
    const verification = {
      ...pending,
      lease: null,
      command: { action: "verify", id: prospects[0]!.id },
      job: { ...job, id: randomUUID(), action: "verify", status: "queued" },
    };
    await db`update keyword_markets set discovery=jsonb_set(discovery,'{pending}',${JSON.stringify(verification)}::text::jsonb) where project_id=${projectId}`;
    const after = await discovery.change({ action: "dismiss", id: topicId });
    expect(after.topics[0]?.status).toBe("dismissed");
    expect(after.history).toEqual(before.history);
    expect(after.active).toBeNull();
    expect(await read()).toMatchObject({ prospects, pending: null });
  } finally {
    await db`delete from "user" where id=${owner.id}`;
    await Promise.all([db.close(), api.close()]);
  }
}, 15000);
