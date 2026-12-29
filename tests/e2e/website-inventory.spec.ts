import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fixture, fitsPhone, project } from "./traffic-fixtures.js";

test("a verified project can keep owner-supplied business details when scanning is offline", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi("e2e-website-inventory");
  try {
    await withSession(context, async ({ user }) => {
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const { workspaceId, projectId, api } = project(user.id, day);
      fixture("google-data", user.id, workspaceId, projectId, day);
      const path = api + "/inventory";
      const brand =
        "/settings?workspace=" + workspaceId + "&project=" + projectId;
      const report = page.getByRole("region", { name: "Website intelligence" });
      const editor = page.getByRole("dialog", { name: "Business profile" });
      const reportUrl = baseURL + brand + "&report=website&tab=";
      const writes: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() !== "GET" &&
          request.url().startsWith(baseURL + path)
        )
          writes.push(request.method() + " " + request.url());
      });
      await page.goto(brand);
      const research = page.getByRole("region", { name: "Research settings" });
      await expect(
        page.getByRole("heading", { name: "General", level: 1 }),
      ).toBeVisible();
      await research
        .getByRole("button", { name: "Edit research settings" })
        .click();
      await research.getByLabel("Country", { exact: true }).click();
      await page.getByRole("option", { name: "Canada", exact: true }).click();
      await research.getByLabel("Language", { exact: true }).click();
      await page.getByRole("option", { name: "French", exact: true }).click();
      await research.getByLabel("Time zone", { exact: true }).click();
      await page.getByLabel("Search time zones").fill("Toronto");
      await page
        .getByRole("option", { name: "America/Toronto", exact: true })
        .click();
      await research.getByLabel("Website launch date").fill(day);
      await research
        .getByRole("button", { name: "Save research settings" })
        .click();
      await expect(
        research.getByText("Research settings saved."),
      ).toBeVisible();
      await page.reload();
      await expect(research.getByText("Canada · French")).toBeVisible();
      await expect(research.getByText("America/Toronto")).toBeVisible();
      await expect(research.getByText("Set by owner")).toBeVisible();
      await research
        .getByRole("button", { name: "Edit research settings" })
        .click();
      await expect(research.getByLabel("Website launch date")).toHaveValue(day);
      await research.getByLabel("Website launch date").clear();
      await research
        .getByRole("button", { name: "Save research settings" })
        .click();
      await expect(
        research.getByText("Research settings saved."),
      ).toBeVisible();
      await expect(research.getByText("Set by owner")).toHaveCount(0);
      const settings = await page.request.get(api + "/setup");
      await expect(settings).toBeOK();
      expect((await settings.json()).preferences).toMatchObject({
        country: "CA",
        language: "fr",
        timeZone: "America/Toronto",
        launchDate: null,
      });
      await expect(report.getByText(/Website scans are off/)).toBeVisible();
      await expect(
        report.getByRole("button", { name: "Scan website" }),
      ).toBeDisabled();
      await report.getByRole("button", { name: "Describe business" }).click();
      await editor.getByLabel("Business name").fill("Willow Workshop");
      await editor
        .getByLabel("Business summary")
        .fill("Furniture made to order.");
      await editor.getByLabel("Categories").fill("Furniture\nWoodworking");
      await editor.getByText("More business details").click();
      await editor.getByLabel("Audience").fill("Interior designers");
      await page.mouse.click(12, 200);
      await expect(editor).toBeVisible();
      await editor
        .getByRole("button", { name: "Save business profile" })
        .click();
      await expect(editor).toBeHidden();
      await expect(
        page
          .getByRole("region", { name: "Website", exact: true })
          .getByText("Furniture made to order.", { exact: true }),
      ).toBeVisible();
      const profile = await page.request.get(api + "/site-profile");
      await expect(profile).toBeOK();
      expect((await profile.json()).profile).toMatchObject({
        company: "Willow Workshop",
        description: "Furniture made to order.",
      });
      const original = await page.request.get(path);
      await expect(original).toBeOK();
      expect(await original.json()).toMatchObject({
        service: "disabled",
        inventory: {
          profileLocked: true,
          profile: {
            name: "Willow Workshop",
            categories: ["Furniture", "Woodworking"],
            audience: "Interior designers",
            claims: [],
          },
        },
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await report.getByRole("link", { name: "View report" }).click();
      await expect(page).toHaveURL(reportUrl + "business");
      await expect(
        report.getByRole("heading", { level: 1, name: "Website intelligence" }),
      ).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText("Project preferences")).toHaveCount(0);
      await expect(report.getByText("Owner edited")).toBeVisible();
      await expect(report.getByText("Interior designers")).toBeVisible();
      await expect(report.getByRole("tab", { name: "Pages" })).toBeDisabled();
      await expect(report.getByRole("tab", { name: "Style" })).toBeDisabled();
      await report.getByRole("tab", { name: "Coverage" }).click();
      await expect(page).toHaveURL(reportUrl + "coverage");
      await page.reload();
      await expect(report.getByText("Latest scan")).toBeVisible();
      await expect(
        report.getByRole("tab", { name: "Coverage" }),
      ).toHaveAttribute("aria-selected", "true");
      await page.goBack();
      await expect(page).toHaveURL(baseURL + brand);
      await page.goForward();
      await expect(report.getByText("Latest scan")).toBeVisible();
      await report.getByRole("tab", { name: "Business" }).click();
      await report
        .getByRole("button", { name: "Edit business profile" })
        .click();
      await expect(editor.getByLabel("Business name")).toHaveValue(
        "Willow Workshop",
      );
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await editor.getByLabel("Business name").fill("Unsaved name");
      await editor.getByRole("button", { name: "Cancel edits" }).click();
      await expect(editor).toBeHidden();
      await expect(report.getByText("Interior designers")).toBeVisible();
      await fitsPhone(page);
      await page.getByRole("link", { name: "Back to project" }).click();
      await expect(page).toHaveURL(baseURL + brand);
      await expect(
        report.getByRole("link", { name: "View report" }),
      ).toBeVisible();
      await page.goto(reportUrl + "pages");
      await expect(
        report.getByRole("tab", { name: "Business" }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(report.getByText("Interior designers")).toBeVisible();
      expect(writes).toEqual(["PATCH " + baseURL + path + "/profile"]);
      await page.goto(
        "/start?" +
          new URLSearchParams({
            workspace: workspaceId,
            project: projectId,
            step: "website",
          }),
      );
      await expect(page.getByText("Interior designers")).toBeVisible();
      await expect(
        page.getByText("Ownership verified", { exact: true }),
      ).toBeVisible();
      await fitsPhone(page);
      await page
        .getByRole("button", { name: "Edit profile", exact: true })
        .click();
      const editProfile = page.getByRole("dialog", {
        name: "Edit business profile",
      });
      await editProfile.getByText("More business details").click();
      await editProfile
        .getByLabel("Audience")
        .fill("Independent furniture designers");
      await editProfile
        .getByLabel("Products and services")
        .fill("Custom dining tables");
      await editProfile
        .getByRole("button", { name: "Save business profile" })
        .click();
      await expect(editProfile).toBeHidden();
      await expect(
        page.getByText("Independent furniture designers"),
      ).toBeVisible();
      await page.reload();
      await expect(page.getByText("Custom dining tables")).toBeVisible();
      await fitsPhone(page);
      expect(writes).toEqual(
        Array(2).fill("PATCH " + baseURL + path + "/profile"),
      );
    });
  } finally {
    await stop();
  }
});
