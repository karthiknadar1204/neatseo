import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  NativeFailure,
  type NativeBuild,
  type PublicationBuild,
} from "@repo/db";
import { buildNative, maxNativePasses } from "../native/build";
import { Unverified } from "./changes";

type Changed = ReadonlyMap<string, { before: string; current: string }>;
const execute = promisify(execFile);

export async function reapply(
  patch: ReadonlyMap<string, string>,
  changed: Changed,
) {
  const files = new Map(patch);
  if (!changed.size) return files;
  const cwd = await mkdtemp(join(tmpdir(), "neatseo-merge-"));
  try {
    for (const [path, { before, current }] of changed) {
      const proposed = files.get(path);
      if (!proposed || proposed === before || proposed === current)
        throw new Unverified(
          "The expected website change is missing or already applied.",
        );
      const names = ["current", "base", "proposal"];
      for (const [index, value] of [current, before, proposed].entries())
        await writeFile(join(cwd, names[index]!), value, { mode: 0o600 });
      const run = (mode: string) =>
        execute("git", ["merge-file", "-p", mode, ...names], {
          cwd,
          env: {
            PATH: process.env.PATH,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: "/dev/null",
          },
          timeout: 15000,
          maxBuffer: 2200000,
        });
      const { stdout } = await run("--diff3").catch(async (error) => {
        const conflict = new Unverified(
          "An overlapping edit in " +
            path +
            " needs review. The original files are unchanged.",
        );
        if (!Number.isInteger(error.code) || error.code < 1 || error.code > 127)
          throw new NativeFailure("Git could not compare the website files.");
        const lines = String(error.stdout).split("\n");
        const markers = lines.filter((line) => line.startsWith("||||||| "));
        if (
          markers.length !== error.code ||
          [current, before, proposed].some((s) =>
            /^(?:\|{7}|={7}|<{7}|>{7})/m.test(s),
          ) ||
          lines.some(
            (line, index) =>
              line.startsWith("||||||| ") && lines[index + 1] !== "=======",
          )
        )
          throw conflict;
        return run("--union");
      });
      if (stdout === current || stdout === proposed || !stdout.trim())
        throw new Unverified(
          "The merge would discard changes in " + path + ".",
        );
      files.set(path, stdout);
    }
    return files;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function repairPublication(
  input: PublicationBuild,
  sha: string,
  problems: string[],
  changed: Changed,
  env: Record<string, string | undefined>,
) {
  await input.guard();
  const { native, view } = input;
  const files = await reapply(input.files, changed);
  const merged = new Map(
    [...changed.keys()].map((path) => [path, files.get(path)]),
  );
  const work: NativeBuild = {
    ...native,
    repo: { ...input.repo, sha },
    view: {
      ...native.view,
      sha,
      repairs: 0,
      proposalFailures: 0,
      reason: null,
      captures: [],
    },
    files,
    diagnostics: sha === view.baseSha ? problems : [],
  };
  for (let pass = 0; pass < maxNativePasses; pass++) {
    await input.guard();
    const model = await input.repairPass(sha, work.view.repairs);
    const status = await buildNative({ ...work, ...model }, env);
    if (
      work.view.route !== input.route ||
      work.view.listing !== native.view.listing
    )
      throw new Unverified(
        "The updated website no longer matches the approved article route.",
      );
    for (const [path, expected] of merged)
      if (files.get(path) !== expected)
        throw new Unverified(
          "The proposed repair would modify a concurrent edit in " + path + ".",
        );
    if (status === "ready") {
      await input.guard();
      return files;
    }
  }
  throw new NativeFailure(
    "The website repair did not pass preview validation.",
  );
}
