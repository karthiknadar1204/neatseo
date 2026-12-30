import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

const main = (page: Page) =>
  page.getByRole("navigation", { name: "Primary", exact: true });
const settings = (page: Page) =>
  page.getByRole("navigation", { name: "Settings", exact: true });
const menu = (page: Page) =>
  page.getByRole("button", { name: "Open navigation", exact: true });
const picker = (page: Page) =>
  page.getByRole("button", { name: /^Switch website,/ });
const destinations = [
  ["Overview", "/dashboard"],
  ["Articles", "/articles"],
  ["Queue", "/queue"],
  ["Analytics", "/analytics"],
  ["AI visibility", "/ai-visibility"],
  ["Settings", "/settings"],
] as const;

async function assertRoute(
  page: Page,
  path: string,
  scope: { workspaceId: string; projectId: string },
  extra: Record<string, string> = {},
) {
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === path &&
      url.searchParams.get("project") === scope.projectId,
  );
  const query = new URL(page.url()).searchParams;
  expect(Object.fromEntries(query)).toEqual({
    workspace: scope.workspaceId,
    project: scope.projectId,
    ...extra,
  });
  expect(query.getAll("workspace")).toHaveLength(1);
  expect(query.getAll("project")).toHaveLength(1);
}

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-navigation");
});
test.afterAll(async () => {
  await stop();
});

