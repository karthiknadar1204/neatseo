import type {
  DiscoveryCommand,
  DiscoveryJob,
  TrendTopic,
} from "@repo/contracts";
export type DiscoveryWork = Extract<
  DiscoveryCommand,
  { action: DiscoveryJob["action"] }
>;
type StoredJob = Omit<DiscoveryJob, "action"> & {
  action: DiscoveryJob["action"] | "prospect" | "verify";
};

export function isTrendJob(job: StoredJob): job is DiscoveryJob {
  return job.action === "scan" || job.action === "expand";
}

export type DiscoveryState = {
  site: string;
  topics: TrendTopic[];
  prospects?: unknown[];
  history: StoredJob[];
  lastScan: string | null;
  scanAfter: string | null;
  pending: {
    job: StoredJob;
    owner: string;
    command: DiscoveryWork | { action: "prospect" | "verify" };
    authorization: string;
    due: string;
    lease: string | null;
    modelRetries?: number;
    started: string[];
    saved: Record<string, unknown>;
  } | null;
};

export function retainTrendWork(state: DiscoveryState): DiscoveryWork | null {
  const pending = state.pending;
  if (!pending) return null;
  const { command, job } = pending;
  if (
    (command.action === "scan" || command.action === "expand") &&
    command.action === job.action
  )
    return command;
  state.history.unshift({
    ...job,
    status: "failed",
    step: "Feature retired",
    finishedAt: new Date().toISOString(),
  });
  state.history = state.history.slice(0, 50);
  state.pending = null;
  return null;
}
