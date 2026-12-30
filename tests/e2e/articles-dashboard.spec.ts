import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-articles-dashboard");
});
test.afterAll(async () => {
  await stop();
});

function library(user: string) {
  const site = project(user);
  const { workspaceId, projectId } = site;
  const [live, review] = fixture(
    "content-data",
    workspaceId,
    projectId,
    "live",
    user,
  );
  fixture("article-performance-data", workspaceId, projectId, live.id);
  const { previous, url } = fixture("articles-data", workspaceId, projectId);
  const params =
    "?" + new URLSearchParams({ workspace: workspaceId, project: projectId });
  return {
    ...site,
    live,
    review,
    previous,
    url,
    params,
    articles: "/articles" + params,
  };
}

const sort = (page: Page) =>
  page.getByRole("combobox", { name: "Sort articles" });
const mode = (page: Page) =>
  page.getByRole("button", { name: /^Publishing mode,/ });
const tab = (page: Page, name: string) =>
  page
    .getByRole("tablist", { name: "Filter articles" })
    .getByRole("tab", { name: new RegExp("^" + name + "\\s*\\d+") });
const table = (page: Page) =>
  page.getByRole("table", { name: "Articles", exact: true });
const rows = (page: Page) =>
  table(page)
    .getByRole("row")
    .filter({ has: page.getByRole("link") });
const pages = (page: Page) => page.getByRole("link", { name: /Website pages/ });

async function orderBy(page: Page, label: string) {
  await sort(page).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

test("50A · Status counts and unique article links span all pages including older drafts", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { articles, review } = library(user.id);
    await page.goto(articles);
    const approvals = page.getByRole("region", { name: "Awaiting approval" });
    const link = page.locator('a[href^="/articles/' + review.id + '?"]');
    await expect(approvals).toContainText(review.title);
    await expect(link).toHaveCount(1);
    const totals = {
      All: 104,
      Live: 1,
      "In progress": 1,
      "Waiting for you": 1,
      Stopped: 101,
    };
    const links = new Set<string>();
    for (const [i, count] of [30, 30, 30, 13].entries()) {
      if (i) {
        const first = await rows(page).first().innerText();
        await page.getByRole("button", { name: "Next page" }).click();
        await expect(rows(page).first()).not.toHaveText(first);
        await expect(link).toHaveCount(0);
      }
      for (const [name, total] of Object.entries(totals))
        await expect(tab(page, name)).toHaveAccessibleName(
          new RegExp("^" + name + "\\s*" + total + "$"),
        );
      await expect(rows(page)).toHaveCount(count);
      const paths = await table(page)
        .locator('a[href^="/articles/"]')
        .evaluateAll((nodes) =>
          nodes.map(
            (node) => new URL((node as HTMLAnchorElement).href).pathname,
          ),
        );
      expect(paths).toHaveLength(count);
      for (const path of paths) links.add(path);
    }
    expect(links.size).toBe(103);
    expect(links.has("/articles/" + review.id)).toBe(false);
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(rows(page)).toHaveCount(30);
    await tab(page, "In progress").click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("cash flow forecast");
    await tab(page, "Waiting for you").click();
    await expect(approvals).toContainText(review.title);
    await expect(link).toHaveCount(1);
    await expect(rows(page)).toHaveCount(0);
    await link.click();
    await expect(page).toHaveURL(
      (u) =>
        u.pathname === "/articles/" + review.id &&
        u.searchParams.get("tab") === "review",
    );
    await expect(
      page.getByRole("button", { name: /Approve draft/ }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Back to articles" }).click();
    await expect(tab(page, "Waiting for you")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(approvals).toContainText(review.title);
  });
});

test("50A · Sorting and searching preserve scope, report measured zero and open article details", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { articles, live, url, projectId } = library(user.id);
    await page.goto(articles);
    await tab(page, "Stopped").click();
    await orderBy(page, "Oldest");
    await expect(rows(page).first()).toContainText("payment policy 101");
    await page.reload();
    await expect(tab(page, "Stopped")).toHaveAttribute("aria-selected", "true");
    await expect(sort(page)).toContainText("Oldest");
    await expect(rows(page).first()).toContainText("payment policy 101");
    const search = page.getByRole("searchbox", { name: "Search articles" });
    await search.fill("payment policy");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(rows(page).first()).toContainText("payment policy 071");
    await rows(page).first().getByRole("link").click();
    await page.getByRole("tab", { name: "Activity", exact: true }).click();
    await page.getByRole("link", { name: "Back to articles" }).click();
    await expect(search).toHaveValue("payment policy");
    await expect(tab(page, "Stopped")).toHaveAttribute("aria-selected", "true");
    await expect(sort(page)).toContainText("Oldest");
    await expect(page.getByText("Page 2 of 4")).toBeVisible();
    await expect(rows(page).first()).toContainText("payment policy 071");
    await search.clear();
    await orderBy(page, "Newest");
    await expect(rows(page).first()).toContainText("payment policy 001");
    await tab(page, "All").click();
    await orderBy(page, "Most clicks");
    await expect(rows(page).first()).toContainText(live.title);
    await search.pressSequentially("PAYMENT POLICY 101");
    await expect(search).toHaveValue("PAYMENT POLICY 101");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("payment policy 101");
    await search.fill("missing keyword");
    await expect(rows(page)).toHaveCount(0);
    await search.fill("INVOICE RECONCILIATION");
    await expect(rows(page)).toContainText(live.title);
    await search.fill(url);
    await expect(rows(page)).toContainText(live.title);
    await search.clear();
    await tab(page, "Live").click();
    await expect(rows(page)).toHaveCount(1);
    for (const value of ["320", "0", "1,120", "112"])
      await expect(rows(page).getByText(value, { exact: true })).toBeVisible();
    await table(page)
      .getByRole("link", { name: new RegExp(live.title) })
      .click();
    await expect(page).toHaveURL(
      (u) =>
        u.pathname === "/articles/" + live.id &&
        u.searchParams.get("project") === projectId,
    );
  });
});