test("46 · Hosted navigation preserves website context across all primary destinations, back, forward and refresh", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const site = project(user.id);
    fixture("content-data", site.workspaceId, site.projectId, "empty");
    await page.goto(
      site.settings.replace("&view=google", "").replace("/dashboard", "/home"),
    );
    await assertRoute(page, "/dashboard", site);
    await expect(main(page).getByRole("link")).toHaveText(
      destinations.map(([name]) => name),
    );
    for (const [name, path] of destinations) {
      const link = main(page).getByRole("link", { name, exact: true });
      if (name !== "Overview") await link.click();
      await assertRoute(page, path, site);
      if (name === "Settings") {
        await expect(
          settings(page).getByRole("link", { name: "General", exact: true }),
        ).toHaveAttribute("aria-current", "page");
      } else {
        await expect(link).toHaveAttribute("aria-current", "page");
        await expect(
          page.getByRole("heading", { name, exact: true, level: 1 }),
        ).toBeVisible();
      }
    }
    await settings(page)
      .getByRole("link", { name: "Connections", exact: true })
      .click();
    await assertRoute(page, "/settings/connections", site);
    const advanced = page.getByRole("button", {
      name: "Advanced",
      exact: true,
    });
    await expect(
      page.getByRole("button", { name: "Targets", exact: true }),
    ).toHaveCount(0);
    await advanced.click();
    await assertRoute(page, "/settings/connections", site, {
      section: "models",
    });
    await page.reload();
    await expect(advanced).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await assertRoute(page, "/settings/connections", site);
    await expect(
      page.getByRole("button", { name: "Connections", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(
      settings(page).getByRole("link", { name: "Connections", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await assertRoute(page, "/settings", site);
    await page.goBack();
    await assertRoute(page, "/ai-visibility", site);
    await page.goBack();
    await assertRoute(page, "/analytics", site);
    await page.goForward();
    await assertRoute(page, "/ai-visibility", site);
    await page.goForward();
    await assertRoute(page, "/settings", site);
    await page
      .getByRole("link", { name: "Back to overview", exact: true })
      .click();
    await assertRoute(page, "/dashboard", site);
    await page.goto(
      site.settings.replace("&view=google", "&view=search&device=MOBILE"),
    );
    await assertRoute(page, "/analytics", site, { device: "MOBILE" });
    await page.goto(
      site.settings.replace(
        "&view=google",
        "&view=providers&section=connections",
      ),
    );
    await assertRoute(page, "/settings/connections", site, {
      section: "connections",
    });
  });
});

test("46 · A saved article link restores its review and changing website clears the private article and tab", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const site = project(user.id);
    const [article] = fixture(
      "content-data",
      site.workspaceId,
      site.projectId,
      "editorial",
      user.id,
    );
    const scope = new URLSearchParams({
      workspace: site.workspaceId,
      project: site.projectId,
    });
    const oldLink =
      "/dashboard?" +
      scope +
      "&view=content&section=articles&article=" +
      article.id +
      "&tab=review";
    await page.goto(oldLink);
    const detail = "/articles/" + article.id;
    await assertRoute(page, detail, site, { tab: "review" });
    await expect(
      page.getByRole("tab", { name: "Review", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.reload();
    await expect(
      page.getByRole("heading", { name: article.title, exact: true, level: 1 }),
    ).toBeVisible();
    await expect(
      main(page).getByRole("link", { name: "Articles" }),
    ).toHaveAttribute("aria-current", "page");
    await picker(page).click();
    await page.getByRole("menuitem", { name: /Separate project/ }).click();
    await assertRoute(page, "/articles", {
      workspaceId: site.workspaceId,
      projectId: site.otherId,
    });
    await expect(picker(page)).toHaveAccessibleName(/Separate project/);
    await expect(page.getByText(article.title)).toHaveCount(0);
    await page.goBack();
    await assertRoute(page, detail, site, { tab: "review" });
    await expect(
      page.getByRole("tab", { name: "Review", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.setViewportSize({ width: 390, height: 844 });
    await menu(page).click();
    await expect(main(page).getByRole("link")).toHaveText(
      destinations.map(([name]) => name),
    );
    await page.keyboard.press("Escape");
    await expect(main(page)).toBeHidden();
    await menu(page).click();
    await main(page).getByRole("link", { name: "Queue", exact: true }).click();
    await assertRoute(page, "/queue", site);
    await expect(main(page)).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Queue", level: 1, exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
    await menu(page).click();
    await picker(page).click();
    await page.getByRole("menuitem", { name: /Separate project/ }).click();
    await assertRoute(page, "/queue", {
      workspaceId: site.workspaceId,
      projectId: site.otherId,
    });
    await expect(main(page)).toBeHidden();
    await fitsPhone(page);
  });
});

test("46 · A viewer can browse assigned SEO pages and cannot open another website by editing a bookmarked URL", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const site = project(user.id);
    fixture(
      "content-data",
      site.workspaceId,
      site.projectId,
      "shared",
      user.id,
    );
    const guest = await browser.newPage({ baseURL });
    try {
      await withSession(guest.context(), async ({ user: viewer }) => {
        const headers = { Origin: baseURL };
        const invitation = await page.request.post(
          site.workspace + "/invitations",
          {
            headers,
            data: {
              email: viewer.email,
              role: "viewer",
              projectIds: [site.projectId],
            },
          },
        );
        await expect(invitation).toBeOK();
        await expect(
          await guest.request.post("/api/v1/invitations/accept", {
            headers,
            data: await invitation.json(),
          }),
        ).toBeOK();
        await guest.goto(
          site.settings.replace("&view=google", "&view=content&section=queue"),
        );
        await assertRoute(guest, "/queue", site);
        await expect(
          guest.getByRole("button", { name: "Suggest topic" }),
        ).toHaveCount(0);
        await picker(guest).click();
        const websiteMenu = guest.getByRole("menu", {
          name: /^Switch website,/,
        });
        await expect(websiteMenu).toBeFocused();
        await expect(
          websiteMenu.getByRole("menuitem", { name: "Manage websites" }),
        ).toBeVisible();
        await expect(
          guest.getByRole("menuitem", { name: /Separate project|Add website/ }),
        ).toHaveCount(0);
        await guest.keyboard.press("Escape");
        await expect(websiteMenu).toBeHidden();
        for (const [name, path] of destinations) {
          await main(guest).getByRole("link", { name, exact: true }).click();
          await assertRoute(guest, path, site);
          if (name !== "Settings")
            await expect(
              guest.getByRole("heading", { level: 1, name, exact: true }),
            ).toBeVisible();
        }
        await expect(settings(guest)).toBeVisible();
        await expect(
          settings(guest).getByRole("link", {
            name: /Team|Developer access|Publishing|Danger zone|Connections/,
          }),
        ).toHaveCount(0);
        await guest.getByRole("button", { name: "Search pages" }).click();
        const search = guest.getByRole("dialog", { name: "Search" });
        await search
          .getByRole("textbox", { name: "Search pages" })
          .fill("activity");
        await expect(search.getByRole("link")).toHaveText(["Website activity"]);
        await search.getByRole("link", { name: "Website activity" }).click();
        await assertRoute(guest, "/dashboard", site, { section: "activity" });
        await expect(
          guest.getByRole("heading", { level: 1, name: "Activity" }),
        ).toBeVisible();
        for (const path of [
          "github",
          "google",
          "danger",
          "publishing",
          "connections",
        ]) {
          const response = await guest.goto(
            "/settings/" +
              path +
              "?workspace=" +
              site.workspaceId +
              "&project=" +
              site.projectId,
          );
          expect(response?.status()).toBe(404);
        }
        for (const path of ["/queue", "/analytics", "/settings", "/articles"]) {
          const response = await guest.goto(
            path +
              "?workspace=" +
              site.workspaceId +
              "&project=" +
              site.otherId,
          );
          expect(response?.status()).toBe(404);
          await expect(guest.getByText("Separate project")).toHaveCount(0);
        }
        expect(
          (
            await guest.request.get(
              site.api.replace(site.projectId, site.otherId) + "/content",
            )
          ).status(),
        ).toBe(404);
      });
    } finally {
      await guest.close();
    }
  });
});

test("46 · Phone navigation keeps the workspace, ignores the previous site's filters and rejects ambiguous links", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const site = project(user.id);
    const scope = new URLSearchParams({
      workspace: site.workspaceId,
      project: site.projectId,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard?" + scope + "&view=content&section=articles");
    await assertRoute(page, "/articles", site);
    for (const [name, path] of destinations) {
      await menu(page).click();
      await main(page).getByRole("link", { name, exact: true }).click();
      await assertRoute(page, path, site);
      await expect(
        page.getByRole("main").getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
      await expect(main(page)).toBeHidden();
      await fitsPhone(page);
    }
    await menu(page).click();
    await settings(page)
      .getByRole("link", { name: "Connections", exact: true })
      .click();
    await assertRoute(page, "/settings/connections", site);
    await expect(
      page.getByRole("button", { name: "Connections", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await fitsPhone(page);
    await page.goto("/analytics?" + scope + "&device=MOBILE");
    await menu(page).click();
    await picker(page).click();
    await expect(
      page.getByRole("menuitem", { name: "Add website" }),
    ).toHaveAttribute("href", "/start?new=1&workspace=" + site.workspaceId);
    await page.getByRole("menuitem", { name: /Separate project/ }).click();
    await assertRoute(page, "/analytics", { ...site, projectId: site.otherId });
    await fitsPhone(page);
    for (const url of [
      "/analytics?" + scope + "&project=" + site.otherId,
      "/queue?project=" + site.projectId,
      "/settings/unknown?" + scope,
      "/articles/invalid?" + scope,
      "/dashboard?" + scope + "&view=content&article=invalid",
    ]) {
      const response = await page.goto(url);
      expect(response?.status()).toBe(404);
      await expect(
        page.getByRole("heading", { name: "Page unavailable" }),
      ).toBeVisible();
    }
  });
});

test("Page search separates website and workspace activity and opens the selected website's tools", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const site = project(user.id);
    fixture("content-data", site.workspaceId, site.projectId, "empty");
    await page.goto(site.settings.replace("&view=google", ""));
    await expect(
      page.getByRole("heading", { name: "Overview", level: 1 }),
    ).toBeVisible();
    const dialog = page.getByRole("dialog", { name: "Search" });
    const field = dialog.getByRole("textbox", { name: "Search pages" });
    async function find(query: string) {
      await page.keyboard.press("Control+k");
      await field.fill(query);
    }
    await find("activity");
    await expect(dialog.getByRole("link")).toHaveText([
      "Website activity",
      "Workspace activity",
    ]);
    await field.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Activity", level: 1 }),
    ).toBeVisible();
    await assertRoute(page, "/dashboard", site, { section: "activity" });

    await find("trends");
    await dialog.getByRole("link", { name: "Trends" }).click();
    await assertRoute(page, "/queue", site, { section: "trends" });
    await expect(
      page
        .getByRole("navigation", { name: "Research tools" })
        .getByRole("link", { name: "Trends" }),
    ).toHaveAttribute("aria-current", "page");

    await find("lookup");
    await dialog.getByRole("link", { name: "Keyword lookup" }).click();
    await assertRoute(page, "/analytics", site, {
      section: "keywords",
      keywordTab: "research",
    });
    await expect(page.getByRole("tab", { name: "Lookup" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await find("alerts");
    await field.press("Enter");
    await assertRoute(page, "/reports", site, { tab: "alerts" });
    await expect(
      page
        .getByRole("navigation", { name: "Reports and alerts" })
        .getByRole("link", { name: /^Alerts/ }),
    ).toHaveAttribute("aria-current", "page");

    await find("audit");
    await dialog.getByRole("link", { name: "Workspace activity" }).click();
    await expect(page).toHaveURL(
      "/settings/activity?workspace=" +
        site.workspaceId +
        "&context=" +
        site.projectId,
    );
    await expect(
      settings(page).getByRole("link", { name: "Activity", exact: true }),
    ).toHaveAttribute("aria-current", "page");
  });
});

test("The sidebar and theme survive navigation, and search respects an open drawer", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const site = project(user.id);
    await page.goto(site.settings.replace("&view=google", ""));
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    const account = page.getByRole("button", { name: "Account menu" });
    await account.click();
    const theme = page.getByRole("button", { name: "Use dark theme" });
    await theme.click();
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Account" })).toBeVisible();
    await page.keyboard.press("Escape");
    const shortcuts = page.getByRole("navigation", { name: "Shortcuts" });
    await shortcuts.getByRole("link", { name: "Templates" }).click();
    await assertRoute(page, "/articles", site, { section: "templates" });
    await page.reload();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(expand).toBeVisible();
    await expand.click();
    await page.getByRole("button", { name: "Search pages" }).click();
    const field = page.getByRole("textbox", { name: "Search pages" });
    await field.fill("templates");
    await field.press("Control+k");
    await expect(field).toHaveValue("templates");
    await field.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await account.click();
    await page.getByRole("button", { name: "Use light theme" }).click();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
    await page.keyboard.press("Escape");
    await menu(page).click();
    await shortcuts.getByRole("link", { name: "Website activity" }).click();
    await assertRoute(page, "/dashboard", site, { section: "activity" });
    await expect(menu(page)).toBeVisible();
    await expect(shortcuts).toBeHidden();
    await fitsPhone(page);
  });
});

test("The status page links back to the public website", async ({ page }) => {
  await page.goto("/status");
  await page.getByRole("link", { name: "Neatseo home" }).click();
  await expect(page).toHaveURL("/?home=1");
  await expect(
    page.getByRole("textbox", { name: "Website URL" }),
  ).toBeVisible();
});
