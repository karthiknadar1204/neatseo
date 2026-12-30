import type {
  ArticleDetail,
  OverviewEvent,
  ResearchReport,
} from "@repo/contracts";
import {
  client,
  fields,
  integer,
  requireValue,
  select,
  type Client,
  type Call,
  type Fields,
} from "./editorial-common";
import { nativeResearch } from "./investigation-native";
import { CliError } from "./session";

export const jobsCommands: Record<string, string> = {
  "jobs list": "get_job_timeline",
  "jobs show": "get_job_timeline",
  "jobs watch": "Watch one saved job ID with --timeout <seconds>",
  "jobs retry": "Review a retriable checkpoint before --confirm",
  "jobs cancel": "Review a cancellable operation before --confirm",
  activity: "get_content_activity",
  traces: "Inspect <run-id> [--receipt-id <id>] or <receipt> --article <id> or --research <id>",
  "recovery list": "get_job_timeline",
  "recovery resume":
    "Resume a saved checkpoint with the same ID or supply --response-id for reconciliation",
};
type Job = {
  id: string;
  kind: string;
  status: string;
  step: string;
  reason?: string;
  nextAt?: string;
  updatedAt?: string;
  details?: {
    workflow?: { group: string; label: string };
    task?: string;
    review?: string;
    stage?: string;
    superseded?: boolean;
    publication?: string;
    preview?: string;
    live?: string;
    release?: string;
    build?: string;
    pullRequest?: string;
    canReconcile?: boolean;
    canRetry?: boolean;
    canCancel?: boolean;
    batches?: { status: string; id: string | null }[];
    stalled?: boolean;
  };
};
type Timeline = { rows: Job[]; total: number; service: string };
const paging = ["limit", "offset"];
const changes = ["confirm", "dryRun"];
const control = ["watch", "timeout"];
function argumentsFor(flags: Map<string, string | undefined>, input: Fields) {
  const rest = new Map(flags);
  const follow = rest.get("follow");
  rest.delete("follow");
  const v = fields(rest, input);
  if (flags.has("follow")) {
    if (
      v.follow !== undefined ||
      (follow !== undefined && follow !== "false" && follow !== "true")
    )
      throw new CliError("Use --follow once.");
    v.follow = follow !== "false";
  }
  for (const key of paging)
    if (v[key] !== undefined) v[key] = integer(v[key], key);
  return v;
}
function running(row: Job) {
  if (row.kind === "article" && row.details?.workflow)
    return row.details.workflow.group === "progress" && !row.details.task;
  return [
    "queued",
    "running",
    "waiting",
    "submitting",
    "checking",
    "syncing",
    "analyzing",
    "pending",
  ].includes(row.status);
}
function explain(job: Job) {
  const d = job.details;
  if (d?.superseded)
    return "A newer run replaced this one. Inspect the current revision.";
  if (d?.live || d?.publication || d?.preview)
    return (
      "Inspect publish status " +
      job.id +
      " and the existing preview or pull request before requesting a release action."
    );
  if (d?.task)
    return "Waiting for a local writer. Resume the writer to collect its assigned task.";
  if (
    job.kind === "article" &&
    (job.status === "parked" || d?.review === "blocked")
  )
    return (
      "Inspect articles issues " +
      job.id +
      ". Use articles recover only if the saved draft supports repair."
    );
  if (job.status === "uncertain" || job.status === "unresolved")
    return d?.canReconcile || job.kind === "scan"
      ? "Verify the supplier's original response ID. Resume with --response-id to collect the existing response."
      : "The supplier may have accepted the request. Check its receipts before any retry.";
  if (d?.batches?.length)
    return "A batch is outstanding. Collection uses its existing ID. A submitted batch may incur charges.";
  if (job.status === "reconnect")
    return "Restore provider access first, then check this source again.";
  if (d?.stalled)
    return "The worker missed the expected checkpoint. Check service health and inspect provider acceptance.";
  if (job.status === "failed" || job.status === "paused")
    return "Review the failure or hold before requesting recovery. Provider calls may incur charges.";
  if (job.nextAt && running(job))
    return "Next scheduled check at " + job.nextAt + ".";
  return d?.workflow?.label ?? job.step;
}
async function poll<T>(
  read: () => Promise<T>,
  active: (value: T) => boolean,
  timeout: unknown,
) {
  const seconds = timeout === undefined ? 300 : integer(timeout, "timeout");
  if (seconds > 86400)
    throw new CliError("Timeout must be at most 86400 seconds.");
  const until = Date.now() + seconds * 1000;
  let interval = 1200;
  let latest = await read();
  while (active(latest)) {
    if (Date.now() >= until)
      return {
        timedOut: true,
        latest,
        next: "Follow the same ID to resume monitoring. Background work continues.",
      };
    await Bun.sleep(Math.min(interval, until - Date.now()));
    if (Date.now() >= until) continue;
    latest = await read();
    interval = Math.min(12000, Math.ceil(interval * 1.5));
  }
  return latest;
}
async function activity(api: Client, v: Fields) {
  select(v, [
    ...paging,
    ...control,
    "follow",
    "article",
    "from",
    "to",
    "event",
    "q",
    "status",
  ]);
  const { follow, watch, timeout, ...body } = v;
  const read = () =>
    api.get<{ rows: OverviewEvent[] }>("get_content_activity", body);
  if (!follow && !watch) return read();
  const seen = new Set<string>();
  return poll(
    async () => {
      const result = await read();
      for (const event of result.rows.slice().reverse()) {
        const key = JSON.stringify(event);
        if (seen.has(key)) continue;
        seen.add(key);
        console.error(key);
      }
      return result;
    },
    () => true,
    timeout,
  );
}
async function one(api: Client, id: string, kind: unknown) {
  const result = await api.get<Timeline>("get_job_timeline", { id, kind });
  const exact = result.rows.filter(
    (row) =>
      row.id === id || row.details?.release === id || row.details?.build === id,
  );
  if (exact.length > 1)
    throw new CliError(
      "Several jobs share that ID. Choose --kind " +
        exact.map((r) => r.kind).join(" or ") +
        ".",
    );
  const row = exact[0];
  if (!row)
    throw new CliError(
      "No visible job matches this ID. Check the project and granted scopes.",
      4,
      "JOB_NOT_FOUND",
    );
  return { ...row, service: result.service, explanation: explain(row) };
}
async function traces(api: Client, v: Fields) {
  select(v, [
    "id",
    "research",
    "article",
    "kind",
    "receipt",
    "receiptId",
    "step",
    "attempt",
  ]);
  if ((v.article && v.research) || (v.kind && (v.article || v.research)))
    throw new CliError("Specify one trace source.");
  const parent = v.research ?? v.article;
  const id = requireValue(parent ?? v.id, "a research or article run ID");
  const kind = v.research
    ? "research"
    : v.article
      ? "article"
      : (v.kind ?? (await one(api, id, undefined)).kind);
  if (kind !== "research" && kind !== "article")
    throw new CliError(
      "Choose --article <id> or --research <id> for provider traces.",
    );
  const ids = [v.receiptId, v.receipt, parent ? v.id : undefined].filter(
    (value) => value !== undefined,
  );
  if (ids.length > 1)
    throw new CliError("Supply only one receipt ID.");
  const receipt = ids.length ? requireValue(ids[0], "a receipt ID") : undefined;
  if (!receipt && v.attempt !== undefined)
    throw new CliError("An attempt number needs a receipt.");
  const attempt = String(integer(v.attempt ?? 0, "attempt"));
  if (receipt && v.step)
    return api.get("get_" + kind + "_trace", {
      id,
      step: v.step,
      receipt,
      attempt,
    });
  const receipts =
    kind === "article"
      ? (await api.get<ArticleDetail>("get_article", { id })).receipts
      : (
          await api.get<{ run: ResearchReport }>("get_research", {
            id,
            limit: 1,
          })
        ).run.receipts.map(({ key, ...r }) => ({ ...r, step: key }));
  const entries = receipts.filter(
    (r) => (!receipt || r.id === receipt) && (!v.step || r.step === v.step),
  );
  if (!entries.length && receipt)
    throw new CliError("No matching receipt in this run.");
  const steps = new Set(entries.map((row) => row.step));
  if (receipt && steps.size === 1)
    return api.get("get_" + kind + "_trace", {
      id,
      step: entries[0]!.step,
      receipt,
      attempt,
    });
  return {
    kind,
    id,
    receipts: entries,
    next: entries.length
      ? "Add --receipt-id <id> --step <step> to inspect permitted inputs and results."
      : "No saved provider receipts for this run.",
  };
}
async function recover(api: Client, job: Job, v: Fields, cancel: boolean) {
  const { kind, id, status, details } = job;
  if (kind === "provider") {
    if (details?.canReconcile && !cancel) {
      select(v, ["id", "kind", "responseId", ...changes]);
      return api.mutate(
        "reconcile_provider_job",
        {
          id,
          responseId: requireValue(v.responseId, "the original --response-id"),
          confirm: true,
        },
        "Collect the existing provider response. The supplier may have charged for this request.",
      );
    }
    select(v, ["id", "kind", ...changes]);
    if (cancel ? !details?.canCancel : !details?.canRetry)
      throw new CliError(
        "This operation cannot be changed. " + explain(job),
        5,
        "JOB_HELD",
      );
    return api.mutate(
      "control_job",
      { id, action: cancel ? "cancel" : "retry", confirm: true },
      cancel
        ? "Stop this operation before supplier submission."
        : "Resume the original operation. Unfinished work may incur supplier charges.",
      { job },
    );
  }
  if (kind === "scan" && status === "uncertain" && !cancel) {
    select(v, ["id", "kind", "responseId", ...changes]);
    const saved = await api.get<{ canReconcile: boolean; id: string }>(
      "get_site_profile",
    );
    if (!saved.canReconcile || saved.id !== id)
      throw new CliError(
        "Inspect site profile to review outstanding work.",
        5,
        "JOB_HELD",
      );
    return api.mutate(
      "reconcile_site_profile",
      {
        id,
        responseId: requireValue(v.responseId, "the original --response-id"),
        confirm: true,
      },
      "Retrieve the saved profile response without regenerating it.",
    );
  }
  if (kind === "research" && !cancel) {
    select(v, ["id", "kind", "finishedAt", ...changes]);
    return nativeResearch(
      ["research", "resume", id],
      { finishedAt: v.finishedAt, confirm: v.confirm, dryRun: v.dryRun },
      api,
    );
  }
  if (
    kind !== "article" ||
    details?.superseded ||
    details?.publication ||
    details?.live ||
    details?.preview ||
    (!cancel && !["paused", "failed"].includes(status)) ||
    ["cancelled", "completed", "parked", "uncertain"].includes(status)
  )
    throw new CliError(
      "This action requires its own workflow. " + explain(job),
      5,
      "JOB_HELD",
    );
  select(v, ["id", "kind", ...changes]);
  const effect = cancel
    ? "Cancel the active draft. Already submitted work may still incur charges."
    : "Resume the saved article checkpoint. Existing batch IDs and completed tasks are retained. Further charges and configured publication rules apply.";
  return api.mutate(
    "change_writing",
    { change: { id, action: cancel ? "cancel" : "resume" }, confirm: true },
    effect,
    { job },
  );
}
export async function jobs(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  base: string,
): Promise<unknown> {
  const [group, action] = path;
  const v = argumentsFor(flags, input);
  const api = client(call, v);
  if (group === "activity") {
    if (path.length !== 1)
      throw new CliError("Use activity --article <id> or --event <id>.");
    return activity(api, v);
  }
  const args = path.slice(group === "traces" ? 1 : 2);
  if (args.length > 1 || (args.length && v.id !== undefined))
    throw new CliError("Supply one job ID.");
  if (args.length) v.id = args[0];
  if (group === "traces") return traces(api, v);
  if (!Object.hasOwn(jobsCommands, path.slice(0, 2).join(" ")))
    throw new CliError("Use neatseo help jobs.");
  if (action === "list") {
    select(v, [...paging, "kind", "status"]);
    const result = await api.get<Timeline>("get_job_timeline", {
      ...v,
      attention: group === "recovery",
    });
    return {
      ...result,
      rows: result.rows.map((job) => ({ ...job, explanation: explain(job) })),
    };
  }
  const id = requireValue(v.id, "a job ID");
  const read = async () => {
    const current = await one(api, id, v.kind);
    return { ...current, origin: new URL(base).origin };
  };
  if (action === "watch" || action === "show") {
    select(v, ["id", "kind", ...control]);
    return action === "watch" || v.watch
      ? poll(read, running, v.timeout)
      : read();
  }
  return recover(api, await read(), v, action === "cancel");
}
