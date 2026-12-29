import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  websiteChanges,
  rollbackChanges,
  verifyDiff,
  changedPaths,
  conflictText,
  sourceText,
  applied,
  Unverified,
  type Change,
  type Tree,
} from "../src/publication/changes";
import { mergeAttempt, mergeOrigin } from "../src/publication";
import { checks, readiness, baselineFailure } from "../src/publication/checks";
import { reapply } from "../src/publication/repair";
import {
  confirmBranches,
  needsPush,
  ownedPull,
} from "../src/publication/github";

test("Git verifies Unicode article changes, retries, competing heads, conflicting updates and atomic rollback", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "neatseo-publication-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: cwd,
        GIT_CONFIG_NOSYSTEM: "1",
        LC_ALL: "C",
      },
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  const snapshot = (head: string): Tree =>
    new Map(
      git("ls-tree", "-rtz", head)
        .split("\0")
        .filter(Boolean)
        .map((row) => {
          const [metadata, path] = row.split("\t");
          const [mode, type, sha] = metadata!.split(" ");
          return [path!, { mode: mode!, type: type!, sha: sha! }];
        }),
    );
  const read = async (sha: string) => {
    const bytes = execFileSync("git", ["cat-file", "blob", sha], { cwd });
    return sourceText(sha, bytes.length, bytes.toString("base64"));
  };
  const commit = (parents: string[], changes: Change[]) => {
    const base = parents.at(-1);
    if (base) git("read-tree", base);
    else git("read-tree", "--empty");
    for (const change of changes) {
      const oid =
        "sha" in change
          ? change.sha
          : execFileSync("git", ["hash-object", "-w", "--stdin"], {
              cwd,
              encoding: "utf8",
              input: change.content,
            }).trim();
      if (oid)
        git(
          "update-index",
          "--add",
          "--cacheinfo",
          change.mode,
          oid,
          change.path,
        );
      else git("update-index", "--force-remove", change.path);
    }
    return git(
      "commit-tree",
      git("write-tree"),
      ...parents.flatMap((p) => ["-p", p]),
      "-m",
      "Website",
    );
  };
  const diff = (base: string, head: string) =>
    git("diff", "--numstat", "-z", base, head)
      .split("\0")
      .filter(Boolean)
      .map((row) => {
        const [added, removed, filename] = row.split("\t");
        const original = snapshot(base).get(filename!);
        const next = snapshot(head).get(filename!);
        return {
          filename: filename!,
          sha: next?.sha ?? original!.sha,
          status: !original ? "added" : next ? "modified" : "removed",
          additions: Number(added),
          deletions: Number(removed),
        };
      });
  try {
    git("init", "-b", "trunk");
    git("config", "user.name", "Website review");
    git("config", "user.email", "review@invalid.example");
    const nav = "web/menu.txt",
      path = "web/posts/été.md",
      other = "web/contact.txt";
    const base = commit(
      [],
      websiteChanges(
        new Map(),
        new Map([
          [nav, "Accueil\n"],
          [other, "Contact\n"],
        ]),
      ),
    );
    git("update-ref", "refs/heads/trunk", base);
    const branch = "refs/heads/neatseo/article-" + crypto.randomUUID();
    const files = new Map([
      [nav, "Accueil\nÉté\n"],
      [path, "# Été en France\n\nPrès des lacs. 🌊\n"],
    ]);
    const changes = websiteChanges(snapshot(base), files);
    const first = commit([base], changes);
    expect(needsPush(null, null, first)).toBeTrue();
    git("update-ref", branch, first);
    expect(needsPush(git("rev-parse", branch), null, first)).toBeFalse();
    verifyDiff(diff(base, first), changes);
    expect(applied(snapshot(first), changes)).toBeTrue();
    expect(websiteChanges(snapshot(first), files)).toEqual([]);
    expect(applied(snapshot(base), changes)).toBeFalse();
    expect(() => verifyDiff([], changes)).toThrow(Unverified);
    const rebuild = commit([first], []);
    expect(git("rev-parse", rebuild + "^{tree}")).toBe(
      git("rev-parse", first + "^{tree}"),
    );
    expect(needsPush(git("rev-parse", branch), first, rebuild)).toBeTrue();
    git("update-ref", branch, rebuild, first);
    expect(needsPush(git("rev-parse", branch), first, rebuild)).toBeFalse();
    expect(() => needsPush(git("rev-parse", branch), first, base)).toThrow(
      Unverified,
    );
    expect(() => needsPush(null, first, rebuild)).toThrow(Unverified);
    expect(() => git("update-ref", branch, first, first)).toThrow();
    const competing = commit(
      [base],
      websiteChanges(snapshot(base), new Map([[nav, "Accueil\nNouvelles\n"]])),
    );
    git("update-ref", "refs/heads/trunk", competing, base);
    const expected = { headSha: rebuild, baseSha: base };
    const check = () =>
      confirmBranches(
        expected,
        git("rev-parse", branch),
        git("rev-parse", "trunk"),
      );
    expect(check).toThrow("GITHUB_UNAVAILABLE");
    expect(() => confirmBranches(expected, first, competing)).toThrow(
      Unverified,
    );
    expect(() => confirmBranches(expected, rebuild, null)).toThrow(Unverified);
    confirmBranches({ ...expected, baseSha: competing }, rebuild, competing);
    const conflicts = changedPaths(
      snapshot(base),
      snapshot(competing),
      files.keys(),
    );
    expect(conflicts).toEqual([nav]);
    const edits = await conflictText(
      snapshot(base),
      snapshot(competing),
      conflicts,
      read,
    );
    expect(edits).toEqual(
      new Map([
        [nav, { before: "Accueil\n", current: "Accueil\nNouvelles\n" }],
      ]),
    );
    expect(await read(snapshot(first).get(path)!.sha)).toBe(files.get(path)!);
    await expect(
      conflictText(snapshot(base), snapshot(first), [path], read),
    ).rejects.toThrow(Unverified);
    await expect(
      conflictText(snapshot(first), snapshot(base), [path], read),
    ).rejects.toThrow(Unverified);
    const changedMode = commit(
      [first],
      [
        {
          path,
          type: "blob",
          mode: "100755",
          sha: snapshot(first).get(path)!.sha,
        },
      ],
    );
    await expect(
      conflictText(snapshot(first), snapshot(changedMode), [path], read),
    ).rejects.toThrow(Unverified);
    const text = Buffer.from(files.get(path)!);
    expect(() =>
      sourceText(
        snapshot(first).get(nav)!.sha,
        text.length,
        text.toString("base64"),
      ),
    ).toThrow(Unverified);
    expect(() =>
      sourceText(
        snapshot(first).get(path)!.sha,
        2200001,
        text.toString("base64"),
      ),
    ).toThrow(Unverified);
    for (const bytes of [
      Buffer.from([0xff, 0xfe, 0xff]),
      Buffer.from([0]),
      Buffer.from("AKIA" + "A".repeat(16)),
    ]) {
      const oid = execFileSync("git", ["hash-object", "-w", "--stdin"], {
        cwd,
        input: bytes,
        encoding: "utf8",
      }).trim();
      await expect(read(oid)).rejects.toThrow(Unverified);
    }
    expect(() =>
      git("merge-tree", "--write-tree", competing, rebuild),
    ).toThrow();
    const repaired = await reapply(files, edits);
    expect(repaired.get(nav)).toBe("Accueil\nNouvelles\nÉté\n");
    const resolved = websiteChanges(snapshot(competing), repaired);
    const merged = commit([rebuild, competing], resolved);
    git("update-ref", branch, merged, rebuild);
    expect(git("merge-base", competing, merged)).toBe(competing);
    verifyDiff(diff(competing, merged), resolved);
    expect(() => verifyDiff(diff(competing, merged), changes)).toThrow(
      Unverified,
    );
    const later = commit(
      [merged],
      websiteChanges(snapshot(merged), new Map([[other, "Nouveau contact\n"]])),
    );
    const undo = rollbackChanges(
      snapshot(competing),
      snapshot(merged),
      snapshot(later),
      resolved,
    );
    const reverted = commit([later], undo);
    verifyDiff(diff(later, reverted), undo);
    expect(applied(snapshot(reverted), undo)).toBeTrue();
    expect(git("show", reverted + ":" + other)).toBe("Nouveau contact");
    expect(git("show", reverted + ":" + nav)).toBe("Accueil\nNouvelles");
    expect(snapshot(reverted).has(path)).toBeFalse();
    const ownerEdited = commit(
      [later],
      websiteChanges(
        snapshot(later),
        new Map([[path, "# Meilleure période\n"]]),
      ),
    );
    expect(() =>
      rollbackChanges(
        snapshot(competing),
        snapshot(merged),
        snapshot(ownerEdited),
        resolved,
      ),
    ).toThrow(Unverified);
    expect(() =>
      rollbackChanges(
        snapshot(competing),
        snapshot(competing),
        snapshot(merged),
        resolved,
      ),
    ).toThrow(Unverified);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}, 15000);

