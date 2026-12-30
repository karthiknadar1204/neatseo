import { dispatchWorkflows, type dispatchMonitor } from "./dispatch";
import {
  readInngestConfig,
  allowWorkflowRequest,
  jobsRequested,
} from "@repo/config";
import { discoveryWorkflows } from "./discovery-workflows";
import { citationEvent, visibilityWorkflows } from "./visibility-workflows";
import { contextWorkflows } from "./context-workflows";
import { contentWorkflows } from "./content-workflows";
import { researchWorkflows } from "./research-workflows";
import { keywordWorkflows } from "./keyword-workflows";
import { repositoryReader } from "./repository-inspection";
import { ownerWorkflow, type OwnerWork } from "./owner-workflow";
import { setupWorkflows } from "./setup-workflows";
import {
  inventoryWorkflows,
  websiteReader,
  type InventoryControl,
} from "./inventory-workflows";
import { Inngest, NonRetriableError } from "inngest";
import { serve } from "inngest/bun";
import {
  workflowEvent,
  workflowStage,
  type WorkflowEvent,
  type WorkflowHistory,
} from "@repo/contracts";
import {
  dueWorkflows,
  workflowRunner,
  observeWorkflows,
  workflowRevision,
  type WorkflowProvider,
} from "@repo/db";

import type { ApiDatabases } from "./databases";

