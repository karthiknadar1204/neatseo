import { URL } from "node:url";
import { expect, test as base } from "@playwright/test";
import { project } from "./traffic-fixtures.js";
import { baseURL, startApi, type Sessions, withSession } from "./api.js";

const test = base.extend<{ sessions: Sessions }>({
  sessions: async ({ context }, use) => withSession(context, use),
});

test("the dashboard requires a current session and sign-out revokes it", async ({
  browser,
  context,
  page,
  request,
  sessions,
}) => {
  const stopApi = await startApi("e2e-auth");
  const me = () => page.request.get("/api/v1/me");
  try {
    expect((await request.get("/api/v1/me")).status()).toBe(401);
    const current = await me();
    expect(current.status()).toBe(200);
    expect(current.headers()["cache-control"]).toContain("no-store");
    expect(await current.json()).toEqual(sessions.user);

    const dashboard = await page.goto("/dashboard");
    expect(dashboard?.headers()["cache-control"]).toContain("no-store");
    const account = page.getByRole("button", { name: "Account menu" });
    const panel = page.getByRole("dialog", { name: "Account" });
    await account.click();
    await expect(panel.getByText(sessions.user.email)).toBeVisible();
    await page.reload();
    await account.click();
    await expect(panel.getByText(sessions.user.name)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    const visitor = await browser.newPage({ baseURL });
    await visitor.goto("/dashboard");
    await expect(visitor).toHaveURL("/");
    await expect(visitor.getByText(sessions.user.email)).toHaveCount(0);
    await visitor.close();

    await account.click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    expect((await me()).status()).toBe(401);

    await context.addCookies(sessions.cookies);
    expect((await me()).status()).toBe(401);
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/");

    await context.addCookies(sessions.expired);
    expect((await me()).status()).toBe(401);
  } finally {
    await stopApi();
  }
});

test("the public callback handles denied consent and allows retry", async ({
  page,
}) => {
  const stopApi = await startApi("e2e-cancel");
  try {
    const start = await page.request.post("/api/auth/sign-in/social", {
      headers: { Origin: baseURL },
      data: { provider: "google", callbackURL: "/" },
    });
    expect(start.status()).toBe(200);
    const google = new URL((await start.json()).url);
    expect(google.searchParams.get("redirect_uri")).toBe(
      baseURL + "/api/auth/callback/google",
    );
    const callback = new URL("/api/auth/callback/google", baseURL);
    callback.searchParams.set("state", google.searchParams.get("state")!);
    callback.searchParams.set("error", "access_denied");
    await page.goto(callback.href);
    await expect(page).toHaveURL("/sign-in/error?error=access_denied");
    await expect(
      page.getByRole("heading", { name: "Sign-in cancelled" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeEnabled();
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL("/");
  } finally {
    await stopApi();
  }
});

test("47 · A signed-in customer without websites opens setup and can still browse the public page", async ({
  page,
  sessions,
}) => {
  const stop = await startApi("e2e-new-entry");
  try {
    await page.goto("/");
    await expect(page).toHaveURL("/start");
    await expect(page.getByLabel("Website address")).toBeVisible();
    await expect(page.getByLabel("Website address")).toHaveValue("");
    await page.goto("/?home=1");
    await expect(
      page.getByRole("textbox", { name: "Website URL", exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL("/?home=1");
    const setup = await page.request.get("/api/v1/setup");
    await expect(setup).toBeOK();
    expect((await setup.json()).projects).toEqual([]);
    expect((await (await page.request.get("/api/v1/me")).json()).id).toBe(
      sessions.user.id,
    );
  } finally {
    await stop();
  }
});

test("47 · An invited member returns to their selected website and loses it when access is withdrawn", async ({
  page,
  browser,
  sessions,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi("e2e-invited-entry");
  const member = await browser.newPage({ baseURL });
  try {
    const site = project(sessions.user.id);
    const headers = { Origin: baseURL };
    const role = "viewer";
    const projectIds = [site.projectId, site.otherId];
    const overview = (projectId: string) =>
      "/dashboard?workspace=" + site.workspaceId + "&project=" + projectId;
    const current = member.getByRole("heading", {
      name: "Overview",
      exact: true,
      level: 1,
    });
    await withSession(member.context(), async ({ user, cookies }) => {
      const sent = await page.request.post(site.workspace + "/invitations", {
        headers,
        data: { email: user.email, role, projectIds },
      });
      await expect(sent).toBeOK();
      const { token } = await sent.json();
      await member.context().clearCookies();
      await member.goto("/invite#" + token);
      await expect(member).toHaveURL("/invite");
      await expect(
        member.getByRole("button", { name: "Continue with Google" }),
      ).toBeVisible();
      await member.context().addCookies(cookies);
      await member.goto("/invite");
      await member.getByRole("button", { name: "Accept invitation" }).click();
      await expect(current).toBeVisible();
      await expect(member).toHaveURL(overview(site.projectId));
      await member.getByRole("button", { name: /^Switch website,/ }).click();
      await member.getByRole("menuitem", { name: /Separate project/ }).click();
      await expect(member).toHaveURL(overview(site.otherId));
      await expect(
        member.getByRole("button", {
          name: /^Switch website, Separate project/,
        }),
      ).toBeVisible();
      await member.goto("/");
      await expect(member).toHaveURL(overview(site.otherId));
      const changed = await page.request.patch(
        site.workspace + "/members/" + user.id,
        { headers, data: { role, projectIds: [site.projectId] } },
      );
      await expect(changed).toBeOK();
      await member.goto("/");
      await expect(member).toHaveURL(overview(site.projectId));
      await expect(current).toBeVisible();
      await expect(member.getByText("Separate project")).toHaveCount(0);
      expect((await member.goto(overview(site.otherId)))?.status()).toBe(404);
    });
  } finally {
    await member.close();
    await stop();
  }
});
