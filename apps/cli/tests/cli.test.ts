import { test, expect } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentials } from "../src/session";

const cli = join(import.meta.dir, "../src/index.ts");

function invoke(
  directory: string,
  env: Record<string, string>,
  ...args: string[]
) {
  const process = Bun.spawnSync([Bun.which("bun")!, cli, ...args], {
    env,
    cwd: directory,
  });
  return {
    status: process.exitCode,
    out: process.stdout.toString(),
    error: process.stderr.toString(),
  };
}

function run(directory: string, ...args: string[]) {
  return invoke(directory, { NEATSEO_CONFIG_DIR: directory }, ...args);
}

test("CLI keeps default and custom sessions isolated and binds tokens to their origin", () => {
  const directory = mkdtempSync(join(tmpdir(), "neatseo-session-"));
  try {
    const custom = join(directory, "alternate");
    const current = join(directory, ".config", "neatseo");
    const origin = "http://localhost:3100";
    const alternate = "http://localhost:4100";
    const session = {
      origin,
      clientId: crypto.randomUUID(),
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
      expires: Date.now() + 3600_000,
    };
    credentials(current).save(session);
    const check = (env: Record<string, string>) =>
      invoke(
        directory,
        { HOME: directory, ...env },
        "get_project",
        "--url",
        alternate,
        "--json",
        "[]",
      ).error;
    expect(check({})).toContain("another origin");
    credentials(custom).save({ ...session, origin: alternate });
    expect(check({ NEATSEO_CONFIG_DIR: custom })).toContain("JSON object");
    expect(check({ NEATSEO_URL: alternate })).toContain("another origin");
    expect(check({ NEATSEO_TOKEN: session.access })).toContain(
      "another origin",
    );
    expect(
      check({ NEATSEO_TOKEN: session.access, NEATSEO_URL: origin }),
    ).toContain("another origin");
    expect(
      check({ NEATSEO_TOKEN: session.access, NEATSEO_URL: alternate }),
    ).toContain("JSON object");
    expect(credentials(current).read().origin).toBe(origin);
    expect(credentials(custom).read().origin).toBe(alternate);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("CLI rejects bad input and cross-origin access before sending credentials", () => {
  const directory = mkdtempSync(join(tmpdir(), "neatseo-test-"));
  try {
    expect(run(directory, "list").error).toContain("neatseo login");
    expect(
      run(directory, "login", "--url", "http://example.org").error,
    ).toContain("HTTPS");
    expect(run(directory, "login", "--scopes", "admin").error).toContain(
      "Supported scopes",
    );
    const session = {
      origin: "http://localhost:3100",
      clientId: crypto.randomUUID(),
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
      expires: Date.now() + 3600_000,
    };
    credentials(directory).save(session);
    const result = run(directory, "get_report", "--url", "https://example.org");
    expect(result.status).toBe(1);
    expect(result.out).toBe("");
    expect(result.error).toContain("another origin");
    expect(result.error).not.toContain(session.access);
    expect(result.error).not.toContain(session.refresh);
    expect(run(directory, "get_project", "--json", "[]").error).toContain(
      "JSON object",
    );
    expect(run(directory, "list", "--out", "session.json").error).toContain(
      "already exists",
    );
    expect(credentials(directory).read()).toEqual(session);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("session rotation uses private files and refuses insecure paths", () => {
  const directory = mkdtempSync(join(tmpdir(), "neatseo-test-"));
  try {
    const folder = join(directory, "config");
    const path = join(folder, "session.json");
    const store = credentials(folder);
    const session = {
      origin: "https://app.example.com",
      clientId: crypto.randomUUID(),
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
      expires: Date.now() + 3600_000,
    };
    store.save(session);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const rotated = {
      ...session,
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
    };
    store.save(rotated);
    expect(store.read()).toEqual(rotated);
    expect(readdirSync(folder)).toEqual(["session.json"]);
    chmodSync(path, 0o644);
    expect(store.read).toThrow("private Neatseo session");
    store.remove();
    expect(readdirSync(folder)).toEqual([]);
    symlinkSync(cli, path);
    expect(store.read).toThrow("private Neatseo session");
    chmodSync(folder, 0o755);
    expect(() => store.save(session)).toThrow("private Neatseo configuration");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("help follows the SEO workflow without requiring a connection", () => {
  const directory = mkdtempSync(join(tmpdir(), "neatseo-help-"));
  try {
    const help = run(directory, "--help");
    expect(help.status).toBe(0);
    expect(run(directory, "help")).toEqual(help);
    expect(help.out).toContain("bun run neatseo");
    expect(help.out).toContain("NEATSEO_URL");
    expect(help.out).toContain("NEATSEO_TOKEN");
    expect(help.out).toContain("NEATSEO_CONFIG_DIR");
    expect(help.out).toContain("neatseo describe");
    expect(help.out).toContain("neatseo tools");
    expect(help.out).toContain("neatseo get_overview");
    expect(help.out).toContain("neatseo get_content_activity");
    expect(help.out).toContain("neatseo get_search_performance");
    expect(help.out).toContain("neatseo get_publication");
    expect(help.out).toContain("neatseo get_live_pages --json");
    expect(help.out).toContain("neatseo change_live_page --json -");
    expect(help.out).not.toMatch(
      /prompts|assistant monitoring|buyer questions|get_report\b/,
    );
    expect(run(directory, "describe").status).toBe(1);
    expect(run(directory, "describe", "get_project", "other").status).toBe(1);
    expect(run(directory, "list", "--limit", "2").status).toBe(1);
    expect(run(directory, "list", "--legacy").error).toContain("neatseo login");
    expect(
      run(directory, "get_content", "--limit", "1", "--limit=2").error,
    ).toContain("only once");
    expect(readdirSync(directory)).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