test("50B · Editorial changes span all three screens without merging, opening a PR or approving waiting work", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { articles, params, review, api } = library(user.id);
    await page.goto(articles);
    await expect(mode(page)).toHaveAccessibleName(/Manual review/);
    await mode(page).click();
    await page
      .getByRole("menuitemradio", { name: /^Automatic approval/ })
      .click();
    await expect(page.getByText(/still need/i)).toBeVisible();
    await page.goto("/dashboard" + params);
    await expect(mode(page)).toHaveAccessibleName(/Automatic approval/);
    await mode(page).click();
    await page.getByRole("menuitem", { name: /^GitHub publishing/ }).click();
    const github = page.getByRole("combobox", { name: "GitHub publishing" });
    await expect(github).toContainText("Publish manually");
    await github.click();
    for (const text of ["Open a pull request", "Open and merge automatically"])
      await expect(
        page.getByRole("option", { name: text, exact: true }),
      ).toBeVisible();
    await page.goto("/settings" + params);
    await page
      .getByRole("navigation", { name: "Settings" })
      .getByRole("link", { name: "Publishing", exact: true })
      .click();
    await expect(page).toHaveURL("/settings/publishing" + params);
    await expect(mode(page)).toHaveAccessibleName(/Automatic approval/);
    await mode(page).click();
    await page.getByRole("menuitemradio", { name: /^Manual review/ }).click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(api + "/setup")).json()).preferences
            .review,
      )
      .toBe(true);
    await page.goto(articles);
    await expect(mode(page)).toHaveAccessibleName(/Manual review/);
    await expect(
      page.getByRole("region", { name: "Awaiting approval" }),
    ).toContainText(review.title);
    const endpoint = api + "/content/articles";
    const listed = await (
      await page.request.get(endpoint + "?scope=library")
    ).json();
    const detail = await (
      await page.request.get(endpoint + "/" + review.id)
    ).json();
    expect(detail.preview.words).toBeGreaterThan(0);
    expect(JSON.stringify(listed)).not.toContain('"markdown":');
    expect(listed.publishing.mode).toBe("manual");
    expect(listed.articles).toContainEqual(
      expect.objectContaining({
        id: review.id,
        review: "ready",
        publicationStatus: null,
        reviewPreview: expect.objectContaining({ words: detail.preview.words }),
      }),
    );
  });
});

