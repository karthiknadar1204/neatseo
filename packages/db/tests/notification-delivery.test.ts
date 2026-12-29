import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { defaultNotifications } from "@repo/contracts";
import {
  authSchema,
  deliveryConfig,
  dispatchNotifications,
  notificationService,
  openDatabase,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { articleTraffic } from "./article-performance-data";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Delivery tests require isolated PostgreSQL");
}
function person(name: string) {
  const id = randomUUID();
  return {
    name,
    id,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

test("45B · one grouped Google email, quiet hours, membership, opt-out and uncertain receipts", async () => {
  const owner = person("Owner"),
    reader = person("Reader");
  const api = openDatabase(config);
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const messages: {
    id: string;
    key: string | null;
    body: { subject: string; to: string[]; text: string };
  }[] = [];
  const inbox = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const id = randomUUID();
      messages.push({
        id,
        key: request.headers.get("Idempotency-Key"),
        body: await request.json(),
      });
      if (messages.length === 1) {
        const delivery = request.headers.get("Idempotency-Key")!.split("/")[1]!;
        const locked = Promise.withResolvers<void>();
        void db.begin(async (tx) => {
          await tx`select id from deliveries where id=${delivery} for update`;
          locked.resolve();
          await Bun.sleep(2300);
        });
        await locked.promise;
      }
      return Response.json({ id });
    },
  });
  const env = {
    REPORT_INBOX_URL: "http://127.0.0.1:" + inbox.port + "/emails",
  };
  const channels = deliveryConfig(env, "http://localhost:3100", undefined);
  const dispatch = () => dispatchNotifications(api, channels);
  try {
    expect(() =>
      deliveryConfig(env, "https://example.org", undefined),
    ).toThrow();
    await api.db.insert(authSchema.user).values([owner, reader]);
    const seed = Bun.spawnSync([
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/report-data.ts",
      owner.id,
      "single-miss",
      "2026-01-05",
      "archive",
    ]);
    if (seed.exitCode) throw new Error(seed.stderr.toString());
    const { workspaceId: w, projectId: p } = JSON.parse(seed.stdout.toString());
    const team = workspaceService(api, owner);
    const { token } = await team.invite(w, {
      email: reader.email,
      projectIds: [p],
      role: "viewer",
    });
    await workspaceService(api, reader).accept(token);
    const service = notificationService(api, owner, w, p, channels);
    const member = notificationService(api, reader, w, p, channels);
    const settings = {
      ...defaultNotifications,
      email: true,
      frequency: "immediate" as const,
      alerts: true,
    };
    const clock = (delta: number) =>
      new Date(Date.now() + delta * 3600000).toISOString().slice(11, 16);
    await service.save({
      scope: "workspace",
      settings: { ...settings, quietStart: clock(-2), quietEnd: clock(2) },
    });
    await member.save({ scope: "project", settings });
    await articleTraffic(
      api,
      db,
      owner,
      { workspaceId: w, projectId: p },
      "https://reports.invalid/accounting",
    );
    await db`update google_grants set reconnect=true where workspace_id=${w}`;
    await service.refresh();
    const state = await service.get();
    expect(state.deliveries).toHaveLength(1);
    const first = state.deliveries[0]!;
    expect(state.reports).toEqual([]);
    const report = (await service.get(undefined, undefined, true)).reports[0]!;
    expect(report.total).toBeGreaterThan(0);
    expect((await member.get()).deliveries).toHaveLength(1);
    await expect(member.refresh()).rejects.toMatchObject({ status: 403 });
    await team.removeMember(w, reader.id);
    await dispatch();
    expect(messages).toHaveLength(0);
    expect((await service.get()).deliveries[0]?.reason).toBe("Quiet hours");
    const [removed] =
      await db`select status from deliveries where project_id=${p} and user_id=${reader.id}`;
    expect(removed.status).toBe("suppressed");
    await expect(member.csv(report.id)).rejects.toMatchObject({ status: 404 });
    await service.save({ scope: "workspace", settings });
    await db`update deliveries set due_at=now() where id=${first.id}`;
    await Promise.all([dispatch(), dispatch()]);
    await service.refresh();
    await dispatch();
    expect(messages).toHaveLength(1);
    const message = messages[0]!;
    expect(message.key).toBe("neatseo/" + first.id);
    expect(message.body.to).toEqual([owner.email]);
    expect(message.body.subject).toContain("Google connection alert");
    expect(message.body.text).toContain("Search Console access lost");
    expect(message.body.text).toContain("Google Analytics access lost");
    expect(message.body.text).not.toContain(report.targets[0]!.question);
    expect(message.body.text).toContain(
      "/settings/google?workspace=" + w + "&project=" + p,
    );
    expect((await service.get()).deliveries[0]).toMatchObject({
      status: "sent",
      externalId: message.id,
    });
    await db`update google_grants set reconnect=false where workspace_id=${w}`;
    await db`update sync_cursors set status='failed',error='quota' where project_id=${p}`;
    const corrected = await service.refresh();
    expect(corrected.deliveries).toHaveLength(2);
    await service.save({ scope: "project", settings: defaultNotifications });
    await dispatch();
    expect((await service.get()).deliveries[0]?.status).toBe("suppressed");
    await service.save({ scope: "project", settings: null });
    await db`update deliveries set status='sending',due_at=now()-interval '1 minute' where project_id=${p} and user_id=${owner.id} and status='suppressed'`;
    await dispatch();
    await dispatch();
    expect((await service.get()).deliveries[0]?.status).toBe("uncertain");
    expect(messages).toHaveLength(1);
    const restored = await team.invite(w, {
      email: reader.email,
      projectIds: [p],
      role: "viewer",
    });
    await workspaceService(api, reader).accept(restored.token);
    await member.save({ scope: "project", settings });
    await db`update sync_cursors set error=null,status='ready' where project_id=${p}`;
    await db`update google_grants set reconnect=true where workspace_id=${w}`;
    await db`update alert_events set created_at=now()-interval '8 days' where project_id=${p}`;
    await service.refresh();
    await dispatch();
    const copy = messages.find((m) => m.body.to.includes(reader.email));
    expect(copy?.body.text).toContain(
      "/reports?workspace=" + w + "&project=" + p + "&tab=alerts",
    );
    expect(copy?.body.text).not.toContain("/settings/");
  } finally {
    inbox.stop(true);
    await db`delete from "user" where id in (${owner.id},${reader.id})`;
    await Promise.all([db.close(), api.close()]);
  }
}, 30000);
