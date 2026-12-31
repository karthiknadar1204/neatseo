#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { AuthorizationResponseError, ResponseBodyError } from "oauth4webapi";
import { args, help, loginScopes } from "./args";
import { CliError } from "./session";
import { lookup, menu, flaggedInput } from "./operations";
import { writer, configureWriter, writerCommand } from "./writer";
import {
  baseUrl,
  configure,
  connect,
  hasSession,
  object,
  preferences,
  profiles,
  selectProject,
  signIn,
  signOut,
} from "./client";
import { formats, output } from "./output";
import { mcp } from "./mcp";
import { investigation, investigationCommands } from "./investigation";
import { editorial, editorialCommands } from "./editorial";
import { setup, setupCommands, setupProgress } from "./setup";
import { doctor, doctorCommands } from "./doctor";
import { context, contextCommands } from "./context";
import { automation, automationCommands } from "./automation";
import { jobs, jobsCommands } from "./jobs";
import { queue, queueCommands } from "./queue";
import { visibility, visibilityCommands } from "./visibility";
import { traffic, trafficCommands } from "./traffic";
import { analytics, analyticsCommands } from "./analytics";
import { version } from "../package.json";

const basic: Record<string, string> = {
  login: "Authorize project access",
  init: "Set up a new account or sign in",
  logout: "Revoke this CLI connection",
  whoami: "get_identity",
  permissions: "Inspect access to the selected project",
  "project list": "Show linked projects",
  "project use": "Select a linked project",
  "workspace list": "Show linked workspaces",
  "workspace use": "Select a workspace with one connected project",
  "mcp setup": "Authorize independent MCP access",
  "mcp status": "Check MCP tools",
  "mcp disconnect": "Revoke the MCP connection",
  "mcp tools": "List available MCP tools",
  "mcp call": "Run one authorized MCP operation",
  "config list": "Show local configuration",
  "config set": "Set output table, json or markdown",
  "config writer set": "Save and select a local writer with <name> -- <executable> [arguments]",
  "config writer list": "List local writer adapters",
  "config writer use": "Select a saved writer by name",
  "config writer remove": "Remove a saved writer by name",
  writer: "Run the active local writer, --adapter <name>, or -- <executable> [arguments]",
  status: "get_overview",
};
const routes: Record<string, string> = {
  ...basic,
  ...analyticsCommands,
  ...trafficCommands,
  ...visibilityCommands,
  ...queueCommands,
  ...jobsCommands,
  ...automationCommands,
  ...contextCommands,
  ...doctorCommands,
  ...setupCommands,
  ...editorialCommands,
  ...investigationCommands,
};
const commandNames = Object.keys(routes).sort();
function describe(path: string[]) {
  const prefix = path.join(" ").replaceAll(".", " ");
  const rows = commandNames.filter(
    (k) => k === prefix || k.startsWith(prefix + " ") || !prefix,
  );
  if (!rows.length)
    throw new CliError("Unknown command. Use neatseo commands.");
  return rows.map((command) => ({ command, action: routes[command] }));
}
function usage(path: string[]) {
  const rows = describe(path);
  return (
    (path.length ? "Neatseo CLI\n" : help + "\n\n") +
    "\n" +
    rows.map((r) => "  " + r.command.padEnd(34) + r.action).join("\n") +
    "\n\nUse neatseo describe <command> for details. Use --json - for stdin, --out for a new file, --format table|json|markdown|csv and --project <id>.\n"
  );
}
function body(text: string) {
  try {
    return object(JSON.parse(text));
  } catch {
    throw new CliError("Provide a JSON object with --json.");
  }
}
let format = "",
  receipt: string | undefined,
  invocation = "";
