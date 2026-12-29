import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { URL } from "node:url";
import { expect, test } from "@playwright/test";
import { connectProvider, startApi, withSession } from "./api.js";
import { fitsPhone, project } from "./traffic-fixtures.js";

test("59C · one approval starts the recommended channels now and repeats weekly", async ({
  page,
}) => {
  const stop = await startApi("visibility-automation");
  try {
    await withSession(page.context(), async ({ user }) => {
      const site = project(user.id);
      for (const supplier of ["dataforseo", "openai"] as const)
        await connectProvider(page.request, site.api, supplier, false);
      execFileSync(
        "bun",
        ["--no-env-file", "tests/schedule-site.ts", site.projectId],
        {
          cwd: new URL("../../packages/db/", import.meta.url),
          env: {
            PATH: env.PATH,
            DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
          },
        },
      );
      const changes: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() === "PATCH" ||
          (request.method() === "POST" &&
            /\/(?:checks|schedules)$/.test(request.url()))
        )
          changes.push(request.url());
      });
      const setup = site.settings
        .replace("/dashboard?", "/start?")
        .replace("&view=google", "&step=activate");
      await page.goto(setup);
      await page.getByRole("button", { name: "Set up monitoring" }).click();
      const launch = page.getByRole("dialog");
      await launch
        .getByRole("button", { name: "Suggest questions with AI" })
        .click();
      await expect(page.getByRole("dialog")).toContainText(
        "Find new questions",
      );
      await launch
        .getByRole("button", { name: "Back to question sets" })
        .click();
      await launch.getByRole("button", { name: "Use this set" }).click();
      await expect(
        launch.getByRole("button", { name: /Start now/ }),
      ).toHaveCount(0);
      await launch.getByRole("button", { name: /Add to launch/ }).click();
      await expect(launch).toBeHidden();
      const summary = page.getByRole("region", { name: "AI visibility" });
      await expect(summary).toContainText("Included at launch");
      await expect(summary).toContainText("estimated per check");
      await expect(
        page.getByRole("button", { name: "Enable SEO and AI monitoring" }),
      ).toBeDisabled();
      await page.setViewportSize({ width: 390, height: 844 });
      await fitsPhone(page);
      await summary.getByRole("button", { name: "Remove" }).click();
      await expect(
        page.getByRole("button", { name: "Enable automation" }),
      ).toBeVisible();
      await page.setViewportSize({ width: 1280, height: 900 });
      expect(changes).toEqual([]);
      await page.goto(site.settings.replace("&view=google", ""));
      await page
        .getByRole("link", { name: "AI visibility", exact: true })
        .click();
      await page.getByRole("button", { name: "Plan a check" }).click();
      const drawer = page.getByRole("dialog");
      const preview = () =>
        page.waitForResponse(
          (r) => r.url().endsWith("/quotes") && r.request().method() === "POST",
        );
      const local = preview();
      await drawer
        .getByRole("button", { name: "Schedule", exact: true })
        .click();
      const first = await local;
      expect(first.status()).toBe(201);
      const localQuote = await first.json();
      expect(localQuote).toMatchObject({
        plan: { markets: ["India"] },
        eligible: 6,
      });
      expect(localQuote.plan.targetIds.sort()).toEqual([
        "claude-response",
        "perplexity-response",
      ]);
      await expect(drawer).toContainText("Model responses via DataForSEO");
      await expect(drawer).toContainText("tokens and web searches");
      const us = preview();
      await drawer
        .getByRole("button", { name: "Preview United States instead" })
        .click();
      const response = await us;
      expect(response.status()).toBe(201);
      const quote = await response.json();
      expect(quote).toMatchObject({
        plan: { markets: ["United States"], repeats: 1 },
        eligible: 18,
        planned: 18,
      });
      expect(quote.plan.targetIds.sort()).toEqual([
        "app",
        "claude-response",
        "gemini-app",
        "google-mode",
        "google-overview",
        "perplexity-response",
      ]);
      await expect(drawer).toContainText("Assistant apps via DataForSEO");
      expect(quote.targets).toHaveLength(6);
      for (const target of quote.targets) {
        expect(target.supplier).toBe("dataforseo");
        expect(target.channel).toBe(
          target.id.endsWith("-response") ? "api" : "app",
        );
      }
      await expect(
        drawer.getByRole("combobox", { name: "Repeat", exact: true }),
      ).toContainText("Weekly");
      const discovery = drawer.getByRole("checkbox", {
        name: /Suggest new questions/,
      });
      await expect(discovery).toBeChecked();
      await discovery.uncheck();
      await expect(discovery).not.toBeChecked();
      await discovery.check();
      const cap = drawer.getByRole("spinbutton", {
        name: /Monthly limit for checks/,
      });
      expect(Math.round(Number(await cap.inputValue()) * 1_000_000)).toBe(
        quote.cost.total * 5,
      );
      await expect(drawer).toContainText("when you’re away");
      await page.setViewportSize({ width: 390, height: 844 });
      await fitsPhone(page);
      expect(changes).toEqual([]);
      const scheduled = page.waitForResponse(
        (r) =>
          r.url().endsWith("/schedules") && r.request().method() === "POST",
      );
      await drawer.getByRole("button", { name: /^Start now ·/ }).click();
      const result = await scheduled;
      expect(result.status()).toBe(201);
      const saved = await page.request.get(site.api + "/schedules");
      await expect(saved).toBeOK();
      const rows = await saved.json();
      expect(rows).toHaveLength(1);
      const [schedule] = rows;
      expect(schedule).toMatchObject({
        quoteId: quote.id,
        timing: { startNow: true, cadence: "weekly", discoverQuestions: true },
        status: "active",
        occurrences: [{ status: "started", checkId: expect.any(String) }],
        planned: 18,
      });
      expect(Date.parse(schedule.nextDueAt) - Date.now()).toBeGreaterThan(
        6 * 86_400_000,
      );
      expect(changes).toHaveLength(2);
      expect(changes[0]).toMatch(/\/projects\/[^/]+$/);
      expect(changes[1]).toMatch(/\/schedules$/);
      await expect(
        drawer.getByRole("link", { name: "View results" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "Schedules", exact: true })
        .click();
      await expect(drawer).toContainText("Weekly question suggestions");
      await expect(drawer).toContainText("0 of 18 processed");
      await drawer.getByRole("button", { name: "Recent checks" }).click();
      await expect(drawer).toContainText("18 pending");
      await drawer.getByRole("button", { name: "Pause", exact: true }).click();
      await expect(drawer).toContainText("paused");
      await drawer
        .getByRole("button", { name: "Turn off automatic checks" })
        .click();
      await expect(drawer).toContainText("Automatic checks are off");
      const beforeReview = changes.length;
      await drawer.getByRole("button", { name: "Review & resume" }).click();
      await expect(
        drawer.getByRole("button", { name: /Resume ·/ }),
      ).toBeVisible();
      await expect(drawer).toContainText("when you’re away");
      expect(changes).toHaveLength(beforeReview);
      await page.keyboard.press("Escape");
      await page.reload();
      await page
        .getByRole("navigation", { name: "AI visibility views" })
        .getByRole("link", { name: "Citations" })
        .click();
      const channel = page.getByRole("combobox", {
        name: "Channel",
        exact: true,
      });
      await expect(channel).toContainText("All DataForSEO channels");
      await channel.click();
      await expect(
        page.getByRole("option", { name: /Model API via DataForSEO/ }),
      ).toHaveCount(2);
      await expect(
        page.getByRole("option", { name: /App via DataForSEO/ }),
      ).toHaveCount(4);
      await page.getByRole("option", { name: "All assistant apps" }).click();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get("sources") === "apps",
      );
      await channel.click();
      await page
        .getByRole("option", { name: /Perplexity.*Model API via DataForSEO/ })
        .click();
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get("sources") === "selected" &&
          url.searchParams.get("target") === "perplexity-response",
      );
      await fitsPhone(page);
    });
  } finally {
    await stop();
  }
});
