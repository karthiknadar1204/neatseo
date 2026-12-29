import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fixture, fitsPhone, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-settings", undefined, "github");
});
test.afterAll(async () => {
  await stop();
});

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

function website(userId: string) {
  const scope = project(userId);
  const { workspaceId, projectId } = scope;
  fixture("content-data", workspaceId, projectId, "live", userId);
  const query =
    "?" + new URLSearchParams({ workspace: workspaceId, project: projectId });
  return { ...scope, query };
}

test("GitHub publishing options fit the menu on desktop and mobile", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { query } = website(user.id);
    await page.goto("/settings/publishing" + query);
    await button(page, "Edit GitHub").click();
    const mode = page.getByRole("combobox", { name: "GitHub publishing" });
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 810 });
      await mode.click();
      const options = page.getByRole("option");
      await expect(options).toHaveCount(3);
      await expect(options.last()).toHaveText("Open and merge automatically");
      await expect(options.last()).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          options.evaluateAll((rows) =>
            rows.every((row) => {
              const label = row.firstElementChild!;
              const style = getComputedStyle(row);
              return (
                label.scrollWidth <= label.clientWidth &&
                label.scrollWidth <=
                  row.clientWidth -
                    parseFloat(style.paddingRight) -
                    parseFloat(style.paddingLeft) +
                    1
              );
            }),
          ),
        )
        .toBe(true);
      await page.keyboard.press("Escape");
      await expect(options).toHaveCount(0);
    }
  });
});

test("54 · publishing keeps editorial, design and schedule choices scoped to the website", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { query, api } = website(user.id);
    await page.goto("/settings/publishing" + query);
    const initial = await (await page.request.get(api + "/content")).json();
    for (const name of ["Edit schedule", "Edit GitHub", "Edit writing"]) {
      await button(page, name).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await button(page, "Edit preferences").click();
    await page.getByLabel("Author name").fill("Editorial desk");
    await button(page, "Save editorial preferences").click();
    await expect(page.getByText("Byline · Editorial desk")).toBeVisible();
    await button(page, "Edit design").click();
    const art = "Use clear diagrams and subdued colors.";
    await page.getByLabel("Cover instructions").fill(art);
    await button(page, "Save design settings").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Byline · Editorial desk")).toBeVisible();
    await button(page, "Edit design").click();
    await expect(page.getByLabel("Cover instructions")).toHaveValue(art);
    await page.keyboard.press("Escape");
    const current = await (await page.request.get(api + "/content")).json();
    expect(current.schedule.enabled).toBe(initial.schedule.enabled);
    expect(current.schedule.articlesPerWeek).toBe(
      initial.schedule.articlesPerWeek,
    );
    await page.setViewportSize({ width: 390, height: 820 });
    await fitsPhone(page);
    await page.getByRole("link", { name: "Manage models" }).click();
    await expect(page).toHaveURL(
      "/settings/connections" + query + "&section=models",
    );
    await expect(button(page, "Advanced")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await fitsPhone(page);
  });
});

test("54 · the GitHub callback stays in settings and disconnect verifies the exact repository", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { query, api } = website(user.id);
    const site = await (await page.request.get(api + "/setup")).json();
    const { fullName, repositoryId } = site.repository;
    const status = await page.request.get(api + "/setup?refresh=github");
    await expect(status).toBeOK();
    expect((await status.json()).repository).toEqual(site.repository);
    expect(
      (await (await page.request.get(api + "/setup")).json()).repository,
    ).toEqual(site.repository);
    const headers = { origin: baseURL };
    const path = api + "/setup/github";
    const begin = await page.request.post(path + "/begin", {
      headers,
      data: { install: true, settings: true },
    });
    await expect(begin).toBeOK();
    const state = new URL((await begin.json()).url).searchParams.get("state");
    await page.goto(
      "/api/v1/github/installed?setup_action=request&state=" + state,
    );
    await expect(page).toHaveURL(
      "/settings/github" + query + "&github=pending",
    );
    await expect(
      page.getByText("Your organization needs to approve access first."),
    ).toBeVisible();
    for (const data of [
      { confirm: fullName, repositoryId: repositoryId + 1 },
      { confirm: "other/repository", repositoryId },
    ]) {
      expect(
        (await page.request.delete(path, { headers, data })).status(),
      ).toBe(409);
    }
    await button(page, "Repository options").click();
    await page.getByRole("menuitem", { name: "Disconnect" }).click();
    await expect(button(page, "Disconnect repository")).toBeDisabled();
    await page.getByRole("dialog").getByRole("textbox").fill(fullName);
    await button(page, "Disconnect repository").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button(page, "Repository options")).toHaveCount(0);
    expect(
      (await (await page.request.get(api + "/setup")).json()).repository,
    ).toBeNull();
    await page.goto("/settings/connections" + query);
    await expect(
      page.getByRole("link", { name: "Connect GitHub" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 820 });
    await fitsPhone(page);
  });
});

test("54 · deleting a populated website preserves its neighbor and separate account removal ends the session", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { query, api, workspace, otherId } = website(user.id);
    const { hostname } = await (await page.request.get(api)).json();
    await page.goto("/settings/danger" + query);
    const dialog = page.getByRole("dialog");
    for (const [action, identity] of [
      ["Delete website", hostname],
      ["Delete account", user.email],
    ] as const) {
      await button(page, action).click();
      const remove = dialog.getByRole("button", { name: action });
      await dialog.getByRole("textbox").fill("incorrect");
      await expect(remove).toBeDisabled();
      await dialog.getByRole("textbox").fill(identity);
      await remove.click();
      if (action === "Delete website") {
        await expect(page).toHaveURL(/\/settings\/websites\?/);
        expect((await page.request.get(api)).status()).toBe(404);
        await expect(
          await page.request.get(workspace + "/projects/" + otherId),
        ).toBeOK();
        await page.getByRole("link", { name: "Account", exact: true }).click();
      }
    }
    await expect(page).toHaveURL("/");
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
  });
});