async function run() {
  const argv = process.argv.slice(2);
  const separator = argv.indexOf("--");
  const options = separator === -1 ? argv : argv.slice(0, separator);
  if (options.some((v,i) => v === "--format=json" || (v === "--format" && options[i+1] === "json"))) format = "json";
  const { positionals: path, values, flags } = args(argv);
  const [command, ...extra] = path;
  invocation = command ?? "help";
  format = values.format ?? "";
  if (format && !formats.includes(format))
    throw new CliError("Choose --format " + formats.join(", ") + ".");
  if (!command && values.version) return console.log(version);
  if (values.help || command === "help" || !process.argv.slice(2).length)
    return process.stdout.write(usage(command === "help" ? extra : path));
  if (!command || !/^[a-z][a-z0-9_-]*$/.test(command))
    throw new CliError("Use neatseo help.");
  if (values.project !== undefined && !values.project.trim())
    throw new CliError("Supply the project name or ID after --project.");
  const keyPath = flags.get("key-out");
  if (values.out && keyPath && resolve(values.out) === resolve(keyPath))
    throw new CliError("Choose different files for --out and --key-out.");
  if (values.out && existsSync(values.out))
    throw new CliError("The export path already exists. Choose another file.");
  const legacy = ["tools", "list", "describe"].includes(command);
  if (
    legacy &&
    (flags.size ||
      values.json !== undefined ||
      values.file ||
      values.watch ||
      (command === "describe" ? !extra.length : extra.length))
  )
    throw new CliError(
      "Use neatseo " +
        command +
        (command === "describe" ? " <operation>" : "") +
        ".",
    );
  if (
    values.file &&
    (["templates", "articles", "pages"].includes(command) ||
      (command === "traffic" && extra[0] === "import"))
  ) {
    flags.set("file", values.file);
    delete values.file;
  }
  if (values.file && values.json !== undefined)
    throw new CliError("Choose one JSON input.");
  const grouped = [...commandNames]
    .reverse()
    .find((k) => k === path.join(" ") || path.join(" ").startsWith(k + " "));
  const raw =
    !grouped && !["commands", "completion", "writer"].includes(command);
  const emit = async (value: unknown, as?: string) =>
    output(
      value,
      format ||
        as ||
        (legacy || raw
          ? "json"
          : (preferences().output ??
            (process.stdout.isTTY ? "table" : "json"))),
      values.out,
      receipt,
    );
  if (command === "commands") {
    const search = flags.get("search") ?? extra.join(" ");
    return emit(
      commandNames
        .filter((k) => k.includes(search))
        .map((command) => ({ command, action: routes[command] })),
    );
  }
  if (command === "completion") {
    const shell = extra[0],
      names = [
        ...new Set([
          ...commandNames.map((c) => c.split(" ")[0]),
          "commands",
          "describe",
          "help",
          "writer",
        ]),
      ].join(" ");
    if (shell === "bash")
      return emit("complete -W '" + names + "' neatseo", "table");
    if (shell === "zsh")
      return emit(
        "compdef '_arguments \"1:command:(" + names + ")\"' neatseo",
        "table",
      );
    if (shell === "fish")
      return emit("complete -c neatseo -f -a '" + names + "'", "table");
    throw new CliError("Use completion bash, zsh or fish.");
  }
  const key = extra.join(" ").replaceAll(".", " ");
  if (command === "describe" && Object.hasOwn(routes, key)) {
    const action = routes[key]!;
    if (!/^[a-z]+_[a-z_]+$/.test(action) || !hasSession())
      return emit({ command: key, action, help: "neatseo help " + key });
    const c = connect({ ...values, legacy: true });
    return emit({ command: key, action, ...lookup(await c.catalog(), action) });
  }
  if (
    (["config", "logout", "permissions"].includes(command) ||
      [
        "workspace use",
        "project use",
        "workspace list",
        "project list",
      ].includes(grouped ?? "")) &&
    (flags.size || values.json !== undefined || values.file || values.watch)
  )
    throw new CliError(
      "Unsupported arguments. Run neatseo help " + command + ".",
    );
  if (command === "config" && extra[0] === "writer")
    return emit(configureWriter(extra.slice(1), separator !== -1 && args(options).positionals.length === 4));
  if (command === "config") return emit(configure(extra));
  const signin =
    command === "init" ||
    command === "login" ||
    grouped === "project create" ||
    grouped === "workspace create";
  if (
    (values.scopes !== undefined || values["no-open"]) &&
    !signin &&
    grouped !== "mcp setup"
  )
    throw new CliError("Choose scopes during login.");
  if (signin) {
    if (
      flags.size ||
      values.json !== undefined ||
      values.watch ||
      values.file ||
      extra.length !== (grouped?.endsWith(" create") ? 1 : 0)
    )
      throw new CliError("Use neatseo login --scopes <list>.");
    const intent =
      grouped === "workspace create"
        ? "workspace"
        : grouped === "project create"
          ? "project"
          : undefined;
    if (intent && values.project)
      throw new CliError(
        "Choose the new project in the browser. Omit --project.",
      );
    const requested = loginScopes(values.scopes);
    const signed = await signIn(
      baseUrl(values.url),
      requested,
      !values["no-open"] && !values["no-input"],
      intent,
      values.project,
    );
    const missingScopes = requested
      .split(" ")
      .filter((scope) => !signed.scopes.includes(scope));
    const next = await setupProgress(
      connect({ url: signed.origin, project: String(signed.project.id) }).call,
      signed.origin,
    ).catch(() => ({
      next: "Run neatseo setup resume to check the next step.",
    }));
    return emit({ ...signed, missingScopes, ...next }, "json");
  }
  if (grouped === "project use" || grouped === "workspace use") {
    if (
      extra.length !== 2 ||
      !extra[1]?.trim() ||
      (command === "project" && values.project)
    )
      throw new CliError("Choose a project or workspace ID.");
    return emit(
      await selectProject(
        extra[1]!,
        command === "workspace",
        values.url,
        values.project,
      ),
    );
  }
  if (command === "writer") {
    const named = flags.get("adapter");
    if (values.out || values.json !== undefined || values.file ||
        (flags.size && (flags.size !== 1 || !named || extra.length)) ||
        (extra.length && (separator === -1 || args(options).positionals.length !== 1)))
      throw new CliError("Use writer [--watch] [--adapter <name>] or writer -- <command>.");
    return writer(extra.length ? extra : writerCommand(named), !!values.watch, connect(values).call);
  }
  if (raw && extra.length && !(command === "describe" && extra.length === 1))
    throw new CliError("Unknown command. Use neatseo help.");
  async function readInput() {
    const source = values.file ?? values.json;
    return body(
      source === "-"
        ? await Bun.stdin.text()
        : values.file
          ? await Bun.file(values.file).text()
          : (values.json ?? "{}"),
    );
  }
  if (command === "doctor") {
    if (values.watch) throw new CliError("Doctor does not support --watch.");
    if (extra[0] !== "skills" && (values.file || values.json !== undefined))
      throw new CliError("Doctor does not accept a body.");
    if (extra[0] === "skills")
      return emit(
        await investigation(
          ["skills", "doctor", ...extra.slice(1)],
          flags,
          await readInput(),
          async () => {
            throw new CliError("Offline only.");
          },
        ),
      );
    const c = hasSession() ? connect(values) : undefined;
    const result = await doctor(
      path,
      flags,
      c?.base ?? baseUrl(values.url),
      c?.call,
    );
    if (!result.ready) process.exitCode = 6;
    return emit(result);
  }
  const canOffline = command === "skills" || command === "mcp";
  const conn = canOffline
    ? null
    : connect({
        ...values,
        legacy: values.legacy || (!!grouped && command !== "permissions"),
      });
  if (command === "logout" && conn) {
    if (extra.length) throw new CliError("Use neatseo logout.");
    if (values.project) await conn.call("get_project", "{}");
    return emit(await signOut(conn), "json");
  }
  const input = await readInput();
  if (values.watch) flags.set("watch", undefined);
  if (command === "mcp") {
    if (flags.size || values.project)
      throw new CliError(
        "Use the independent MCP session and --json for tool arguments.",
      );
    const result = await mcp(
        baseUrl(values.url),
        path,
        loginScopes(values.scopes),
        !values["no-open"] && !values["no-input"],
        input,
      );
    if ("receipt" in result && typeof result.receipt === "string") receipt = result.receipt;
    return emit(result);
  }
  if (command === "skills")
    return emit(
      await investigation(path, flags, input, async () => {
        throw new CliError("Local skill setup cannot call providers.");
      }),
    );
  if (!conn) throw new CliError("No connection.");
  const { catalog } = conn;
  const checkAccess =
    !!grouped && (flags.has("confirm") || input.confirm === true);
  const call: typeof conn.call = async (name, body) => {
    if (checkAccess) {
      const access = await catalog();
      if (!access.operations.some((entry) => entry.name === name))
        throw new CliError(
          "INSUFFICIENT_SCOPE for " +
            name +
            ". Use neatseo permissions to review the grant and neatseo login --scopes to request access.",
          4,
          "INSUFFICIENT_SCOPE",
        );
    }
    return conn.call(name, body);
  };
  async function execute() {
    if (command === "list") return catalog();
    if (command === "tools") return menu(await catalog());
    if (command === "describe") return lookup(await catalog(), extra[0]!);
    if (command === "permissions") {
      if (extra.length) throw new CliError("Use neatseo permissions.");
      const { workspaceId, projectId, scopes, operations } = await catalog();
      return { workspaceId, projectId, scopes, operations: operations.length };
    }
    if (grouped === "project list" || grouped === "workspace list") {
      if (extra.length !== 1) throw new CliError("Unexpected arguments.");
      const project = object(await call("get_project", "{}"));
      const all = Bun.env.NEATSEO_TOKEN ? [] : profiles();
      if (
        !all.some((p) => p.projectId === project.id && p.origin === conn!.base)
      )
        all.push({
          projectId: String(project.id),
          workspaceId: String(project.workspaceId),
          name: String(project.name),
          origin: conn!.base,
          active: true,
        });
      if (command === "project") return all;
      const groups = new Map<string, typeof all>();
      for (const linked of all) {
        const key = linked.origin + "/" + linked.workspaceId;
        const projects = groups.get(key);
        if (projects) projects.push(linked);
        else groups.set(key, [linked]);
      }
      return [...groups.values()].map((projects) => ({
        workspaceId: projects[0]!.workspaceId,
        origin: projects[0]!.origin,
        projects: projects.map(({ name, projectId, active }) => ({
          name,
          projectId,
          active,
        })),
      }));
    }
    if (grouped && Object.hasOwn(automationCommands, grouped))
      return automation(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(jobsCommands, grouped))
      return jobs(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(queueCommands, grouped))
      return queue(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(visibilityCommands, grouped))
      return visibility(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(trafficCommands, grouped))
      return traffic(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(analyticsCommands, grouped))
      return analytics(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(contextCommands, grouped))
      return context(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(setupCommands, grouped))
      return setup(path, flags, input, call, conn!.base);
    if (grouped && Object.hasOwn(investigationCommands, grouped))
      return investigation(path, flags, input, call);
    if (grouped && Object.hasOwn(editorialCommands, grouped))
      return editorial(path, flags, input, call);
    if (grouped && extra.length) throw new CliError("Unexpected arguments.");
    const operation = grouped ? routes[grouped]! : command!;
    if (operation === "issue_site_collector")
      throw new CliError(
        "Use traffic issue or traffic rotate with --key-out to save the key privately.",
      );
    if (["add_provider_key", "rotate_provider_key"].includes(operation))
      throw new CliError("Use providers connect or rotate with --key-stdin.");
    if (!flags.size) return call(operation, JSON.stringify(input));
    return call(
      operation,
      JSON.stringify(
        flaggedInput(lookup(await catalog(), operation), flags, input),
      ),
    );
  }
  try {
    const result = await execute();
    receipt = conn.receipt();
    if (
      grouped &&
      result &&
      typeof result === "object" &&
      "dryRun" in result &&
      result.dryRun === true
    ) {
      const { projectId, workspaceId } = await catalog();
      return await emit({
        ...result,
        destination: { projectId, workspaceId, origin: conn.base },
      });
    }
    if (
      grouped === "research export" &&
      (format === "csv" || format === "table") &&
      result &&
      typeof result === "object" &&
      "rows" in result &&
      Array.isArray(result.rows)
    )
      return await emit(result.rows);
    return await emit(result, typeof result === "string" ? "table" : undefined);
  } finally {
    receipt = conn.receipt();
  }
}
try {
  await run();
} catch (e) {
  const problem =
    e instanceof CliError
      ? e
      : e instanceof AuthorizationResponseError ||
          e instanceof ResponseBodyError
        ? new CliError(
            "Authorization failed. Sign in again with neatseo login.",
            3,
            "AUTHORIZATION_FAILED",
          )
        : new CliError(
            "Could not complete the request. Check the Neatseo connection and input files.",
            7,
            "REQUEST_FAILED",
          );
  if (format === "json")
    console.log(
      JSON.stringify({
        command: invocation,
        error: { code: problem.code, message: problem.message },
        receipt,
      }),
    );
  else console.error(problem.message);
  process.exitCode = problem.status;
}
