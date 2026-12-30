import { test, expect } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { investigationImport } from "@repo/contracts";
import { compareTerms, planOptions } from "../src/investigation";
import {
  bestSavedRun,
  checkReport,
  reconcile,
} from "../src/investigation-evidence";

function project() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "neatseo-skills-")));
  function skill(...args: string[]) {
    const r = Bun.spawnSync(
      [
        process.execPath,
        "--no-env-file",
        join(import.meta.dir, "../src/index.ts"),
        "skills",
        ...args,
        "--format",
        "json",
      ],
      { cwd, env: { HOME: cwd, NEATSEO_CONFIG_DIR: join(cwd, "state") } },
    );
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
    const value = JSON.parse(r.stdout.toString());
    return value.data ?? value;
  }
  return {
    cwd,
    skill,
    clean: () => rmSync(cwd, { recursive: true, force: true }),
  };
}

test("A clean client can discover, install, inspect and safely remove the companion skill without an account", () => {
  const { cwd, skill, clean } = project();
  try {
    expect(skill("list").installations).toHaveLength(2);
    for (const client of ["codex", "claude-code"]) {
      const args = ["--client", client];
      const dry = skill("install", ...args, "--dry-run");
      expect(existsSync(dry.location)).toBe(false);
      const installed = skill("install", ...args, "--pin", dry.version);
      expect(installed.location.startsWith(cwd + "/")).toBe(true);
      expect(skill("doctor", ...args).installations[0].status).toBe("current");
      expect(skill("install", ...args).changedOnDisk).toBe(false);
      const manifest = JSON.parse(
        readFileSync(join(installed.location, "manifest.json"), "utf8"),
      );
      for (const item of manifest.modules)
        expect(existsSync(join(installed.location, item.file))).toBe(true);
      const file = join(installed.location, "SKILL.md");
      writeFileSync(file, "local changes");
      expect(() => skill("update", ...args)).toThrow();
      expect(skill("update", ...args, "--dry-run").changed).toContain(
        "SKILL.md",
      );
      const updated = skill("update", ...args, "--confirm");
      expect(readFileSync(join(updated.backup, "SKILL.md"), "utf8")).toBe(
        "local changes",
      );
      expect(skill("remove", ...args).status).toBe("absent");
      expect(existsSync(installed.location)).toBe(false);
    }
    const explainer = skill("inspect", "launch-app-seo", "--task", "explainer");
    expect(
      explainer.modules.some((m: { name: string }) => m.name === "brief"),
    ).toBe(true);
    expect(
      explainer.modules.some((m: { name: string }) => m.name === "recovery"),
    ).toBe(false);
    const audit = skill("inspect", "--task", "visibility");
    expect(
      audit.modules.some((m: { name: string }) => m.name === "visibility"),
    ).toBe(true);
    expect(skill("doctor", "--json", '{"tools":[]}').openSeo.status).toBe(
      "absent",
    );
    expect(() =>
      skill("install", "--client", "codex", "--pin", "not-installed"),
    ).toThrow();
  } finally {
    clean();
  }
}, 20000);

test("OpenSEO diagnostics recognize host tool descriptors and require a unique authorized project", () => {
  const { skill, clean } = project();
  try {
    const tools = [
      "list_projects",
      "get_project_context",
      "list_reports",
      "get_report",
      "research_keywords",
      "get_keyword_metrics",
      "get_serp_results",
    ].map((name) => ({ name: "mcp__codex_apps__openseo_" + name }));
    const project = crypto.randomUUID();
    const check = (
      authorized: boolean,
      matchingProjects: string[],
      advertised: typeof tools,
    ) =>
      skill(
        "doctor",
        "--json",
        JSON.stringify({ authorized, matchingProjects, tools: advertised }),
      ).openSeo;
    expect(check(true, [project], tools)).toMatchObject({
      reportsAvailable: true,
      freshLookupsAvailable: true,
      missing: [],
    });
    expect(check(false, [project], tools)).toMatchObject({
      status: "check permissions",
      freshLookupsAvailable: false,
    });
    expect(check(true, [project, crypto.randomUUID()], tools)).toMatchObject({
      status: "choose project",
      reportsAvailable: false,
    });
    expect(check(true, [project], tools.slice(0, 4))).toMatchObject({
      reportsAvailable: true,
      freshLookupsAvailable: false,
    });
  } finally {
    clean();
  }
});

