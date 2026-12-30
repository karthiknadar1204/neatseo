import type { CurrentUser } from "@repo/contracts";
import { WorkspaceError, type Database } from "@repo/db";
import { z } from "zod";
import type { WorkflowControl } from "./workflows";
import type { agentScopes } from "./agent-oauth";
import type { Reporting } from "./google-routes";

export type AgentContext = {
  database: Database;
  actor: CurrentUser;
  workspaceId: string;
  projectId: string;
  vaultKey: string | undefined;
  reporting: Reporting;
  workflows: WorkflowControl | undefined;
  githubConfigured: boolean;
  github?: import("./setup-github").SetupGithub;
  grantId?: string;
  grantedScopes?: string[];
  channels: { email: boolean; slack: boolean };
};

function defineOperation(
  mode: "read" | "write" | "destructive",
  legacy: boolean,
) {
  return function <T extends z.ZodObject>(
    name: string,
    description: string,
    input: T,
    scope: (typeof agentScopes)[number],
    execute: (context: AgentContext, args: z.output<T>) => Promise<unknown>,
  ) {
    return {
      name,
      write: mode !== "read",
      destructive: mode === "destructive",
      legacy,
      description,
      input,
      scope,
      async run(context: AgentContext, raw: unknown) {
        const args = input.safeParse(raw);
        if (!args.success) throw new WorkspaceError(400, "INVALID_INPUT");
        return execute(context, args.data);
      },
    };
  };
}
export const operation = defineOperation("read", false);
export const mutation = defineOperation("write", false);
export const destructiveMutation = defineOperation("destructive", false);
export const legacyOperation = defineOperation("read", true);
export const legacyMutation = defineOperation("write", true);
export function scope(c: AgentContext) {
  return [c.database, c.actor, c.workspaceId, c.projectId] as const;
}
export const none = z.strictObject({});
export const byId = z.strictObject({ id: z.uuid() });
export const limit = z.coerce.number().int().min(1).max(100).optional();
export const pagination = {
  limit,
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
};
export const page = z.strictObject(pagination);
export function slice<T>(
  all: readonly T[],
  { offset = 0, limit = 25 }: z.output<typeof page>,
) {
  return { rows: all.slice(offset, offset + limit), offset, total: all.length };
}
