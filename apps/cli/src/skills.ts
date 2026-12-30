import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  entry,
  modules,
  reviewedSources,
  skillName,
  skillVersion,
} from "../skills/launch-app-seo";
import { CliError } from "./session";

const clients = { codex: ".agents", "claude-code": ".claude" } as const;
const manifest = {
  name: skillName,
  version: skillVersion,
  reviewedSources,
  modules: Object.entries(modules).map(([name, { body, ...info }]) => ({
    name,
    file: "references/" + name + ".md",
    ...info,
    sha256: createHash("sha256")
      .update(body + "\n")
      .digest("hex"),
  })),
};
const files: Record<string, string> = {
  "SKILL.md": entry,
  "manifest.json": JSON.stringify(manifest, null, 2) + "\n",
  ...Object.fromEntries(
    Object.entries(modules).map(([name, { body }]) => [
      "references/" + name + ".md",
      body + "\n",
    ]),
  ),
};

function inspectAt(base: string, client: keyof typeof clients) {
  const root = join(base, clients[client]);
  const parent = join(root, "skills");
  const location = join(parent, skillName);
  const info = { client, location, version: skillVersion };
  for (const path of [root, parent, location]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return { ...info, status: "absent" as const };
    if (!stat.isDirectory()) return { ...info, status: "unsafe" as const };
  }
  const children = readdirSync(location);
  if (
    children.some(
      (name) => !["SKILL.md", "manifest.json", "references"].includes(name),
    )
  )
    return { ...info, status: "unmanaged" as const };
  const refs = join(location, "references");
  if (!lstatSync(refs, { throwIfNoEntry: false })?.isDirectory())
    return { ...info, status: "unmanaged" as const };
  const owned = lstatSync(join(location, "manifest.json"), {
    throwIfNoEntry: false,
  });
  if (!owned?.isFile() || owned.size > 64000)
    return { ...info, status: "unmanaged" as const };
  let installed;
  try {
    installed = JSON.parse(
      readFileSync(join(location, "manifest.json"), "utf8"),
    );
  } catch {
    return { ...info, status: "unmanaged" as const };
  }
  if (
    installed?.name !== skillName ||
    typeof installed.version !== "string" ||
    !Array.isArray(installed.modules)
  )
    return { ...info, status: "unmanaged" as const };
  if (
    readdirSync(refs).some(
      (name) => !Object.hasOwn(files, "references/" + name),
    )
  )
    return { ...info, status: "unmanaged" as const };
  const changed = Object.entries(files)
    .filter(([path, expected]) => {
      const file = join(location, path);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      return (
        !stat?.isFile() ||
        stat.size !== Buffer.byteLength(expected) ||
        readFileSync(file, "utf8") !== expected
      );
    })
    .map(([name]) => name);
  return {
    ...info,
    installed: installed.version,
    changed,
    status: changed.length ? ("changed" as const) : ("current" as const),
  };
}

function install(
  info: ReturnType<typeof inspectAt>,
  action: string,
  confirm: boolean,
  dry: boolean,
) {
  const { location, status } = info;
  if (status === "unmanaged" || status === "unsafe")
    throw new CliError(
      "Existing or linked skill path is not managed by Neatseo. Inspect it before continuing.",
    );
  if (action === "install" && status === "changed")
    throw new CliError(
      "Local changes found. Run skills update --dry-run to inspect them.",
    );
  if (action === "update" && status === "absent")
    throw new CliError("Install this skill first.");
  if (dry || (action === "remove" ? status === "absent" : status === "current"))
    return { ...info, action, dryRun: dry, changedOnDisk: false };
  if (status === "changed" && !confirm)
    throw new CliError(
      "Local changes: " +
        info.changed.join(", ") +
        ". Inspect with --dry-run, then use --confirm to retain a backup and continue.",
    );
  const parent = dirname(location);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(parent, ".neatseo-"));
  const previous = join(dir, "previous");
  const staged = join(dir, "new");
  let backup: string | undefined;
  try {
    if (action !== "remove") {
      mkdirSync(join(staged, "references"), { recursive: true, mode: 0o700 });
      for (const [name, body] of Object.entries(files))
        writeFileSync(join(staged, name), body, { flag: "wx", mode: 0o600 });
    }
    if (status !== "absent") {
      renameSync(location, previous);
      backup = previous;
    }
    if (action !== "remove") renameSync(staged, location);
    if (status === "current") backup = undefined;
    return {
      ...info,
      action,
      status: action === "remove" ? "absent" : "current",
      changedOnDisk: true,
      backup,
    };
  } catch (error) {
    if (backup && !lstatSync(location, { throwIfNoEntry: false })) {
      renameSync(previous, location);
      backup = undefined;
    }
    throw error;
  } finally {
    if (!backup) rmSync(dir, { force: true, recursive: true });
  }
}

