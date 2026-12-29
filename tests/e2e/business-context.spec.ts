import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
const fact = "The annual plan includes six training sessions.";
const rules = "Write in short paragraphs.";
let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-business-context");
});
test.afterAll(async () => {
  await stop();
});

async function website(page: Page, userId: string) {
  const site = project(userId);
  const { workspaceId, projectId, api } = site;
  fixture("content-data", workspaceId, projectId, "live", userId);
  fixture("articles-data", workspaceId, projectId);
  await expect(
    await page.request.patch(api + "/setup", {
      headers,
      data: { ownerFacts: [fact], houseRules: rules },
    }),
  ).toBeOK();
  const query =
    "?" + new URLSearchParams({ workspace: workspaceId, project: projectId });
  return {
    ...site,
    query,
    path: "/settings/business-context" + query,
    endpoint: api + "/business-context",
  };
}

const tab = (page: Page, name: string) =>
  page
    .getByRole("tablist", { name: "Business context" })
    .getByRole("tab", { name, exact: true });
const refresh = (page: Page) =>
  page.getByRole("button", { name: "Refresh website", exact: true });
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search knowledge" });

test("A project rejects unsolicited callbacks, unauthorized reads and unsupported providers", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { endpoint } = await website(page, user.id);
    const callback = await page.request.get(
      endpoint + "/callback?state=invalid",
      {
        maxRedirects: 0,
      },
    );
    expect(callback.status()).toBe(303);
    expect(callback.headers().location).toContain("connectionFailed=1");
    const read = await page.request.post(endpoint + "/preview", {
      headers,
      data: {
        provider: "notion",
        urls: [
          "https://www.notion.so/" + crypto.randomUUID().replaceAll("-", ""),
        ],
      },
    });
    expect(read.status()).toBe(409);
    const unsupported = await page.request.post(
      endpoint + "/authorize/github",
      {
        headers,
        data: {},
      },
    );
    expect(unsupported.status()).toBe(400);
  });
});

test("Owner can filter the knowledge list, inspect a source with the keyboard, and return to the same search", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { query, endpoint } = await website(page, user.id);
    await page.goto("/settings" + query);
    const loading = page.getByRole("status", {
      name: "Loading business context",
    });
    await page.route(
      baseURL + endpoint,
      async (route) => {
        try {
          await expect(loading).toBeVisible();
        } finally {
          await route.continue();
        }
      },
      { times: 1 },
    );
    await page
      .getByRole("link", { name: "Business context", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Business context", level: 1 }),
    ).toBeVisible();
    for (let i = 0; i < 2; i++) {
      const saved = page.waitForResponse(
        (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
      );
      await refresh(page).click();
      expect((await saved).ok()).toBe(true);
    }
    await tab(page, "Knowledge").click();
    const row = page.getByRole("button").filter({ hasText: fact });
    const sheet = page.getByRole("dialog", { name: "Evidence and history" });
    const kind = page.getByRole("combobox", { name: "Filter by kind" });
    await search(page).fill("absent-term");
    await expect(page.getByText("No matching entries")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await search(page).fill("six training");
    await kind.click();
    await page.getByRole("option", { name: "Fact", exact: true }).click();
    await expect(row).toHaveCount(1);
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("kind") === "fact" &&
        url.searchParams.get("q") === "six training",
    );
    const filtered = page.url();
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("blockquote")).toHaveText(fact);
    await expect(sheet).toContainText("Owner fact 1");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(filtered);
    await expect(sheet).toHaveCount(0);
    await expect(row).toBeFocused();
    await expect(search(page)).toHaveValue("six training");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(kind).toContainText("Fact");
    await row.click();
    await expect(sheet).toBeVisible();
    await fitsPhone(page);
    await page.goBack();
    await expect(page).toHaveURL(filtered);
    await expect(sheet).toHaveCount(0);
    await expect(search(page)).toHaveValue("six training");
    await fitsPhone(page);
    await page.context().setOffline(true);
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByRole("alert").filter({ hasText: "Check your connection" }),
      ).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByText(/Check your connection/)).toHaveCount(0);
    await expect(row).toHaveCount(1);
    await tab(page, "Activity").click();
    await expect(
      page.getByRole("heading", { name: "Context history" }),
    ).toBeVisible();
    await fitsPhone(page);
  });
});

test("Website suggestions retain source links and the decision after a reload, even without external accounts", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { path, endpoint } = await website(page, user.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path + "&tab=sources&connect=slack");
    await expect(
      page.getByText(/Connection incomplete or expired/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    for (const name of ["Slack", "Notion", "Google Docs"]) {
      await expect(
        page.getByRole("button", { name: "Connect " + name, exact: true }),
      ).toBeDisabled();
    }
    await fitsPhone(page);
    await tab(page, "Knowledge").click();
    const filter = page.getByRole("combobox", { name: "Filter by source" });
    await filter.click();
    await page
      .getByRole("option", { name: "Website · Accounting home" })
      .click();
    const suggested = page
      .getByRole("button", { name: /\bFact\b/ })
      .filter({ hasText: "Professional language classes" });
    await suggested.click();
    const sheet = page.getByRole("dialog", { name: "Evidence and history" });
    await expect(
      sheet.getByRole("link", { name: "Accounting home" }),
    ).toHaveAttribute("href", "https://reports.invalid/");
    await sheet.getByRole("button", { name: "Review suggestion" }).click();
    await expect(
      page.getByRole("heading", { name: "Affected articles" }),
    ).toBeVisible();
    await fitsPhone(page);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(tab(page, "Review")).toHaveAttribute("aria-selected", "true");
    await tab(page, "Knowledge").click();
    await expect(suggested).toContainText("Approved");
    await fitsPhone(page);
  });
});

test("An assigned viewer cannot read private context or submit changes", async ({
  page,
  browser,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { workspace, projectId, otherId, path, endpoint } = await website(
      page,
      user.id,
    );
    await page.goto(path);
    await expect(refresh(page)).toBeVisible();
    const guest = await browser.newPage({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    try {
      await withSession(guest.context(), async ({ user: viewer }) => {
        const invitation = await page.request.post(workspace + "/invitations", {
          headers,
          data: {
            email: viewer.email,
            role: "viewer",
            projectIds: [projectId],
          },
        });
        await expect(invitation).toBeOK();
        await expect(
          await guest.request.post("/api/v1/invitations/accept", {
            headers,
            data: await invitation.json(),
          }),
        ).toBeOK();
        expect(
          (
            await guest.request.get(endpoint.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        const result = await guest.request.get(endpoint);
        await expect(result).toBeOK();
        expect(await result.json()).toMatchObject({
          canManage: false,
          canConnect: false,
        });
        expect(await result.text()).not.toContain(fact);
        expect(await result.text()).not.toContain(rules);
        expect(
          (
            await guest.request.post(endpoint, {
              headers,
              data: { action: "refresh" },
            })
          ).status(),
        ).toBe(403);
        await guest.goto(path + "&tab=sources");
        await expect(
          guest.getByText(/Only the owner can see private sources/),
        ).toBeVisible();
        await expect(refresh(guest)).toHaveCount(0);
        await expect(
          guest.getByRole("button", { name: "Connect Slack" }),
        ).toHaveCount(0);
        await tab(guest, "Knowledge").click();
        await expect(
          guest.getByRole("heading", { name: "No knowledge yet" }),
        ).toBeVisible();
        await tab(guest, "Review").click();
        await expect(
          guest.getByRole("button", { name: "Approve", exact: true }),
        ).toHaveCount(0);
        await fitsPhone(guest);
      });
    } finally {
      await guest.close();
    }
  });
});
