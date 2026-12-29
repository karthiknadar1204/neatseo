import { Inngest } from "inngest";
import { z } from "zod/mini";
import { memberId, resourceId, setupRepository } from "@repo/contracts";
import { setupActor, setupService, type Database } from "@repo/db";
import { watchOwnerChange } from "./owner-pages";

const item = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
  ownerId: memberId,
  id: resourceId,
  head: setupRepository.shape.sha,
});
export type OwnerWork = z.infer<typeof item>;
const eventName = "neatseo/page.requested";

export function ownerWorkflow(
  client: Inngest,
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
) {
  const runner = client.createFunction(
    {
      id: "live-page-change",
      triggers: [{ event: eventName }],
      concurrency: { limit: 1, key: "event.data.id" },
      retries: 4,
    },
    async ({ event, step }) => {
      const { ownerId, id, head, workspaceId, projectId } = item.parse(
        event.data,
      );
      const rounds = 400;
      for (let i = 0; i <= rounds; i++) {
        const pending = await step.run("inspect-" + i, async () => {
          const actor = await setupActor(database, ownerId);
          if (!actor) return false;
          const service = setupService(database, actor, {
            workspaceId,
            projectId,
          });
          return watchOwnerChange(service, id, head, env, i === rounds, vault);
        });
        if (!pending) return;
        if (pending === "advance") continue;
        await step.sleep("wait-" + i, i < 12 ? "1m" : "2h");
      }
    },
  );
  async function dispatch(data: OwnerWork) {
    await client.send({ name: eventName, data: item.parse(data) });
  }
  return { runner, dispatch };
}