export function skills(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Record<string, unknown>,
) {
  const [, action, name] = path;
  if (path.length > 3 || (name && name !== skillName) || !action)
    throw new CliError(
      "Use skills list, inspect, doctor, install, update or remove for " +
        skillName +
        ".",
    );
  const modify =
    action === "install" || action === "update" || action === "remove";
  if (action !== "doctor" && Object.keys(input).length)
    throw new CliError("Skill commands accept JSON only for skills doctor. Use --dry-run to preview changes.");
  const allowed = modify
    ? ["client", "scope", "pin", "confirm", "dry-run"]
    : action === "inspect"
      ? ["task", "module", "search"]
      : ["client", "scope"];
  for (const [key, value] of flags) {
    if (
      !allowed.includes(key) ||
      (!["confirm", "dry-run"].includes(key) && !value)
    )
      throw new CliError(
        "Check the --" + key + " option for skills " + action + ".",
      );
    if (
      ["confirm", "dry-run"].includes(key) &&
      value !== undefined &&
      value !== "true"
    )
      throw new CliError("Provide --" + key + " without a value.");
  }
  if (action === "inspect") {
    const search = flags.get("search")?.toLowerCase();
    const task = flags.get("task");
    const module = flags.get("module");
    const selected = manifest.modules.filter(
      (item) =>
        (!task || item.tasks.includes(task)) &&
        (!module || item.name === module) &&
        (!search ||
          JSON.stringify(item).toLowerCase().includes(search) ||
          files[item.file]!.toLowerCase().includes(search)),
    );
    if (!selected.length)
      throw new CliError(
        "No matching research module. Use skills inspect to list tasks.",
      );
    return {
      ...manifest,
      entry,
      modules: selected.map((item) => ({ ...item, body: files[item.file] })),
    };
  }
  const scope = flags.get("scope") ?? "project";
  if (scope !== "project" && scope !== "user")
    throw new CliError("Choose --scope project or --scope user.");
  const base = scope === "user" ? homedir() : process.cwd();
  const client = flags.get("client");
  if (client !== undefined && client !== "codex" && client !== "claude-code")
    throw new CliError("Choose --client codex or --client claude-code.");
  const header = { name: skillName, scope, version: skillVersion };
  if (modify) {
    if (!client)
      throw new CliError("Choose --client codex or --client claude-code.");
    if (flags.has("pin") && flags.get("pin") !== skillVersion)
      throw new CliError(
        "This build bundles " +
          skillVersion +
          ". Install a release containing the requested version.",
      );
    return {
      ...header,
      ...install(
        inspectAt(base, client),
        action,
        flags.has("confirm"),
        flags.has("dry-run"),
      ),
    };
  }
  if (action !== "list" && action !== "doctor")
    throw new CliError("Unknown skill command.");
  const installations = (
    client ? ([client] as const) : (["codex", "claude-code"] as const)
  ).map((c) => inspectAt(base, c));
  const tools = Array.isArray(input.tools)
    ? input.tools.flatMap((item) => {
        const name = typeof item === "string" ? item : item?.name;
        if (typeof name !== "string") return [];
        const short = name.split("__");
        const tool = short.at(-1)!;
        if (tool.startsWith("openseo_")) return [tool.slice("openseo_".length)];
        return short.length === 1 || short.at(-2)?.toLowerCase() === "openseo"
          ? [tool]
          : [];
      })
    : [];
  const required = [
    "list_projects",
    "get_project_context",
    "list_reports",
    "get_report",
    "research_keywords",
    "get_keyword_metrics",
    "get_serp_results",
  ];
  const missing = required.filter((tool) => !tools.includes(tool));
  const access = input.authorized === true;
  const projects = Array.isArray(input.matchingProjects)
    ? input.matchingProjects.length
    : undefined;
  const openSeo = {
    optional: true,
    status: !Array.isArray(input.tools)
      ? "unknown"
      : !tools.length
        ? "absent"
        : !access
          ? "check permissions"
          : missing.length
            ? "limited"
            : projects === undefined
              ? "check project"
              : projects > 1
                ? "choose project"
                : projects === 1
                  ? "reported available"
                  : "no matching project",
    missing,
    reportsAvailable:
      access &&
      projects === 1 &&
      ["list_reports", "get_report"].every((tool) => tools.includes(tool)),
    freshLookupsAvailable: access && projects === 1 && !missing.length,
    source: "Host-reported capabilities only. No network or billing probe.",
    next: "Use saved evidence or provide the host's tools, authorized flag and matchingProjects array via --json -.",
  };
  return {
    ...header,
    installations,
    ...(action === "doctor" && {
      openSeo,
      packagedModules: manifest.modules.length,
    }),
  };
}
