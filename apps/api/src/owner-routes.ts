import { Hono } from "hono";
import { z } from "zod";
import { resourceId, type CurrentUser } from "@repo/contracts";
import { setupService, type Database } from "@repo/db";
import {
  changePage,
  ownerCommand,
  ownerInventory,
  readPage,
} from "./owner-pages";
import { id, json } from "./validation";
import type { WorkflowControl } from "./workflows";

export function ownerRoutes(
  database: Database,
  _vault: string | undefined,
  control: WorkflowControl | undefined,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      service: ReturnType<typeof setupService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "service",
      setupService(database, c.var.actor, {
        workspaceId: c.var.workspaceId,
        projectId,
      }),
    );
    c.header("Cache-Control", "private, no-store");
    return next();
  });
  api.get("/", async (c) => c.json(await ownerInventory(c.var.service)));
  api.post("/", json(z.union([readPage, changePage])), async (c) =>
    c.json(
      await ownerCommand(
        c.var.service,
        {
          workspaceId: c.var.workspaceId,
          projectId: c.var.projectId,
          ownerId: c.var.actor.id,
        },
        control,
        c.req.valid("json"),
        process.env,
      ),
    ),
  );
  return api;
}
