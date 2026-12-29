import { createHash } from "node:crypto";
import { captureLiveHash } from "./live";
import { NativeFailure, type PublicationBuild } from "@repo/db";
import type { Publication } from "@repo/contracts";
import {
  applied,
  changedPaths,
  conflictText,
  rollbackChanges,
  Unverified,
  verifyDiff,
  websiteChanges,
  type Change,
} from "./changes";
import { openGithub, type Github, type Pull } from "./github";
import {
  inspectChecks,
  failureKeys,
  matchedFailures,
  baselineFailure,
  readiness,
  diagnostics,
  type Checks,
} from "./checks";

type Work = PublicationBuild & {
  repair: (
    baseSha: string,
    problems: string[],
    changed: Map<string, { before: string; current: string }>,
  ) => Promise<Map<string, string>>;
};
type Result = "done" | "poll" | "continue";
type Probe = {
  without: string;
  with: string;
  started: number;
  keys: string[];
  names?: string[];
};
type Memo = {
  originalBase?: string;
  originalHead?: string;
  pending?: { head: string; base: string; parent: string | null };
  probe?: Probe;
  cleared?: { head: string; keys: string[]; compared?: string };
  blamed?: string;
  probes?: number;
  empty?: boolean;
  pushed?: number;
  landing?: { head: string; automatic: boolean };
};

export function mergeAttempt(
  input: Pick<Work, "action" | "automatic">,
  autoMerge: boolean,
  head: string,
  report: Checks,
  compared: string | undefined,
) {
  const automatic =
    input.automatic &&
    autoMerge &&
    (input.action === "watch" || input.action === "publish");
  if (automatic && compared)
    for (const { check, key } of report.failed)
      check.baseline = {
        head,
        compared,
        key: createHash("sha256").update(key).digest("hex"),
      };
  return { head, automatic };
}

export function mergeOrigin(
  pr: Pick<Pull, "merged_by" | "user" | "head">,
  landing: Memo["landing"],
): Publication["mergeOrigin"] {
  if (
    !landing ||
    !pr.merged_by ||
    landing.head !== pr.head.sha ||
    pr.merged_by.login.toLowerCase() !== pr.user?.login.toLowerCase()
  )
    return "external";
  return landing.automatic ? "automatic" : "manual";
}

function state(
  view: Publication,
  status: Publication["status"],
  step: string,
  reason: string | null,
  result: Result,
) {
  view.checkedAt = new Date().toISOString();
  Object.assign(view, { status, step, reason });
  return result;
}
async function publicationChanges(input: Work, git: Github, baseSha: string) {
  const { view, files } = input;
  const tree = await git.snapshot(baseSha);
  if (!view.rollbackOf) return websiteChanges(tree, files);
  const { originalBase, originalHead } = input.memo as Memo;
  if (!originalBase || !originalHead)
    throw new Unverified("The original merge cannot be verified.");
  const before = await git.snapshot(originalBase);
  const changes = websiteChanges(before, files);
  const merged = await git.snapshot(view.rollbackOf.mergeSha);
  if (!applied(await git.snapshot(originalHead), changes))
    throw new Unverified("The original pull request changed before merge.");
  return rollbackChanges(before, merged, tree, changes);
}

