import { expect, test, type Page } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-overview-performance");
});
test.afterAll(async () => {
  await stop();
});

async function period(page: Page, name: string, label: string) {
  await page.getByRole("combobox", { name }).click();
  await page
    .locator('[data-slot="select-content"][data-open]')
    .getByRole("option", { name: label, exact: true })
    .click();
}

test("49B–C · Daily site totals, publication dates and indexed posts stay scoped across independent ranges", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, api } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "live",
      user.id,
    );
    fixture(
      "article-performance-data",
      workspaceId,
      projectId,
      article.id,
      "indexed",
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    const dashboard = "/dashboard?" + params;
    const result = await page.request.get(api + "/content/overview");
    expect(result.ok()).toBeTruthy();
    const { seo, posts } = await result.json();
    expect(seo.daily).toHaveLength(57);
    expect(seo.releases).toMatchObject([
      { id: article.id, indexedAt: "2026-02-02T12:00:00.000Z" },
    ]);
    expect(posts["7"]).toMatchObject([
      { id: article.id, clicks: 28, impressions: 280 },
    ]);
    expect(JSON.stringify(posts)).not.toContain("other.invalid");
    await page.goto(dashboard);
    const progress = page.getByRole("region", { name: "SEO progress" });
    await expect(
      progress.getByRole("link", { name: /First article indexed/ }),
    ).toHaveAttribute("href", "/articles/" + article.id + "?" + params);
    await expect(
      progress.getByRole("link", { name: /100 Google clicks/ }),
    ).toHaveAttribute("href", /from=2026-01-06/);
    await expect(
      page.getByRole("region", { name: "First publication" }),
    ).toHaveCount(0);
    const metrics = page.getByRole("group", { name: "Chart metric" });
    const clicks = metrics.getByRole("button", { name: /Clicks/ });
    await expect(clicks).toContainText("1,480");
    await expect(
      metrics.getByRole("button", { name: /Impressions/ }),
    ).toContainText("30,000");
    await expect(
      page.getByRole("heading", { name: "Latest publications" }),
    ).toBeVisible();
    const postsList = page.getByRole("region", { name: "Top posts" });
    const top = postsList.getByRole("link");
    await expect(top).toHaveCount(1);
    await expect(top).toContainText("1,200");
    await expect(top).toContainText("1,916 clicks");
    const range = "Google performance period";
    for (const label of ["3 months", "12 months", "All time"]) {
      await period(page, range, label);
      await expect(clicks).toContainText("2,020");
    }
    await period(page, range, "7 days");
    await expect(clicks).toContainText("140");
    await expect(top).toContainText("1,200");
    await period(page, "Top posts period", "7 days");
    await expect(top).toContainText("280");
    await expect(top).toContainText("28");
    await metrics.getByRole("button", { name: /Impressions/ }).click();
    const last = page.getByRole("link", { name: /1,000 impressions$/ }).last();
    await last.focus();
    await last.press("ArrowLeft");
    await expect(
      page.getByRole("link", { name: /Feb 26.*1,000 impressions/ }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/analytics" &&
        url.searchParams.get("project") === projectId &&
        url.searchParams.get("from") === "2026-02-26" &&
        url.searchParams.get("to") === "2026-02-26",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(dashboard);
    await metrics.getByRole("button", { name: /Published/ }).click();
    await fitsPhone(page);
    await page.getByRole("link", { name: /1 published$/ }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/articles/" + article.id,
    );
  });
});
