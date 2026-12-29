import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-overview-attention");
});

test.afterAll(async () => {
  await stop();
});

function attention(page: Page) {
  return page.getByRole("region", { name: "Needs attention" });
}

test("49D · Owners can open each setup problem or review, while viewers only see article links", async ({
  context,
  page,
  browser,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspace, workspaceId, projectId, api, otherId } = project(
      user.id,
    );
    const [draft, blocked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    const dashboard =
      "/dashboard?" +
      new URLSearchParams({ workspace: workspaceId, project: projectId });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(dashboard);
    const panel = attention(page);
    await expect(
      panel.getByRole("link", { name: /Awaiting approval/ }),
    ).toContainText(draft.title);
    await expect(
      panel.getByRole("link", { name: /Editorial checks blocked/ }),
    ).toContainText(blocked.title);
    await expect(panel.getByRole("link")).toHaveCount(2);
    await panel.getByRole("button", { name: /Show all/ }).click();
    for (const step of ["github", "providers", "google"]) {
      const url =
        "/start?" +
        new URLSearchParams({
          workspace: workspaceId,
          project: projectId,
          step,
        });
      await expect(panel.locator('a[href="' + url + '"]')).toBeVisible();
    }
    await fitsPhone(page);
    await panel.getByRole("button", { name: "Show less" }).click();
    await panel.getByRole("link", { name: /Awaiting approval/ }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/articles/" + draft.id &&
        url.searchParams.get("tab") === "review",
    );
    await expect(
      page.getByRole("heading", { name: "Editorial score" }),
    ).toBeVisible();
    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
        const headers = { Origin: baseURL };
        const invite = await page.request.post(workspace + "/invitations", {
          headers,
          data: { email: guest.email, role: "viewer", projectIds: [projectId] },
        });
        await expect(invite).toBeOK();
        await expect(
          await viewer.request.post("/api/v1/invitations/accept", {
            headers,
            data: await invite.json(),
          }),
        ).toBeOK();
        const endpoint = api + "/content/overview";
        const shared = await viewer.request.get(endpoint);
        await expect(shared).toBeOK();
        expect((await shared.json()).site).toBeNull();
        expect(
          (
            await viewer.request.get(endpoint.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        await viewer.goto(dashboard);
        const readOnly = attention(viewer);
        await expect(readOnly.getByRole("link")).toHaveCount(2);
        await expect(readOnly.getByRole("button")).toHaveCount(0);
        await expect(readOnly.locator('a[href^="/start"]')).toHaveCount(0);
        await readOnly
          .getByRole("link", { name: /Editorial checks blocked/ })
          .click();
        await expect(viewer).toHaveURL(
          (url) =>
            url.pathname === "/articles/" + blocked.id &&
            url.searchParams.get("tab") === "review",
        );
        await expect(
          viewer.getByRole("tab", { name: "Review" }),
        ).toHaveAttribute("aria-selected", "true");
        await expect(
          viewer.getByRole("button", { name: /Approve draft/ }),
        ).toHaveCount(0);
      });
    } finally {
      await viewer.close();
    }
  });
});

test("49D · An interrupted check opens verification without retrying the provider", async ({
  context,
  page,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "interrupted",
      user.id,
    );
    await page.goto(
      "/dashboard?" +
        new URLSearchParams({ workspace: workspaceId, project: projectId }),
    );
    const interrupted = attention(page).getByRole("link", {
      name: /Confirm provider usage/,
    });
    await expect(interrupted).toContainText(draft.title);
    await interrupted.click();
    await expect(
      page.getByRole("heading", { name: "Verification incomplete" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Recheck saved results" }),
    ).toBeVisible();
  });
});

test("49D · A scheduled provider retry requires no manual recovery", async ({
  context,
  page,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "retry",
      user.id,
    );
    await page.goto(
      "/dashboard?" +
        new URLSearchParams({ workspace: workspaceId, project: projectId }),
    );
    const panel = attention(page);
    await panel.getByRole("button", { name: /Show all/ }).click();
    await expect(
      panel.getByRole("link", { name: /Provider access/ }),
    ).toBeVisible();
    await expect(panel).not.toContainText(draft.title);
    await expect(panel.locator('a[href^="/articles/"]')).toHaveCount(0);
  });
});

test("49D · A failed deployment links to the article preview", async ({
  context,
  page,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "deployment-failed",
      user.id,
    );
    await page.goto(
      "/dashboard?" +
        new URLSearchParams({ workspace: workspaceId, project: projectId }),
    );
    const failed = attention(page).getByRole("link", {
      name: /Deployment failed/,
    });
    await expect(failed).toContainText(draft.title);
    await failed.click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/articles/" + draft.id &&
        url.searchParams.get("tab") === "preview",
    );
    await expect(page.getByRole("tab", { name: "Preview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
