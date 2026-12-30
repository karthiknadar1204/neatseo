import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  contentCommand,
  dashboardContentCommand,
  defaultAutomationModel,
  defaultUtilityModel,
  judgeAnswers,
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
import { changeOutline } from "../src/article-outline-review";
import { articleFormat, enqueueArticle } from "../src/article-input";
import { applyFormat, articleFormatTask } from "../src/format-selection";
import { contentState } from "../src/content-view";
import { ownerContext } from "../src/owner-context";
import { ownerRewriteTask } from "../src/owner-rewrite";
import {
  articleRuns,
  challenges,
  contentIdeas,
  inventories,
  siteProfiles,
} from "../src/schema";
import { tenant } from "../src/tenant";
import { articleRepository } from "./article-fixture";
import { inventory, profile, url } from "./inventory-fixture";
import { projectCredential } from "./project-credential";

test("published comparisons and audience pages retain their checks on updates", () => {
  for (const archetype of ["comparison", "audience"] as const)
    expect(
      articleFormat({
        selected: "guide",
        known: { format: null, archetype },
      }),
    ).toBe(archetype);
});

test("the queue preserves verified page formats, pinned template versions and repository constraints", async () => {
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
    const service = articleService(api, owner, scope, vault);
    expect((await content.dashboard()).nextId).toBe(ideaId);
    const rollback = new Error("Discard the trial enqueue");
    await expect(
      tenant(api, owner).scoped(workspaceId, projectId, "write", async (tx) => {
        const state = await contentState(
          tx,
          scope,
          owner.id,
          vault,
          new Date(),
          null,
        );
        const trial = await enqueueArticle(
          tx,
          state,
          { ...state.first!, status: "scheduled" },
          null,
        );
        const [run] = await tx
          .select({ input: articleRuns.input, context: articleRuns.context })
          .from(articleRuns)
          .where(eq(articleRuns.id, trial));
        expect(run?.input.format).toBeUndefined();
        expect(run?.input.template).toBeUndefined();
        expect(run?.context.formatOptions).toMatchObject({
          guide: { format: "guide", version: 0, language: "en" },
          landing: { format: "landing", language: "en" },
        });
        const { formatOptions, ...context } = run!.context;
        const task = articleFormatTask(run!.input);
        const decision = judgeAnswers(task.questions, {
          format: { choice: "landing" },
        });
        const input = applyFormat(run!.input, formatOptions!, decision.answers);
        await tx
          .update(articleRuns)
          .set({ status: "running" })
          .where(eq(articleRuns.id, trial));
        await expect(
          tx.transaction((attempt) =>
            attempt
              .update(articleRuns)
              .set({
                input: { ...input, keyword: "different topic" },
                context,
                status: "queued",
              })
              .where(eq(articleRuns.id, trial))
              .execute(),
          ),
        ).rejects.toMatchObject({ cause: { code: "23514" } });
        const [selected] = await tx
          .update(articleRuns)
          .set({ input, context, status: "queued" })
          .where(eq(articleRuns.id, trial))
          .returning();
        expect(selected?.input.template).toEqual(formatOptions!.landing);
        expect(selected?.context.formatOptions).toBeUndefined();
        await expect(
          tx
            .update(articleRuns)
            .set({ input: { ...input, keyword: "different topic" } })
            .where(eq(articleRuns.id, trial))
            .execute(),
        ).rejects.toMatchObject({ cause: { code: "23514" } });
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    const guide = starterTemplate("guide", "en");
    const name = "Explanatory";
    const save = { action: "save", name, template: guide } as const;
    const draft = await templates.named(save);
    expect(draft.library?.entries[0]?.versions[0]).toMatchObject({
      approvedAt: null,
      version: 1,
    });
    await expect(templates.named(save)).rejects.toMatchObject({
      code: "TEMPLATE_CHANGED",
    });
    const choose = {
      action: "default",
      name,
      language: "en",
      version: 1,
      previous: null,
    } as const;
    await expect(templates.named(choose)).rejects.toMatchObject({
      code: "TEMPLATE_CHANGED",
    });
    await templates.named({
      action: "approve",
      name,
      language: "en",
      version: 1,
    });
    await templates.named(choose);
    await expect(templates.named(choose)).rejects.toMatchObject({
      code: "TEMPLATE_CHANGED",
    });
    await templates.named({
      ...save,
      template: {
        ...guide,
        version: 1,
        voice: "Give one example per section.",
      },
    });
    await templates.named({
      action: "approve",
      name,
      language: "en",
      version: 2,
    });
    for (const explicit of [false, true]) {
      await expect(
        tenant(api, owner).scoped(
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
            const runId = await enqueueArticle(
              tx,
              state,
              { ...state.first!, status: "scheduled" },
              null,
              undefined,
              { outlineOnly: true, ...(explicit && { name, version: 2 }) },
            );
            const [row] = await tx
              .select()
              .from(articleRuns)
              .where(eq(articleRuns.id, runId));
            expect(row?.input.template).toMatchObject({
              name,
              version: explicit ? 2 : 1,
              choice: explicit ? "explicit" : "default",
            });
            expect(row?.context).toMatchObject({
              draftOnly: true,
              outlineReview: { approvedAt: null, history: [] },
            });
            const sections = guide.sections.map((heading) => ({
              heading,
              format: "prose",
              outcome: "Follow the step",
              factIds: ["S1"],
            }));
            const plan = {
              archetype: "tutorial" as const,
              mode: "new" as const,
              targetUrl: null,
              slug: "practice",
              title: "A practice guide",
              description: "Practice more often.",
              introduction: "Follow a schedule.",
              reader: "Students",
              angle: "Practice after class",
              intent: ["Plan"],
              targetWords: 900,
              sections,
              gain: {
                type: "decision_rule",
                where: sections[0]!.heading,
                backedBy: ["S1"],
              },
              layout: { summary: false, table: false, faq: false },
              reviews: [],
              faq: [],
            };
            const evidence = {
              keyword: "practice",
              intent: "plan",
              facts: [],
              sources: [],
              peopleAlsoAsk: [],
              relatedSearches: [],
              coverage: [],
              medianWords: 900,
              grounding: "inventory" as const,
              site: {
                name: "School",
                url,
                about: "Practice",
                tone: "Direct",
                ownerFacts: [],
                rivals: [],
                pages: [
                  {
                    url,
                    title: "Practice",
                    n: 1,
                    why: "Source",
                    snippet: "Schedule a lesson",
                    says: [],
                  },
                ],
                queries: [],
                alreadyRanks: null,
              },
              unread: [],
              retrievedAt: new Date().toISOString(),
              organic: [],
            };
            const read = async () =>
              (
                await tx
                  .select()
                  .from(articleRuns)
                  .where(eq(articleRuns.id, runId))
              )[0]!;
            await tx
              .update(articleRuns)
              .set({
                status: "paused",
                nextAt: null,
                stage: "write",
                plan,
                evidence,
              })
              .where(eq(articleRuns.id, runId));
            const pending = await read();
            await expect(
              changeOutline(
                tx,
                scope,
                pending,
                { action: "generate" },
                pending.updatedAt.toISOString(),
              ),
            ).rejects.toMatchObject({ code: "TEMPLATE_OUTLINE" });
            await changeOutline(
              tx,
              scope,
              pending,
              { action: "approve-outline" },
              pending.updatedAt.toISOString(),
            );
            const approved = await read();
            expect(approved.nextAt).toBeNull();
            await expect(
              changeOutline(
                tx,
                scope,
                approved,
                { action: "generate" },
                pending.updatedAt.toISOString(),
              ),
            ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
            await changeOutline(
              tx,
              scope,
              approved,
              {
                action: "edit-outline",
                sections: sections.map((s) => ({
                  ...s,
                  outcome: "Record the result",
                })),
              },
              approved.updatedAt.toISOString(),
            );
            const edited = await read();
            expect(edited.context.outlineReview?.history).toEqual([plan]);
            expect(edited.context.outlineReview?.approvedAt).toBeNull();
            await changeOutline(
              tx,
              scope,
              edited,
              { action: "approve-outline" },
              edited.updatedAt.toISOString(),
            );
            const ready = await read();
            await changeOutline(
              tx,
              scope,
              ready,
              { action: "generate", mode: "batch" },
              ready.updatedAt.toISOString(),
            );
            expect(await read()).toMatchObject({
              status: "queued",
              context: { settings: { mode: "batch" }, draftOnly: true },
            });
            throw rollback;
          },
        ),
      ).rejects.toBe(rollback);
    }
    await templates.named({
      action: "default",
      name: null,
      language: "en",
      version: 0,
      previous: { name, version: 1 },
    });
    for (const format of ["comparison", "audience"] as const) {
      await admin.db
        .update(contentIdeas)
        .set({
          verification: {
            format,
            owner: owner.id,
            authorization: null,
            request: randomUUID(),
          },
        })
        .where(eq(contentIdeas.id, ideaId));
      await expect(
        content.change({ action: "check", ideaId, format: "guide" }),
      ).rejects.toMatchObject({ code: "TOPIC_FORMAT_DISABLED" });
      await expect(
        service.change({
          action: "start",
          ideaId,
          format: "guide",
          target: url,
        }),
      ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
    }
    await admin.db
      .update(contentIdeas)
      .set({ verification: null })
      .where(eq(contentIdeas.id, ideaId));
    const command = {
      action: "check",
      ideaId,
      format: template.format,
    } as const;
    const manual = { action: "write-now", ideaId } as const;
    expect(contentCommand.safeParse(manual).success).toBeFalse();
    for (const draftOnly of [false, true]) {
      expect(
        contentCommand.safeParse({ ...manual, direction: { draftOnly } })
          .success,
      ).toBe(draftOnly);
    }
    expect(
      dashboardContentCommand.safeParse({ action: "write-now" }).success,
    ).toBeFalse();
    await expect(
      content.change({ ...manual, ideaId: randomUUID() }),
    ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
    const settings = {
      action: "settings",
      enabled: true,
      quietDays: [new Date().getUTCDay()],
      articlesPerWeek: 1,
      refill: false,
    } as const;
    const before = await content.change({
      ...settings,
      quietDays: [...settings.quietDays],
    });
    expect(before.schedule.canWriteNow).toBeTrue();
    const requested = await content.change(
      dashboardContentCommand.parse(manual),
    );
    expect(requested.schedule).toMatchObject({
      busy: true,
      canWriteNow: false,
      quietDays: settings.quietDays,
      articlesPerWeek: 1,
      nextAt: before.schedule.nextAt,
    });
    const [stored] = await admin.db
      .select({ content: siteProfiles.content })
      .from(siteProfiles)
      .where(eq(siteProfiles.projectId, projectId));
    expect(stored?.content?.check).toMatchObject({
      manual: true,
      writeNow: true,
      page: { ideaId },
    });
    await expect(content.change(manual)).rejects.toMatchObject({
      code: "CONTENT_CHANGED",
    });
    await content.change({ action: "pause" });
    await expect(content.change(manual)).rejects.toMatchObject({
      code: "CONTENT_CHANGED",
    });
    await content.change({
      action: "settings",
      enabled: false,
      quietDays: [],
      articlesPerWeek: 1,
      refill: false,
    });
    await content.change({ action: "resume" });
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
        expect(state.config.check?.writeNow).toBeUndefined();
        return enqueueArticle(
          tx,
          state,
          { ...state.first!, status: "scheduled" },
          null,
        );
      },
    );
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
    expect(next.destinationProposal).toBeNull();
    const slug = "practice-between-lessons";
    await admin.db
      .update(articleRuns)
      .set({
        plan: {
          archetype: "audience",
          mode: "edit",
          targetUrl: new URL("/courses/" + slug, url).href,
          slug,
          title: "Practice between lessons",
          description: "Use short breaks between meetings to practice.",
          introduction: "Schedule each exercise around your meetings.",
          reader: "Office workers",
          angle: "Time between meetings",
          intent: ["Plan practice"],
          targetWords: 900,
          sections: template.sections.map((heading) => ({
            heading,
            outcome: "Use short breaks",
            format: "prose",
            factIds: [],
          })),
          gain: {
            type: "decision_rule",
            where: template.sections[0]!,
            backedBy: [],
          },
          layout: { summary: false, table: false, faq: false },
          reviews: [],
          faq: [],
        },
      })
      .where(eq(articleRuns.id, id));
    expect((await service.detail(id)).destinationProposal).toContain(
      "current address",
    );
    const live = new URL("/courses/" + slug, url).href;
    await admin.db
      .update(articleRuns)
      .set({
        context: sql`jsonb_set(context, '{publication}', ${JSON.stringify({ live: { status: "live", url: live } })}::jsonb)`,
      })
      .where(eq(articleRuns.id, id));
    const original = {
      title: "Practice between lessons",
      description: "Learn on the go.",
      body: "Study in short intervals.",
    };
    const feedback = "Shorten the first paragraph.";
    const latest = await tenant(api, owner).scoped(
      workspaceId,
      projectId,
      "read",
      (tx) =>
        ownerContext(
          tx,
          scope,
          { url: live, path: "content/" + slug + ".md" },
          original,
          feedback,
        ),
    );
    expect(latest.template).toMatchObject({ format: "audience", version: 2 });
    expect(
      ownerRewriteTask(original, feedback, undefined, latest.template),
    ).toMatchObject({
      state: {
        writing: {
          pageSkill: {
            metadata: { format: "audience", version: "2" },
            content: expect.stringContaining("Use a formal tone."),
          },
        },
      },
    });
    await admin.db
      .update(articleRuns)
      .set({ context: sql`context - 'publication'` })
      .where(eq(articleRuns.id, id));
    const inspection = setup.repositoryReview.inspection!;
    inspection.implementation!.articles.pattern = "/courses/{slug}";
    await admin.db
      .update(siteProfiles)
      .set({ setup })
      .where(eq(siteProfiles.projectId, projectId));
    expect((await service.detail(id)).destinationProposal).toBeNull();
    inspection.proposal = "Choose an editable route for language courses.";
    await admin.db
      .update(siteProfiles)
      .set({ setup })
      .where(eq(siteProfiles.projectId, projectId));
    expect((await service.detail(id)).destinationProposal).toBe(
      inspection.proposal,
    );
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});