test("private paths, traversals, links, empty files and destructive diffs cannot become approved changes", () => {
  const tree = new Map([
    ["articles", { type: "blob", mode: "120000", sha: "a".repeat(40) }],
  ]);
  for (const path of [
    "../site",
    "draft/../secret",
    ".env",
    ".github/workflows/new.yml",
    "articles/first.md",
    "articles",
    "/absolute",
    "path\\name",
  ]) {
    expect(() => websiteChanges(tree, new Map([[path, "new"]]))).toThrow(
      Unverified,
    );
  }
  expect(() => websiteChanges(tree, new Map([["readme", "   "]]))).toThrow(
    Unverified,
  );
  const change = websiteChanges(tree, new Map([["readme", "new"]]));
  const old = {
    filename: "readme",
    sha: "a".repeat(40),
    status: "removed",
    additions: 0,
    deletions: 50,
  };
  expect(() => verifyDiff([old], change)).toThrow(Unverified);
  expect(() => verifyDiff([{ ...old, status: "modified" }], change)).toThrow(
    Unverified,
  );
});

test("recover only requests carrying the correct publication identity, base, repository, bot and branch", () => {
  const repo = {
    fullName: "publisher/content",
    repositoryId: 7,
    branch: "production",
  };
  const bot = "publishing[bot]";
  const id = crypto.randomUUID();
  const view = { id, branch: "neatseo/article-" + id, number: null };
  const base = {
    ref: repo.branch,
    sha: "a".repeat(40),
    repo: { full_name: repo.fullName, id: repo.repositoryId },
  };
  const head = { ...base, ref: view.branch, sha: "b".repeat(40) };
  const data = {
    user: { login: bot },
    state: "open",
    number: 16,
    body: "<!-- neatseo:" + id + " -->",
    merged_at: null,
    merge_commit_sha: null,
    base,
    head,
  };
  expect(ownedPull(data, repo, view, bot).number).toBe(16);
  const pull = ownedPull({ ...data, merged_by: data.user }, repo, view, bot);
  const ready = checks(
    { statuses: [] },
    { check_runs: [] },
    { check_suites: [] },
  );
  const attempt = (
    action: Parameters<typeof mergeAttempt>[0]["action"],
    automatic: boolean,
    autoMerge: boolean,
  ) =>
    mergeAttempt({ action, automatic }, autoMerge, head.sha, ready, undefined);
  const landing = attempt("watch", true, true);
  expect(mergeOrigin(pull, landing)).toBe("automatic");
  expect(mergeOrigin(pull, attempt("publish", true, true))).toBe("automatic");
  for (const manual of [
    attempt("publish", false, true),
    attempt("watch", false, true),
    attempt("watch", true, false),
    attempt("merge-pr", true, true),
    attempt("refresh-pr", true, true),
  ])
    expect(mergeOrigin(pull, manual)).toBe("manual");
  expect(mergeOrigin(pull, undefined)).toBe("external");
  expect(mergeOrigin(pull, { ...landing, head: base.sha })).toBe("external");
  expect(mergeOrigin({ ...pull, merged_by: { login: "owner" } }, landing)).toBe(
    "external",
  );
  expect(
    ownedPull({ ...data, state: "closed" }, repo, { ...view, number: 16 }, bot)
      .state,
  ).toBe("closed");
  for (const patch of [
    { body: "another article" },
    { user: { login: "owner" } },
    { base: { ...base, ref: "sandbox" } },
    { head: { ...head, repo: { ...base.repo, id: 9 } } },
    { head: { ...head, ref: "neatseo/article-someone-else" } },
  ]) {
    expect(() => ownedPull({ ...data, ...patch }, repo, view, bot)).toThrow(
      Unverified,
    );
  }
  expect(() => ownedPull(data, repo, { ...view, number: 8 }, bot)).toThrow(
    Unverified,
  );
});

