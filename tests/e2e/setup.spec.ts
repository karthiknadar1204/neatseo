import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { URL } from "node:url";
import { expect, test, type BrowserContext } from "@playwright/test";
import { apiDirectory, apiEnv, baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

async function pendingSite(
  context: BrowserContext,
  url: string,
  checkedAt: Date,
) {
  const name = "neatseo_setup";
  const value = execFileSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      `
    import {generateSignedCookie} from "hono/cookie";
    import {qualification} from "@repo/contracts";
    const input=qualification.parse(JSON.parse(await Bun.stdin.text()));
    const raw=Buffer.from(JSON.stringify(input)).toString("base64url");
    const signed=await generateSignedCookie("neatseo_setup", raw, "setup:"+process.env.BETTER_AUTH_SECRET);
    process.stdout.write(signed.slice(signed.indexOf("=")+1).split(";")[0]);
  `,
    ],
    {
      cwd: apiDirectory,
      env: apiEnv,
      encoding: "utf8",
      input: JSON.stringify({
        url,
        checkedAt: checkedAt.toISOString(),
        verdict: "ready",
        canContinue: true,
        destination: null,
        confirmed: false,
        company: "Inkstone",
        country: "CA",
        language: "fr",
        platform: "custom",
        framework: null,
        host: null,
        confidence: "high",
        signals: ["Independent site"],
        hasBlog: true,
      }),
    },
  );
  await context.addCookies([
    { url: baseURL, name, value, httpOnly: true, sameSite: "Lax" },
  ]);
  return createHash("sha256")
    .update(checkedAt.toISOString() + "\n" + url)
    .digest("hex");
}

