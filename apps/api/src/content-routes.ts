import { Hono } from "hono";
import {
  articleCommand,
  dashboardContentCommand,
  pageTemplateCommand,
  pageTemplatePreview,
  queueImprovement,
  resourceId,
  type CurrentUser,
  type ContentCommand,
  type ArticleCommand,
} from "@repo/contracts";
import {
  articleService,
  contentService,
  pageTemplateService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import { liveScreenshot } from "./live-screenshot";
import { id, json, providerTraceQuery } from "./validation";
import type { WorkflowControl } from "./workflows";

export async function requestImprovement(
  service: ReturnType<typeof contentService>,
  control: WorkflowControl | undefined,
  projectId: string,
  input: Parameters<ReturnType<typeof contentService>["queueImprovement"]>[0],
) {
  const state = await service.queueImprovement(input);
  if (state.schedule.nextCheck)
    await control?.content?.(projectId).catch(() => undefined);
  return state;
}
export async function changeArticle(
  service: ReturnType<typeof articleService>,
  control: WorkflowControl | undefined,
  projectId: string,
  input: ArticleCommand,
) {
  const dispatch =
    "build" in input
      ? input.action === "stop-auto-merge"
        ? undefined
        : control?.publication
      : input.action === "implement" || input.action === "approve"
        ? control?.native
        : control?.article;
  const needsWorker =
    ("build" in input && input.action !== "stop-auto-merge") ||
    [
      "start",
      "resume",
      "verify",
      "rewrite",
      "implement",
      "generate-draft",
    ].includes(input.action);
  if (needsWorker && (!dispatch || (await control?.health()) !== "ready"))
    throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
  const state = await service.change(input);
  if (needsWorker || input.action === "approve")
    await dispatch?.(projectId).catch(() => undefined);
  return state;
}
export async function changeContent(
  service: ReturnType<typeof contentService>,
  control: WorkflowControl | undefined,
  projectId: string,
  input: ContentCommand,
) {
  const needsWorker =
    ["suggest", "check", "write-now", "retry"].includes(input.action) ||
    (input.action === "settings" && (input.enabled || input.refill));
  if (
    needsWorker &&
    (!control?.content || (await control.health()) !== "ready")
  )
    throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
  const state = await service.change(input);
  if (state.schedule.nextCheck)
    await control?.content?.(projectId).catch(() => undefined);
  return state;
}
export async function articleCapture(
  service: ReturnType<typeof articleService>,
  control: WorkflowControl | undefined,
  articleId: string,
  build: string,
  index: string,
) {
  const data = await service.detail(articleId);
  const preview = data.implementation;
  if (
    !preview ||
    preview.id !== build ||
    !["ready", "failed"].includes(preview.status) ||
    !preview.expiresAt ||
    Date.parse(preview.expiresAt) <= Date.now() ||
    !/^\d{1,2}$/.test(index) ||
    !preview.captures[Number(index)]
  )
    return null;
  const bytes = await control?.capture?.(build, Number(index));
  return bytes ?? null;
}

export async function contentOverview(
  service: ReturnType<typeof contentService>,
  control: WorkflowControl | undefined,
  githubConfigured: boolean,
) {
  return service.overview({
    githubConfigured,
    workflowsReady: !!control?.setup && (await control.health()) === "ready",
  });
}

export function contentRoutes(
  database: Database,
  vault: string | undefined,
  control: WorkflowControl | undefined,
  githubConfigured: boolean,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      articles: ReturnType<typeof articleService>;
      templates: ReturnType<typeof pageTemplateService>;
      content: ReturnType<typeof contentService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    const scope = { workspaceId: c.var.workspaceId, projectId };
    c.set("templates", pageTemplateService(database, c.var.actor, scope));
    c.set("content", contentService(database, c.var.actor, scope, vault));
    c.set("articles", articleService(database, c.var.actor, scope, vault));
    return next();
  });
  api.get("/topics/:id", async (c) =>
    c.json(await c.var.content.evidence(id(c.req.param("id"), resourceId))),
  );
  api.get("/improvements", async (c) =>
    c.json(await c.var.content.improvements()),
  );
  api.post("/improvements", json(queueImprovement), async (c) => {
    return c.json(
      await requestImprovement(
        c.var.content,
        control,
        c.var.projectId,
        c.req.valid("json"),
      ),
    );
  });
  api.get("/overview", async (c) =>
    c.json(await contentOverview(c.var.content, control, githubConfigured)),
  );
  api.get("/templates", async (c) => c.json(await c.var.templates.list()));
  api.post("/templates/preview", json(pageTemplatePreview), async (c) =>
    c.json(await c.var.templates.preview(c.req.valid("json"), vault)),
  );
  api.post("/templates", json(pageTemplateCommand), async (c) =>
    c.json(await c.var.templates.change(c.req.valid("json"))),
  );
  api.get("/articles", async (c) => {
    const { articles } = c.var;
    return c.json(
      c.req.query("scope") === "library"
        ? await articles.library()
        : await articles.dashboard(),
    );
  });
  api.get("/articles/:id", async (c) =>
    c.json(await c.var.articles.detail(id(c.req.param("id"), resourceId))),
  );
  api.get("/articles/:id/trace", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(
      await c.var.articles.trace(
        id(c.req.param("id"), resourceId),
        providerTraceQuery(c.req.query()),
      ),
    );
  });
  api.get("/articles/:id/live-screenshot", async (c) => {
    const target = await c.var.articles.livePreview(
      id(c.req.param("id"), resourceId),
    );
    const shot = await liveScreenshot(
      c.var.projectId,
      target,
      c.req.query("refresh") === "1",
    );
    c.header("Cache-Control", "private, no-store");
    return c.json({ shot });
  });
  api.get("/articles/:id/performance", async (c) =>
    c.json(await c.var.articles.performance(id(c.req.param("id"), resourceId))),
  );
  api.get("/articles/:id/implementation/:build/:index", async (c) => {
    const { build, index } = c.req.param();
    const bytes = await articleCapture(
      c.var.articles,
      control,
      id(c.req.param("id"), resourceId),
      build,
      index,
    );
    if (!bytes) return c.notFound();
    return new Response(new Uint8Array(Buffer.from(bytes, "base64")), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  api.post("/articles", json(articleCommand), async (c) => {
    return c.json(
      await changeArticle(
        c.var.articles,
        control,
        c.var.projectId,
        c.req.valid("json"),
      ),
    );
  });
  api.get("/", async (c) => c.json(await c.var.content.dashboard()));
  api.post("/", json(dashboardContentCommand), async (c) => {
    return c.json(
      await changeContent(
        c.var.content,
        control,
        c.var.projectId,
        c.req.valid("json"),
      ),
    );
  });
  return api;
}
