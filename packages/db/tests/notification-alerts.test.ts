import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { defaultNotifications } from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  deliveryConfig,
  dispatchNotifications,
} from "../src";
import { connect } from "../src/connection";
import { articleTraffic } from "./article-performance-data";
import { notificationService } from "../src/notifications";
import type { ProviderScope } from "../src/provider-targets";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Notification tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Report owner",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};

afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), db.close()]);
});

test("45B · Google alerts group once, resolve and respect cooldown while old checks and deliveries stay archived", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage22",
    "delivery",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  const { workspaceId, projectId } = JSON.parse(
    result.stdout.toString(),
  ) as ProviderScope;
  await articleTraffic(
    api,
    db,
    actor,
    { workspaceId, projectId },
    "https://reports.invalid/accounting",
  );
  const service = notificationService(api, actor, workspaceId, projectId, {
    email: true,
    slack: false,
  });
  await service.save({
    scope: "project",
    settings: {
      ...defaultNotifications,
      email: true,
      alerts: true,
      threshold: 19,
    },
  });
  expect((await service.get()).project).not.toHaveProperty("threshold");
  const legacyId = randomUUID();
  await db`insert into alert_events(workspace_id,project_id,id,key,kind,title,detail,drop)
      values(${workspaceId},${projectId},${legacyId},'visibility:assistant','visibility','Visibility drop','Assistant mentions',20)`;
  for (const key of [
    "alerts:" + legacyId,
    "daily:123",
    "weekly:123",
    "report:" + legacyId,
  ]) {
    await db`insert into deliveries(workspace_id,project_id,user_id,key,channel,subject,body,alert_ids)
    values(${workspaceId},${projectId},${id},${key},'email','Legacy report','Old checks',array[${legacyId}::uuid])`;
  }
  expect(await service.refresh()).toMatchObject({
    alerts: [],
    reports: [],
    deliveries: [],
  });
  await dispatchNotifications(
    api,
    deliveryConfig({}, "http://localhost:3100", undefined),
  );
  const history = await service.get(undefined, undefined, true);
  expect(history.deliveries).toHaveLength(4);
  expect(history.deliveries.every((d) => d.status === "suppressed")).toBe(true);
  const [legacy] =
    await db`select resolved_at from alert_events where id=${legacyId}`;
  expect(legacy.resolved_at).toBeNull();
  const reconnect = (value: boolean) =>
    db`update google_grants set reconnect=${value} where workspace_id=${workspaceId}`;
  await reconnect(true);
  const first = await service.refresh();
  expect(first.alerts.map((a) => a.title).sort()).toEqual([
    "Google Analytics access lost",
    "Search Console access lost",
  ]);
  expect(first.alerts.every((a) => a.drop === null && !a.resolvedAt)).toBe(
    true,
  );
  expect(first.deliveries).toHaveLength(1);
  expect(first.deliveries[0]).toMatchObject({
    channel: "email",
    status: "pending",
    reportId: null,
  });
  const [delivery] =
    await db`select to_jsonb(alert_ids) as alert_ids from deliveries where project_id=${projectId} and key like 'google:%'`;
  expect(delivery.alert_ids.sort()).toEqual(
    first.alerts.map((a) => a.id).sort(),
  );

  const repeated = await service.refresh();
  expect(repeated.deliveries).toEqual(first.deliveries);
  expect(repeated.alerts.map((a) => a.id).sort()).toEqual(
    first.alerts.map((a) => a.id).sort(),
  );

  await reconnect(false);
  const recovered = await service.refresh();
  expect(recovered.alerts).toHaveLength(2);
  expect(recovered.alerts.every((a) => a.resolvedAt)).toBe(true);
  await reconnect(true);
  const cooled = await service.refresh();
  expect(cooled.deliveries).toHaveLength(1);
  expect(cooled.alerts).toHaveLength(2);

  await db`update alert_events set created_at=now()-interval '8 days', resolved_at=now()-interval '7 days'
    where project_id=${projectId}`;
  const next = await service.refresh();
  expect(next.alerts.filter((a) => !a.resolvedAt)).toHaveLength(2);
  expect(next.deliveries).toHaveLength(2);
  expect(next.deliveries[0]).toMatchObject({
    channel: "email",
    status: "pending",
  });
}, 30000);
