import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = "127.0.0.1";

export async function until(label: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 85_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(75);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function port() {
  const socket = createServer().listen(0, host);
  await once(socket, "listening");
  const address = socket.address();
  socket.close();
  if (!address || typeof address === "string")
    throw new Error("Port unavailable");
  return String(address.port);
}

export async function localInngest() {
  const [api, gateway, grpc, executor, handler] = await Promise.all([
    port(),
    port(),
    port(),
    port(),
    port(),
  ]);
  const baseUrl = "http://" + host + ":" + api;
  const route = "http://" + host + ":" + handler + "/api/inngest";
  const home = await mkdtemp(join(tmpdir(), "neatseo-workflows-"));
  const settings = {
    INNGEST_DEV: "1",
    INNGEST_BASE_URL: baseUrl,
    BUILD_REVISION: "recovery-" + crypto.randomUUID(),
  };
  const sandbox =
    process.platform === "darwin"
      ? [
          "/usr/bin/sandbox-exec",
          "-p",
          '(version 1)(allow default)(deny network-inbound)(allow network-bind)(allow network-inbound (local ip "localhost:*"))',
        ]
      : [];
  function launch() {
    return Bun.spawn(
      [
        ...sandbox,
        join(import.meta.dir, "../node_modules/.bin/inngest"),
        "--log-level",
        "error",
        "dev",
        "--persist",
        "--host",
        host,
        "--no-discovery",
        "--no-poll",
        "--retry-interval",
        "1",
        "--port",
        api,
        "--connect-gateway-port",
        gateway,
        "--connect-gateway-grpc-port",
        grpc,
        "--connect-executor-grpc-port",
        executor,
      ],
      { cwd: home, env: { HOME: home }, stdout: "ignore", stderr: "inherit" },
    );
  }
  let engine = launch();
  async function restart() {
    engine.kill("SIGTERM");
    await engine.exited;
    engine = launch();
    await until("restore persisted Inngest state", async () => {
      if (engine.exitCode !== null)
        throw new Error("Inngest failed to restart");
      return !!(await fetch(baseUrl + "/health").catch(() => null))?.ok;
    });
  }

  async function register(alive: () => boolean) {
    await until("local workflow registration", async () => {
      if (engine.exitCode !== null || !alive())
        throw new Error("Inngest or worker failed to start");
      const healthy = await fetch(baseUrl + "/health").catch(() => null);
      if (!healthy?.ok) return false;
      const response = await fetch(route, { method: "PUT" }).catch(() => null);
      return !!response?.ok;
    });
  }
  async function close() {
    engine.kill("SIGTERM");
    await engine.exited;
    await rm(home, { recursive: true, force: true });
  }
  return { handler, settings, baseUrl, route, register, close, restart };
}
