#!/usr/bin/env bun
import { writer } from "./writer";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { args, help, loginScopes } from "./args";
import { flaggedInput, lookup, menu, type Catalog } from "./operations";
import { AuthorizationResponseError, ResponseBodyError } from "oauth4webapi";
import { accessToken, login, logout } from "./oauth";
import { CliError, origin, store } from "./session";

function body(value: string) {
  try {
    const obj = JSON.parse(value);
    if (obj && typeof obj === "object" && !Array.isArray(obj))
      return obj as Record<string, unknown>;
  } catch {
    throw new CliError("Provide a JSON object with --json.");
  }
  throw new CliError("Provide a JSON object with --json.");
}

async function run() {
  const {
    positionals: [command, ...extra],
    values,
    flags,
  } = args(process.argv.slice(2));
  if (values.help || command === "help" || !process.argv.slice(2).length)
    return console.log(help);
  if (!command) throw new CliError(help);
  const listing =
    command === "list" || command === "tools" || command === "describe";
  const control =
    command === "login" || command === "logout" || command === "writer";
  if (
    command === "describe" &&
    (extra.length !== 1 || !/^[a-z][a-z0-9_]*$/.test(extra[0]!))
  )
    throw new CliError("Use neatseo describe <operation>.");
  if (
    (command !== "writer" && command !== "describe" && extra.length) ||
    (command !== "writer" && values.watch) ||
    ((listing || control) && (flags.size || values.json !== undefined)) ||
    (values.legacy && !listing && !flags.size) ||
    !/^[a-z][a-z0-9_]*$/.test(command)
  )
    throw new CliError(help);
  const endpoint = Bun.env.NEATSEO_URL;
  const url = values.url ?? endpoint;
  const local = "http://localhost:3100";
  if (command === "login") {
    const result = await login(
      origin(url ?? local),
      loginScopes(values.scopes),
      !values["no-open"],
    );
    return console.log(JSON.stringify(result));
  }
  if (values.scopes !== undefined || values["no-open"])
    throw new CliError(help);
  const supplied = Bun.env.NEATSEO_TOKEN;
  if (supplied && command === "logout")
    throw new CliError(
      "Unset the token environment variable and revoke access in Settings → Developer access.",
    );
  const session = supplied ? null : store.read();
  const base = origin(session?.origin ?? endpoint ?? local);
  if (url && origin(url) !== base)
    throw new CliError("The credential belongs to another origin.");
  if (command === "logout" && session) {
    await logout(session);
    return console.log(JSON.stringify({ connected: false }));
  }
  if (values.out && existsSync(values.out))
    throw new CliError("The export path already exists. Choose another file.");
  async function call(command: string, input: string | null): Promise<unknown> {
    const current = supplied ? null : store.read();
    if (
      current &&
      (current.origin !== base || current.clientId !== session?.clientId)
    )
      throw new CliError("The signed-in session changed.");
    const token = current ? await accessToken(current) : supplied;
    const urlPath =
      "/api/v1/agent" +
      (input ? "/" + command : values.legacy ? "?include=legacy" : "");
    const response = await fetch(base + urlPath, {
      method: input ? "POST" : "GET",
      body: input,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
    });
    const receipt = response.headers.get("X-Neatseo-Receipt");
    if (values.receipt && receipt) console.error("Receipt " + receipt);
    if (!response.ok) {
      const err = (await response.json().catch(() => null)) as {
        code?: string;
      } | null;
      const code =
        err?.code && /^[A-Z_]{1,80}$/.test(err.code)
          ? err.code
          : "REQUEST_FAILED";
      const retry = response.headers.get("retry-after");
      const details = [
        `HTTP ${response.status} ${code}`,
        response.status === 401 && "Sign in again with neatseo login.",
        code === "INSUFFICIENT_SCOPE" &&
          "Use neatseo login --scopes to request the required permission.",
        response.status === 429 && retry && `Retry after ${retry} seconds.`,
      ].filter(Boolean);
      throw new CliError(details.join("\n"));
    }
    return response.json();
  }
  if (command === "writer") {
    if (!extra.length || values.out) throw new CliError(help);
    return writer(extra, !!values.watch, call);
  }
  const input = body(
    values.json === "-" ? await Bun.stdin.text() : (values.json ?? "{}"),
  );
  const execute = async () => {
    if (!listing && !flags.size) return call(command, JSON.stringify(input));
    const catalog = (await call("list", null)) as Catalog;
    if (command === "list") return catalog;
    if (command === "tools") return menu(catalog);
    if (command === "describe") return lookup(catalog, extra[0]!);
    const operation = lookup(catalog, command);
    return call(command, JSON.stringify(flaggedInput(operation, flags, input)));
  };
  const result = await execute();
  const output =
    typeof result === "string" && command === "tools"
      ? result
      : JSON.stringify(result, null, 2) + "\n";
  if (!values.out) return process.stdout.write(output);
  try {
    await writeFile(values.out, output, { flag: "wx", mode: 0o600 });
  } catch {
    throw new CliError(
      "Request completed but the export file could not be written.",
    );
  }
}

try {
  await run();
} catch (error) {
  const message =
    error instanceof CliError
      ? error.message
      : error instanceof AuthorizationResponseError
        ? "Authorization declined."
        : error instanceof ResponseBodyError
          ? "Authorization failed. Sign in again with neatseo login."
          : "Could not complete the request. Check the Neatseo URL and connection.";
  console.error(message);
  process.exitCode = 1;
}
