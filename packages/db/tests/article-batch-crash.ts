import { readDatabaseConfig } from "@repo/config";
import { defaultAutomationModel, modelTask, resourceId } from "@repo/contracts";
import { eq } from "drizzle-orm";
import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import {
  batchModel,
  batchSupported,
  type ArticleBatch,
} from "../src/article-batch";
import { ArticleWait } from "../src/article-runtime";
import { executionPlan } from "../src/automation";
import { authSchema, openDatabase } from "../src";
import { spendingAccess } from "../src/provider-access";
import { researchSite } from "../src/research-site";
import { required } from "../src/tenant";

export const enabled =
  env.NEATSEO_LIVE_TEST === "1" && env.STAGE58_BATCH_RECOVERY === "1";

function checkpoint(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value), { mode: 0o600, flush: true });
}

async function run(mode: string, key: string) {
  if (!enabled || !["submit", "poll", "replay"].includes(mode))
    throw new Error("Live batch test disabled");
  const scope = {
    workspaceId: resourceId.parse(env.STAGE58_WORKSPACE_ID),
    projectId: resourceId.parse(env.STAGE58_PROJECT_ID),
  };
  const owner = required(env.STAGE58_OWNER_ID?.trim() || undefined);
  const host = required(env.STAGE58_HOST?.trim() || undefined);
  const vault = required(env.PROVIDER_VAULT_KEY || undefined);
  const database = openDatabase(readDatabaseConfig(env));
  try {
    const { user } = authSchema;
    const [account] = await database.db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, owner));
    const actor = required(account);
    const access = spendingAccess(
      database,
      actor,
      scope.workspaceId,
      scope.projectId,
    );
    const submit = mode === "submit";
    const input = await access("spend.read", async (tx, role) => {
      if (role !== "owner") throw new Error("The project owner is required");
      const { site, current } = await researchSite(tx, scope);
      const snapshot = current?.snapshot;
      if (
        !site ||
        site.hostname !== host ||
        !snapshot ||
        snapshot.source === "repo"
      )
        throw new Error("Missing verified public website scan");
      const page = snapshot.pages.find(
        (p) => p.url === site.url || p.purpose === "home",
      );
      if (
        !page?.title?.trim() ||
        page.title.length > 240 ||
        new URL(page.url).hostname !== host
      )
        throw new Error("Missing public homepage title");
      const { primary } = required(await executionPlan(tx, scope, "writer"));
      if (
        primary.supplier !== "openai" ||
        primary.model !== defaultAutomationModel.model
      )
        throw new Error("Use the default OpenAI writer");
      return { title: page.title, primary };
    });
    if (submit)
      writeFileSync("title.txt", input.title, { flag: "wx", mode: 0o600 });
    const saved: ArticleBatch | undefined = submit
      ? undefined
      : JSON.parse(readFileSync("checkpoint.json", "utf8"));
    if (
      saved &&
      !(mode === "replay"
        ? saved.status === "completed"
        : ["submitting", "pending"].includes(saved.status))
    )
      throw new Error("Unexpected checkpoint");
    const task = modelTask.parse({
      kind: "generate",
      format: "text",
      search: false,
      maxOutputTokens: 400,
      instructions:
        "Rewrite this public heading in twelve words or fewer. Return only the new headline. Keep the original language.",
      state: { title: readFileSync("title.txt", "utf8") },
    });
    if (!batchSupported(input.primary, task, "writer"))
      throw new Error("Batch writing unavailable");
    const save = async (batch: ArticleBatch) => {
      if (
        batch.customId !== key ||
        batch.route.model !== input.primary.model ||
        batch.route.connectionId !== input.primary.connectionId ||
        batch.route.version !== input.primary.version
      )
        throw new Error("A second submission or changed writer is not allowed");
      if (submit && batch.status === "pending") {
        checkpoint("observer.json", batch.id);
        process.kill(process.pid, "SIGKILL");
        process.exit(1);
      }
      if (
        mode === "replay" ||
        (!submit && !["pending", "completed"].includes(batch.status))
      )
        throw new Error("Recovery must reuse the accepted job");
      checkpoint("checkpoint.json", batch);
    };
    try {
      const answer = await batchModel(
        database,
        actor,
        scope,
        vault,
        task,
        saved,
        save,
        key,
        "writer",
      );
      if (
        !answer?.text ||
        !answer.responseId ||
        answer.failure ||
        !answer.usage
      )
        throw new Error("The provider did not return a valid billed response");
      checkpoint(mode + ".json", {
        id: answer.responseId,
        cost: answer.usage.costMicros,
      });
    } catch (error) {
      if (mode !== "poll" || !(error instanceof ArticleWait) || !error.until)
        throw error;
      checkpoint("poll.json", { until: error.until.getTime() });
    }
  } finally {
    await database.close();
  }
}

if (import.meta.main) {
  try {
    await run(required(process.argv[2]), resourceId.parse(process.argv[3]));
  } catch {
    process.exitCode = 1;
  }
}
