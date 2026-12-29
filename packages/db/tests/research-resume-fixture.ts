import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { CurrentUser, KeywordInput } from "@repo/contracts";
import { type Database, inventoryService, siteService } from "../src";
import { day, fingerprint } from "../src/keyword-rules";
import { researchService } from "../src/research-service";
import {
  inventories,
  keywordTasks,
  researchRuns,
  siteProfiles,
} from "../src/schema";
import { required } from "../src/tenant";
import { articleRepository } from "./article-fixture";
import { inventory, profile, url } from "./inventory-fixture";
import { projectCredential } from "./project-credential";

export async function prepareResearchResume(
  api: Database,
  admin: Database,
  owner: CurrentUser,
  scope: { workspaceId: string; projectId: string },
  vault: string,
) {
  for (const value of [
    readDatabaseConfig(process.env).DATABASE_URL,
    readMigrationConfig(process.env).DATABASE_URL_UNPOOLED,
  ])
    if (!["localhost", "127.0.0.1"].includes(new URL(value).hostname))
      throw Error("Research recovery tests require local PostgreSQL");
  const { workspaceId, projectId } = scope;
  const site = siteService(api, owner, workspaceId, projectId);
  await site.add({ url });
  await site.issue({ method: "dns", hostname: new URL(url).hostname });
  await admin.db.execute(
    sql`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`,
  );
  await inventoryService(api, owner, scope).edit(null, profile);
  await admin.db
    .update(inventories)
    .set({ snapshot: inventory() })
    .where(eq(inventories.projectId, projectId));
  const setup = articleRepository(owner.id, url, 21, "/articles/{slug}", true);
  required(setup.repositoryReview.inspection).preview = {
    status: "complete",
    id: randomUUID(),
    expiresAt: new Date(Date.now() + day).toISOString(),
    captures: [],
  };
  await admin.db
    .update(siteProfiles)
    .set({ setup })
    .where(eq(siteProfiles.projectId, projectId));
  await projectCredential(api, owner, workspaceId, projectId, "openai", vault);
  const credential = await projectCredential(
    api,
    owner,
    workspaceId,
    projectId,
    "dataforseo",
    vault,
  );
  const id = randomUUID(),
    taskId = randomUUID();
  await researchService(api, owner, scope, vault).run({
    id,
    policy: "default",
    shadow: false,
    ignoreDead: false,
  });
  const [run] = await admin.db
    .select()
    .from(researchRuns)
    .where(eq(researchRuns.id, id));
  const { input } = required(run);
  const request: KeywordInput = {
    ...input.market,
    domain: input.profile.domain,
    tag: taskId,
    operation: "suggestions",
    keywords: ["language classes"],
    depth: 10,
    limit: 100,
    sweep: false,
  };
  const failedAt = new Date();
  await admin.db
    .update(researchRuns)
    .set({
      status: "failed",
      reason:
        "Research stopped while saving progress for Exploring related searches. INCOMPLETE_CHECKPOINT",
      finishedAt: failedAt,
      nextAt: null,
      checkpoints: {
        "suggestions-1": { ids: [taskId], reused: [], receipts: [] },
      },
    })
    .where(eq(researchRuns.id, id));
  await admin.db
    .insert(keywordTasks)
    .values({
      ...scope,
      id: taskId,
      input: request,
      requesterId: owner.id,
      connectionId: credential.id,
      version: credential.version,
      source: "research",
      fingerprint: fingerprint(request),
      status: "complete",
      settledAt: new Date(),
      response: {
        id: randomUUID(),
        code: 20000,
        status: "complete",
        costMicros: 1400,
        metrics: [],
      },
    });
  return { id, taskId, finishedAt: failedAt.toISOString() };
}
