import { readGoogleConfig, readWorkerConfig } from "@repo/config";
import { googleRunner, openDatabase } from "@repo/db";
import { shutdownTimeoutMs } from "./timeouts";
import { createJobs } from "./jobs";
const config = readWorkerConfig(process.env);
const revision = config.BUILD_REVISION;
const database = openDatabase(config);
const credentials = readGoogleConfig(process.env);
const google =
  credentials && config.CHECK_VAULT_KEY
    ? { credentials, runner: googleRunner(database, config.CHECK_VAULT_KEY) }
    : undefined;

const handle = createJobs(database, config, process.env, google);
const server = Bun.serve({
  hostname: process.env.INNGEST_DEV === "1" ? "127.0.0.1" : undefined,
  port: config.WORKER_PORT,
  fetch(req, server) {
    if (req.method === "POST" && new URL(req.url).pathname === "/api/inngest")
      server.timeout(req, 0);
    return handle(req);
  },
});
let stopping = false;
let retry: ReturnType<typeof setTimeout> | undefined;

function report(status: "ready" | "stopped") {
  console.log(JSON.stringify({ service: "worker", status, revision }));
}

async function observeBuild(attempt: number) {
  try {
    const build = await database.observeBuild(revision);
    if (build) {
      console.log(JSON.stringify({ event: "build_observed", ...build }));
      return;
    }
  } catch {
    if (!stopping)
      console.warn(JSON.stringify({ event: "database_unavailable" }));
  }
  if (stopping) return;
  const delay = Math.min(1000 * 2 ** attempt, 600_000);
  retry = setTimeout(() => observeBuild(attempt + 1), delay);
}

async function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(retry);
  setTimeout(() => {
    console.error(JSON.stringify({ event: "worker_shutdown_timeout" }));
    process.exit(1);
  }, shutdownTimeoutMs);
  try {
    await server.stop();
    await database.close();
    report("stopped");
    process.exit(0);
  } catch {
    console.error(JSON.stringify({ event: "worker_shutdown_failed" }));
    process.exit(1);
  }
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
report("ready");
void observeBuild(0);
