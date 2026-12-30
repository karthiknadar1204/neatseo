import { expect, test, type Page } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-analytics");
});
test.afterAll(async () => {
  await stop();
});

function analytics(userId: string) {
  const { workspaceId, projectId } = project(userId);
  const url =
    "/analytics?" +
    new URLSearchParams({ workspace: workspaceId, project: projectId });
  function publish() {
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "live",
      userId,
    );
    fixture(
      "article-performance-data",
      workspaceId,
      projectId,
      article.id,
      "indexed",
    );
    return article as { id: string; title: string };
  }
  function period(from: string, to: string) {
    return (target: URL) =>
      target.pathname === "/analytics" &&
      target.searchParams.get("workspace") === workspaceId &&
      target.searchParams.get("project") === projectId &&
      target.searchParams.get("detail") === "period" &&
      target.searchParams.get("from") === from &&
      target.searchParams.get("to") === to;
  }
  return { url, publish, period };
}

async function choose(page: Page, name: string, label: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

async function dates(page: Page, from: string, to: string) {
  await choose(page, "Search period", "Custom dates");
  await page.getByLabel("Start date", { exact: true }).fill(from);
  await page.getByLabel("End date", { exact: true }).fill(to);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("from") === from &&
      url.searchParams.get("to") === to,
  );
}

test("53A · Search metrics, publication markers and GA4 totals follow the selected period", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { url, publish, period } = analytics(user.id);
    const metrics = page.getByRole("group", { name: "Chart metric" });
    const clicks = metrics.getByRole("button", { name: /Clicks/ });
    const traffic = page.getByRole("region", {
      name: "Site traffic and indexing",
    });
    await page.goto(url);
    await expect(
      page.getByRole("link", { name: "Connect Search Console" }),
    ).toBeVisible();
    await expect(metrics).toHaveCount(0);
    const article = publish();
    await page.reload();
    await expect(clicks).toContainText("1,480");
    await expect(
      metrics.getByRole("button", { name: /Impressions/ }),
    ).toContainText("30,000");
    await expect(
      metrics.getByRole("button", { name: /Click-through rate/ }),
    ).toContainText("4.93%");
    await expect(
      metrics.getByRole("button", { name: /Avg\. position/ }),
    ).toContainText("6");
    await expect(traffic).toContainText(/GA4 organic sessions\s*2,003/);
    await expect(traffic).toContainText("Indexed pages");
    const desktop = page.viewportSize()!;
    const buttons = metrics.getByRole("button");
    await expect(buttons).toHaveCount(4);
    for (const width of [820, 360]) {
      await page.setViewportSize({ width, height: desktop.height });
      await expect
        .poll(() =>
          buttons.evaluateAll((items) =>
            items
              .filter((item) => item.scrollWidth > item.clientWidth)
              .map((item) => item.textContent),
          ),
        )
        .toEqual([]);
    }
    await page.setViewportSize(desktop);
    const marker = page.getByRole("link", {
      name: /Jan 30.*900 clicks.*Published/,
    });
    await expect(marker).toHaveAccessibleName(new RegExp(article.title));
    await marker.click();
    await expect(page).toHaveURL(period("2026-01-30", "2026-01-30"));
    await expect(
      page.getByRole("heading", { name: "Published this period" }),
    ).toBeVisible();
    await expect(
      page.locator('a[href^="/articles/' + article.id + '?"]'),
    ).toContainText(article.title);
    await page.getByRole("link", { name: "Back to Analytics" }).click();
    await expect(clicks).toContainText("1,480");
    for (const [label, code] of [
      ["3 months", "91"],
      ["12 months", "365"],
      ["All time", "all"],
    ] as const) {
      await choose(page, "Search period", label);
      await expect(page).toHaveURL(
        (target) => target.searchParams.get("range") === code,
      );
      await expect(clicks).toContainText("2,020");
      await expect(traffic).toContainText(
        label === "All time" ? "57 of 57 days reported" : "Partial",
      );
    }
    await choose(page, "Search period", "7 days");
    await expect(clicks).toContainText("140");
    await expect(traffic).toContainText(/GA4 organic sessions\s*49/);
    for (const [name, point] of [
      [/Impressions/, /Feb 26.*1,000 impressions/],
      [/Click-through rate/, /Feb 26.*2% click-through rate/],
      [/Avg\. position/, /Feb 26.*6 avg\. position/],
    ] as const) {
      await metrics.getByRole("button", { name }).click();
      await expect(page.getByRole("link", { name: point })).toBeVisible();
    }
    await dates(page, "2025-11-01", "2025-11-03");
    await expect(
      page.getByText(/No reported days in this range/),
    ).toBeVisible();
    await expect(traffic).toContainText("No session data for these dates");
    await expect(traffic).not.toContainText(/organic sessions\s*0/);
  });
});