test("pending deployments, failed and pre-existing checks, required reviews, drafts and private visibility remain distinct", () => {
  const clean = { mergeable_state: "clean" };
  const success = {
    name: "build",
    status: "completed",
    conclusion: "success",
    id: 42,
    html_url: "https://github.com/check?key=private",
  };
  const failure = {
    ...success,
    conclusion: "failure",
    output: { summary: "Missing environment variable X" },
  };
  const none = { check_suites: [] };
  const ready = checks({ statuses: [] }, { check_runs: [success] }, none);
  expect(ready.list[0]?.url).toBe("https://github.com/check");
  expect(readiness(clean, ready, false)).toBe("ready");
  const queued = checks(
    { statuses: [] },
    { check_runs: [success] },
    {
      check_suites: [
        {
          id: 1,
          status: "queued",
          conclusion: null,
          latest_check_runs_count: 1,
        },
      ],
    },
  );
  expect(readiness(clean, queued, false)).toBe("checking");
  expect(readiness({ ...clean, draft: true }, ready, false)).toBe("draft");
  for (const [mergeable_state, outcome] of [
    ["unknown", "checking"],
    ["dirty", "conflict"],
    ["behind", "update"],
    ["blocked", "blocked"],
    ["has_hooks", "ready"],
  ] as const) {
    expect(readiness({ mergeable_state }, ready, false)).toBe(outcome);
  }
  const failed = checks({ statuses: [] }, { check_runs: [failure] }, none);
  expect(readiness(clean, failed, false)).toBe("failed");
  expect(baselineFailure(failed, ready)).toBeFalse();
  expect(baselineFailure(failed, failed)).toBeTrue();
  const newError = checks(
    { statuses: [] },
    {
      check_runs: [
        { ...failure, output: { summary: "Type error in new page" } },
      ],
    },
    none,
  );
  const noDetails = checks(
    { statuses: [] },
    { check_runs: [{ ...failure, output: null }] },
    none,
  );
  expect(baselineFailure(failed, newError)).toBeFalse();
  expect(baselineFailure(noDetails, noDetails)).toBeFalse();
  const failureFrom = (id: number, suffix: string) =>
    checks(
      { statuses: [] },
      {
        check_runs: [
          { ...failure, name: "a".repeat(100) + suffix, app: { id } },
        ],
      },
      none,
    );
  const first = failureFrom(1, "CI");
  expect(baselineFailure(first, failureFrom(2, "CI"))).toBeFalse();
  expect(baselineFailure(first, failureFrom(1, "preview"))).toBeFalse();
  expect(baselineFailure(first, failureFrom(1, "CI"))).toBeTrue();
  const head = "a".repeat(40);
  const compared = "b".repeat(40);
  const grant = { action: "watch", automatic: true } as const;
  mergeAttempt(grant, true, head, first, compared);
  const [persisted] = structuredClone(first.list);
  expect(persisted?.baseline).toMatchObject({ head, compared });
  expect(persisted?.baseline?.key).toMatch(/^[a-f0-9]{64}$/);
  for (const other of [failureFrom(2, "CI"), failureFrom(1, "preview")]) {
    expect(other.list[0]?.name).toBe(persisted?.name);
    mergeAttempt(grant, true, head, other, compared);
    expect(other.list[0]?.baseline?.key).not.toBe(persisted?.baseline?.key);
  }
  mergeAttempt(grant, true, head, failed, undefined);
  expect(failed.list[0]?.baseline).toBeUndefined();
  mergeAttempt({ ...grant, automatic: false }, true, head, failed, compared);
  expect(failed.list[0]?.baseline).toBeUndefined();
  expect(
    baselineFailure(
      failed,
      checks(
        { statuses: [{ context: "build", state: "failure" }] },
        { check_runs: [] },
        none,
      ),
    ),
  ).toBeFalse();
  expect(readiness({ mergeable_state: "unstable" }, failed, true)).toBe(
    "ready",
  );
  expect(readiness({ mergeable_state: "blocked" }, failed, true)).toBe(
    "blocked",
  );
  const pending = checks(
    { statuses: [{ context: "deploy", state: "pending" }] },
    { check_runs: [failure] },
    none,
  );
  expect(readiness(clean, pending, false)).toBe("checking");
  expect(baselineFailure(failed, pending)).toBeFalse();
  const hidden = checks(null, null, null);
  expect(hidden.visible).toBeFalse();
  expect(hidden.list.every((c) => c.status === "skipped")).toBeTrue();
  for (const mergeable_state of ["unstable", "clean", "has_hooks"]) {
    expect(readiness({ mergeable_state }, hidden, false)).toBe("blocked");
    expect(
      readiness(
        { mergeable_state },
        checks({ statuses: [] }, null, none),
        false,
      ),
    ).toBe("blocked");
  }
  expect(readiness({ mergeable_state: "blocked" }, hidden, false)).toBe(
    "blocked",
  );
});

test("an empty failed workflow blocks a clean PR without treating unused installations as pending", () => {
  const suite = {
    id: 1,
    status: "completed",
    conclusion: "failure",
    latest_check_runs_count: 0,
    app: { name: "GitHub Actions" },
  };
  const report = checks(
    { statuses: [] },
    { check_runs: [] },
    {
      check_suites: [
        suite,
        { ...suite, id: 2, status: "queued", conclusion: null },
        { ...suite, id: 3, latest_check_runs_count: 1 },
      ],
    },
  );
  expect(report.visible).toBeTrue();
  expect(report.list).toHaveLength(1);
  expect(report.failed[0]?.check.status).toBe("failed");
  expect(readiness({ mergeable_state: "clean" }, report, false)).toBe("failed");
});
