import { checksRequested, jobsRequested } from "@repo/config";
import type { Inngest } from "inngest";

export function dispatchMonitor(
  dependency: "assessments" | "reports",
  run: () => Promise<number>,
) {
  let failed = false;
  let running: number | undefined;
  return {
    dependency,
    stale: () =>
      failed || (running !== undefined && performance.now() - running > 30000),
    async dispatch() {
      running = performance.now();
      try {
        const completed = await run();
        failed = false;
        return completed;
      } catch {
        failed = true;
        throw new Error(dependency + " dispatch failed");
      } finally {
        running = undefined;
      }
    },
  };
}

export function dispatchWorkflows(
  client: Inngest,
  monitors: ReturnType<typeof dispatchMonitor>[],
) {
  return monitors.map(({ dependency, dispatch }) =>
    client.createFunction(
      {
        id: "dispatch-" + dependency,
        triggers: [{ cron: "* * * * *" }, { event: jobsRequested }],
        concurrency: 1,
        retries: 3,
      },
      async ({ step }) => {
        const count = await step.run(dependency, dispatch);
        if (count && dependency === "assessments")
          await step.sendEvent("start-checks", {
            name: checksRequested,
            data: {},
          });
      },
    ),
  );
}
