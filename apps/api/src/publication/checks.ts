import { createHash } from "node:crypto";
import type { Publication } from "@repo/contracts";
import { z } from "zod/mini";
import { safeSourceText } from "../repository-archive";
import type { Github, Pull } from "./github";

type Check = Publication["checks"][number];
type Signal = { key: string; check: Check; run?: number; evidence?: string };
const statusList = z.object({
  statuses: z.array(
    z.object({
      context: z.string(),
      creator: z.nullish(z.object({ id: z.int() })),
      state: z.string(),
      description: z.nullish(z.string()),
      target_url: z.nullish(z.string()),
    }),
  ),
});
const runList = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      app: z.nullish(z.object({ id: z.int() })),
      status: z.string(),
      id: z.int(),
      conclusion: z.nullable(z.string()),
      output: z.nullish(
        z.object({
          summary: z.nullish(z.string()),
          text: z.nullish(z.string()),
        }),
      ),
      html_url: z.nullish(z.string()),
    }),
  ),
});
const suiteList = z.object({
  check_suites: z.array(
    z.object({
      id: z.int(),
      status: z.string(),
      conclusion: z.nullable(z.string()),
      latest_check_runs_count: z.int(),
      app: z.nullish(z.object({ name: z.string() })),
    }),
  ),
});
const annotations = z.array(
  z.object({
    path: z.string(),
    start_line: z.int(),
    annotation_level: z.string(),
    message: z.string(),
  }),
);
function check(
  label: string,
  status: Check["status"],
  link: string | null | undefined,
): Check {
  const url = link && URL.parse(link);
  const name = safeSourceText(label)
    ? label.replace(/\p{Cc}/gu, " ").slice(0, 100)
    : "Private check";
  return {
    name,
    status,
    url:
      url &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      safeSourceText(link!)
        ? url.origin + url.pathname
        : null,
  };
}
function failureEvidence(
  key: string,
  result: string,
  detail: string | null | undefined,
) {
  if (!detail?.trim()) return;
  return createHash("sha256")
    .update(JSON.stringify([key, result, detail.trim()]))
    .digest("hex");
}
export function checks(statuses: unknown, runs: unknown, suites: unknown) {
  const groups = suiteList.safeParse(suites).data?.check_suites;
  const events = statusList.safeParse(statuses).data?.statuses;
  const jobs = runList.safeParse(runs).data?.check_runs;
  const signals: Signal[] = [];
  for (const event of events ?? []) {
    const state =
      event.state === "success"
        ? "passed"
        : event.state === "pending"
          ? "pending"
          : "failed";
    const key = "status:" + (event.creator?.id ?? "") + ":" + event.context;
    signals.push({
      key,
      evidence: failureEvidence(key, event.state, event.description),
      check: check(event.context, state, event.target_url),
    });
  }
  for (const job of jobs ?? []) {
    const state =
      job.status !== "completed" ||
      !job.conclusion ||
      job.conclusion === "action_required"
        ? "pending"
        : job.conclusion === "success"
          ? "passed"
          : ["skipped", "neutral"].includes(job.conclusion)
            ? "skipped"
            : "failed";
    const key = "check:" + (job.app?.id ?? "") + ":" + job.name;
    signals.push({
      key,
      evidence: failureEvidence(
        key,
        job.conclusion ?? job.status,
        [job.output?.summary, job.output?.text].filter(Boolean).join("\n"),
      ),
      check: check(job.name, state, job.html_url),
      run: job.id,
    });
  }
  for (const suite of groups ?? []) {
    if (
      suite.latest_check_runs_count ||
      suite.status !== "completed" ||
      !suite.conclusion ||
      ["neutral", "success", "skipped"].includes(suite.conclusion)
    )
      continue;
    signals.push({
      key: "suite:" + suite.id,
      check: check(
        (suite.app?.name || "Workflow") + " · no jobs started",
        "failed",
        null,
      ),
    });
  }
  const failed = signals.filter((s) => s.check.status === "failed");
  const pending =
    signals.some((s) => s.check.status === "pending") ||
    !!groups?.some(
      (suite) =>
        suite.status === "in_progress" ||
        (suite.latest_check_runs_count > 0 &&
          ["queued", "pending", "waiting"].includes(suite.status)),
    );
  const passed = signals
    .filter((s) => s.check.status === "passed")
    .map((s) => s.key);
  const list = signals.map((s) => s.check);
  if (!events) list.push(check("Commit statuses unavailable", "skipped", null));
  if (!jobs) list.push(check("Check runs unavailable", "skipped", null));
  if (!groups) list.push(check("Check suites unavailable", "skipped", null));
  return {
    list,
    pending,
    failed,
    passed,
    visible: !!events && !!jobs && !!groups,
  };
}
export type Checks = ReturnType<typeof checks>;
export async function inspectChecks(git: Github, sha: string) {
  const prefix = "/commits/" + sha;
  const [statuses, runs, suites] = await Promise.all([
    git.signals(prefix + "/status?per_page=100", "statuses"),
    git.signals(prefix + "/check-runs?per_page=100&filter=latest", "checks"),
    git.signals(prefix + "/check-suites?per_page=100", "checks"),
  ]);
  return checks(statuses, runs, suites);
}
export async function diagnostics(
  git: Github,
  failures: Signal[],
  files: Map<string, string>,
) {
  const problems: string[] = [];
  for (const signal of failures.slice(0, 5)) {
    problems.push("Check failed: " + signal.check.name);
    if (!signal.run) continue;
    const data = await git.signals(
      "/check-runs/" + signal.run + "/annotations?per_page=100",
      "checks",
    );
    for (const note of annotations.safeParse(data).data ?? []) {
      if (!files.has(note.path) || note.annotation_level !== "failure")
        continue;
      const code = note.message.match(/\b(?:TS\d{4,5}|E\d{3,5})\b/)?.[0];
      problems.push(
        note.path + ":" + note.start_line + (code ? " " + code : ""),
      );
      if (problems.length >= 10) return problems;
    }
  }
  return problems;
}

export function failureKeys(checks: Checks) {
  return checks.failed
    .map((f) => f.evidence)
    .filter((key): key is string => !!key);
}
export function matchedFailures(checks: Checks, previous: string[]) {
  if (!checks.visible || checks.pending || !checks.failed.length) return false;
  const available = [...previous];
  return checks.failed.every(({ evidence }) => {
    if (!evidence) return false;
    const i = available.indexOf(evidence);
    if (i < 0) return false;
    available.splice(i, 1);
    return true;
  });
}
export function baselineFailure(head: Checks, base: Checks) {
  return (
    head.visible &&
    base.visible &&
    !head.pending &&
    head.failed.length > 0 &&
    !base.pending &&
    matchedFailures(head, failureKeys(base))
  );
}
export function readiness(
  pr: Pick<Pull, "mergeable_state" | "draft">,
  report: Checks,
  preexisting: boolean,
) {
  if (pr.draft || pr.mergeable_state === "draft") return "draft";
  const state = pr.mergeable_state ?? "unknown";
  if (state === "unknown" || report.pending) return "checking";
  if (state === "dirty") return "conflict";
  if (state === "behind") return "update";
  if (!report.visible) return "blocked";
  if (report.failed.length && !preexisting) return "failed";
  if (
    state === "clean" ||
    state === "has_hooks" ||
    (state === "unstable" && preexisting)
  )
    return "ready";
  return state === "unstable" ? "checking" : "blocked";
}
