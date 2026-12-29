import { expect, test } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-activity");
});
test.afterAll(async () => {
  await stop();
});

test("55 · An interrupted check opens recovery and a scheduled retry opens progress", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const mode of ["interrupted", "retry"]) {
      const { workspaceId, projectId, settings } = project(user.id);
      const [article] = fixture(
        "content-data",
        workspaceId,
        projectId,
        mode,
        user.id,
      );
      await page.goto(settings.split("&view=")[0]!);
      await page.getByRole("link", { name: "Activity", exact: true }).click();
      const events = page.getByRole("list", { name: "Content activity" });
      const search = page.getByRole("searchbox", { name: "Search activity" });
      await search.fill(article.title);
      await page.getByRole("combobox", { name: "Filter activity" }).click();
      const retry = mode === "retry";
      await page
        .getByRole("option", {
          name: retry ? "Pending" : "Needs attention",
          exact: true,
        })
        .click();
      const row = events.getByRole("listitem");
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(
        retry ? "Automatic retry scheduled" : "Verification interrupted",
      );
      await expect(row).not.toContainText("Completed");
      if (retry)
        await expect(row.locator("time").last()).toHaveAttribute(
          "datetime",
          article.nextAt,
        );
      await fitsPhone(page);
      await row.getByRole("link").click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/articles/" + article.id &&
          url.searchParams.get("tab") === "activity",
      );
      await expect(
        page.getByRole("list", { name: "Article activity" }),
      ).toContainText(
        retry ? "Automatic retry scheduled" : "Verification interrupted",
      );
      await fitsPhone(page);
    }
  });
});

test("55 · Refreshing twice keeps one alert per review and opens the matching revision", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, settings } = project(user.id);
    const [draft, blocked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(settings.replace("&view=google", "&section=activity"));
    await page.getByRole("link", { name: "Alerts", exact: true }).click();
    const refresh = page.getByRole("button", { name: "Refresh reports" });
    for (let i = 0; i < 2; i++) {
      const saved = page.waitForResponse(
        (r) => r.url().endsWith("/refresh") && r.request().method() === "POST",
      );
      await refresh.click();
      expect((await saved).ok()).toBe(true);
      await expect(page.getByText("Up to date", { exact: true })).toBeVisible();
    }
    await page.reload();
    for (const article of [draft, blocked]) {
      await expect(
        page.locator(
          'a[href^="/articles/' + article.id + '?"][href*="tab=review"]',
        ),
      ).toHaveCount(1);
    }
    await expect(
      page.getByRole("heading", { name: "Editorial checks blocked a draft" }),
    ).toHaveCount(1);
    await fitsPhone(page);
    await page
      .locator('a[href^="/articles/' + blocked.id + '?"][href*="tab=review"]')
      .click();
    await expect(
      page.getByRole("tab", { name: "Review", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
  });
});
