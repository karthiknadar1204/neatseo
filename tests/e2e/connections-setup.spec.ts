import { randomUUID } from "node:crypto";
import { URL, URLSearchParams } from "node:url";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, project } from "./traffic-fixtures.js";

test("48D · Search Console and optional GA4 use separate read-only grants and return to this website on cancellation", async ({
  page,
  context,
}) => {
  const stop = await startApi("e2e-setup-google", undefined, "google");
  try {
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId, api } = project(user.id);
      const path =
        "/start?" +
        new URLSearchParams({
          workspace: workspaceId,
          project: projectId,
          step: "google",
        });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      await expect(
        page.getByRole("button", { name: "Open Google" }),
      ).toBeEnabled();
      await expect(
        page.getByRole("region", { name: "Google Analytics 4" }),
      ).toContainText("Optional");
      await expect(
        page.getByRole("button", { name: "Connect Analytics" }),
      ).toBeEnabled();
      await expect(page.getByText("Allow Search Console setup")).toHaveCount(0);
      await fitsPhone(page);
      for (const [service, scope] of [
        ["search", "webmasters.readonly"],
        ["analytics", "analytics.readonly"],
      ]) {
        const authorization = await page.request.post(
          "/api/integrations/google/authorize",
          {
            headers: { Origin: baseURL },
            data: { workspaceId, projectId, setup: true, services: [service] },
          },
        );
        await expect(authorization).toBeOK();
        const url = new URL((await authorization.json()).url);
        expect(url.origin).toBe("https://accounts.google.com");
        expect(url.searchParams.get("scope")?.split(" ").sort()).toEqual(
          [
            "openid",
            "email",
            "https://www.googleapis.com/auth/" + scope,
          ].sort(),
        );
        const denial = new URL("/api/integrations/google/callback", baseURL);
        denial.searchParams.set("error", "access_denied");
        denial.searchParams.set("state", url.searchParams.get("state")!);
        await page.goto(denial.href);
        await expect(page).toHaveURL(path + "&google=denied");
        await expect(
          page.getByText(/Google access was declined/),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Open Google" }),
        ).toBeEnabled();
        expect(
          await (await page.request.get(api + "/google")).json(),
        ).toMatchObject({ links: [], grants: [] });
      }
    });
  } finally {
    await stop();
  }
});

test("48E · Setup verifies the saved key, survives a failed check, exposes advanced choices and reflects revocation", async ({
  page,
  context,
}) => {
  const stop = await startApi("e2e-setup-provider");
  try {
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId, api } = project(user.id);
      const path =
        "/start?" +
        new URLSearchParams({
          workspace: workspaceId,
          project: projectId,
          step: "providers",
        });
      const ai = page.getByRole("region", { name: "AI provider", exact: true });
      const dfs = page.getByRole("region", { name: "DataForSEO", exact: true });
      const drawer = page.getByRole("dialog");
      const advanced = page.getByRole("button", {
        name: "Advanced settings",
        exact: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      await expect(advanced).toHaveAttribute("aria-expanded", "false");
      await expect(
        page.getByRole("button", { name: "Add connection" }),
      ).toHaveCount(0);
      await fitsPhone(page);
      await dfs.getByRole("button", { name: "Connect DataForSEO" }).click();
      await expect(drawer.getByLabel("API login")).toBeVisible();
      await expect(drawer.getByLabel("API password")).toHaveAttribute(
        "type",
        "password",
      );
      await expect(drawer.getByText(/free account lookup/)).toBeVisible();
      await drawer.getByRole("button", { name: "Close" }).click();
      await ai.getByRole("button", { name: "Connect OpenAI" }).click();
      await expect(
        drawer.getByRole("combobox", { name: "Supplier" }),
      ).toHaveCount(0);
      await expect(drawer.getByText(/may charge/)).toBeVisible();
      const secret = "invalid-" + randomUUID();
      await drawer.getByLabel("API key", { exact: true }).fill(secret);
      const save = page.waitForResponse(baseURL + api + "/connections");
      const verify = page.waitForResponse(
        (r) =>
          r.url().startsWith(baseURL + api + "/connections/") &&
          r.url().endsWith("/verify"),
      );
      await drawer.getByRole("button", { name: "Save and verify" }).click();
      const saved = await save;
      expect(saved.ok()).toBe(true);
      expect(await saved.text()).not.toContain(secret);
      const key = await saved.json();
      const checked = await verify;
      expect(checked.url()).toBe(
        baseURL + api + "/connections/" + key.id + "/verify",
      );
      expect(checked.status()).toBe(409);
      await expect(
        page.getByText(/key was saved but couldn’t be verified/),
      ).toBeVisible();
      await page.reload();
      await expect(
        ai.getByRole("button", { name: "Verify OpenAI" }),
      ).toBeEnabled();
      await expect(
        ai.getByRole("button", { name: "Replace key" }),
      ).toBeEnabled();
      await expect(ai.getByText("Ready")).toHaveCount(0);
      await advanced.click();
      await page.getByRole("button", { name: "Model settings" }).click();
      await expect(
        drawer.getByRole("combobox", { name: "Website profile", exact: true }),
      ).toBeVisible();
      await expect(
        drawer.getByRole("combobox", { name: "Article writing", exact: true }),
      ).toBeVisible();
      await drawer.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: "Add connection" }).click();
      await drawer.getByRole("combobox", { name: "Supplier" }).click();
      await expect(
        page.getByRole("option", { name: "TypeSafe Jev" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await drawer.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Revoke", exact: true }).click();
      await drawer
        .getByRole("button", { name: "Revoke key", exact: true })
        .click();
      await expect(ai.getByText(/Access was revoked/)).toBeVisible();
      await expect(
        ai.getByRole("button", { name: "Connect OpenAI" }),
      ).toBeEnabled();
      expect(
        (await (await page.request.get(api + "/setup")).json()).providers,
      ).toMatchObject({ model: false, research: false });
      await fitsPhone(page);
    });
  } finally {
    await stop();
  }
});
