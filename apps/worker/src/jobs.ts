import {
  pageAudit,
  pageAuditInput,
  resourceId,
  siteRead,
} from "@repo/contracts";
import { Inngest, NonRetriableError } from "inngest";
import { serve } from "inngest/bun";
import {
  allowWorkflowRequest,
  jobsRequested,
  checksRequested,
  readInngestConfig,
  type readWorkerConfig,
} from "@repo/config";
import {
  taskRunner,
  queueOwnershipChecks,
  purgeSiteEvents,
  checkRunner,
  type Database,
} from "@repo/db";
import { processCheck } from "./check-processor";
import { recoverCollection } from "./collection-recovery";
import { importGoogle, type GoogleImport } from "./google";
import { auditPage, checkProof, readWebsite } from "./website";

type Runner = ReturnType<typeof taskRunner>;
type Delivery = Awaited<ReturnType<Runner["leaseDeliveries"]>>[number];
type Config = ReturnType<typeof readWorkerConfig>;
const taskEvents = {
  analysis: "neatseo/summary.requested",
  website: "neatseo/website.requested",
};
const checkEvent = "neatseo/check.requested";
const analyzeEvent = "neatseo/answer.analysis";
const detectionEvent = "neatseo/insights.requested";
const googleEvent = "neatseo/google.import";

function idOf(value: unknown) {
  const id = resourceId.safeParse(value);
  if (!id.success) throw new NonRetriableError("Invalid job ID");
  return id.data;
}

async function processWebsite(runner: Runner, id: string, version: number) {
  const input = await runner.siteInput(id, version);
  if (input === null) return runner.completeSite(id, version, null);
  if (input.kind === "page_audit") {
    const audit = await auditPage(pageAuditInput.parse(input.page));
    return runner.completePage(id, version, pageAudit.parse(audit));
  }
  if (input.kind === "verification") {
    const proof = await checkProof(input);
    return runner.completeSite(id, version, { proof });
  }
  const read = siteRead.parse(await readWebsite(input.url));
  return runner.completeSite(id, version, read);
}

async function processTask(
  runner: Runner,
  queue: Delivery["queue"],
  id: string,
) {
  const version = await runner.claim(id, queue);
  if (version === null) return false;
  try {
    return queue === "website"
      ? await processWebsite(runner, id, version)
      : await runner.completeSummary(id, version);
  } catch {
    await runner.failAttempt(id, version);
    throw new Error("Task attempt failed");
  }
}

