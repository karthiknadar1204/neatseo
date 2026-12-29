import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  contentCommand,
  defaultAutomationModel,
  defaultUtilityModel,
  starterTemplate,
} from "@repo/contracts";
import {
  articleService,
  authSchema,
  contentService,
  openDatabase,
  pageTemplateService,
  siteService,
  workspaceService,
} from "../src";
import { enqueueArticle } from "../src/article-input";
import { contentState } from "../src/content-view";
import {
  challenges,
  contentIdeas,
  inventories,
  siteProfiles,
} from "../src/schema";
import { tenant } from "../src/tenant";
import { articleRepository } from "./article-fixture";
import { inventory, profile, url } from "./inventory-fixture";
import { projectCredential } from "./project-credential";

test("a queue check binds the selected format to one idea and keeps the approved version after a template edit", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const database of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(database).hostname))
      throw Error("Article template tests require isolated local PostgreSQL");
  const api = openDatabase(config);
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const owner = {
    id: randomUUID(),
    name: "Writer",
    email: randomUUID() + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const vault = randomBytes(32).toString("base64");
  try {
    await api.db.insert(authSchema.user).values(owner);
    const workspaces = workspaceService(api, owner);
    const workspaceId = (await workspaces.createWorkspace("Writing")).id;
    const projectId = (await workspaces.createProject(workspaceId, "Languages"))
      .id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    const hostname = new URL(url).hostname;
    await site.add({ url });
    await site.issue({ hostname, method: "dns" });
    await admin.db
      .update(challenges)
      .set({ verifiedAt: new Date() })
      .where(eq(challenges.projectId, projectId));
    const setup = articleRepository(
      owner.id,
      url,
      32,
      "/articles/{slug}",
      true,
    );
    setup.repositoryReview.inspection!.preview = {
      status: "complete",
      id: randomUUID(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      captures: [],
    };
    await admin.db
      .update(siteProfiles)
      .set({ setup })
      .where(eq(siteProfiles.projectId, projectId));
    await admin.db.insert(inventories).values({
      ...scope,
      url,
      snapshot: inventory(),
      exclusions: [],
      profile,
      profileLocked: true,
      nextAt: null,
    });
    for (const supplier of new Set([
      "dataforseo",
      defaultAutomationModel.supplier,
      defaultUtilityModel.supplier,
    ] as const))
      await projectCredential(
        api,
        owner,
        workspaceId,
        projectId,
        supplier,
        vault,
      );

    const ideaId = randomUUID();
    await admin.db.insert(contentIdeas).values({
      ...scope,
      id: ideaId,
      site: url,
      title: "Practice between lessons",
      keyword: "practice between lessons",
      source: "owner",
      status: "approved",
    });
    const templates = pageTemplateService(api, owner, scope);
    const template = starterTemplate("audience", "en");
    await templates.change({ action: "approve", template });
    const content = contentService(api, owner, scope, vault);
    expect((await content.dashboard()).nextId).toBe(ideaId);
    const command = {
      action: "check",
      ideaId,
      format: template.format,
    } as const;
    await expect(
      content.change({ ...command, ideaId: randomUUID() }),
    ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
    await content.change(contentCommand.parse(command));
    const id = await tenant(api, owner).scoped(
      workspaceId,
      projectId,
      "write",
      async (tx) => {
        const state = await contentState(
          tx,
          scope,
          owner.id,
          vault,
          new Date(),
          null,
        );
        expect(state.first?.id).toBe(ideaId);
        return enqueueArticle(
          tx,
          state,
          { ...state.first!, status: "scheduled" },
          null,
        );
      },
    );
    const service = articleService(api, owner, scope, vault);
    const first = await service.detail(id);
    expect(first).toMatchObject({
      format: "audience",
      currentTemplateVersion: 1,
      template: {
        version: 1,
        sections: template.sections,
        voice: template.voice,
      },
      writing: { examples: [] },
    });
    expect(first.writing).not.toHaveProperty("siteCopy");
    await templates.change({
      action: "approve",
      template: { ...template, version: 1, voice: "Use a formal tone." },
    });
    const next = await service.detail(id);
    expect(next.currentTemplateVersion).toBe(2);
    expect(next.template).toEqual(first.template);
    expect(next.receipts).toBeEmpty();
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});
