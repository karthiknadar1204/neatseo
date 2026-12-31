import { redirect } from "next/navigation";
import { Cable } from "lucide-react";
import type { Project } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { request } from "../api";
import { permissionTitle } from "../../agents/permissions";
import { time } from "../providers/format";
import { Revoke, Setup, History, type HistoryPage } from "./actions";

type Connection = {
  id: string;
  clientName: string;
  resource: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export function agentSettings(workspaceId: string, projectId: string) {
  return request(
    "/api/v1/agents?" + new URLSearchParams({ workspaceId, projectId }),
  );
}

export async function Agents({
  project,
  workspaceId,
  response,
}: {
  project: Project;
  workspaceId: string;
  response: Response | null;
}) {
  const scope = { workspaceId, projectId: project.id };
  const name = project.company || project.name;
  if (!response) redirect("/");
  if (!response.ok)
    return (
      <p role="alert">
        Unable to load agent connections. Refresh to try again.
      </p>
    );
  const { grants, ...history }: { grants: Connection[] } & HistoryPage =
    await response.json();
  const now = new Date().getTime();

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <header className="grid gap-1">
        <h1>Developer access</h1>
        <p className="text-sm text-muted-foreground">
          Manage research, articles and publishing for {name} from your
          terminal, app or coding agent.
        </p>
      </header>
      <Setup projectId={project.id} website={name} />
      <section
        aria-label="Connected clients"
        className="grid min-w-0 grid-cols-1 gap-3"
      >
        <h2>Connected clients</h2>
        <Card className="gap-0 divide-y py-0">
          {!grants.length && (
            <p className="flex items-center gap-2 p-5 text-[13px] text-muted-foreground">
              <Cable size={16} aria-hidden />
              No clients connected to {name} yet.
            </p>
          )}
          {grants.map((grant) => {
            const status = grant.revokedAt
              ? "Revoked"
              : Date.parse(grant.expiresAt) <= now
                ? "Expired"
                : "Active";
            return (
              <div
                key={grant.id}
                id={"grant-" + grant.id}
                className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3 p-4 target:bg-accent"
              >
                <div className="grid min-w-0 flex-1 basis-60 gap-2 wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>
                      <bdi>{grant.clientName}</bdi>
                    </strong>
                    <Badge
                      variant="secondary"
                      className={
                        status === "Active"
                          ? "bg-chart-3/10 text-chart-3"
                          : "text-muted-foreground"
                      }
                    >
                      {status}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                    <span className="mr-1 text-muted-foreground">
                      {grant.resource.endsWith("/api/mcp") ? "MCP" : "REST API"}
                    </span>
                    {grant.scopes.map((scope) => (
                      <Badge
                        variant="outline"
                        key={scope}
                        className="h-auto max-w-full whitespace-normal break-words"
                      >
                        {permissionTitle(scope)}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {grant.lastUsedAt
                      ? "Last used " + time(grant.lastUsedAt)
                      : "Connected " + time(grant.createdAt)}
                    {" · "}
                    {grant.revokedAt
                      ? "Revoked " + time(grant.revokedAt)
                      : (status === "Active" ? "Expires " : "Expired ") +
                        time(grant.expiresAt)}
                  </p>
                </div>
                {status === "Active" && (
                  <Revoke {...scope} id={grant.id} name={grant.clientName} />
                )}
              </div>
            );
          })}
        </Card>
      </section>
      <History
        key={project.id + history.activity[0]?.id}
        scope={scope}
        initial={history}
      />
    </div>
  );
}
