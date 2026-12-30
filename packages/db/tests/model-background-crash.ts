import { env } from "node:process";
import { readDatabaseConfig } from "@repo/config";
import { modelTask, type CurrentUser } from "@repo/contracts";
import { openDatabase, modelExecution } from "../src";
import type { ProviderScope } from "../src/provider-targets";

const config = readDatabaseConfig(process.env);
if (
  env.NEATSEO_LIVE_TEST !== "1" ||
  !["127.0.0.1", "localhost"].includes(new URL(config.DATABASE_URL).hostname)
)
  throw new Error("Local recovery test required");

const {
  actor,
  scope,
  vault,
  task,
  requestKey,
}: {
  actor: CurrentUser;
  scope: ProviderScope;
  vault: string;
  task: unknown;
  requestKey: string;
} = await Bun.stdin.json();
const api = openDatabase(config);
try {
  await modelExecution(api, actor, scope, vault).articleRun(
    "writer",
    modelTask.parse(task),
    requestKey,
    async () => {},
  );
} finally {
  await api.close();
}
