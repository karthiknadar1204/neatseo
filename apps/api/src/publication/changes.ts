import { createHash } from "node:crypto";
import { safeSourceText } from "../repository-archive";

export class Unverified extends Error {}
export type Entry = { type: string; mode: string; sha: string; size?: number };
export type Tree = ReadonlyMap<string, Entry>;
export type Change =
  | { path: string; mode: string; type: "blob"; content: string }
  | { path: string; mode: string; type: "blob"; sha: string | null };
export type PullFile = {
  filename: string;
  sha: string;
  status: string;
  additions: number;
  deletions: number;
};

function entry(tree: Tree, path: string) {
  const parts = path.split("/");
  if (
    !path ||
    Buffer.byteLength(path) > 1000 ||
    /[\\\p{Cc}]/u.test(path) ||
    parts.some((p) => !p || p.startsWith("."))
  )
    throw new Unverified("The website patch contains an unsafe path.");
  for (let i = 1; i < parts.length; i++) {
    const dir = tree.get(parts.slice(0, i).join("/"));
    if (dir && dir.type !== "tree")
      throw new Unverified(
        "A website folder has been replaced by another file.",
      );
  }
  const file = tree.get(path);
  if (
    file &&
    (file.type !== "blob" || !["100644", "100755"].includes(file.mode))
  )
    throw new Unverified("A website file changed type or is a symbolic link.");
  return file;
}

function same(left: Entry | undefined, right: Entry | undefined) {
  return (
    left?.mode === right?.mode &&
    left?.sha === right?.sha &&
    left?.type === right?.type
  );
}
const patchLimit = 2200000;
function contentId(content: string) {
  return createHash("sha1")
    .update("blob " + Buffer.byteLength(content) + "\0")
    .update(content)
    .digest("hex");
}
function blob(change: Change) {
  return "sha" in change ? change.sha : contentId(change.content);
}
export function sourceText(oid: string, size: number, encoded: string) {
  if (size > patchLimit || encoded.length > 3100000)
    throw new Unverified("The edited file exceeds the website patch limit.");
  const text = Buffer.from(encoded, "base64").toString("utf8");
  if (
    Buffer.byteLength(text) !== size ||
    contentId(text) !== oid ||
    !safeSourceText(text)
  )
    throw new Unverified(
      "The edited file could not be verified as safe UTF-8 text.",
    );
  return text;
}
export function websiteChanges(
  tree: Tree,
  files: ReadonlyMap<string, string>,
): Change[] {
  if (!files.size || files.size > 32)
    throw new Unverified(
      "The website patch must contain between 1 and 32 files.",
    );
  const changes: Change[] = [];
  let total = 0;
  for (const [path, content] of files) {
    const old = entry(tree, path);
    total += Buffer.byteLength(content);
    if (total > patchLimit || !content.trim() || !safeSourceText(content))
      throw new Unverified(
        "The website patch is empty, too large or contains private data.",
      );
    const change = {
      path,
      type: "blob" as const,
      mode: old?.mode ?? "100644",
      content,
    };
    if (old?.sha !== blob(change)) changes.push(change);
  }
  return changes;
}

export function changedPaths(before: Tree, now: Tree, paths: Iterable<string>) {
  return [...paths].filter(
    (path) => !same(entry(before, path), entry(now, path)),
  );
}

export async function conflictText(
  before: Tree,
  current: Tree,
  paths: string[],
  read: (sha: string) => Promise<string>,
) {
  const edits = new Map<string, { before: string; current: string }>();
  let originalSize = 0;
  let currentSize = 0;
  for (const path of paths) {
    const from = entry(before, path);
    const to = entry(current, path);
    if (!from || !to || from.mode !== to.mode)
      throw new Unverified(
        "A website file was added, deleted or changed type during review. The owner’s version was preserved.",
      );
    originalSize += from.size ?? 0;
    currentSize += to.size ?? 0;
    if (originalSize > patchLimit || currentSize > patchLimit)
      throw new Unverified("The edited files exceed the website patch limit.");
    const [first, last] = await Promise.all([read(from.sha), read(to.sha)]);
    edits.set(path, { before: first, current: last });
  }
  return edits;
}

export function applied(tree: Tree, changes: Change[]) {
  return changes.every((c) => {
    const sha = blob(c);
    const actual = entry(tree, c.path);
    return sha === null
      ? !actual
      : sha === actual?.sha && actual.mode === c.mode;
  });
}
export function rollbackChanges(
  before: Tree,
  merged: Tree,
  current: Tree,
  changes: Change[],
): Change[] {
  if (
    !changes.length ||
    !applied(merged, changes) ||
    !applied(current, changes)
  ) {
    throw new Unverified(
      "A published file has changed since the merge. The rollback was stopped to protect later edits.",
    );
  }
  return changes.map(({ path }) => {
    const original = entry(before, path);
    return {
      path,
      mode: original?.mode ?? "100644",
      type: "blob",
      sha: original?.sha ?? null,
    };
  });
}

export function verifyDiff(files: PullFile[], changes: Change[]) {
  if (
    !files.length ||
    files.length !== changes.length ||
    new Set(files.map((f) => f.filename)).size !== files.length
  )
    throw new Unverified(
      "GitHub’s changed files do not match the verified website patch.",
    );
  for (const file of files) {
    const change = changes.find((c) => c.path === file.filename);
    if (!change)
      throw new Unverified("The pull request includes an unrelated file.");
    const next = blob(change);
    if (next === null && file.status === "removed") continue;
    if (
      next !== file.sha ||
      !["added", "modified"].includes(file.status) ||
      ("content" in change && file.additions === 0 && file.deletions >= 10)
    )
      throw new Unverified(
        "The pull request removes, empties or changes a file outside the verified patch.",
      );
  }
}