async function run(input: Work, git: Github): Promise<Result> {
  const { view, action, files, repo } = input;
  const memo: Memo = input.memo;
  const manual = action === "merge-pr" || action === "close-pr";
  const current = git.head.sha;
  const wait = (step: string, reason: string | null) =>
    state(view, "checking", step, reason, "poll");
  const block = (reason: string) =>
    state(view, "blocked", "Waiting for GitHub", reason, "poll");
  const halt = (reason: string) =>
    state(view, "conflict", "Branch requires review", reason, "done");
  const empty = (reason: string) =>
    state(view, "empty", "No article change", reason, "done");
  async function flush() {
    const next = memo.pending!;
    if (manual || next.parent !== view.headSha)
      throw new Unverified(
        "Refresh the publication before resuming a branch update.",
      );
    if (view.number) {
      const latest = await git.read(view, view.number);
      if (latest.state !== "open") {
        if (latest.head.sha === next.head) {
          view.headSha = next.head;
          view.baseSha = next.base;
        }
        delete memo.pending;
        return;
      }
      if (latest.head.sha !== next.parent && latest.head.sha !== next.head)
        throw new Unverified(
          "The pull request changed before the branch update.",
        );
    }
    await git.push(view.branch, next.parent, next.head);
    view.baseSha = next.base;
    view.headSha = next.head;
    if (memo.probe?.without === next.parent) delete memo.probe;
    view.checks = [];
    memo.pushed = Date.now();
    delete memo.pending;
    await input.checkpoint();
  }
  async function push(base: string, head: string) {
    memo.pending = { base, head, parent: view.headSha };
    await input.checkpoint();
    await flush();
  }
  async function repair(
    problems: string[],
    changed: Map<string, { before: string; current: string }>,
  ) {
    const revalidate = current !== view.baseSha && changed.size === 0;
    if (view.rollbackOf || (!revalidate && view.repairs >= 2)) return null;
    const fresh = await git.snapshot(current);
    const candidate = await input.repair(current, problems, changed);
    if (!revalidate) view.repairs++;
    const changes = websiteChanges(fresh, candidate);
    if (!changes.length) return null;
    for (const path of changed.keys()) {
      if (
        candidate.get(path) === files.get(path) &&
        changes.some((c) => c.path === path)
      )
        throw new Unverified(
          "The repair would overwrite a newer edit with the previous file.",
        );
    }
    if (
      view.headSha &&
      current === view.baseSha &&
      changes.length === websiteChanges(fresh, files).length &&
      applied(await git.snapshot(view.headSha), changes)
    )
      return null;
    const copy = new Map(candidate);
    files.clear();
    for (const [path, text] of copy) files.set(path, text);
    return changes;
  }
  async function place(changes: Change[], message: string) {
    const parents = view.headSha ? [view.headSha] : [];
    if (!view.headSha || current !== view.baseSha) parents.push(current);
    const oid = await git.makeCommit(current, parents, changes, message);
    await push(current, oid);
  }
  async function finish(pr: Pull) {
    if (!pr.merged_at)
      return state(view, "closed", "Closed without merging", null, "done");
    if (!pr.merge_commit_sha) return wait("Confirming the merge", null);
    const changes = await publicationChanges(input, git, view.baseSha);
    const merged = await git.snapshot(pr.merge_commit_sha);
    if (changes.length && applied(merged, changes)) {
      view.mergeSha = pr.merge_commit_sha;
      view.mergedAt = pr.merged_at;
      view.mergeOrigin = mergeOrigin(pr, memo.landing);
      return view.rollbackOf
        ? state(view, "rolled-back", "Rollback merged", null, "done")
        : state(
            view,
            "merged",
            "Merged in GitHub",
            "Deployment has not yet been verified.",
            "done",
          );
    }
    if (
      !view.rollbackOf &&
      !input.readOnly &&
      !memo.empty &&
      memo.probe?.without === pr.head.sha
    ) {
      memo.empty = true;
      delete memo.probe;
      Object.assign(view, {
        branch: view.branch + "-retry",
        number: null,
        url: null,
        headSha: null,
        checks: [],
      });
      return state(
        view,
        "queued",
        "Preparing a replacement pull request",
        "The merge did not contain the article.",
        "continue",
      );
    }
    return empty(
      "The merge does not contain the verified files. It has not been recorded as published.",
    );
  }
  async function compareProbe(report: Checks) {
    const probe = memo.probe!;
    if (view.headSha !== probe.without)
      throw new Unverified(
        "The diagnostic commit no longer matches this branch.",
      );
    const age = Date.now() - probe.started;
    const same =
      report.failed.length === probe.keys.length &&
      matchedFailures(report, probe.keys);
    const different = probe.names?.some((key) => report.passed.includes(key));
    if (!same && !different && age < (report.pending ? 3600000 : 240000))
      return wait("Comparing checks without the article", null);
    const back = await git.makeCommit(
      probe.with,
      [probe.without],
      [],
      "Restore the verified website change",
    );
    if (same)
      memo.cleared = { head: back, keys: probe.keys, compared: probe.without };
    else memo.blamed = back;
    await push(view.baseSha, back);
    return wait("Checking the restored article", null);
  }
  const automaticStore =
    view.autoMerge &&
    !view.rollbackOf &&
    !manual &&
    !input.readOnly &&
    input.native?.native.articles.kind === "structured";
  async function failedStore(pr: Pull, reason: string) {
    if (!automaticStore || pr.auto_merge || pr.head.sha !== view.headSha)
      return block(reason);
    const closed = await git.close(view, pr.number);
    if (closed.merged_at) return finish(closed);
    if (closed.state !== "closed") return block(reason);
    return state(
      view,
      "closed",
      "Article collection requires review",
      reason,
      "done",
    );
  }
  async function investigate(pr: Pull, report: Checks) {
    const head = pr.head.sha;
    if (view.rebuilds < 2) {
      const next = await git.makeCommit(
        head,
        [head],
        [],
        "Retry the website build",
      );
      view.rebuilds++;
      await push(view.baseSha, next);
      return wait("Retrying failed checks", null);
    }
    if (
      view.autoMerge &&
      pr.mergeable_state === "unstable" &&
      report.visible &&
      memo.blamed !== head &&
      (memo.probes ?? 0) < 2 &&
      !pr.auto_merge &&
      !view.rollbackOf
    ) {
      const without = await git.makeCommit(
        view.baseSha,
        [head],
        [],
        "Check the unchanged website against the same build",
      );
      memo.probes = (memo.probes ?? 0) + 1;
      memo.probe = {
        without,
        with: head,
        started: Date.now(),
        keys: failureKeys(report),
        names: report.failed.map((f) => f.key),
      };
      await push(view.baseSha, without);
      return wait("Checking whether failures predate the article", null);
    }
    if (!view.rollbackOf && view.repairs < 2) {
      const changes = await repair(
        await diagnostics(git, report.failed, files),
        new Map(),
      );
      if (!changes)
        return failedStore(
          pr,
          "The verified repair left the failed build unchanged.",
        );
      await place(changes, "Repair the website after failed checks");
      return wait("Running checks on the repaired change", null);
    }
    return failedStore(pr, "Checks still fail after the allowed retries.");
  }
  if (input.readOnly) view.autoMerge = false;
  if (memo.pending && input.readOnly) {
    const { head, base } = memo.pending;
    if ((await git.tip(view.branch)) === head) {
      view.headSha = head;
      view.baseSha = base;
    }
    delete memo.pending;
  }
  if (memo.pending) await flush();
  let pr = await git.find(view);
  if (pr) {
    if (pr.head.sha !== view.headSha)
      return halt(
        "Someone else changed this branch. Neatseo will not update or merge their changes.",
      );
    view.number = pr.number;
    if (pr.created_at) view.openedAt = pr.created_at;
    view.url = "https://github.com/" + repo.fullName + "/pull/" + pr.number;
    if (pr.state === "closed") return finish(pr);
    if (input.readOnly) {
      const report = await inspectChecks(git, pr.head.sha);
      view.checks = report.list;
      const currentHead = current === view.baseSha && current === pr.base.sha;
      if (
        currentHead &&
        !memo.probe &&
        (report.passed.length ||
          Date.now() - (memo.pushed ?? Date.parse(view.createdAt)) >= 600000) &&
        readiness(pr, report, false) === "ready"
      ) {
        const changes = await publicationChanges(input, git, current);
        verifyDiff(await git.diff(pr.number), changes);
        return state(
          view,
          "ready",
          "Ready to merge",
          "Automatic publishing is off. Review the changes before merging.",
          "done",
        );
      }
      return state(
        view,
        "blocked",
        "Automatic publishing is off",
        "Refresh to check GitHub or close this request.",
        "done",
      );
    }
    if (action === "close-pr") {
      const closed = await git.close(view, pr.number);
      if (closed.head.sha !== view.headSha)
        return halt("The pull request changed during closure.");
      return closed.state === "closed"
        ? finish(closed)
        : wait("Confirming closure", null);
    }
    if (memo.probe) {
      if (manual) return block("The comparison is still in progress.");
      return compareProbe(await inspectChecks(git, pr.head.sha));
    }
    if (pr.draft || pr.mergeable_state === "draft")
      return block("GitHub still marks this request as a draft.");
    if (current === view.baseSha && pr.base.sha !== current)
      return wait("Waiting for GitHub to refresh the base commit", null);
  }
  if (input.readOnly)
    return state(
      view,
      "closed",
      "Publication stopped",
      "Automatic publishing was disabled before the request opened.",
      "done",
    );
  if (manual && (!pr || !view.headSha))
    return halt("The requested pull request has changed.");
  if (view.headSha && (await git.tip(view.branch)) !== view.headSha)
    return halt("The publication branch has moved or been deleted.");
  if (current !== view.baseSha || pr?.mergeable_state === "dirty") {
    if (manual)
      return halt(
        "The base branch changed. Refresh the pull request before merging.",
      );
    if (
      pr &&
      automaticStore &&
      view.updates >= 1 &&
      pr.mergeable_state === "dirty"
    )
      return failedStore(
        pr,
        "The article collection conflicted again after a fresh build.",
      );
    if (view.updates >= 6)
      return halt("The base branch moved repeatedly. Recheck the repository.");
    const old = await git.snapshot(view.baseSha);
    const fresh = await git.snapshot(current);
    const paths = changedPaths(old, fresh, files.keys());
    if (
      !view.rollbackOf &&
      paths.length &&
      !websiteChanges(fresh, files).length
    )
      return empty("The base branch already contains the entire change.");
    if (!view.rollbackOf) {
      if (
        !(await repair(
          [
            "The base branch changed. Preserve all edits to existing files.",
            ...paths,
          ],
          await conflictText(old, fresh, paths, git.text),
        ))
      )
        return halt("The change could not be reapplied without losing edits.");
    }
    const changes = await publicationChanges(input, git, current);
    if (!changes.length)
      return empty("The website already includes this change.");
    view.updates++;
    await place(
      changes,
      "Apply the reviewed website changes to the latest base",
    );
    return state(
      view,
      "queued",
      "Rechecking the updated branch",
      null,
      "continue",
    );
  }
  const changes = await publicationChanges(input, git, current);
  if (!changes.length)
    return empty("The website already includes this change.");
  if (!view.headSha) {
    if (await git.tip(view.branch))
      return halt("Another branch already uses this name.");
    await place(
      changes,
      (view.rollbackOf ? "Revert " : "Publish ") + input.title.slice(0, 160),
    );
  }
  if (!pr) {
    pr = await git.open(view, input.title, input.route);
    if (pr.head.sha !== view.headSha)
      return halt(
        "GitHub reported a different commit when creating the pull request.",
      );
    view.number = pr.number;
    if (pr.created_at) view.openedAt = pr.created_at;
    view.url = "https://github.com/" + repo.fullName + "/pull/" + pr.number;
    if (pr.state === "closed") return finish(pr);
    if (pr.base.sha !== view.baseSha)
      return wait("Rechecking the updated base branch", null);
    verifyDiff(await git.diff(pr.number), changes);
    return state(view, "open", "Pull request opened", null, "poll");
  }
  const diff = await git.diff(pr.number);
  if (!diff.length)
    return empty("This pull request no longer changes any files.");
  verifyDiff(diff, changes);
  const report = await inspectChecks(git, pr.head.sha);
  view.checks = report.list;
  if (report.failed.some((failure) => failure.key.startsWith("suite:")))
    return block(
      "A workflow failed before starting its jobs. Review the workflow configuration on GitHub.",
    );
  const cleared = memo.cleared;
  const probeMatched =
    cleared?.head === pr.head.sha && matchedFailures(report, cleared.keys);
  const preexisting =
    pr.mergeable_state === "unstable" &&
    report.visible &&
    report.failed.length > 0 &&
    (probeMatched ||
      baselineFailure(report, await inspectChecks(git, pr.base.sha)));
  const age = Date.now() - (memo.pushed ?? Date.parse(view.createdAt));
  if (!report.visible)
    return block(
      "Connect GitHub Checks and Commit statuses access before merging.",
    );
  const decision = readiness(pr, report, preexisting);
  if (decision === "draft")
    return block("GitHub still marks the pull request as a draft.");
  if (decision === "checking")
    return wait(
      "Waiting for checks and mergeability",
      report.visible
        ? null
        : "Some check details are unavailable to this GitHub App.",
    );
  if (decision === "update" || decision === "conflict")
    return wait("Waiting for GitHub to recalculate the branch", null);
  if (decision === "failed")
    return manual
      ? block("The current commit has failing checks.")
      : investigate(pr, report);
  if (decision !== "ready")
    return block("A repository rule, required check or review is outstanding.");
  if (!report.passed.length && age < 600000)
    return wait("Allowing checks to start before merge", null);
  if (!(action === "merge-pr" || view.autoMerge))
    return state(
      view,
      "ready",
      "Ready to merge",
      preexisting ? "The same checks failed without this article." : null,
      "poll",
    );
  memo.landing = mergeAttempt(
    input,
    view.autoMerge,
    pr.head.sha,
    report,
    preexisting ? (probeMatched ? cleared.compared : pr.base.sha) : undefined,
  );
  await input.checkpoint();
  if (!(await git.merge(view, pr.number, preexisting)))
    return block(
      "GitHub declined the merge. Review the repository rules and checks.",
    );
  const merged = await git.read(view, pr.number);
  if (merged.head.sha !== view.headSha)
    return halt("The merge reported a different head commit.");
  return merged.merged_at ? finish(merged) : wait("Confirming the merge", null);
}

export async function advancePublication(
  input: Work,
  env: Record<string, string | undefined>,
): Promise<Result> {
  const { view } = input;
  const branch =
    "neatseo/" + (view.rollbackOf ? "rollback" : "article") + "-" + view.id;
  if (
    (view.branch !== branch && view.branch !== branch + "-retry") ||
    view.branch === input.repo.branch
  )
    throw new NativeFailure("Invalid publication branch.");
  try {
    if (input.action === "verify-live")
      throw new NativeFailure("A live check requires the verification worker.");
    if (
      !view.rollbackOf &&
      !view.headSha &&
      input.native?.article?.plan?.mode === "edit" &&
      !input.memo.priorHash
    ) {
      const site = input.native.site;
      const hash = await captureLiveHash(site, new URL(input.route, site).href);
      if (!hash)
        throw new NativeFailure(
          "The current article could not be read. Check the live page before opening an update.",
        );
      input.memo.priorHash = hash;
      await input.checkpoint();
    }
    const git = await openGithub(input.repo, env, input.guard);
    return await run(input, git);
  } catch (e) {
    if (e instanceof Unverified)
      return state(view, "failed", "GitHub change paused", e.message, "done");
    throw e;
  }
}
