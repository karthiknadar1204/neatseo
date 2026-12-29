import { expect, test, type Page } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { createInterface } from "node:readline";
import { URL, URLSearchParams } from "node:url";
import { baseURL, startApi, withSession } from "./api.js";
import { fixture } from "./traffic-fixtures.js";

test.use({ trace: "off" });
const read = "get_citation_gaps";
const decide = "decide_citation_gap";
const scopes = ["read", "automation"];

async function approve(page: Page, authorization: string) {
  await page.goto(authorization);
  await page.getByRole("combobox", { name: "Workspace and project" }).click();
  await page.getByRole("option").filter({ hasText: "Citation review" }).click();
  await page
    .getByRole("checkbox", { name: /Manage the queue and automation/ })
    .check();
  await page.getByRole("button", { name: "Allow access" }).click();
}

async function cliLogin(page: Page, directory: string) {
  const options = {
    cwd: new URL("../../apps/cli/", import.meta.url),
    env: { PATH: env.PATH, NEATSEO_CONFIG_DIR: directory },
  };
  const args = ["--no-env-file", "src/index.ts"];
  const login = spawn(
    "bun",
    [
      ...args,
      "login",
      "--no-open",
      "--url",
      baseURL,
      "--scopes",
      scopes.join(","),
    ],
    options,
  );
  const done = once(login, "close");
  try {
    const lines = createInterface({ input: login.stderr });
    const { value } = await lines[Symbol.asyncIterator]().next();
    if (!value?.startsWith(baseURL + "/api/oauth/authorize?"))
      throw Error("CLI login unavailable");
    await approve(page, value);
    expect((await done)[0]).toBe(0);
  } finally {
    if (login.exitCode === null) login.kill();
  }
  return (command: string, input?: object) => {
    const response = spawnSync(
      "bun",
      [...args, command, ...(input ? ["--json", JSON.stringify(input)] : [])],
      { ...options, encoding: "utf8", timeout: 15000 },
    );
    expect(response.status, response.stderr).toBe(0);
    return JSON.parse(response.stdout);
  };
}

async function mcpLogin(page: Page) {
  const state = randomUUID();
  const verifier = randomBytes(32).toString("base64url");
  const resource = baseURL + "/api/mcp";
  let code: string | null = null;
  const server = createServer((req, res) => {
    const query = new URL(req.url!, baseURL).searchParams;
    if (query.get("state") === state) code = query.get("code");
    res.end("Authorization received");
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Callback unavailable");
    const redirect_uri = "http://127.0.0.1:" + address.port + "/callback";
    const registered = await page.request.post("/api/oauth/register", {
      data: {
        client_name: "Citation review MCP",
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
      },
    });
    await expect(registered).toBeOK();
    const { client_id } = await registered.json();
    const params = new URLSearchParams({
      state,
      client_id,
      resource,
      redirect_uri,
      response_type: "code",
      scope: scopes.join(" "),
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    await approve(page, baseURL + "/api/oauth/authorize?" + params);
    await expect.poll(() => !!code).toBe(true);
    const token = await page.request.post("/api/oauth/token", {
      form: {
        grant_type: "authorization_code",
        client_id,
        resource,
        redirect_uri,
        code: code!,
        code_verifier: verifier,
      },
    });
    await expect(token).toBeOK();
    const { access_token } = await token.json();
    const send = async (method: string, params: object) => {
      const response = await page.request.post(resource, {
        headers: {
          Authorization: "Bearer " + access_token,
          Accept: "application/json, text/event-stream",
        },
        data: { id: randomUUID(), jsonrpc: "2.0", method, params },
      });
      await expect(response).toBeOK();
      const message = await response.json();
      expect(message.error).toBeUndefined();
      return message.result;
    };
    await send("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "Citation review MCP", version: "1.0" },
    });
    const { tools } = await send("tools/list", {});
    expect(tools.map((t: { name: string }) => t.name)).toEqual(
      expect.arrayContaining([read, decide]),
    );
    return {
      call: async (name: string, args: object) => {
        const result = await send("tools/call", { name, arguments: args });
        expect(result._meta.status).toBe(200);
        return JSON.parse(result.content[0].text);
      },
      revoke: async () => {
        await expect(
          await page.request.post("/api/oauth/revoke", {
            form: { token: access_token },
          }),
        ).toBeOK();
      },
    };
  } finally {
    server.close();
  }
}

test("59I · CLI and MCP read the same release and replay monitoring and dismissal without a second action", async ({
  page,
}) => {
  test.setTimeout(90000);
  const stop = await startApi("citation-clients");
  const directory = await mkdtemp(join(tmpdir(), "neatseo-clients-"));
  try {
    await withSession(page.context(), async ({ user }) => {
      const { workspaceId, projectId } = fixture(
        "report-data",
        user.id,
        "citation-gaps",
        "published",
      );
      const cli = await cliLogin(page, directory);
      try {
        expect(cli("get_project")).toMatchObject({
          workspaceId,
          id: projectId,
        });
        const mcp = await mcpLogin(page);
        try {
          const list = cli(read, {});
          expect(await mcp.call(read, {})).toEqual(list);
          expect(list.rows).toHaveLength(2);
          type Row = { id: string; version: string; stage: string };
          const released = list.rows.find((r: Row) => r.stage === "published");
          const other = list.rows.find((r: Row) => r.stage !== "published");
          const detail = { id: released.id };
          const live = cli(read, detail);
          expect(live.results.before).toMatchObject({ page: 0, eligible: 4 });
          expect(live.results.after).toMatchObject({ page: 2, eligible: 5 });
          expect(live.results.page.changePoints).toBe(40);
          expect(await mcp.call(read, detail)).toEqual(live);
          const chosen = { id: other.id };
          const gap = await mcp.call(read, chosen);
          expect(gap.checks).toHaveLength(2);
          expect(gap).toEqual(cli(read, chosen));
          const monitor = {
            ...chosen,
            version: other.version,
            action: "monitor",
            confirm: true,
          };
          const watching = cli(decide, monitor);
          expect(watching).toEqual({ ...chosen, status: "monitoring" });
          expect(await mcp.call(decide, monitor)).toEqual(watching);
          const dismiss = { ...monitor, action: "dismiss" };
          const result = await mcp.call(decide, dismiss);
          expect(result).toEqual({ ...chosen, status: "rejected" });
          expect(cli(decide, dismiss)).toEqual(result);
          expect((await mcp.call(read, chosen)).stage).toBe("dismissed");
          expect(cli(read, chosen)).toMatchObject({
            stage: "dismissed",
            checks: gap.checks,
          });
          expect(cli("get_content", {}).rows).toEqual([]);
        } finally {
          await mcp.revoke();
        }
      } finally {
        cli("logout");
      }
    });
  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true });
  }
});
