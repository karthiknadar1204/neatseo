import { expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Both doctor commands inspect host capabilities offline without exposing project data or changing files", () => {
  const home = mkdtempSync(join(tmpdir(), "neatseo-doctor-"));
  const cwd = join(home, "project");
  const tools = [
    "list_projects",
    "get_project_context",
    "list_reports",
    "get_report",
    "research_keywords",
    "get_keyword_metrics",
    "get_serp_results",
  ].map((name) => ({ name: "mcp__openseo__" + name }));
  const id = crypto.randomUUID();
  const data = { authorized: true, matchingProjects: [{ id }], tools };
  function invoke(args: string[], input: unknown) {
    const result = Bun.spawnSync(
      [
        process.execPath,
        "--no-env-file",
        join(import.meta.dir, "../src/index.ts"),
        ...args,
        "--format",
        "json",
      ],
      {
        cwd,
        stdin: Buffer.from(JSON.stringify(input)),
        env: { HOME: home, NEATSEO_CONFIG_DIR: join(cwd, "state") },
      },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stderr.toString()).toBe("");
    const output = result.stdout.toString();
    expect(output).not.toContain(id);
    return JSON.parse(output).openSeo;
  }
  try {
    mkdirSync(cwd);
    const file = "host.json";
    writeFileSync(join(cwd, file), JSON.stringify(data));
    const alias = invoke(["doctor", "skills", "--file", file], {});
    const args = ["skills", "doctor", "--json", "-"];
    expect(alias).toEqual(invoke(args, data));
    expect(alias).toMatchObject({
      status: "reported available",
      reportsAvailable: true,
      freshLookupsAvailable: true,
    });
    expect(invoke(args, { ...data, matchingProjects: [{}] })).toMatchObject({
      status: "check project",
      reportsAvailable: false,
      freshLookupsAvailable: false,
    });
    expect(invoke(args, { ...data, matchingProjects: [] }).status).toBe(
      "no matching project",
    );
    expect(
      invoke(args, {
        ...data,
        tools: tools.map(({ name }) => name.replace("openseo", "other")),
      }).status,
    ).toBe("absent");
    expect(invoke(args, { ...data, tools: tools.slice(2) })).toMatchObject({
      status: "limited",
      reportsAvailable: false,
      freshLookupsAvailable: false,
    });
    expect(readdirSync(cwd)).toEqual([file]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