test("50C · Mobile viewers can read existing website pages without duplicate live URLs or publishing controls", async ({
  page,
  context,
  browser,
}) => {
  await withSession(context, async ({ user }) => {
    const { articles, workspace, projectId, previous, live, api, otherId } =
      library(user.id);
    const guest = await browser.newPage({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    try {
      await withSession(guest.context(), async ({ user: viewer }) => {
        const headers = { Origin: baseURL };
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
        const endpoint = api + "/content/articles?scope=library";
        expect(
          (
            await guest.request.get(endpoint.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        const response = await guest.request.get(endpoint);
        await expect(response).toBeOK();
        const libraryView = await response.json();
        expect(libraryView).toMatchObject({
          editable: false,
          review: null,
          publishing: null,
        });
        expect(libraryView.articles).toHaveLength(104);
        expect(libraryView.inventory.pages).toHaveLength(2);
        await guest.goto(articles);
        await expect(tab(guest, "All")).toContainText("104");
        await expect(mode(guest)).toHaveCount(0);
        await tab(guest, "Live").click();
        await expect(
          guest.getByRole("link", { name: new RegExp(live.title) }),
        ).toBeVisible();
        await fitsPhone(guest);
        await pages(guest).click();
        await expect(guest).toHaveURL(
          (u) =>
            u.pathname === "/articles" &&
            u.searchParams.get("section") === "pages" &&
            u.searchParams.get("project") === projectId,
        );
        await guest.reload();
        const inventory = guest.getByRole("table", { name: "Website pages" });
        await expect(inventory).toContainText("Accounting home");
        await expect(inventory).toContainText("Payroll handbook");
        await expect(inventory.getByRole("row")).toHaveCount(3);
        await expect(
          inventory.locator('a[href="' + previous + '"]'),
        ).toHaveCount(1);
        await expect(inventory).not.toContainText("Live duplicate");
        await guest
          .getByRole("searchbox", { name: "Search website pages" })
          .fill("payroll");
        await expect(inventory.getByRole("row")).toHaveCount(2);
        await expect(inventory).toContainText("Payroll handbook");
        await expect(mode(guest)).toHaveCount(0);
        await fitsPhone(guest);
      });
    } finally {
      await guest.close();
    }
  });
});

test("59E · Preview an outline, reject conflicting guidance and keep the approved version on reload", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId } = project(user.id);
    fixture("content-data", workspaceId, projectId, "empty");
    await page.goto(
      "/articles?" +
        new URLSearchParams({ workspace: workspaceId, project: projectId }),
    );
    await page.getByRole("link", { name: "Templates", exact: true }).click();
    const link = (name: string) =>
      page.getByRole("link", { name, exact: true });
    for (const name of ["Guide", "Comparison", "Audience page", "Landing page"])
      await expect(link(name)).toBeVisible();
    await link("Guide").click();
    const tab = (name: string) =>
      page.getByRole("tab", { name, exact: true }).click();
    await tab("Structure");
    const headings = page.getByRole("textbox", { name: "Required sections" });
    const outline = "Choose your lesson\nCheck your schedule\nPractice at home";
    await headings.fill(outline);
    await page.getByRole("checkbox", { name: "Lock outline" }).check();
    await expect(
      page.getByText("Check your schedule", { exact: true }),
    ).toBeVisible();
    await tab("Rules");
    const excluded = page.getByRole("textbox", { name: "Forbidden phrases" });
    await excluded.fill("practice at home");
    const approve = page.getByRole("button", {
      name: "Approve template",
      exact: true,
    });
    await expect(approve).toBeDisabled();
    await excluded.fill("immediate mastery");
    await approve.click();
    await page
      .getByRole("button", { name: "Approve version 1", exact: true })
      .click();
    await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
    await page.reload();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("Structure");
    await expect(headings).toHaveValue(outline);
    await expect(
      page.getByRole("checkbox", { name: "Lock outline" }),
    ).toBeChecked();
    await fitsPhone(page);
  });
});

async function openTemplates(page: Page, userId: string) {
  const { workspaceId, projectId } = project(userId);
  fixture("improvement-data", workspaceId, projectId, userId);
  await page.goto(
    "/articles?" +
      new URLSearchParams({
        workspace: workspaceId,
        project: projectId,
        section: "templates",
      }),
  );
}

test("59E · Mobile topic preview sends the selected language and explains a missing provider", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openTemplates(page, user.id);
    await page.getByRole("combobox", { name: "Template language" }).click();
    await page.getByRole("option", { name: "Hindi", exact: true }).click();
    await page.getByRole("button", { name: "Try a topic" }).click();
    const topic = page.getByRole("textbox", { name: "Topic", exact: true });
    const choose = page.getByRole("button", { name: "Choose with AI" });
    await expect(choose).toBeDisabled();
    await topic.fill("  ");
    await expect(choose).toBeDisabled();
    const title = "मासिक खर्चों का हिसाब कैसे रखें";
    await topic.fill(title);
    const preview = page.waitForResponse("**/templates/preview");
    await choose.click();
    expect((await preview).request().postDataJSON()).toMatchObject({
      topic: title,
      language: "hi",
    });
    await expect(
      page.getByRole("alert").filter({ hasText: "AI provider connection" }),
    ).toBeVisible();
    await expect(topic).toHaveValue(title);
    await fitsPhone(page);
  });
});

