import { env } from "node:process";
import { URL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

const website = (page: Page) =>
  page.getByRole("textbox", { name: "Website URL", exact: true });
const check = (page: Page) =>
  page.getByRole("button", { name: "Check website", exact: true });

for (const width of [390, 1440]) {
  test(`47 · The URL form, publishing demo and article previews work at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Turn searches into articles.",
    );
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(website(page)).toBeInViewport();
    await expect(
      page.getByRole("link", { name: /Sample article/ }),
    ).toHaveAttribute("href", /^\/guides\/[a-z0-9-]+$/);
    if (width === 390) {
      await page.getByRole("button", { name: "Page menu" }).click();
      await page.getByRole("menuitem", { name: "How it works" }).click();
      await expect(
        page.getByRole("heading", {
          name: "From a search to a published page",
        }),
      ).toBeInViewport();
    }
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Get started" })
      .click();
    await expect(website(page)).toBeFocused();
    await expect(check(page)).toBeInViewport();
    await website(page).fill("file:///private");
    await check(page).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "public website",
    );
    await expect(page).toHaveURL("/#get-started");

    const demo = page.getByRole("region", { name: "Product demo" });
    const tab = (name: string) => demo.getByRole("tab", { name, exact: true });
    await expect(tab("Performance")).toHaveAttribute("aria-selected", "true");
    const impressions = demo.getByRole("button", {
      name: "Impressions",
      exact: true,
    });
    await impressions.click();
    await expect(impressions).toHaveAttribute("aria-pressed", "true");
    await expect(
      demo.getByRole("img", { name: /Impressions over/i }),
    ).toBeVisible();
    await demo.getByRole("button", { name: "Next slide" }).click();
    const top = demo.getByRole("tabpanel", { name: "Top pages" });
    await expect(top.getByRole("listitem").first()).toContainText(
      "Avg. position",
    );
    const best = top.getByRole("button").first();
    const title = await best.innerText();
    await best.click();
    await expect(demo.getByRole("article").getByRole("heading")).toHaveText(
      title,
    );
    await demo.getByRole("button", { name: "Previous slide" }).click();
    await expect(tab("Top pages")).toHaveAttribute("aria-selected", "true");
    for (const name of ["Queue", "Performance", "Articles"]) {
      await tab(name).click();
      await expect(tab(name)).toHaveAttribute("aria-selected", "true");
      const panel = demo.getByRole("tabpanel", { name, exact: true });
      await expect(panel).toBeVisible();
      if (name === "Queue") {
        const topic = panel.locator("button[aria-expanded]").first();
        const expanded = await topic.getAttribute("aria-expanded");
        await topic.click();
        await expect(topic).toHaveAttribute(
          "aria-expanded",
          expanded === "true" ? "false" : "true",
        );
      }

      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
    const link = demo.getByRole("link", { name: /Read article/i });
    await expect(link).toHaveAttribute("href", /^\/guides\/[a-z0-9-]+$/);
    const href = await link.getAttribute("href");
    await link.click();
    await expect(page).toHaveURL(href!);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("article")).toContainText(/.{100}/);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.goBack();
    const faq = page.getByRole("button", {
      name: "What does bring your own key mean?",
    });
    await faq.click();
    await expect(faq).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("link", { name: "System status" }),
    ).toHaveAttribute("href", "/status");
  });
}

async function submit(page: Page, value: string) {
  await page.goto("/");
  await website(page).fill(value);
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url() === baseURL + "/api/v1/qualification",
  );
  await check(page).click();
  const checked = await response;
  expect(checked.ok()).toBe(true);
  const { qualification } = await checked.json();
  await expect(page).toHaveURL(/^http[^?]+\/start\?check=[0-9a-f]{64}$/);
  await expect(page.getByLabel("Website address")).toHaveValue(
    qualification.url,
  );
  const saved = await page.request.get("/api/v1/qualification");
  await expect(saved).toBeOK();
  expect((await saved.json()).qualification).toEqual(qualification);
  return qualification;
}

test("47 · An unreachable public URL stays editable and does not offer sign-in", async ({
  page,
}) => {
  const stop = await startApi("e2e-unavailable-site");
  try {
    const result = await submit(
      page,
      "https://unavailable.invalid/docs/?discard=1#fragment",
    );
    expect(result.url).toBe("https://unavailable.invalid/docs/");
    expect(result.canContinue).toBe(false);
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toHaveCount(0);
    await page.getByLabel("Website address").fill("localhost");
    await check(page).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "public website",
    );
  } finally {
    await stop();
  }
});

if (env.NEATSEO_QUALIFY_URL) {
  const site = env.NEATSEO_QUALIFY_URL;
  test("47 · Live URL analysis survives Google cancellation and resumes once in a fresh account", async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    const stop = await startApi("e2e-public-site");
    try {
      const result = await submit(page, site);
      expect(result.url).toBe(new URL(site).href);
      expect(result.canContinue).toBe(true);
      await expect(
        page.getByRole("button", { name: "Continue with Google" }),
      ).toBeVisible();
      const fingerprint = new URL(page.url()).searchParams.get("check");
      const callbackURL = "/start?resume=1&check=" + fingerprint;
      const start = await page.request.post("/api/auth/sign-in/social", {
        headers: { Origin: baseURL },
        data: { provider: "google", callbackURL },
      });
      await expect(start).toBeOK();
      const google = new URL((await start.json()).url);
      const callback = new URL(google.searchParams.get("redirect_uri")!);
      expect(callback.href).toBe(baseURL + "/api/auth/callback/google");
      callback.searchParams.set("state", google.searchParams.get("state")!);
      callback.searchParams.set("error", "access_denied");
      await page.goto(callback.href);
      await expect(
        page.getByRole("heading", { name: "Sign-in cancelled" }),
      ).toBeVisible();
      await page.getByRole("link", { name: "Resume website setup" }).click();
      await expect(page.getByLabel("Website address")).toHaveValue(result.url);
      await withSession(context, async () => {
        await page.goto(callbackURL);
        await expect(
          page.getByRole("heading", { name: "Your website", exact: true }),
        ).toBeVisible();
        const setup = page.url();
        const list = async () =>
          (await (await page.request.get("/api/v1/setup")).json()).projects;
        const projects = await list();
        expect(projects).toEqual([
          expect.objectContaining({ url: result.url, active: false }),
        ]);
        const { workspaceId, projectId } = projects[0];
        await expect(page).toHaveURL(
          "/start?workspace=" + workspaceId + "&project=" + projectId,
        );
        await page.goto("/");
        await expect(page).toHaveURL(setup);
        await page.goto(callbackURL);
        expect(await list()).toEqual(projects);
      });
    } finally {
      await stop();
    }
  });
}
