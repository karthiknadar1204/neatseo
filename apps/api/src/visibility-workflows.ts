import { randomUUID } from "node:crypto";
import { resourceId } from "@repo/contracts";
import {
  discoverVisibility,
  dueQuestionDiscovery,
  WorkspaceError,
  type Database,
} from "@repo/db";
import type { Inngest } from "inngest";

export function visibilityWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
) {
  const name = "neatseo/visibility.discovery";
  const scan = client.createFunction(
    {
      id: "visibility-question-maintenance",
      triggers: [{ cron: "0 * * * *" }],
      concurrency: 1,
      retries: 2,
    },
    async ({ step }) => {
      if (!vault) return;
      const due = await step.run("due", async () =>
        (await dueQuestionDiscovery(database)).map(({ scheduleId }) => ({
          name,
          data: { scheduleId, requestKey: randomUUID() },
        })),
      );
      if (due.length) await step.sendEvent("dispatch", due);
    },
  );
  const refresh = client.createFunction(
    {
      id: "visibility-discover-questions",
      triggers: [{ event: name }],
      concurrency: { limit: 1, key: "event.data.scheduleId" },
      retries: 2,
    },
    async ({ event, step }) => {
      if (!vault) return;
      const scheduleId = resourceId.parse(event.data.scheduleId);
      const requestKey = resourceId.parse(event.data.requestKey);
      return step.run("suggest", async () => {
        const due = (await dueQuestionDiscovery(database)).find(
          (row) => row.scheduleId === scheduleId,
        );
        if (!due) return { skipped: true };
        const { workspaceId, projectId, actorId } = due;
        try {
          const result = await discoverVisibility(
            database,
            { id: actorId, name: "", email: "" },
            { workspaceId, projectId },
            vault,
            requestKey,
            "refresh",
            scheduleId,
          );
          return {
            questions: result.suggestions.length,
            competitors: result.candidates.length,
          };
        } catch (error) {
          if (
            error instanceof WorkspaceError &&
            error.code === "DISCOVERY_INACTIVE"
          )
            return { skipped: true };
          throw new Error("Visibility question refresh failed", {
            cause: error,
          });
        }
      });
    },
  );
  return [scan, refresh];
}
