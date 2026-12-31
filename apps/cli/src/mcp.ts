import { permissionHint } from "./args";
import { accessToken, login, logout } from "./oauth";
import { credentials, directory, CliError } from "./session";
import { object, type Fields } from "./client";
const resource = "/api/mcp";
const mcpStore = credentials(directory, "mcp-session.json");
async function request(base: string, method: string, params: Fields) {
  const session = mcpStore.read();
  if (session.origin !== base)
    throw new CliError("The MCP grant belongs to another origin.");
  const token = await accessToken(session, mcpStore, resource);
  const response = await fetch(base + resource, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(90000),
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method,
      params,
    }),
  });
  if (!response.ok)
    throw new CliError(
      "MCP returned HTTP " + response.status + ". Check the grant.",
      response.status === 401 ? 3 : 7,
      "MCP_ERROR",
    );
  const rpc = object(await response.json());
  if (rpc.error)
    throw new CliError(
      "MCP rejected " + method + ". Check the tool and arguments.",
    );
  return object(rpc.result);
}
export async function mcp(
  base: string,
  path: string[],
  scope: string,
  launch: boolean,
  input: Fields,
) {
  const [, verb, name] = path;
  if (verb !== "call" && Object.keys(input).length)
    throw new CliError("Only mcp call accepts JSON input. Use mcp status to inspect the grant.");
  if (path.length > (verb === "call" ? 3 : 2))
    throw new CliError("Unexpected MCP arguments.");
  if (verb === "setup") {
    if (scope.split(" ").includes("credentials"))
      throw new CliError("Provider and traffic collection keys can only be managed over REST.");
    if (mcpStore.exists())
      throw new CliError(
        "Disconnect the current MCP session before linking another.",
      );
    return login(base, scope, launch, mcpStore, resource);
  }
  if (verb === "status" && !mcpStore.exists())
    return {
      url: base + resource,
      connected: false,
      next: "neatseo mcp setup",
    };
  if (verb === "disconnect") {
    const session = mcpStore.read();
    if (session.origin !== base)
      throw new CliError("The MCP grant belongs to another origin.");
    await logout(session, mcpStore, resource);
    return { connected: false };
  }
  if (verb === "status" || verb === "tools") {
    const data = await request(base, "tools/list", {});
    if (!Array.isArray(data.tools))
      throw new CliError("The MCP server returned an invalid list.");
    return verb === "tools"
      ? data.tools
      : {
          connected: true,
          url: base + resource,
          operations: data.tools.length,
        };
  }
  if (verb === "call" && name) {
    const result = await request(base, "tools/call", {
      name,
      arguments: input,
    });
    if (!Array.isArray(result.content)) throw new CliError("No MCP result.");
    const data = object(result.content[0]);
    if (typeof data.text !== "string")
      throw new CliError("No MCP text result.");
    const body = JSON.parse(data.text);
    if (result.isError && body?.code === "INSUFFICIENT_SCOPE")
      throw new CliError(permissionHint(body, true), 4, body.code);
    if (result.isError)
      throw new CliError(
        "MCP operation failed. " + String(body.code ?? "Check permissions."),
        4,
        "MCP_REJECTED",
      );
    return { data: body, receipt: object(result._meta ?? {}).receipt };
  }
  throw new CliError(
    "Use mcp setup, status, tools, call <operation> or disconnect.",
  );
}
