import { join } from "node:path";
import { env } from "node:process";
import { localInngest } from "../../../../tests/inngest";
export { until } from "../../../../tests/inngest";
export async function environment(table: string, vault: string) {
  const engine = await localInngest();
  const { handler, settings, baseUrl, restart } = engine;
  let worker: Bun.Subprocess | undefined;
  async function stop() {
    if (!worker) return;
    worker.kill("SIGKILL");
    await worker.exited;
    const signal = worker.signalCode;
    worker = undefined;
    if (signal !== "SIGKILL")
      throw new Error("Worker exited before interruption");
  }
  async function start(stopAfterAcceptance?: string) {
    worker = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        join(import.meta.dir, "worker.ts"),
        handler,
        table,
        stopAfterAcceptance ?? "",
      ],
      {
        env: {
          ...settings,
          PROVIDER_VAULT_KEY: vault,
          DATABASE_URL: env.DATABASE_URL,
          DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
        },
        stdout: "ignore",
        stderr: "inherit",
      },
    );
    await engine.register(() => worker?.exitCode === null);
  }
  async function close() {
    await stop();
    await engine.close();
  }
  return { baseUrl, settings, start, stop, restart, close };
}