test("59E · Landing page templates retain separate approved outlines when switching languages", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    await openTemplates(page, user.id);
    const tab = (name: string) =>
      page.getByRole("tab", { name, exact: true }).click();
    const language = (name: string) =>
      page.getByRole("combobox", { name, exact: true });
    const switchToEnglish = async () => {
      await tab("Writing");
      await language("Language").click();
      await page.getByRole("option", { name: "English", exact: true }).click();
    };
    const outline = page.getByRole("textbox", { name: "Required sections" });
    const cta = page.getByRole("textbox", { name: "Call to action" });
    const approve = page.getByRole("button", {
      name: "Approve template",
      exact: true,
    });
    const english = "Collect receipts\nTrack expenses\nRequest a demo";
    const french =
      "Collecter les reçus\nSuivre les dépenses\nDemander une démo";
    const frenchCta = "Réserver une démonstration";
    const save = async () => {
      await approve.click();
      await page
        .getByRole("button", { name: "Approve version 1", exact: true })
        .click();
      await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
    };
    await page.getByRole("link", { name: "Landing page", exact: true }).click();
    await tab("Structure");
    await outline.fill(english);
    await save();
    await page.getByRole("link", { name: "Back to templates" }).click();
    await language("Template language").click();
    await page.getByRole("option", { name: "French", exact: true }).click();
    await expect(page).toHaveURL(/language=fr/);
    await page.getByRole("link", { name: "Landing page", exact: true }).click();
    await expect(language("Language")).toContainText("French");
    await tab("Structure");
    await expect(outline).not.toHaveValue(english);
    await expect(approve).toBeDisabled();
    await outline.fill(french);
    await expect(approve).toBeDisabled();
    await cta.fill(frenchCta);
    await switchToEnglish();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(language("Language")).toContainText("French");
    await tab("Structure");
    await expect(outline).toHaveValue(french);
    await save();
    await page.reload();
    await tab("Structure");
    await expect(outline).toHaveValue(french);
    await expect(cta).toHaveValue(frenchCta);
    await page.setViewportSize({ width: 390, height: 844 });
    await switchToEnglish();
    await expect(language("Language")).toContainText("English");
    await tab("Structure");
    await expect(outline).toHaveValue(english);
    await expect(cta).not.toHaveValue(frenchCta);
    await fitsPhone(page);
  });
});
