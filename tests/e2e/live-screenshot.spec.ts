import { expect, test } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, project, fixture } from "./traffic-fixtures.js";

let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-live-screenshot");
});
test.afterAll(async () => {
  await stop();
});

test("51E · A live screenshot requires project access and a verified publication, with retry when the website is unavailable", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, otherId, api } = project(user.id);
    const [article, parked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "live",
      user.id,
    );
    const endpoint =
      api + "/content/articles/" + article.id + "/live-screenshot";
    expect((await request.get(endpoint)).status()).toBe(401);
    for (const url of [
      endpoint.replace(projectId, otherId),
      endpoint.replace(article.id, parked.id),
    ]) {
      expect((await page.request.get(url)).status()).toBe(404);
    }
    const preview = await page.request.get(endpoint);
    await expect(preview).toBeOK();
    expect(preview.headers()["cache-control"]).toContain("no-store");
    expect(await preview.json()).toEqual({ shot: null });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      settings.replace(
        "&view=google",
        "&view=content&section=articles&article=" + article.id,
      ),
    );
    const figure = page.getByRole("figure", {
      name: "Live website screenshot",
    });
    await expect(figure).toContainText("Screenshot unavailable");
    await expect(figure.getByRole("img")).toHaveCount(0);
    const retry = page.waitForResponse((response) =>
      response.url().endsWith(endpoint + "?refresh=1"),
    );
    await figure.getByRole("button", { name: "Retry live screenshot" }).click();
    expect((await retry).ok()).toBe(true);
    await expect(figure).toContainText("Screenshot unavailable");
    await fitsPhone(page);
  });
});
