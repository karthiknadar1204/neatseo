import { SQL } from "bun";
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  expect,
  test,
} from "bun:test";
import { Inngest } from "inngest";
import { localInngest, until } from "../../../tests/inngest";
import { createJobs } from "../src/jobs";
import {
  jobsRequested,
  readWorkerConfig,
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  authSchema,
  insightService,
  openDatabase,
  taskRunner,
  taskService,
  workspaceService,
} from "@repo/db";
const apiConfig = readDatabaseConfig(process.env);
const workerConfig = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  apiConfig.DATABASE_URL,
  workerConfig.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw new Error("Recovery tests require local PostgreSQL");
}

const sql = new SQL(DATABASE_URL_UNPOOLED, {
  max: 1,
  prepare: false,
  tls: { rejectUnauthorized: false },
});
const api = openDatabase(apiConfig);
const worker = openDatabase(workerConfig);
const runner = taskRunner(worker);

function user(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

const owner = user("Owner");
const editor = user("Editor");
const agency = workspaceService(api, owner);
const tasks = taskService(api, owner);
const submissions = taskService(api, editor);

let engine: Awaited<ReturnType<typeof localInngest>>;
let server: Bun.Server<unknown>;
let client: Inngest;
beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, editor]);
});

beforeEach(async () => {
  engine = await localInngest();
  client = new Inngest({
    id: "recovery-test",
    isDev: true,
    baseUrl: engine.baseUrl,
  });
  const config = readWorkerConfig({
    ...engine.settings,
    WORKER_DATABASE_URL: workerConfig.DATABASE_URL,
  });
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(engine.handler),
    fetch: createJobs(worker, config, engine.settings, undefined),
  });
});

afterEach(async () => {
  await engine?.close();
  await server?.stop(true);
});

afterAll(async () => {
  try {
    await sql`delete from "user" where id in (${owner.id}, ${editor.id})`;
  } finally {
    await Promise.all([sql.close(), api.close(), worker.close()]);
  }
});

async function project() {
  const { id: workspaceId } = await agency.createWorkspace("Recovery");
  const { id: projectId } = await agency.createProject(workspaceId, "Studio");
  return { workspaceId, projectId };
}

function request() {
  return { requestKey: crypto.randomUUID(), period: "all" as const };
}

async function wake() {
  await client.send({ name: jobsRequested, data: {} });
}

test("registration recovers persisted work and duplicate events cannot repeat a committed summary", async () => {
  const { workspaceId, projectId } = await project();
  const task = await tasks.submit(workspaceId, projectId, request());
  expect(
    (
      await fetch(engine.route, {
        method: "PUT",
        headers: { Origin: "https://example.org" },
      })
    ).status,
  ).toBe(404);
  await engine.register(() => true);
  await until(
    "pending summary",
    async () => (await tasks.get(task.id)).status === "completed",
  );
  const saved = await tasks.get(task.id);
  expect(saved).toMatchObject({ attempts: 1, result: { events: 1 } });
  const second = await tasks.submit(workspaceId, projectId, request());
  await client.send(
    [task.id, task.id, second.id].map((id) => ({
      name: "neatseo/summary.requested",
      data: { id },
    })),
  );
  await until(
    "replayed summaries",
    async () => (await tasks.get(second.id)).status === "completed",
  );
  expect(await tasks.get(task.id)).toEqual(saved);
  expect(
    await sql`select claim_version from task_attempts where task_id=${task.id}`,
  ).toHaveLength(1);
}, 30000);

test("interrupted delivery is recovered after access revocation and concurrent dispatch", async () => {
  const { workspaceId, projectId } = await project();
  const invite = await agency.invite(workspaceId, {
    email: editor.email,
    role: "editor",
    projectIds: [projectId],
  });
  await workspaceService(api, editor).accept(invite.token);
  const allowed = await tasks.submit(workspaceId, projectId, request());
  const revoked = await submissions.submit(workspaceId, projectId, request());
  const deliveries = (await runner.leaseDeliveries()).filter(({ taskId }) =>
    [allowed.id, revoked.id].includes(taskId),
  );
  expect(deliveries).toHaveLength(2);
  for (const { taskId, version } of deliveries)
    await runner.trackDelivery(taskId, version, true);
  await agency.removeMember(workspaceId, editor.id);
  await sql`update outbox set next_attempt_at=now()-interval '1 second'
    where task_id in (${allowed.id},${revoked.id})`;
  await engine.register(() => true);
  await Promise.all([wake(), wake()]);
  await until(
    "authorized summary",
    async () => (await tasks.get(allowed.id)).status === "completed",
  );
  expect(await tasks.get(allowed.id)).toMatchObject({
    attempts: 1,
    result: { events: 1 },
  });
  await until(
    "revoked access",
    async () =>
      (
        await sql`select 1 from tasks where id=${revoked.id} and status='cancelled'
  and last_error='access_revoked' and result is null`
      ).length === 1,
  );
  await expect(submissions.get(revoked.id)).rejects.toMatchObject({
    status: 404,
  });
}, 30000);
test("interrupted insight delivery resumes without another provider request", async () => {
  const { workspaceId, projectId } = await project();
  const service = insightService(api, owner, workspaceId, projectId);
  await sql`insert into site_profiles(workspace_id,project_id,hostname,url,time_zone,reviewed)
      values (${workspaceId},${projectId},'example.org','https://example.org/','UTC',true)`;
  await sql`update site_profiles set company='Example' where project_id=${projectId}`;

  await sql`update detection_passes set due_at=now() where project_id=${projectId}`;

  await engine.register(() => true);
  await Promise.all([wake(), wake()]);
  await until(
    "recovered detection",
    async () => (await service.report()).state === "ready",
  );
  expect(
    await sql<
      { attempts: number }[]
    >`select attempts from detection_passes where project_id=${projectId}`,
  ).toEqual([{ attempts: 1 }]);
  expect(
    await sql`select id from checks where project_id=${projectId}`,
  ).toHaveLength(0);
}, 30000);

test("periodic Inngest dispatch recovers work when a wake event is lost", async () => {
  const { workspaceId, projectId } = await project();
  await engine.register(() => true);
  const ready = await tasks.submit(workspaceId, projectId, request());
  await wake();
  await until(
    "worker ready",
    async () => (await tasks.get(ready.id)).status === "completed",
  );
  await engine.restart();
  const queued = await tasks.submit(workspaceId, projectId, request());
  await until(
    "scheduled recovery",
    async () => (await tasks.get(queued.id)).status === "completed",
  );
  expect(await tasks.get(queued.id)).toMatchObject({
    attempts: 1,
    result: { events: 1 },
  });
}, 90000);
