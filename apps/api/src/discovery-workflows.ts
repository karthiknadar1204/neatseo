import type { Inngest } from "inngest";
import { resourceId } from "@repo/contracts";
import { dueDiscoveryProjects, runDiscoveryJob, type Database } from "@repo/db";
import * as provider from "worker/keywords";

export function discoveryWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
) {
  const name = "neatseo/discovery.requested";
  const request = (projectId: string) => ({ name, data: { projectId } });
  const recover = client.createFunction(
    { id: "discovery-recovery", triggers: [{ cron: "* * * * *" }], retries: 2 },
    async ({ step }) => {
      const projects = await step.run("due", () =>
        dueDiscoveryProjects(database),
      );
      if (projects.length)
        await step.sendEvent("resume", projects.map(request));
    },
  );
  const worker = client.createFunction(
    {
      id: "autonomous-discovery",
      triggers: [{ event: name }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ event, step }) => {
      const projectId = resourceId.parse(event.data.projectId);
      await step.run("discovery", () =>
        runDiscoveryJob(database, vault, projectId, provider),
      );
    },
  );
  return {
    worker,
    recover,
    async dispatch(projectId: string) {
      await client.send(request(projectId));
    },
  };
}
