import { expect, test } from "bun:test";
import { readWorkerDatabaseConfig } from "@repo/config";
import { port } from "../../../tests/inngest";
import { spawn } from "node:child_process";
import { once } from "node:events";

const { DATABASE_URL } = readWorkerDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL).hostname)) {
  throw new Error("Worker tests require local PostgreSQL");
}

for (const { command, signal } of [
  { command: ["--watch", "src/index.ts"], signal: "SIGINT" },
  { command: ["dist/index.js"], signal: "SIGTERM" },
] as const) {
  test(`worker starts and exits on ${signal} without a queue broker`, async () => {
    const worker = spawn(process.execPath, ["--no-env-file", ...command], {
      env: {
        BUILD_REVISION: "integration",
        WORKER_DATABASE_URL: DATABASE_URL,
        INNGEST_DEV: "1",
        WORKER_PORT: await port(),
      },
    });
    let errors = "";
    worker.stderr.on("data", (chunk) => {
      errors += chunk.toString();
    });
    const options = { signal: AbortSignal.timeout(4000) };
    try {
      const [message] = await once(worker.stdout, "data", options);
      expect(JSON.parse(message.toString())).toEqual({
        service: "worker",
        status: "ready",
        revision: "integration",
      });

      const exit = once(worker, "exit", options);
      worker.kill(signal);
      expect(await exit).toEqual([0, null]);
      expect(errors).toBe("");
    } finally {
      if (worker.exitCode === null) worker.kill("SIGKILL");
    }
  });
}

test("a missing revision prevents worker startup", () => {
  const result = Bun.spawnSync(
    [process.execPath, "--no-env-file", "dist/index.js"],
    {
      env: {
        WORKER_DATABASE_URL: DATABASE_URL,
        INNGEST_DEV: "1",
      },
    },
  );
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("BUILD_REVISION");
});

test("a remote development host is rejected before worker startup", () => {
  const result = Bun.spawnSync(
    [process.execPath, "--no-env-file", "dist/index.js"],
    {
      env: {
        BUILD_REVISION: "integration",
        WORKER_DATABASE_URL: DATABASE_URL,
        INNGEST_DEV: "1",
        INNGEST_BASE_URL: "https://private-test-value.example.net",
      },
    },
  );
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("misconfigured");
  expect(result.stderr.toString()).not.toContain("private-test-value");
});
