import { Hono } from "hono";
import { discoveryService, WorkspaceError, type Database } from "@repo/db";
import {
  discoveryCommand,
  resourceId,
  type CurrentUser,
  type DiscoveryCommand,
} from "@repo/contracts";
import { id, json } from "./validation";
import type { WorkflowControl } from "./workflows";

export async function changeDiscovery(
  service: ReturnType<typeof discoveryService>,
  control: WorkflowControl | undefined,
  projectId: string,
  command: DiscoveryCommand,
) {
  if (command.action !== "scan" && command.action !== "expand")
    return service.change(command);
  await service.requireOwner();
  if (!control?.discovery || (await control.health()) !== "ready")
    throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
  const result = await service.change(command);
  await control.discovery(projectId).catch(() => undefined);
  return result;
}
export function discoveryRoutes(
  database: Database,
  vault: string | undefined,
  control: WorkflowControl | undefined,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      discovery: ReturnType<typeof discoveryService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "discovery",
      discoveryService(
        database,
        c.var.actor,
        { workspaceId: c.var.workspaceId, projectId },
        vault,
      ),
    );
    return next();
  });
  api.get("/", async (c) => c.json(await c.var.discovery.dashboard()));
  api.post("/", json(discoveryCommand), async (c) =>
    c.json(
      await changeDiscovery(
        c.var.discovery,
        control,
        c.var.projectId,
        c.req.valid("json"),
      ),
    ),
  );
  return api;
}