export function createJobs(
  database: Database,
  config: Config,
  env: Record<string, string | undefined>,
  google: GoogleImport | undefined,
) {
  const settings = readInngestConfig(env);
  if (typeof settings === "string")
    throw new Error("Worker Inngest " + settings);
  const client = new Inngest({ id: "neatseo-worker", ...settings });
  const runner = taskRunner(database);
  const checks = checkRunner(database);
  const tasks = client.createFunction(
    {
      id: "dispatch-tasks",
      triggers: [{ cron: "* * * * *" }, { event: jobsRequested }],
      concurrency: 1,
      retries: 3,
    },
    async ({ step }) => {
      const leases = await step.run("lease", () => runner.leaseDeliveries());
      if (!leases.length) return;
      await step.sendEvent(
        "deliver",
        leases.map(({ taskId, queue, version }) => ({
          name: taskEvents[queue],
          id: "task-" + taskId + "-" + version,
          data: { id: taskId },
        })),
      );
      await step.run("record", () =>
        Promise.all(
          leases.map(({ taskId, version }) =>
            runner.trackDelivery(taskId, version, true),
          ),
        ),
      );
    },
  );
  const traffic = client.createFunction(
    {
      id: "site-maintenance",
      triggers: [{ cron: "0 * * * *" }],
      concurrency: 1,
      retries: 3,
    },
    async ({ step }) => {
      const due = await step.run("renew", () => queueOwnershipChecks(database));
      if (due)
        await step.sendEvent("deliver", { name: jobsRequested, data: {} });
      await step.run("purge", () => purgeSiteEvents(database));
    },
  );
  function task(queue: Delivery["queue"]) {
    return client.createFunction(
      {
        id: queue + "-task",
        triggers: [{ event: taskEvents[queue] }],
        concurrency: 1,
        retries: 2,
      },
      async ({ event, step }) => {
        const id = idOf(event.data.id);
        await step.run("process", () => processTask(runner, queue, id));
      },
    );
  }
  const dispatchChecks = client.createFunction(
    {
      id: "dispatch-checks",
      triggers: [
        { cron: "* * * * *" },
        { event: jobsRequested },
        { event: checksRequested },
      ],
      concurrency: 1,
      retries: 3,
    },
    async ({ step }) => {
      await step.run("claim-scheduled-windows", () => checks.scanSchedules());
      const events = await step.run("pending", async () => {
        const [pending, analyses, detections, imports] = await Promise.all([
          checks.due(),
          checks.dueAnalyses(),
          checks.dueDetections(),
          google ? google.runner.due(20) : [],
        ]);
        return [
          ...pending.map((id) => ({ name: checkEvent, data: { id } })),
          ...analyses.map((id) => ({ name: analyzeEvent, data: { id } })),
          ...detections.map((id) => ({ name: detectionEvent, data: { id } })),
          ...imports.map((id) => ({ name: googleEvent, data: { id } })),
        ];
      });
      if (events.length) await step.sendEvent("dispatch", events);
    },
  );
  const reconcile = client.createFunction(
    {
      id: "recover-collection-receipts",
      triggers: [{ cron: "* * * * *" }],
      concurrency: 1,
      retries: 2,
    },
    async ({ step }) => {
      const saved = await step.run("recover", async () => {
        if (!config.CHECK_VAULT_KEY) return false;
        const job = await checks.claimRecovery();
        if (!job) return false;
        const key = checks.key(job.credential, config.CHECK_VAULT_KEY);
        if (!key) return false;
        const receipt = await recoverCollection(
          job.input,
          key,
          job.submittedAt,
        );
        if (!receipt) return false;
        return checks.recover(job.id, job.lease, receipt);
      });
      if (saved)
        await step.sendEvent("resume", [
          { name: jobsRequested, data: {} },
          { name: "neatseo/visibility.analyzed", data: {} },
        ]);
    },
  );
  const check = client.createFunction(
    {
      id: "monitor-check",
      triggers: [{ event: checkEvent }],
      concurrency: [{ limit: 4 }, { limit: 1, key: "event.data.id" }],
      retries: 2,
    },
    async ({ step, event }) => {
      const id = idOf(event.data.id);
      const stage = await step.run("check", async () => {
        try {
          return await processCheck(checks, config, id);
        } catch {
          throw new Error("Check processing failed");
        }
      });
      if (!stage) return;
      if (stage === "complete") {
        await step.sendEvent("resume", { name: jobsRequested, data: {} });
        return;
      }
      await step.sleep("wait-for-receipt", "6s");
      await step.sendEvent("resume", { name: checkEvent, data: { id } });
    },
  );
  const analyze = client.createFunction(
    {
      id: "answer-analysis",
      triggers: [{ event: analyzeEvent }],
      concurrency: { limit: 1, key: "event.data.id" },
      retries: 2,
    },
    async ({ step, event }) => {
      const id = idOf(event.data.id);
      const saved = await step.run("analyze", async () => {
        try {
          return await checks.analyze(id);
        } catch {
          throw new Error("Answer analysis failed");
        }
      });
      if (saved)
        await step.sendEvent("resume", { name: jobsRequested, data: {} });
    },
  );
  const detect = client.createFunction(
    {
      id: "detect-insights",
      triggers: [{ event: detectionEvent }],
      concurrency: { limit: 1, key: "event.data.id" },
      retries: 2,
    },
    async ({ step, event }) => {
      const id = idOf(event.data.id);
      await step.run("detect", () => checks.detect(id));
    },
  );
  const sync = client.createFunction(
    {
      id: "import-google",
      triggers: [{ event: googleEvent }],
      concurrency: { limit: 1, key: "event.data.id" },
      retries: 2,
    },
    async ({ step, event }) => {
      if (!google) return;
      const id = idOf(event.data.id);
      for (let i = 0; i < 32; i++) {
        const more = await step.run("batch-" + i, async () => {
          try {
            return await importGoogle(google, id);
          } catch {
            throw new Error("Google import failed");
          }
        });
        if (!more) return;
      }
      await step.sendEvent("continue", { name: googleEvent, data: { id } });
    },
  );
  const handler = serve({
    client,
    functions: [
      tasks,
      traffic,
      task("analysis"),
      task("website"),
      dispatchChecks,
      reconcile,
      check,
      analyze,
      detect,
      sync,
    ],
  });
  let registered = false;
  return async function handle(req: Request) {
    if (!allowWorkflowRequest(req, settings.isDev))
      return new Response(null, { status: 404 });
    const response = await handler(req);
    if (settings.isDev && req.method === "PUT" && response.ok && !registered) {
      await client.send({ name: jobsRequested, data: {} });
      registered = true;
    }
    return response;
  };
}
