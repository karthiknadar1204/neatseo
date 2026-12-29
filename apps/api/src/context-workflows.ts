import type { Inngest } from "inngest";
import { resourceId } from "@repo/contracts";
import {
  claimContext,
  dueContext,
  finishContext,
  type Database,
} from "@repo/db";
import { readContext } from "./context-composio";

export function contextWorkflows(
  client: Inngest,
  database: Database,
  key: string | undefined,
  env: Record<string, string | undefined>,
) {
  const name = "neatseo/context.requested";
  const request = (sourceId: string) => ({ name, data: { sourceId } });
  const recover = client.createFunction(
    {
      id: "business-context-recovery",
      triggers: [{ cron: "* * * * *" }],
      retries: 2,
    },
    async ({ step }) => {
      if (!key) return;
      const due = await step.run("due-sources", async () =>
        (await dueContext(database)).map((row) => row.sourceId),
      );
      if (due.length) await step.sendEvent("resume", due.map(request));
    },
  );
  const worker = client.createFunction(
    {
      id: "business-context-sync",
      triggers: [{ event: name }],
      retries: 2,
      concurrency: { limit: 1, key: "event.data.sourceId" },
    },
    async ({ step, event }) => {
      const id = resourceId.parse(event.data.sourceId);
      await step.run("read-selected-location", async () => {
        if (!key) return;
        const [job] = await dueContext(database, id);
        if (!job) return;
        const lease = await claimContext(database, job, key);
        if (!lease) return;
        const { userId, accountId } = lease.connection;
        const result = await readContext(
          env,
          lease.provider,
          lease.url,
          userId,
          accountId,
          {
            drive: lease.connection.drive,
            cursor: lease.cursor,
            descendants: lease.descendants,
          },
        );
        await finishContext(database, lease, result, key);
        return { status: result.status };
      });
    },
  );
  return {
    worker,
    recover,
    dispatch: async (id: string) => {
      await client.send(request(id));
    },
  };
}
