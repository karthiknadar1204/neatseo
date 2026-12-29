import { expect, test, type Page } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-overview-first");
});

test.afterAll(async () => {
  await stop();
});

async function overview(page: Page, user: string, scenario: string) {
  const { workspaceId, projectId } = project(user);
  const [article] = fixture(
    "content-data",
    workspaceId,
    projectId,
    scenario,
    user,
  );
  const scope = new URLSearchParams({
    workspace: workspaceId,
    project: projectId,
  });
  await page.goto("/dashboard?" + scope);
  const card = page.getByRole("region", { name: "First publication" });
  return { card, scope, article };
}

test("49A · A verified website without research shows missing setup and pending steps", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { card, scope } = await overview(page, user.id, "empty");
    await expect(
      card.getByRole("link", { name: "View setup" }),
    ).toHaveAttribute("href", "/start?" + scope + "&step=github");
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Automation", exact: true }),
    ).toBeVisible();
    await card.getByRole("button", { name: "Publication steps" }).click();
    const steps = card.getByRole("listitem");
    await expect(steps).toHaveCount(10);
    for (const text of [
      "Keyword research",
      "Article draft",
      "Live page verification",
    ]) {
      await expect(steps.filter({ hasText: text })).toContainText("Pending");
    }
    await expect(card.locator("time")).toHaveCount(0);
  });
});

test("49A · Active research displays its current checkpoint and does not present the worker lease as a retry", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { card, scope } = await overview(page, user.id, "researching");
    await expect(card).toContainText("Measuring search demand");
    await expect(card.locator("time")).toHaveCount(0);
    await expect(
      card.getByRole("link", { name: "View research" }),
    ).toHaveAttribute("href", "/queue?" + scope + "&section=research");
    await card.getByRole("button", { name: "Publication steps" }).click();
    await expect(card.locator('[aria-current="step"]')).toContainText(
      "Keyword research",
    );
  });
});

for (const [mode, label, step, tab] of [
  [
    "interrupted",
    "Provider response unconfirmed",
    "Facts and editorial review",
    "activity",
  ],
  ["retry", "Retry scheduled", "Facts and editorial review", "activity"],
  ["editorial", "Awaiting approval", "Facts and editorial review", "review"],
  ["publication", "Preview ready", "GitHub publication", "preview"],
  ["deploying", "Awaiting deployment", "Live page verification", "preview"],
  [
    "deployment-failed",
    "Deployment failed",
    "Live page verification",
    "preview",
  ],
] as const) {
  test(
    "49A · " +
      label +
      " shows real progress and links to the relevant article tab",
    async ({ page, context }) => {
      await withSession(context, async ({ user }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const { card, scope, article } = await overview(page, user.id, mode);
        await expect(card).toContainText(label);
        await expect(card).toContainText(article.title);
        await card.getByRole("button", { name: "Publication steps" }).click();
        await expect(card.locator('[aria-current="step"]')).toContainText(step);
        await expect(
          card.getByRole("listitem").filter({ hasText: "Article draft" }),
        ).toContainText("Complete");
        const time = card.locator("time");
        if (mode === "retry") {
          await expect(time).toContainText("Automatic retry");
          await expect(time).toHaveAttribute("datetime", article.nextAt);
        } else if (mode === "deploying") {
          await expect(time).toContainText("Next check");
        } else {
          await expect(time).toHaveCount(0);
        }
        await fitsPhone(page);
        const link = card.getByRole("link");
        await expect(link).toHaveAttribute(
          "href",
          "/articles/" + article.id + "?" + scope + "&tab=" + tab,
        );
        await link.click();
        await expect(
          page.getByRole("tab", { name: new RegExp("^" + tab + "$", "i") }),
        ).toHaveAttribute("aria-selected", "true");
      });
    },
  );
}

test("49A · A verified live publication removes the first article progress card", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { card, article } = await overview(page, user.id, "live");
    const progress = page.getByRole("region", { name: "SEO progress" });
    await expect(
      progress.getByRole("link", { name: /First article live/ }),
    ).toHaveAttribute("href", new RegExp("/articles/" + article.id));
    await expect(card).toHaveCount(0);
  });
});
