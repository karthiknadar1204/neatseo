import { wakeWriter } from "./setup-github-client";
import { ownerCommand } from "./owner-pages";
import { documentDigest } from "./native/owner-document";
import { renderEvidence } from "./site-preview";
import { verifyPublication } from "./publication/verify";
import { advancePublication } from "./publication";
import { repairPublication } from "./publication/repair";
import { buildNative, readNativeCapture } from "./native/build";
import { readGoogleConfig } from "@repo/config";
import { resourceId } from "@repo/contracts";
import {
  claimArticle,
  dueArticleProjects,
  dueNativeProjects,
  duePublicationProjects,
  runPublicationJob,
  runNativeJob,
  runArticleJob,
  dueContentProjects,
  setupService,
  NativeFailure,
  WorkspaceError,
  revalidateCitation,
  runContentJob,
  googleService,
  type ContentSource,
  type Database,
} from "@repo/db";
import { confirmZeroImpressions } from "@repo/google";
import type { Inngest } from "inngest";
import {
  readCitationPage,
  readEvidencePage,
} from "worker/article-evidence-fetch";
import * as provider from "worker/keywords";
import { setupGithub } from "./setup-github";
import { googleAccess } from "./setup-google";

export function contentSource(
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
): ContentSource {
  const github = setupGithub(env.BETTER_AUTH_URL ?? "", env);
  const google = readGoogleConfig(env);
  return {
    check: github.check,
    revalidate: (actor, scope, diagnosis) =>
      revalidateCitation(database, actor, scope, diagnosis, (url, language) =>
        readCitationPage(url, language, renderEvidence),
      ),
    async original(actor, scope, url) {
      const row = await ownerCommand(
        setupService(database, actor, scope),
        { ...scope, ownerId: actor.id },
        undefined,
        { action: "read", url },
        env,
      ).catch((error) => {
        if (
          error instanceof WorkspaceError &&
          ["CONTENT_CHANGED", "NATIVE_ROUTE", "NATIVE_REPOSITORY"].includes(
            error.code,
          )
        )
          return null;
        throw error;
      });
      if (
        !row ||
        !("body" in row) ||
        row.rewriting ||
        !["available", "tracked"].includes(row.status)
      )
        return null;
      const { title, description, body } = row;
      return {
        text: { title, description, body },
        digest: documentDigest(row),
      };
    },
    async confirm(actor, scope, { link, articles }) {
      const store = googleService(
        database,
        actor,
        scope.workspaceId,
        scope.projectId,
        vault,
      );
      const matched = await googleAccess(
        store,
        google,
        link.grantId,
        "search",
        false,
        (token) => confirmZeroImpressions(token, link.property, articles),
      );
      return matched.length === 3;
    },
  };
}
export function contentWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
) {
  const eventName = "neatseo/content.requested";
  const source = contentSource(database, vault, env);
  const event = (projectId: string) => ({
    name: eventName,
    data: { projectId },
  });
  const articleName = "neatseo/article.requested";
  const articleEvent = (projectId: string) => ({
    name: articleName,
    data: { projectId },
  });
  const nativeEvent = (projectId: string) => ({
    name: "neatseo/native.requested",
    data: { projectId },
  });
  const publicationName = "neatseo/publication.requested";
  const publicationEvent = (projectId: string) => ({
    name: publicationName,
    data: { projectId },
  });
  const publication = client.createFunction(
    {
      id: "content-publication",
      triggers: [{ event: publicationName }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ step, event }) => {
      if (!vault) return;
      const projectId = resourceId.parse(event.data.projectId);
      const more = await step.run("reconcile", () =>
        runPublicationJob(database, vault, projectId, async (input) => {
          if (input.action === "verify-live")
            return verifyPublication(input, database, vault, env);
          let checked = false;
          let landing: unknown;
          const guard = async () => {
            const { citation, memo } = input;
            if (citation && (!checked || landing !== memo.landing)) {
              if (!source.revalidate)
                throw new NativeFailure(
                  "Check the cited evidence before changing the repository.",
                );
              const problem = await source.revalidate(
                citation.actor,
                citation.scope,
                citation.diagnosis,
              );
              if (problem) throw new NativeFailure(problem);
              checked = true;
              landing = memo.landing;
            }
            await input.guard();
          };
          return advancePublication(
            {
              ...input,
              guard,
              repair: (sha, problems, changed) =>
                repairPublication(
                  { ...input, guard },
                  sha,
                  problems,
                  changed,
                  env,
                ),
            },
            env,
          );
        }),
      );
      if (more)
        await step.sendEvent(
          "continue-publication",
          publicationEvent(projectId),
        );
    },
  );
  const native = client.createFunction(
    {
      id: "content-native",
      triggers: [{ event: "neatseo/native.requested" }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ step, event }) => {
      if (!vault) return;
      const projectId = resourceId.parse(event.data.projectId);
      const more = await step.run("advance", () =>
        runNativeJob(database, vault, projectId, (input) =>
          buildNative(input, env),
        ),
      );
      if (more) await step.sendEvent("continue-build", nativeEvent(projectId));
      else {
        const pending = await step.run("pending-publication", () =>
          duePublicationProjects(database, projectId),
        );
        if (pending.length)
          await step.sendEvent(
            "start-publication",
            publicationEvent(projectId),
          );
      }
    },
  );
  const article = client.createFunction(
    {
      id: "content-article",
      triggers: [{ event: articleName }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ step, event: request }) => {
      if (!vault) return;
      const projectId = resourceId.parse(request.data.projectId);
      const lease = await step.run("claim-article", () =>
        claimArticle(database, projectId),
      );
      const result = await step.run("advance", () =>
        runArticleJob(
          database,
          vault,
          projectId,
          provider,
          (url, language) => readEvidencePage(url, language, renderEvidence),
          source,
          (repo, projectId, taskId) => wakeWriter(env, repo, projectId, taskId),
          lease,
        ),
      );
      if (result.more)
        await step.sendEvent("continue-article", articleEvent(projectId));
      else {
        const pending = await step.run("pending-native", () =>
          dueNativeProjects(database, projectId),
        );
        if (pending.length)
          await step.sendEvent("start-native", nativeEvent(projectId));
      }
      return result;
    },
  );
  const recover = client.createFunction(
    {
      id: "content-maintenance",
      triggers: [{ cron: "* * * * *" }],
      retries: 2,
    },
    async ({ step }) => {
      if (!vault) return;
      const projects = await step.run("due", () =>
        dueContentProjects(database),
      );
      const articles = await step.run("articles", () =>
        dueArticleProjects(database),
      );
      const builds = await step.run("pending-builds", () =>
        dueNativeProjects(database, null),
      );
      const publications = await step.run("pending-publications", () =>
        duePublicationProjects(database, null),
      );
      if (publications.length)
        await step.sendEvent("publish", publications.map(publicationEvent));
      if (builds.length) await step.sendEvent("build", builds.map(nativeEvent));
      if (articles.length)
        await step.sendEvent("write", articles.map(articleEvent));
      if (projects.length) await step.sendEvent("wake", projects.map(event));
    },
  );
  const worker = client.createFunction(
    {
      id: "content-schedule",
      triggers: [{ event: eventName }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ step, event: request }) => {
      if (!vault) return;
      const projectId = resourceId.parse(request.data.projectId);
      const more = await step.run("select", () =>
        runContentJob(database, vault, projectId, provider, source),
      );
      if (!more) await step.sendEvent("start-article", articleEvent(projectId));
      if (more) {
        await step.sleep("yield", "10s");
        await step.sendEvent("continue", event(projectId));
      }
    },
  );
  return {
    worker,
    publication,
    async dispatchPublication(projectId: string) {
      await client.send(publicationEvent(projectId));
    },
    native,
    async dispatchNative(projectId: string) {
      await client.send(nativeEvent(projectId));
    },
    capture: (id: string, index: number) => readNativeCapture(env, id, index),
    article,
    async dispatchArticle(projectId: string) {
      await client.send(articleEvent(projectId));
    },
    recover,
    async dispatch(projectId: string) {
      await client.send(event(projectId));
    },
  };
}
