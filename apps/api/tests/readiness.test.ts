import { openApiDatabases } from "../src/databases";
import { expect, test } from "bun:test";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { readDatabaseConfig } from "@repo/config";
import { apiReadiness, mePath, readyPath } from "@repo/contracts";
import { openDatabase, temporaryDatabaseError } from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { createApp } from "../src/app";
import { dispatchMonitor } from "../src/dispatch";

async function startRelay(target: URL) {
  const sockets = new Set<Socket>();
  let available = true;
  let peak = 0;
  const server = createServer((client) => {
    if (!available) return client.destroy();

    const upstream = connect(Number(target.port || 5432), target.hostname);
    sockets.add(client);
    peak = Math.max(peak, sockets.size);
    const disconnect = () => {
      sockets.delete(client);
      client.destroy();
      upstream.destroy();
    };
    client.once("error", disconnect).once("close", disconnect);
    upstream.once("error", disconnect).once("close", disconnect);
    client.pipe(upstream).pipe(client);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP port");

  return {
    endpoint: { hostname: address.address, port: address.port },
    peak: () => peak,
    stall() {
      for (const socket of sockets) socket.pause();
    },
    interrupt() {
      available = false;
      for (const socket of sockets) socket.destroy();
    },
    resume() {
      available = true;
      for (const socket of sockets) socket.resume();
    },
    close() {
      this.interrupt();
      server.close();
    },
  };
}

test("a disconnect between transaction statements releases the slot and the next operation succeeds", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  try {
    const interrupted = database.db.transaction(async (tx) => {
      await tx.execute("select 1");
      relay.interrupt();
      await Bun.sleep(50);
      return tx.execute("select 2");
    });
    expect(
      await interrupted.then(() => false, temporaryDatabaseError),
    ).toBeTrue();
    relay.resume();
    await database.registerBuild("after-interruption");
    const invalid = database.db.execute("select 1/0");
    expect(await invalid.then(() => true, temporaryDatabaseError)).toBeFalse();
  } finally {
    relay.close();
    await database.close();
  }
}, 15_000);

test("an unresponsive connection during BEGIN cannot stall later database work", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  try {
    await database.registerBuild("before-stall");
    relay.stall();
    const transaction = database.db.transaction((tx) => tx.execute("select 1"));
    const outcome = await Promise.race([
      transaction.then(
        () => "completed",
        () => "rejected",
      ),
      Bun.sleep(21_000).then(() => "hung"),
    ]);
    expect(outcome).toBe("rejected");
    await database.registerBuild("after-stall");
  } finally {
    relay.close();
    await database.close();
  }
}, 32_000);

test("database interruption keeps liveness available and recovery respects the pool limit", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "2" });
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  const app = createApp("outage-check", database);
  app.get("/build", async (c) => {
    await database.registerBuild("outage-check");
    return c.text("ok");
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const probe = (path: string) => fetch(new URL(path, server.url));
  const ready = () => probe("/api/health/ready");

  try {
    expect((await ready()).status).toBe(200);
    relay.interrupt();
    const [failed, live] = await Promise.all([
      ready(),
      probe("/api/health/live"),
    ]);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({
      service: "api",
      status: "unavailable",
      dependency: "database",
    });
    expect(live.status).toBe(200);
    expect((await probe("/build")).status).toBe(503);

    relay.resume();
    const responses = await Promise.all(Array.from({ length: 12 }, ready));
    for (const response of responses) expect(response.status).toBe(200);
    expect(relay.peak()).toBeGreaterThan(0);
    expect(relay.peak()).toBeLessThanOrEqual(config.DATABASE_POOL_MAX);
  } finally {
    relay.close();
    await server.stop(true);
    await database.close();
  }
}, 30_000);

test("report dispatch outage fails readiness until a successful retry", async () => {
  const config = readDatabaseConfig(process.env);
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const api = openDatabase(config);
  const worker = openDatabase(config, relay.endpoint);
  const reports = dispatchMonitor("reports", async () => {
    const result = await worker.db.execute(
      "select * from neatseo.notification_work()",
    );
    return result.rows.length;
  });
  const app = createApp("dispatch-check", api, reports);
  const ready = () => app.request(readyPath);
  try {
    await reports.dispatch();
    expect((await ready()).status).toBe(200);
    relay.interrupt();
    await expect(reports.dispatch()).rejects.toThrow("reports dispatch failed");
    const stale = await ready();
    expect(stale.status).toBe(503);
    expect(apiReadiness.parse(await stale.json())).toEqual({
      service: "api",
      status: "unavailable",
      dependency: "reports",
    });
    relay.resume();
    await reports.dispatch();
    expect((await ready()).status).toBe(200);
  } finally {
    relay.close();
    await Promise.all([api.close(), worker.close()]);
  }
}, 15000);

test("setup session checks recover after a database interruption without signing the owner out", async () => {
  const config = readDatabaseConfig(process.env);
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  try {
    const origin = "https://app.example.org";
    const auth = createAuth(
      {
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: crypto.randomUUID(),
        GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: crypto.randomUUID(),
      },
      database,
    );
    const app = createApp("session-recovery", database).route(
      "/",
      authRoutes(auth, database),
    );
    const { test, internalAdapter } = await betterAuth({
      ...auth.options,
      plugins: [testUtils()],
    }).$context;
    const user = await test.saveUser(test.createUser({ emailVerified: true }));
    try {
      const cookies = await test.getCookies({ userId: user.id });
      const cookie = cookies
        .map(({ name, value }) => name + "=" + value)
        .join("; ");
      const check = () => app.request(origin + mePath, { headers: { cookie } });
      expect((await check()).status).toBe(200);
      relay.interrupt();
      const blocked = await check();
      expect(blocked.status).toBe(503);
      expect(await blocked.json()).toEqual({ code: "DATABASE_UNAVAILABLE" });
      expect(blocked.headers.get("set-cookie")).toBeNull();
      relay.resume();
      expect((await check()).status).toBe(200);
    } finally {
      relay.resume();
      await internalAdapter.deleteUser(user.id);
    }
  } finally {
    relay.close();
    await database.close();
  }
}, 30000);

test("workflow bursts leave room for concurrent readiness checks inside the API connection budget", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "4" });
  const pools = openApiDatabases(config);
  const gate = Promise.withResolvers<void>();
  const busy = Promise.withResolvers<void>();
  let started = 0;
  const work = Array.from({ length: 14 }, () =>
    pools.jobs.db.transaction(async (tx) => {
      await tx.execute("select 1");
      if (++started === 2) busy.resolve();
      await gate.promise;
    }),
  );
  try {
    await busy.promise;
    const app = createApp("under-load", pools.interactive);
    const responses = await Promise.all([
      app.request(readyPath),
      app.request(readyPath),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(started).toBe(2);
  } finally {
    gate.resolve();
    await Promise.all(work);
    await pools.close();
  }
  expect(started).toBe(work.length);
});
test("a restricted connection budget shares a single pool and closes it once", async () => {
  const pools = openApiDatabases(
    readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" }),
  );
  try {
    expect(pools.interactive).toBe(pools.jobs);
    await Promise.all([
      pools.interactive.observeBuild("shared"),
      pools.jobs.observeBuild("shared"),
    ]);
  } finally {
    await pools.close();
  }
});
