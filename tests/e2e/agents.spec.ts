import { expect, test } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { URL, URLSearchParams } from "node:url";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

test.use({ trace: "off" });

for (const permission of [
  null,
  {
    scope: "setup",
    access: "Manage website setup",
    operation: "rename_project",
  },
  {
    scope: "credentials",
    access: "Manage provider and traffic collection credentials",
    operation: "remove_provider_key",
  },
  {
    scope: "context",
    access: "Read private business context",
    operation: "get_context_facts",
  },
  {
    scope: "proposals",
    access: "Propose business information",
    operation: "propose_context_statement",
  },
  {
    scope: "sources",
    access: "Manage business sources",
    operation: "change_context_source",
  },
  {
    scope: "prompts",
    access: "Manage AI visibility questions",
    operation: "import_visibility_questions",
    archived: "create_prompt",
  },
  {
    scope: "checks",
    access: "Run and schedule AI visibility checks",
    operation: "run_visibility",
    archived: "start_check",
  },
  {
    scope: "suggestions",
    access: "Propose article ideas",
    operation: "propose_suggestion",
  },
  {
    scope: "automation",
    access: "Manage the queue and automation",
    operation: "change_content",
  },
  {
    scope: "publication",
    access: "Manage GitHub publishing",
    operation: "change_publication",
  },
  {
    scope: "discovery",
    access: "Research trends",
    operation: "change_discovery",
  },
  {
    scope: "search",
    access: "Manage search settings",
    operation: "set_market",
  },
  {
    scope: "notifications",
    access: "Manage SEO notifications",
    operation: "refresh_notifications",
  },
  {
    scope: "research",
    access: "Analyze the website and research topics",
    operation: "run_research",
  },
  { scope: "keywords", access: "Track keywords", operation: "track_keywords" },
  {
    scope: "writer",
    access: "Write and submit articles",
    operation: "submit_article",
  },
  {
    scope: "editorial",
    access: "Review and approve drafts",
    operation: "review_article",
  },
]) {
  const scopes = permission ? ["read", permission.scope] : ["read"];
  const access = permission?.access ?? "Read project";
  const requested = permission?.archived
    ? ["read", "prompts", "checks"]
    : scopes;
  const missingScopes = requested.filter((scope) => !scopes.includes(scope));
  test(`56 · grant CLI access to ${access}, inspect activity and revoke it`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const stop = await startApi("e2e-agents");
    const directory = await mkdtemp(join(tmpdir(), "neatseo-cli-"));
    const savedGrants = () =>
      readdirSync(directory).filter((file) => file.startsWith("grant-"));
    const args = ["--no-env-file", "src/index.ts"];
    const options = {
      cwd: new URL("../../apps/cli/", import.meta.url),
      env: { PATH: env.PATH, NEATSEO_CONFIG_DIR: directory },
    };
    const cli = (command: string, ...flags: string[]) =>
      spawnSync("bun", [...args, command, ...flags], {
        ...options,
        encoding: "utf8",
        timeout: 10_000,
      });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    try {
      await withSession(page.context(), async ({ user }) => {
        const { api, workspaceId, projectId } = project(user.id);
        fixture("content-data", workspaceId, projectId, "empty");
        const projectResponse = await page.request.get(api);
        await expect(projectResponse).toBeOK();
        const { name, company } = await projectResponse.json();
        const website = company || name;
        const query = new URLSearchParams({
          workspace: workspaceId,
          project: projectId,
        });
        const dashboard = "/dashboard?" + query;
        const grants = "/settings/agents?" + query;
        if (!permission) {
          await page.goto(dashboard);
          await page
            .getByRole("navigation", { name: "Primary", exact: true })
            .getByRole("link", { name: "Settings", exact: true })
            .click();
          await page
            .getByRole("navigation", { name: "Settings", exact: true })
            .getByRole("link", { name: "Developer access" })
            .click();
          await expect(page).toHaveURL(grants);
          await expect(
            page.getByRole("heading", { name: "Developer access" }),
          ).toBeVisible();
          await page.setViewportSize({ width: 390, height: 844 });
          const panel = (name: string) =>
            page.getByRole("tabpanel", { name, exact: true });
          await expect(panel("Neatseo CLI")).toContainText(
            "bun run neatseo login --url " + baseURL,
          );
          await expect(panel("Neatseo CLI")).not.toContainText(
            "buyer questions",
          );
          await fitsPhone(page);
          await page.getByRole("tab", { name: "REST API" }).click();
          await expect(panel("REST API")).toContainText(
            baseURL + "/api/v1/agent",
          );
          await page.getByRole("tab", { name: "MCP" }).click();
          await expect(panel("MCP")).toContainText(
            "claude mcp add --transport http --scope local neatseo-" +
              projectId.slice(0, 8),
          );
          await button("Codex").click();
          await expect(panel("MCP")).toContainText(
            "codex mcp add neatseo-" +
              projectId.slice(0, 8) +
              " --url " +
              baseURL +
              "/api/mcp",
          );
          await button("Other client").click();
          await expect(panel("MCP")).toContainText(baseURL + "/api/mcp");
          await fitsPhone(page);
        }

        const login = spawn(
          "bun",
          [
            ...args,
            "login",
            "--no-open",
            "--url",
            baseURL,
            ...(permission ? ["--scopes", requested.join(",")] : []),
          ],
          options,
        );
        const done = once(login, "close");
        const output = text(login.stdout);
        try {
          const lines = createInterface({ input: login.stderr });
          const { value } = await lines[Symbol.asyncIterator]().next();
          if (!value?.startsWith(baseURL + "/api/oauth/authorize?"))
            throw new Error("CLI did not start browser authorization");
          await page.goto(value);
          const choose = async (site: string) => {
            await page
              .getByRole("combobox", { name: "Workspace and project" })
              .click();
            await page.getByRole("option").filter({ hasText: site }).click();
          };
          await expect(button("Allow access")).toBeDisabled();
          await expect(
            page.getByText("Read only", { exact: true }),
          ).toBeVisible();
          await expect(
            page.getByText(/Revoke access anytime in Settings/),
          ).toBeVisible();
          await expect(page.getByRole("checkbox")).toHaveCount(
            requested.length - 1,
          );
          if (!permission) await fitsPhone(page);
          await choose(website);
          if (permission) {
            const grant = page.getByRole("checkbox", {
              name: new RegExp(permission.access),
            });
            if (permission.scope === "discovery")
              await expect(page.getByText(/backlink|outreach/i)).toHaveCount(0);
            await expect(grant).not.toBeChecked();
            await grant.click();
            await expect(grant).toBeChecked();
            if (missingScopes.length)
              await expect(
                page.getByRole("checkbox", { checked: true }),
              ).toHaveCount(1);
            if (permission.scope === "publication") {
              await choose("Separate project");
              await expect(grant).not.toBeChecked();
              await choose(website);
              await grant.click();
            }
          }
          await button("Allow access").click();
          await expect(
            page.getByText(
              "Return to the terminal to finish signing in to Neatseo.",
            ),
          ).toBeVisible();
          expect((await done)[0]).toBe(0);
          expect(JSON.parse(await output)).toMatchObject({
            connected: true,
            scopes,
            missingScopes,
          });
          expect(savedGrants()).toHaveLength(1);
        } finally {
          if (login.exitCode === null) login.kill();
        }

        const projectRead = cli("get_project", "--receipt");
        const receipt = projectRead.stderr.trim().split(" ")[1]!;
        expect(receipt).toMatch(/^[a-f0-9-]{36}$/);
        expect(JSON.parse(projectRead.stdout)).toMatchObject({
          workspaceId,
          id: projectId,
          name,
        });
        const catalog = JSON.parse(cli("list").stdout);
        expect(catalog).toMatchObject({ workspaceId, projectId, scopes });
        const operations = catalog.operations as {
          name: string;
          scope: string;
          write: boolean;
        }[];
        expect(operations.every((op) => scopes.includes(op.scope))).toBe(true);
        const names = operations.map((op) => op.name);
        expect(names).toEqual(
          expect.arrayContaining([
            "get_overview",
            "get_discovery",
            "get_content_activity",
            "get_content_report",
            "get_search_performance",
          ]),
        );
        for (const hidden of [
          "list_prompts",
          "create_prompt",
          "get_answer",
          "start_check",
          "get_prospects",
        ])
          expect(names).not.toContain(hidden);
        if (permission)
          expect(operations).toContainEqual(
            expect.objectContaining({
              name: permission.operation,
              scope: permission.scope,
              write: permission.scope !== "context",
            }),
          );
        else expect(operations.every((op) => !op.write)).toBe(true);
        if (permission?.archived) {
          const archive = JSON.parse(cli("list", "--legacy").stdout);
          expect(archive.operations).toContainEqual(
            expect.objectContaining({
              name: permission.archived,
              scope: permission.scope,
              write: true,
            }),
          );
          expect(archive.operations).not.toContainEqual(
            expect.objectContaining({ scope: missingScopes[0] }),
          );
        }
        const { activity } = JSON.parse(
          cli(
            "get_operation_history",
            "--json",
            JSON.stringify({ id: receipt }),
          ).stdout,
        );
        expect(activity).toMatchObject([
          {
            id: receipt,
            operation: "get_project",
            status: 200,
            transport: "REST",
            createdAt: expect.any(String),
          },
        ]);
        if (permission?.scope === "context") {
          const visible = await page.request.get(api + "/business-context");
          await expect(visible).toBeOK();
          const { facts }: { facts: { id: string }[] } = await visible.json();
          const result = JSON.parse(
            cli("get_context_facts", "--limit", "100").stdout,
          );
          expect(result.rows.map((row: { id: string }) => row.id)).toEqual(
            facts.slice(0, 100).map((f) => f.id),
          );
          expect(cli("change_context_source", "--action", "pause").status).toBe(
            1,
          );
        }
        if (!permission) {
          const tools = cli("tools");
          expect(tools.stdout).toContain("get_overview");
          expect(tools.stdout).not.toContain("list_prompts");
          expect(cli("tools", "--legacy").stdout).toContain("list_prompts");
          const hidden = cli("describe", "list_prompts");
          expect(hidden.status).toBe(1);
          expect(hidden.stderr).toContain("Operation unavailable");
          expect(
            JSON.parse(cli("describe", "list_prompts", "--legacy").stdout),
          ).toMatchObject({ name: "list_prompts", scope: "read" });
          expect(cli("list_prompts").status).toBe(0);
          const { workflow } = JSON.parse(cli("get_overview").stdout);
          await page.goto(dashboard);
          const first = page.getByRole("region", { name: "First publication" });
          await expect(first).toContainText(workflow.action.label);
          for (let n = 0; n < 30; n++)
            expect(cli("get_notifications").status).toBe(0);
        }
        expect(
          JSON.parse(cli("get_content", "--limit", "1").stdout),
        ).toMatchObject({
          nextId: null,
          rows: [],
        });
        await page.goto(grants);
        const clients = page.getByRole("region", { name: "Connected clients" });
        await expect(
          clients.getByText("REST API", { exact: true }),
        ).toBeVisible();
        await expect(clients.getByText(access, { exact: true })).toBeVisible();
        if (permission?.scope !== "prompts")
          await expect(
            clients.getByText("Manage AI visibility questions", {
              exact: true,
            }),
          ).toHaveCount(0);
        if (!permission) await fitsPhone(page);
        await expect(
          page.getByRole("link", { name: /View website activity/ }),
        ).toHaveAttribute("href", dashboard + "&section=activity");
        const history = page.locator("section").filter({
          has: page.getByRole("heading", { name: "Operation history" }),
        });
        if (!permission) {
          await expect(
            history.getByText("get_project", { exact: true }),
          ).toHaveCount(0);
          await button("Load older operations").click();
        }
        const projectOp = history
          .getByText("get_project", { exact: true })
          .locator("..")
          .filter({
            has: page.locator(`time[datetime="${activity[0].createdAt}"]`),
          });
        await projectOp
          .getByRole("button", { name: "Receipt", exact: true })
          .click();
        await expect(
          projectOp.getByText(receipt, { exact: true }),
        ).toBeVisible();
        await button("Revoke").click();
        await button("Revoke access").click();
        await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
        const denied = cli("get_project");
        expect(denied.status).toBe(3);
        expect(denied.stderr).toContain("HTTP 401 UNAUTHORIZED");
        expect(JSON.parse(cli("logout").stdout)).toEqual({ connected: false });
        expect(savedGrants()).toHaveLength(0);
      });
    } finally {
      await stop();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
