import { test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve, join } from "node:path";
import { version } from "../package.json";

test("60A · install, replace and remove the CLI archive outside the workspace without registry access", async () => {
  const directory = await mkdtemp(join(tmpdir(), "neatseo-install-"));
  const root = resolve(import.meta.dir, "..");
  const install = join(directory, "bun");
  const archive = join(root, "dist", "neatseo-" + version + ".tgz");
  const bin = join(install, "bin", "neatseo");
  const env = {
    HOME: directory,
    BUN_INSTALL: install,
    BUN_INSTALL_CACHE_DIR: join(directory, "cache"),
    NEATSEO_CONFIG_DIR: join(directory, "config"),
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:1",
    PATH: dirname(process.execPath) + ":/usr/bin:/bin",
  };
  const run = async (cwd: string, ...command: string[]) => {
    const child = Bun.spawn(command, {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [status, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (status !== 0)
      throw Error(err || "Command exited with status " + status);
    return out.trim();
  };
  try {
    await run(root, process.execPath, "--no-env-file", "scripts/package.ts");
    const digest = new Bun.CryptoHasher("sha256")
      .update(await Bun.file(archive).arrayBuffer())
      .digest("hex");
    expect(await Bun.file(archive + ".sha256").text()).toStartWith(
      digest + " ",
    );
    const add = () =>
      run(
        directory,
        process.execPath,
        "add",
        "-g",
        "--ignore-scripts",
        archive,
      );
    await add();
    expect(await run(directory, bin, "--version")).toBe(version);
    expect(await run(directory, bin, "help", "articles")).toContain(
      "articles create",
    );
    for (const shell of ["zsh", "fish", "bash"])
      expect(await run(directory, bin, "completion", shell)).toContain(
        "neatseo",
      );
    expect(
      await run(directory, bin, "skills", "list", "--format", "json"),
    ).toContain("launch-app-seo");
    expect(await run(directory, bin, "help", "research")).toEqual(
      await run(
        root,
        process.execPath,
        "--no-env-file",
        "src/index.ts",
        "help",
        "research",
      ),
    );
    await add();
    expect(await run(directory, bin, "--version")).toBe(version);
    await run(directory, process.execPath, "remove", "-g", "neatseo");
    expect(await Bun.file(bin).exists()).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