test("a signed website check survives login, a new tab, repeated callbacks and folder-specific setup", async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  const stop = await startApi("e2e-setup-address");
  try {
    const url = "https://www.inkstone.example/store/";
    await pendingSite(context, url, new Date(Date.now() - 25 * 3600000));
    await page.goto("/start");
    await expect(page.getByLabel("Website address")).toHaveValue("");
    await page.getByLabel("Website address").fill("file:///private");
    await page.getByRole("button", { name: "Check website" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "public website",
    );
    const fingerprint = await pendingSite(context, url, new Date());
    const callbackURL = "/start?resume=1&check=" + fingerprint;
    const tab = await context.newPage();
    await tab.goto("/start");
    await expect(tab.getByLabel("Website address")).toHaveValue(url);
    await expect(
      tab.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    const address = tab.getByLabel("Website address");
    await expect(address).not.toBeEditable();
    const scans: string[] = [];
    tab.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/v1/qualification"))
        scans.push(r.url());
    });
    await address.press("Enter");
    await expect(
      tab.getByRole("heading", { name: "Confirm your website" }),
    ).toBeVisible();
    await tab.getByRole("button", { name: "Change address" }).click();
    await expect(address).toBeEditable();
    await expect(address).toBeFocused();
    await expect(
      tab.getByRole("button", { name: "Continue with Google" }),
    ).toHaveCount(0);
    await expect(
      tab.getByRole("heading", { name: "Add your website" }),
    ).toBeVisible();
    expect(scans).toEqual([]);
    await tab.setViewportSize({ width: 390, height: 844 });
    await expect(
      tab.getByRole("heading", { name: "What you’ll need" }),
    ).toBeVisible();
    await expect(
      tab.getByText("Your AI provider and DataForSEO credentials"),
    ).toBeVisible();
    await fitsPhone(tab);
    await tab.goto("/sign-in/error?error=access_denied");
    await tab.getByRole("link", { name: "Resume website setup" }).click();
    await expect(tab.getByLabel("Website address")).toHaveValue(url);
    const auth = await tab.request.post("/api/auth/sign-in/social", {
      headers: { Origin: baseURL },
      data: { provider: "google", callbackURL },
    });
    await expect(auth).toBeOK();
    await tab.close();
    await withSession(context, async () => {
      await page.goto("/start?resume=1");
      await expect(
        page.getByRole("button", { name: "Continue setup" }),
      ).toBeVisible();
      expect(
        (await (await page.request.get("/api/v1/setup")).json()).projects,
      ).toEqual([]);
      await page.goto(callbackURL);
      await expect(
        page.getByRole("heading", { name: "Your website", exact: true }),
      ).toBeVisible();
      const first = page.url();
      expect(
        (await (await page.request.get("/api/v1/qualification")).json())
          .qualification,
      ).toBeNull();
      const directory = async () =>
        (await (await page.request.get("/api/v1/setup")).json()).projects;
      expect(await directory()).toHaveLength(1);
      await page.goto("/");
      await expect(page).toHaveURL(first);
      await expect(
        page.getByRole("link", { name: "Website", exact: true }),
      ).toHaveAttribute("aria-current", "step");
      await page.setViewportSize({ width: 360, height: 780 });
      await page.getByRole("button", { name: "DNS TXT" }).click();
      await expect(
        page.getByText("_neatseo.www.inkstone.example", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("_neatseo.www", { exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Copy TXT value" }),
      ).toBeVisible();
      await fitsPhone(page);
      await page.getByRole("button", { name: "HTTPS file" }).click();
      await expect(
        page.getByText(new RegExp("/.well-known/neatseo-verification.txt")),
      ).toBeVisible();
      await fitsPhone(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/start?resume=1");
      await expect(page).toHaveURL(first);
      expect(await directory()).toHaveLength(1);
      const second = "https://inkstone.example/academy/";
      const work = await page.request.post("/api/v1/workspaces", {
        headers: { Origin: baseURL },
        data: { name: "Inkstone group" },
      });
      await expect(work).toBeOK();
      const team = (await work.json()).id;
      await pendingSite(context, second, new Date());
      await page.goto("/start?new=1&workspace=" + team);
      await page.getByRole("button", { name: "Continue setup" }).click();
      await expect(
        page.getByRole("heading", { name: "Your website", exact: true }),
      ).toBeVisible();
      const another = page.url();
      expect(another).not.toBe(first);
      expect(new URL(another).searchParams.get("workspace")).toBe(team);
      const teamCheck = await pendingSite(context, second, new Date());
      await page.goto("/start?resume=1&check=" + teamCheck);
      await expect(page).toHaveURL(another);
      expect(await directory()).toHaveLength(2);
      await pendingSite(
        context,
        "https://www.inkstone.example/store",
        new Date(),
      );
      await page.goto("/start?new=1");
      await page.getByRole("button", { name: "Resume setup" }).click();
      await expect(page).toHaveURL(first);
      await page.getByRole("link", { name: "Website", exact: true }).click();
      await expect(page.getByText("Canada · French")).toBeVisible();
      await expect(
        page.getByText("Blog detected", { exact: false }),
      ).toBeVisible();
      expect(await directory()).toHaveLength(2);
    });
  } finally {
    await stop();
  }
});

test("47 · A stale sign-in callback cannot create a different website checked in a later tab", async ({
  context,
  page,
}) => {
  const stop = await startApi("e2e-setup-handoff");
  try {
    const checkedAt = new Date();
    const original = "https://store.example/gallery/";
    const check = await pendingSite(context, original, checkedAt);
    await page.goto("/start?check=" + check);
    await expect(page.getByLabel("Website address")).toHaveValue(original);
    const callbackURL = "/start?resume=1&check=" + check;
    const auth = await page.request.post("/api/auth/sign-in/social", {
      headers: { Origin: baseURL },
      data: { provider: "google", callbackURL },
    });
    await expect(auth).toBeOK();
    const next = "https://shop.example/";
    await pendingSite(context, next, new Date());
    await withSession(context, async () => {
      await page.goto(callbackURL);
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        "Check your website again",
      );
      await expect(page.getByLabel("Website address")).toHaveValue("");
      const directory = await page.request.get("/api/v1/setup");
      await expect(directory).toBeOK();
      expect((await directory.json()).projects).toEqual([]);
      const current = await page.request.get("/api/v1/qualification");
      expect((await current.json()).qualification.url).toBe(next);
      const logout = await page.request.post("/api/auth/sign-out", {
        headers: { Origin: baseURL },
        data: {},
      });
      await expect(logout).toBeOK();
      expect(
        (await (await page.request.get("/api/v1/qualification")).json())
          .qualification,
      ).toBeNull();
      await page.goto("/start");
      await expect(page.getByLabel("Website address")).toHaveValue("");
    });
  } finally {
    await stop();
  }
});

test("owner preferences survive a restart at every step and incomplete setup preserves monitoring", async ({
  browser,
  context,
  page,
}) => {
  test.setTimeout(60000);
  const stop = await startApi("e2e-setup-restart");
  try {
    await withSession(context, async ({ user }) => {
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const { workspaceId, projectId, api } = project(user.id, day);
      fixture("google-data", user.id, workspaceId, projectId, day);
      const route = "/start?workspace=" + workspaceId + "&project=" + projectId;
      await page.goto(
        "/settings?workspace=" + workspaceId + "&project=" + projectId,
      );
      await page.getByRole("link", { name: "Website setup" }).click();
      await expect(page).toHaveURL(route);
      const preferences = page.getByRole("dialog", {
        name: "Website preferences",
      });
      await page.getByRole("button", { name: "Edit preferences" }).click();
      await preferences.getByLabel("Company name").fill("North Workshop");
      await preferences.getByLabel("Business facts").fill("Short");
      await preferences
        .getByRole("button", { name: "Save preferences" })
        .click();
      await expect(preferences.getByRole("alert")).toContainText("8–240");
      await preferences
        .getByLabel("Business facts")
        .fill("Free installation for local orders.");
      await preferences.getByRole("combobox", { name: "Country" }).click();
      await page.getByRole("option", { name: "Canada", exact: true }).click();
      await preferences.getByRole("combobox", { name: "Language" }).click();
      await page.getByRole("option", { name: "French", exact: true }).click();
      await preferences.getByLabel("Website launch date").fill("2021-04-27");
      await preferences
        .getByRole("checkbox", { name: "Review articles before publication" })
        .check();
      await preferences
        .getByRole("checkbox", { name: /^tutorial$/i })
        .uncheck();
      await preferences
        .getByRole("button", { name: "Save preferences" })
        .click();
      await expect(preferences).toBeHidden();
      const read = async () => (await page.request.get(api + "/setup")).json();
      expect((await read()).preferences).toMatchObject({
        company: "North Workshop",
        country: "CA",
        language: "fr",
        ownerFacts: ["Free installation for local orders."],
        review: true,
        disabledTypes: ["tutorial"],
        launchDate: "2021-04-27",
      });
      expect((await read()).age.source).toBe("owner");
      const nav = page.getByRole("navigation", { name: "Setup steps" });
      for (const step of [
        "Website",
        "GitHub",
        "Google",
        "Providers",
        "Activate",
      ]) {
        const link = nav.getByRole("link", { name: step, exact: true });
        const href = await link.getAttribute("href");
        await link.click();
        await expect(page).toHaveURL(href!);
        const tab = await context.newPage();
        await tab.setViewportSize({ width: 390, height: 844 });
        await tab.goto(href!);
        const menu = tab.getByRole("button", { name: "Setup steps" });
        await expect(menu).toHaveAttribute("aria-expanded", "false");
        await fitsPhone(tab);
        await menu.click();
        await expect(menu).toHaveAttribute("aria-expanded", "true");
        await expect(
          tab
            .getByRole("navigation", { name: "Setup steps" })
            .getByRole("link"),
        ).toHaveCount(5);
        await expect(
          tab.getByRole("link", { name: step, exact: true }),
        ).toHaveAttribute("aria-current", "step");
        await expect(
          tab.getByText("North Workshop", { exact: true }).first(),
        ).toBeVisible();
        await fitsPhone(tab);
        await tab.close();
      }
      const activate = page.getByRole("button", { name: "Enable automation" });
      await expect(activate).toBeDisabled();
      const publishing = page.getByRole("combobox", {
        name: "GitHub publishing",
      });
      await expect(publishing).toContainText("Merge automatically");
      await publishing.click();
      await page.getByRole("option", { name: "Open pull requests" }).click();
      await expect(publishing).toContainText("Open pull requests");
      const research = page.getByRole("checkbox", {
        name: /Automatically research/,
      });
      const review = page.getByRole("checkbox", {
        name: "Review articles before publication",
      });
      await expect(review).toBeChecked();
      await review.uncheck();
      await expect(review).not.toBeChecked();
      await expect(research).toBeEnabled();
      await research.uncheck();
      await page
        .getByRole("checkbox", { name: "Include updates to existing pages" })
        .check();
      await page
        .getByRole("checkbox", { name: "Check rankings weekly" })
        .uncheck();
      await page.reload();
      await expect(publishing).toContainText("Open pull requests");
      await expect(review).not.toBeChecked();
      await expect(research).not.toBeChecked();
      await expect(
        page.getByRole("checkbox", {
          name: "Include updates to existing pages",
        }),
      ).toBeChecked();
      await expect(
        page.getByRole("checkbox", { name: "Check rankings weekly" }),
      ).not.toBeChecked();
      await expect(activate).toBeDisabled();
      await expect(page.getByText(/Run research once when/)).toContainText(
        "This won’t schedule, write or publish articles. Provider charges may apply.",
      );
      await expect(
        page.getByRole("button", { name: "Run research once" }),
      ).toBeDisabled();
      await expect(
        page.getByText(/GitHub changes still require your permission/),
      ).toBeVisible();
      const state = await read();
      expect(state.preferences.review).toBe(true);
      expect(state.canActivate).toBe(false);
      expect(state.launch).toBeNull();
      const missingConsent = await page.request.post(api + "/setup/activate", {
        headers: { Origin: baseURL },
        data: { revision: state.revision },
      });
      expect(missingConsent.status()).toBe(400);
      const response = await page.request.post(api + "/setup/activate", {
        headers: { Origin: baseURL },
        data: { revision: state.revision, firstResearch: true },
      });
      expect([409, 503]).toContain(response.status());
      expect((await read()).launch).toBeNull();
      const other = await browser.newContext({ baseURL });
      try {
        await withSession(other, async () => {
          expect((await other.request.get(api + "/setup")).status()).toBe(404);
          const away = await other.newPage();
          await away.goto(route);
          await expect(away.getByText("North Workshop")).toHaveCount(0);
        });
      } finally {
        await other.close();
      }
      await page.getByRole("link", { name: "Open dashboard" }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe("/dashboard");
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
    });
  } finally {
    await stop();
  }
});

test("GitHub approval and installation returns keep the owner in control of the destination", async ({
  page,
  context,
}) => {
  const stop = await startApi("e2e-setup-github", undefined, "github");
  try {
    const callback = "/api/v1/github/installed";
    await page.goto(callback + "?setup_action=install&installation_id=1");
    await expect(page.getByText(/GitHub link expired/)).toBeVisible();
    await withSession(context, async ({ user }) => {
      const { api, projectId } = project(user.id);
      const path = api + "/setup/github";
      const begin = await page.request.post(path + "/begin", {
        data: { install: true },
        headers: { origin: baseURL },
      });
      expect(begin.status()).toBe(200);
      const install = new URL((await begin.json()).url);
      expect(install.origin).toBe("https://github.com");
      const approval =
        callback +
        "?setup_action=request&state=" +
        install.searchParams.get("state");
      const inspection = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === api + "/setup/inspect",
      );
      await page.goto(approval);
      await expect(
        page.getByText("Your organization needs to approve access first."),
      ).toBeVisible();
      expect(new URL(page.url()).searchParams.get("project")).toBe(projectId);
      expect((await inspection).status()).toBe(202);
      await expect(
        page.getByRole("button", { name: "Refresh repositories" }),
      ).toBeEnabled();
      await page.goto(approval);
      await expect(page.getByText(/GitHub link expired/)).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      for (const action of ["install", "update"]) {
        await page.goto(
          callback + "?setup_action=" + action + "&installation_id=1",
        );
        await expect(
          page.getByRole("heading", { name: "Connect GitHub to a website" }),
        ).toBeVisible();
        const choices = page.getByRole("region", {
          name: "Connect an existing website",
        });
        await expect(choices.getByRole("button").first()).toBeVisible();
        expect(new URL(page.url()).searchParams.has("installation_id")).toBe(
          false,
        );
        await fitsPhone(page);
        const status = await page.request.get(api + "/setup");
        expect(await status.json()).toMatchObject({
          repository: null,
          github: "missing",
          canActivate: false,
        });
      }
    });
  } finally {
    await stop();
  }
});