test("Installer leaves unknown files and symlinked destinations untouched", () => {
  const { cwd, skill, clean } = project();
  try {
    const foreign = join(cwd, "other");
    mkdirSync(foreign);
    symlinkSync(foreign, join(cwd, ".agents"));
    expect(() => skill("install", "--client", "codex")).toThrow();
    expect(existsSync(join(foreign, "skills"))).toBe(false);
    const { location } = skill("install", "--client", "claude-code");
    const extra = join(location, "user.md");
    writeFileSync(extra, "personal notes");
    expect(() =>
      skill("remove", "--client", "claude-code", "--confirm"),
    ).toThrow();
    expect(readFileSync(extra, "utf8")).toBe("personal notes");
  } finally {
    clean();
  }
});

test("Saved evidence retains exact terms, zero, unknown and missing observations and rejects incompatible use", () => {
  const scope = {
    projectId: crypto.randomUUID(),
    site: "https://service.example.org/",
  };
  const defaults = {
    country: "DE",
    language: "de",
    blockers: [],
    comparisonBlockers: [],
    pages: 0,
    tracked: 0,
    rejected: 0,
    measured: 0,
    approved: 0,
    target: 0,
    inventory: 0,
    backlog: 0,
    searchDays: 0,
    backoffUntil: null,
  };
  const options = {
    topic: "Bildverarbeitung",
    sources: "openseo",
    savedOnly: true,
  };
  const plan = planOptions(options, scope, defaults);
  expect(() =>
    planOptions({ ...options, market: "unknown" }, scope, defaults),
  ).toThrow();
  expect(() =>
    planOptions({ ...options, costMicros: 1 }, scope, defaults),
  ).toThrow();
  const observedAt = new Date().toISOString();
  const automatic = planOptions(
    { ...options, sources: "auto" },
    scope,
    defaults,
  );
  const run = {
    id: crypto.randomUUID(),
    site: automatic.site,
    shadow: false,
    status: "completed" as const,
    country: automatic.country,
    language: automatic.language,
    createdAt: observedAt,
    matching: [{ keyword: "  BILDVERARBEITUNG ", status: "approved" as const }],
  };
  const newer = {
    ...run,
    id: crypto.randomUUID(),
    createdAt: new Date(Date.now() + 1000).toISOString(),
  };
  expect(bestSavedRun(automatic, [run, newer])?.id).toBe(newer.id);
  expect(
    bestSavedRun(automatic, [
      { ...run, site: "https://other.example.org/" },
      { ...run, language: "en" },
      { ...run, country: "AT" },
      { ...run, shadow: true },
      { ...run, status: "running" },
      {
        ...run,
        matching: [{ keyword: "Bildverarbeitungskette", status: "approved" }],
      },
    ]),
  ).toBeUndefined();
  expect(
    bestSavedRun({ ...automatic, exclusions: [automatic.topic] }, [run]),
  ).toBeUndefined();
  expect(
    bestSavedRun({ ...automatic, freshSince: newer.createdAt }, [run]),
  ).toBeUndefined();
  expect(
    bestSavedRun({ ...automatic, device: "desktop" }, [run]),
  ).toBeUndefined();
  expect(
    bestSavedRun({ ...automatic, from: observedAt.slice(0, 10) }, [run]),
  ).toBeUndefined();
  expect(bestSavedRun(plan, [run])).toBeUndefined();
  const report = investigationImport.parse({
    kind: "neatseo.import.v1",
    ...scope,
    country: plan.country,
    language: plan.language,
    device: "all",
    source: "openseo",
    reportId: crypto.randomUUID(),
    usage: "public",
    observedAt,
    requested: ["Bildverarbeitung", "Kosten"],
    findings: [
      {
        query: "Bildverarbeitung",
        observedAt,
        source: "openseo",
        status: "estimated",
        reference: "result 1",
        volume: 0,
        difficulty: null,
      },
    ],
  });
  checkReport(plan, report);
  expect(report.findings[0]).toMatchObject({ volume: 0, difficulty: null });
  expect(reconcile(report.requested, report.findings)).toMatchObject({
    missing: ["Kosten"],
  });
  expect(() => checkReport({ ...plan, device: "mobile" }, report)).toThrow();
  expect(() =>
    checkReport({ ...plan, projectId: crypto.randomUUID() }, report),
  ).toThrow();
  expect(() => checkReport({ ...plan, sources: ["public"] }, report)).toThrow();
});

test("Research comparison groups normalized terms and retains every source, zero and missing measurement", () => {
  const first = { keyword: "Photo editing", source: "search", volume: 0 };
  const second = {
    keyword: "photo editing",
    source: "discovery",
    volume: null,
  };
  const current = { keyword: "PHOTO EDITING", source: "search", volume: 25 };
  const added = { keyword: "lighting", source: "discovery", volume: 8 };
  expect(
    compareTerms([first, second], [current, added], (row) => row.keyword),
  ).toEqual([
    { query: "photo editing", left: [first, second], right: [current] },
    { query: "lighting", left: [], right: [added] },
  ]);
});