test("Analytics resets unsaved filters and keeps the rankings market through date changes", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { url, publish } = analytics(user.id);
    publish();
    await page.goto(url + "&keywordCountry=CA&keywordLanguage=fr");
    await choose(page, "Country", "USA");
    await choose(page, "Device", "Desktop");
    await choose(page, "Search period", "Custom dates");
    const start = page.getByLabel("Start date", { exact: true });
    await start.fill("2026-02-27");
    await page.getByLabel("End date", { exact: true }).fill("2026-02-26");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    const error = page.getByText(/with the start date first/);
    await expect(error).toBeVisible();
    await page.getByRole("link", { name: "Reset", exact: true }).click();
    await expect(error).toBeHidden();
    await expect(start).toBeHidden();
    await expect(
      page.getByRole("combobox", { name: "Search period" }),
    ).toContainText("30 days");
    await expect(page.getByRole("combobox", { name: "Country" })).toContainText(
      "All countries",
    );
    await expect(page.getByRole("combobox", { name: "Device" })).toContainText(
      "All devices",
    );
    await choose(page, "Search period", "7 days");
    await expect(page).toHaveURL(
      ({ searchParams }) =>
        searchParams.get("range") === "7" &&
        !searchParams.has("country") &&
        !searchParams.has("device") &&
        searchParams.get("keywordCountry") === "CA" &&
        searchParams.get("keywordLanguage") === "fr",
    );
    const nav = page.getByRole("navigation", { name: "Search views" });
    await nav.getByRole("link", { name: "Rankings" }).click();
    await expect(
      page.getByLabel("Keyword country", { exact: true }),
    ).toContainText("Canada");
    await expect(
      page.getByLabel("Keyword language", { exact: true }),
    ).toContainText("French");
  });
});

test("53B · Keyboard navigation opens a day and preserves market filters across adjacent periods", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { url, publish, period } = analytics(user.id);
    publish();
    const market = (target: URL) =>
      target.searchParams.get("keywordCountry") === "CA" &&
      target.searchParams.get("keywordLanguage") === "fr";
    await page.goto(url + "&range=7&keywordCountry=CA&keywordLanguage=fr");
    const last = page.getByRole("link", { name: /Feb 27.*20 clicks/ });
    await last.focus();
    await last.press("ArrowLeft");
    await expect(
      page.getByRole("link", { name: /Feb 26.*20 clicks/ }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(period("2026-02-26", "2026-02-26"));
    await expect(
      page.getByRole("heading", { name: "Top landing pages" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Hourly search activity" }),
    ).toBeVisible();
    await expect(
      page.getByRole("row").filter({ hasText: "11:00 PST" }),
    ).toContainText("910");
    await expect(
      page.getByRole("row").filter({ hasText: "12:00 PST" }),
    ).toContainText("Preliminary");
    await expect(page.getByText("09:00 PST")).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Analytics" }).click();
    await expect(
      page.getByRole("combobox", { name: "Search period" }),
    ).toContainText("7 days");
    await page.setViewportSize({ width: 390, height: 844 });
    await choose(page, "Country", "USA");
    await choose(page, "Device", "Desktop");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Site traffic and indexing" }),
    ).toContainText("All countries and devices");
    await fitsPhone(page);
    await page.getByRole("link", { name: /Feb 26.*12 clicks/ }).click();
    const day = (date: string) => (target: URL) =>
      period(date, date)(target) &&
      market(target) &&
      target.searchParams.get("country") === "usa" &&
      target.searchParams.get("device") === "DESKTOP";
    await expect(page).toHaveURL(day("2026-02-26"));
    await expect(
      page.getByRole("heading", { name: "Search queries" }),
    ).toBeVisible();
    await expect(page.getByText("my query", { exact: true })).toBeVisible();
    await expect(page.getByText(/Hourly readings are only/)).toBeVisible();
    await fitsPhone(page);
    await page.getByRole("link", { name: "Previous period" }).click();
    await expect(page).toHaveURL(day("2026-02-25"));
    await page.getByRole("link", { name: "Next period" }).click();
    await expect(page).toHaveURL(day("2026-02-26"));
    await page.getByRole("link", { name: "Back to Analytics" }).click();
    await expect(page).toHaveURL(
      (target) => market(target) && target.searchParams.get("range") === "7",
    );
    await expect(page.getByRole("combobox", { name: "Country" })).toContainText(
      "USA",
    );
    await expect(page.getByRole("combobox", { name: "Device" })).toContainText(
      "Desktop",
    );
  });
});

test("53B · Week and month points open the dates represented by the chart", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { url, publish, period } = analytics(user.id);
    publish();
    await page.goto(url + "&range=365");
    await page
      .getByRole("link", { name: /Feb 21.*Feb 27.*140 clicks/ })
      .click();
    await expect(page).toHaveURL(period("2026-02-21", "2026-02-27"));
    await page.getByRole("link", { name: "Back to Analytics" }).click();
    await dates(page, "2024-02-01", "2026-02-27");
    await page
      .getByRole("link", { name: /Jan 29.*Feb 27.*1,480 clicks/ })
      .click();
    await expect(page).toHaveURL(period("2026-01-29", "2026-02-27"));
    await expect(
      page.getByRole("heading", { name: "Published this period" }),
    ).toBeVisible();
    await page
      .locator('a[href*="from=2026-02-26"][href*="to=2026-02-26"]')
      .first()
      .click();
    await expect(page).toHaveURL(period("2026-02-26", "2026-02-26"));
  });
});
