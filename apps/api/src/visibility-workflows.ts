import { randomUUID } from "node:crypto";
import { readCitationPage } from "worker/article-evidence-fetch";
import { renderEvidence } from "./site-preview";
import { resourceId } from "@repo/contracts";
import {
  discoverVisibility,
  citationProjects,
  prepareCitations,
  runCitationStep,
  dueQuestionDiscovery,
  WorkspaceError,
  type Database,
} from "@repo/db";
import type { Inngest } from "inngest";

export const citationEvent = "neatseo/visibility.citation";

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
  const review = client.createFunction(
    {
      id: "citation-opportunities",
      triggers: [
        { cron: "* * * * *" },
        { event: "neatseo/visibility.analyzed" },
      ],
      concurrency: 1,
      retries: 2,
    },
    async ({ step }) => {
      const due = await step.run("settled-answers", async () =>
        (await citationProjects(database, null)).map((r) => r.projectId),
      );
      if (due.length)
        await step.sendEvent(
          "scan-projects",
          due.map((projectId) => ({
            name: citationEvent,
            data: { projectId },
          })),
        );
    },
  );
  const compare = client.createFunction(
    {
      id: "compare-cited-pages",
      triggers: [{ event: citationEvent }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ event, step }) => {
      const projectId = resourceId.parse(event.data.projectId);
      const work = await step.run("match-runs", async () => {
        const [owner] = await citationProjects(database, projectId);
        if (!owner) return null;
        return {
          owner,
          versions: await prepareCitations(database, owner, vault),
        };
      });
      if (!work) return;
      const read = (url: string, language: string) =>
        readCitationPage(url, language, renderEvidence);
      for (const version of work.versions) {
        const ready = await step.run("read-" + version, () =>
          runCitationStep(database, work.owner, vault, version, "read", read),
        );
        if (ready)
          await step.run("compare-" + version, () =>
            runCitationStep(
              database,
              work.owner,
              vault,
              version,
              "compare",
              read,
            ),
          );
      }
    },
  );
  return [scan, refresh, review, compare];
}