type Environment = Record<string, string | undefined>;
type Health = WorkflowHistory["service"];
export type WorkflowControl = {
  citation?: (projectId: string) => Promise<void>;
  context?: (sourceId: string) => Promise<void>;
  keywords?: (projectId: string, receiptId?: string) => Promise<void>;
  publication?: (projectId: string) => Promise<void>;
  native?: (projectId: string) => Promise<void>;
  capture?: (id: string, index: number) => Promise<string | null>;
  article?: (projectId: string) => Promise<void>;
  content?: (projectId: string) => Promise<void>;
  research?: (projectId: string) => Promise<void>;
  discovery?: (projectId: string) => Promise<void>;
  owner?: (item: OwnerWork) => Promise<void>;
  setup?: (projectId: string) => Promise<void>;
  inventory?: InventoryControl & { health: () => Promise<Health> };
  health: () => Promise<Health>;
  dispatch: (id?: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
};
const requested = "neatseo/workflow.requested";
const cancelled = "neatseo/workflow.cancelled";
const pulse = "neatseo/workflow.health";
function message(event: WorkflowEvent) {
  return {
    name: requested,
    id: event.id + "-" + event.generation,
    data: event,
  };
}
export function createWorkflows(
  { jobs: database, interactive }: ApiDatabases,
  vault: string | undefined,
  env: Environment,
  provider: WorkflowProvider,
  ...monitors: ReturnType<typeof dispatchMonitor>[]
) {
  const config = readInngestConfig(env);
  const revision = env.BUILD_REVISION;
  if (typeof config === "string" || !revision) {
    const state: Health = typeof config === "string" ? config : "misconfigured";
    const disabled: WorkflowControl = {
      health: async () => state,
      dispatch: async () => {
        throw new Error("Inngest unavailable");
      },
      cancel: async () => {},
    };
    return {
      ...disabled,
      jobs: undefined,
      handle: async (_req: Request) => new Response(null, { status: 503 }),
    };
  }
  const client = new Inngest({ id: "neatseo-workflows", ...config });
  const runner = workflowRunner(database, vault, provider);

  async function dispatch(id?: string) {
    const events = await dueWorkflows(database, id);
    if (events.length) await client.send(events.map(message));
  }
  const worker = client.createFunction(
    {
      id: "project-workflow",
      triggers: [{ event: requested }],
      concurrency: { limit: 1, key: "event.data.resource" },
      cancelOn: [{ event: cancelled, if: "async.data.id == event.data.id" }],
      retries: 4,
      checkpointing: { bufferedSteps: 1, maxRuntime: "5s" },
    },
    async ({ event, step, runId }) => {
      const parsed = workflowEvent.safeParse(event.data);
      if (!parsed.success)
        throw new NonRetriableError("Invalid workflow event");
      const operation = parsed.data;
      for (const stage of workflowStage.options) {
        const next = await step.run(stage, async () => {
          try {
            return await runner.run(operation, runId, stage);
          } catch {
            throw new Error("Workflow step interrupted");
          }
        });
        if (next) {
          await step.sleepUntil(
            "wait-for-provider",
            new Date(Date.parse(next.at) + 1000),
          );
          await step.sendEvent("resume", message(next.event));
          break;
        }
      }
    },
  );
  const recover = client.createFunction(
    {
      id: "workflow-recovery",
      triggers: [{ cron: "* * * * *" }, { event: pulse }],
      retries: 2,
    },
    async ({ step, event }) => {
      await step.run("heartbeat", () => observeWorkflows(database, revision));
      if (event.name === pulse || !vault) return;
      const due = await step.run("due", () => dueWorkflows(database));
      if (due.length) await step.sendEvent("dispatch", due.map(message));
    },
  );
  const inventory = inventoryWorkflows(client, database, vault, {
    ...websiteReader,
    repository: repositoryReader(env),
  });
  const keywords = keywordWorkflows(client, database, vault);
  const content = contentWorkflows(client, database, vault, env);
  const context = contextWorkflows(client, database, vault, env);
  const discovery = discoveryWorkflows(client, database, vault);
  const research = researchWorkflows(client, database, vault, env);
  const owner = ownerWorkflow(client, database, vault, env);
  const setup = setupWorkflows(client, database, vault, env, inventory.control);
  const handler = serve({
    client,
    functions: [
      ...dispatchWorkflows(client, monitors),
      ...visibilityWorkflows(client, database, vault),
      context.worker,
      context.recover,
      worker,
      recover,
      inventory.worker,
      inventory.maintain,
      owner.runner,
      setup.runner,
      setup.recover,
      keywords.worker,
      keywords.recover,
      discovery.worker,
      discovery.recover,
      research.worker,
      research.recover,
      content.article,
      content.native,
      content.publication,
      content.worker,
      content.recover,
    ],
  });
  let lastPulse = 0;
  const health = async (): Promise<Health> => {
    const active = await workflowRevision(interactive, revision);
    if (config.isDev) {
      const url = new URL("/health", config.baseUrl ?? "http://127.0.0.1:8288");
      const res = await fetch(url, {
        signal: AbortSignal.timeout(1500),
        redirect: "error",
      }).catch(() => null);
      await res?.body?.cancel();
      if (!res?.ok) return "offline";
    }
    if (active === revision) return "ready";
    if (Date.now() - lastPulse > 15000) {
      lastPulse = Date.now();
      void client
        .send({ name: pulse, data: {} })
        .catch(() =>
          console.warn(JSON.stringify({ event: "workflow_heartbeat_failed" })),
        );
    }
    return active ? "outdated" : "offline";
  };
  return {
    jobs: async () => {
      await client.send({ name: jobsRequested, data: {} });
    },
    health: vault ? health : async (): Promise<Health> => "misconfigured",
    inventory: { ...inventory.control, health },
    context: context.dispatch,
    citation: async (projectId: string) => {
      await client.send({ name: citationEvent, data: { projectId } });
    },
    owner: owner.dispatch,
    setup: setup.dispatch,
    keywords: keywords.dispatch,
    discovery: discovery.dispatch,
    research: research.dispatch,
    article: content.dispatchArticle,
    native: content.dispatchNative,
    publication: content.dispatchPublication,
    capture: content.capture,
    content: content.dispatch,
    dispatch,
    async cancel(id: string) {
      await client.send({ name: cancelled, id: "cancel-" + id, data: { id } });
    },
    async handle(req: Request) {
      if (!allowWorkflowRequest(req, config.isDev))
        return new Response(null, { status: 404 });
      return handler(req);
    },
  };
}
