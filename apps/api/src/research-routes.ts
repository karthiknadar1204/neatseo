import { Hono } from "hono";
import {
  researchResume,
  researchRun,
  researchSchedule,
  resourceId,
  type CurrentUser,
  type ResearchRequest,
  type ResearchSchedule,
} from "@repo/contracts";
import { researchService, WorkspaceError, type Database } from "@repo/db";
import { id, json, providerTraceQuery } from "./validation";
import type { WorkflowControl } from "./workflows";

type Research = ReturnType<typeof researchService>;
async function worker(service: Research, control: WorkflowControl | undefined) {
  await service.requireOwner();
  if (!control?.research || (await control.health()) !== "ready")
    throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
  return control.research;
}
export async function runResearch(
  service: Research,
  control: WorkflowControl | undefined,
  projectId: string,
  input: ResearchRequest,
) {
  const dispatch = await worker(service, control);
  await service.run(input);
  await dispatch(projectId).catch(() => undefined);
}
export async function resumeResearch(
  service: Research,
  control: WorkflowControl | undefined,
  projectId: string,
  runId: string,
  finishedAt: string,
) {
  const dispatch = await worker(service, control);
  await service.resume(runId, finishedAt);
  await dispatch(projectId).catch(() => undefined);
}
export async function scheduleResearch(
  service: Research,
  control: WorkflowControl | undefined,
  input: ResearchSchedule,
) {
  if (input.enabled) await worker(service, control);
  await service.schedule(input);
}
export function researchRoutes(
  database: Database,
  vault: string | undefined,
  control: WorkflowControl | undefined,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      research: ReturnType<typeof researchService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "research",
      researchService(
        database,
        c.var.actor,
        { workspaceId: c.var.workspaceId, projectId },
        vault,
      ),
    );
    return next();
  });
  api.get("/:id/trace", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(
      await c.var.research.trace(
        id(c.req.param("id"), resourceId),
        providerTraceQuery(c.req.query()),
      ),
    );
  });
  api.get("/", async (c) => {
    const selected = c.req.query("run");
    const runId = selected === undefined ? undefined : id(selected, resourceId);
    return c.json(await c.var.research.dashboard(runId));
  });
  api.post("/run", json(researchRun), async (c) => {
    await runResearch(
      c.var.research,
      control,
      c.var.projectId,
      c.req.valid("json"),
    );
    return c.json({ ok: true });
  });
  api.post("/:id/resume", json(researchResume), async (c) => {
    const runId = id(c.req.param("id"), resourceId);
    await resumeResearch(
      c.var.research,
      control,
      c.var.projectId,
      runId,
      c.req.valid("json").finishedAt,
    );
    return c.json({ ok: true });
  });
  api.post("/schedule", json(researchSchedule), async (c) => {
    await scheduleResearch(c.var.research, control, c.req.valid("json"));
    return c.json({ ok: true });
  });
  return api;
}
