import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  authSchema,
  contentService,
  openDatabase,
  pendingSetups,
  setupService,
} from "../src";
import { contentState, initialContent } from "../src/content-view";
import { sourceFor } from "../src/native-plan";
import { matches, type ProviderScope } from "../src/provider-targets";
import { recordLive } from "../src/publication-live";
import { publicationState } from "../src/publication-plan";
import {
  articleRuns,
  contentIdeas,
  keywordMarkets,
  siteProfiles,
} from "../src/schema";
import { required, tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw new Error("Repository reinspection tests require local PostgreSQL");
const api = openDatabase(config);
const admin = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
afterAll(async () => {
  await Promise.all([api.close(), admin.close()]);
});
function fixture(script: string, ...args: string[]) {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/" + script + ".ts",
    ...args,
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}
for (const mode of [
  "manual",
  "scheduled",
  "rebased",
  "unverified-base",
  "research",
  "paused",
  "changed",
  "superseded",
]) {
  test(
    "40 · Verify merged revision and retain rollback for " + mode + " projects",
    async () => {
      const id = randomUUID();
      const actor = {
        id,
        name: "Editor",
        email: id + "@example.org",
        emailVerified: true,
        createdAt: new Date(),
      };
      await api.db.insert(authSchema.user).values(actor);
      try {
        const { workspaceId, projectId }: ProviderScope = fixture(
          "report-data",
          id,
          "sources",
        );
        const scope = { workspaceId, projectId };
        const [article] = fixture(
          "content-data",
          workspaceId,
          projectId,
          "deploying",
          id,
        );
        const service = setupService(api, actor, scope);
        const scheduling = () =>
          tenant(api, actor).scoped(
            workspaceId,
            projectId,
            "read",
            async (tx) => {
              const state = await contentState(
                tx,
                scope,
                actor.id,
                undefined,
                new Date(),
                null,
              );
              return {
                hold: state.timing.hold,
                wake: state.research.site?.contentAt,
              };
            },
          );
        if (mode === "scheduled")
          expect((await scheduling()).hold).toBe(
            "An article is already in progress.",
          );
        const { setup, site } = await service.current();
        const original = required(setup.repository);
        const { job, native } = await tenant(api, actor).scoped(
          workspaceId,
          projectId,
          "write",
          async (tx) => {
            const where = and(
              matches(scope, articleRuns),
              eq(articleRuns.id, article.id),
            );
            const [run] = await tx.select().from(articleRuns).where(where);
            const data = required(run);
            const native = required(data.context.native);
            const job = required(data.context.publication);
            const live = required(job.live);
            if (mode === "rebased" || mode === "unverified-base") {
              job.view.baseSha = randomBytes(20).toString("hex");
              job.view.updates = 1;
              job.view.mergeOrigin =
                mode === "rebased" ? "automatic" : "external";
            }
            live.status = "live";
            live.canonical = live.url;
            if (mode === "research" || mode === "paused") {
              if (mode === "paused")
                await tx
                  .update(siteProfiles)
                  .set({
                    content: {
                      ...initialContent(site, id),
                      pause: {
                        rule: "manual",
                        at: new Date().toISOString(),
                        reason: "Paused by the owner.",
                      },
                    },
                  })
                  .where(matches(scope, siteProfiles));
              await tx.insert(keywordMarkets).values({
                ...scope,
                ...data.input.market,
                research: {
                  enabled: true,
                  owner: id,
                  authorization: randomUUID(),
                  articlesPerWeek: 1,
                  policy: "default",
                },
                researchAt: new Date(),
              });
            } else if (mode !== "manual" && mode !== "superseded") {
              await tx
                .update(siteProfiles)
                .set({
                  content: { ...initialContent(site, id), enabled: true },
                  ...(mode === "changed" && {
                    setup: {
                      ...setup,
                      repository: {
                        ...original,
                        branch: original.branch + "-other",
                      },
                    },
                  }),
                })
                .where(matches(scope, siteProfiles));
            }
            await recordLive(tx, scope, actor, data.id, job, new Date());
            await tx
              .update(articleRuns)
              .set({ context: data.context })
              .where(where);
            if (mode === "superseded") {
              const [published] = await tx
                .select()
                .from(contentIdeas)
                .where(eq(contentIdeas.id, data.ideaId));
              const replacement = randomUUID();
              await tx.insert(contentIdeas).values({
                ...required(published),
                id: replacement,
                status: "approved",
              });
              job.view.status = "rolled-back";
              await recordLive(tx, scope, actor, data.id, job, new Date());
              const items = await tx
                .select()
                .from(contentIdeas)
                .where(matches(scope, contentIdeas));
              expect(items.find((i) => i.id === data.ideaId)?.status).toBe(
                "rejected",
              );
              expect(items.find((i) => i.id === replacement)?.status).toBe(
                "approved",
              );
            }
            return { job, native };
          },
        );
        if (mode === "paused") {
          const deferred = (await service.current()).setup;
          expect(deferred.repository?.sha).toBe(original.sha);
          expect(deferred.githubJob).toBeUndefined();
          await contentService(
            api,
            actor,
            scope,
            randomBytes(32).toString("base64"),
          ).change({ action: "resume" });
        }
        const saved = await service.current();
        const target = required(saved.setup.repository);
        if (
          mode === "manual" ||
          mode === "changed" ||
          mode === "superseded" ||
          mode === "unverified-base"
        ) {
          expect(target.sha).toBe(original.sha);
          expect(saved.setup.githubJob).toBeUndefined();
          return;
        }
        const review = required(saved.setup.githubJob);
        expect(target.sha).toBe(job.view.mergeSha!);
        expect(sourceFor({ url: site, setup: saved.setup }, id)).toBeNull();
        expect(
          (await pendingSetups(api)).filter(
            (row) => row.projectId === projectId && row.review === review,
          ),
        ).toHaveLength(1);
        const prior = required(setup.repositoryReview);
        await expect(
          service.bind(target, {
            expected: target,
            completed: { job: review, review: prior },
          }),
        ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
        const inspection = required(prior.inspection);
        if (mode === "scheduled") {
          await admin.db
            .update(siteProfiles)
            .set({ contentAt: new Date(Date.now() + 3600000) })
            .where(matches(scope, siteProfiles));
          expect((await scheduling()).hold).toBe(
            "An article is already in progress.",
          );
        }
        await service.bind(target, {
          expected: target,
          completed: {
            job: review,
            review: {
              ...prior,
              inspection: {
                ...inspection,
                sha: target.sha,
                preview: {
                  status: "complete",
                  id: review,
                  expiresAt: new Date(Date.now() + 3600000).toISOString(),
                  captures: [],
                },
              },
            },
          },
        });
        const updated = { url: site, setup: (await service.current()).setup };
        expect(sourceFor(updated, id)?.repo.sha).toBe(job.view.mergeSha!);
        if (mode === "scheduled") {
          const state = await scheduling();
          expect(state.hold).not.toBe("An article is already in progress.");
          expect(required(state.wake).getTime()).toBeLessThanOrEqual(
            Date.now(),
          );
        }
        const state = publicationState(
          updated,
          id,
          native,
          job,
          job.view.revision,
          true,
        );
        expect(state.publicationActions).toContain("rollback-pr");
        expect(state.publicationActions).toContain("verify-live");
      } finally {
        await admin.db
          .delete(authSchema.user)
          .where(eq(authSchema.user.id, id));
      }
    },
  );
}
