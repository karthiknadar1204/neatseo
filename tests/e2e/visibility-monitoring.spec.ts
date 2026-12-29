import { expect, test, type Page } from "@playwright/test";
import { connectProvider, startApi, withSession } from "./api.js";
import { fitsPhone, project } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("visibility-monitoring");
});
test.afterAll(async () => {
  await stop();
});

async function openVisibility(page: Page, user: string) {
  const yesterday = new Date(Date.now() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const site = project(user, yesterday);
  await page.goto(site.settings.replace("&view=google", ""));
  const primary = page.getByRole("navigation", {
    name: "Primary",
    exact: true,
  });
  const link = primary.getByRole("link", { name: "AI visibility" });
  await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { level: 1, name: "AI visibility" }),
  ).toBeVisible();
  return site;
}

async function select(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("59C · AI visibility keeps filters across sections and opens the saved answer behind a citation", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const site = await openVisibility(page, user.id);
    const tabs = page.getByRole("navigation", { name: "AI visibility views" });
    await expect(tabs.getByRole("link")).toHaveText([
      "Overview",
      "Questions",
      "Competitors",
      "Citations",
    ]);
    await expect(
      page.getByRole("region", { name: "Visibility measurements" }),
    ).toContainText("Brand mentions");
    const measurements = page
      .getByRole("region", { name: "Visibility measurements" })
      .locator('[data-slot="card"]');
    await expect(measurements).toHaveCount(4);
    const gap = await measurements.evaluateAll(
      ([first, second]) =>
        second!.getBoundingClientRect().left -
        first!.getBoundingClientRect().right,
    );
    expect(gap).toBeGreaterThanOrEqual(12);
    const channel = page.getByRole("combobox", {
      name: "Channel",
      exact: true,
    });
    await expect(channel).toContainText("OpenAI API");
    await channel.click();
    await expect(
      page.getByRole("option", { name: /nano.*OpenAI API/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Site citations" }).click();
    await expect(
      page.getByRole("slider", { name: "Site citations by date" }),
    ).toBeVisible();
    await select(page, "Period", "Last 7 days");
    await expect(page).toHaveURL((url) => url.searchParams.get("days") === "7");
    for (const name of ["Questions", "Competitors", "Citations"]) {
      const link = tabs.getByRole("link", { name, exact: true });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/ai-visibility" &&
          url.searchParams.get("workspace") === site.workspaceId &&
          url.searchParams.get("project") === site.projectId &&
          url.searchParams.get("tab") === name.toLowerCase() &&
          url.searchParams.get("days") === "7" &&
          url.searchParams.get("market") === "India",
      );
      if (name === "Questions")
        await expect(
          page.getByRole("heading", { name: "Mentions by topic" }),
        ).toBeVisible();
      if (name === "Competitors")
        await expect(page.getByRole("row", { name: /Orbit/ })).toBeVisible();
    }
    await page.reload();
    const cited = page.getByRole("region", { name: "Citation report" });
    await expect(cited).toContainText("Your share of citations");
    await cited.getByRole("tab", { name: /Sites/ }).click();
    await cited
      .getByRole("textbox", { name: "Search citations" })
      .fill("reports.invalid");
    await cited
      .getByRole("button", { name: "reports.invalid", exact: true })
      .click();
    await expect(
      cited.getByRole("link", { name: /reports\.invalid\/accounting/ }),
    ).toBeVisible();
    await cited
      .getByRole("textbox", { name: "Search citations" })
      .fill("not-in-sources.example");
    await expect(cited).toContainText("No results");
    await cited.getByRole("tab", { name: /Your pages/ }).click();
    const download = page.waitForEvent("download");
    await cited.getByRole("button", { name: "Export CSV" }).click();
    expect((await download).suggestedFilename()).toContain("owned");
    await expect(
      page.getByRole("link", { name: /reports.invalid\/accounting/ }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /Latest answer/ })
      .first()
      .click();
    const evidence = page.getByRole("dialog", {
      name: /reconcile transactions/,
    });
    const answer = evidence.getByRole("tabpanel", { name: "Answer" });
    await expect(answer).toContainText(
      "Acme and Orbit support bank reconciliation.",
    );
    const images = answer.getByText("2 images", { exact: true });
    const example = answer.getByRole("link", { name: "Statement example" });
    await expect(images).toBeVisible();
    await expect(example).toBeHidden();
    await expect(answer.locator("mark", { hasText: "Orbit" })).toBeVisible();
    await expect(
      answer.getByRole("link", { name: "Read guide" }),
    ).toHaveAttribute("href", "https://reports.invalid/accounting");
    await images.click();
    await expect(example).toHaveAttribute(
      "href",
      "https://media.invalid/statement.png",
    );
    await expect(
      answer.getByRole("link", { name: "Ledger example" }),
    ).toBeVisible();
    await expect(answer.locator("img, a[href*='user:secret']")).toHaveCount(0);
    const raw = answer.getByRole("checkbox", { name: "Show Markdown" });
    await raw.check();
    await expect(images).toBeHidden();
    await expect(answer).toContainText(
      "![Statement example](https://media.invalid/statement.png)![Ledger example](https://media.invalid/ledger.png)\n![Untrusted image](https://user:secret@media.invalid/private.png)\nAcme and Orbit support bank reconciliation. [Read guide](https://reports.invalid/accounting)",
      { useInnerText: true },
    );
    await raw.uncheck();
    await expect(example).toBeVisible();
    await evidence.getByRole("tab", { name: "Sources" }).click();
    await expect(
      evidence.getByRole("tabpanel", { name: "Sources" }),
    ).toContainText("reports.invalid");
    await evidence.getByRole("tab", { name: "Run details" }).click();
    await expect(
      evidence.getByRole("heading", { name: "Observed" }),
    ).toBeVisible();
    await evidence.getByRole("tab", { name: "Review" }).click();
    const updated = page.waitForResponse(
      (r) => r.url().endsWith("/reanalyze") && r.request().method() === "POST",
    );
    await evidence.getByRole("button", { name: "Reanalyze this run" }).click();
    const request = await updated;
    expect(request.status()).toBe(202);
    expect(request.request().postDataJSON().scope).toBe("comparison");
    await expect(evidence).toContainText("Queued");
    await page.keyboard.press("Escape");
    await expect(evidence).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await tabs.getByRole("link", { name: "Overview" }).click();
    await expect(measurements).toHaveCount(4);
    await channel.click();
    await expect(
      page.getByRole("option", { name: /nano.*OpenAI API/ }),
    ).toBeInViewport();
    await fitsPhone(page);
    await page.keyboard.press("Escape");
  });
});

test("59C · a writing model alone cannot collect visibility samples", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const site = await openVisibility(page, user.id);
    await connectProvider(page.request, site.api, "openai", false);
    await page.getByRole("button", { name: "Plan a check" }).click();
    const drawer = page.getByRole("dialog");
    const preview = drawer
      .getByRole("button", { name: /Set \d+ · \d+ question/ })
      .first();
    await preview.click();
    await expect(preview).toHaveAttribute("aria-expanded", "true");
    await expect(drawer.getByRole("listitem").first()).toBeVisible();
    await preview.click();
    await drawer.getByRole("button", { name: "Schedule", exact: true }).click();
    await expect(drawer).toContainText("Connect DataForSEO to collect answers");
    await expect(
      drawer.getByRole("link", { name: "Open connections" }),
    ).toHaveAttribute("href", /settings\/connections/);
    await expect(
      drawer.getByRole("button", { name: /Preview cost|Start now/ }),
    ).toHaveCount(0);
  });
});

test("59C · a saved exploratory question previews repeat costs and never starts a check without consent", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const site = await openVisibility(page, user.id);
    await connectProvider(page.request, site.api, "dataforseo", false);
    await connectProvider(page.request, site.api, "openai", false);
    const holds = async () => {
      const response = await page.request.get(site.api + "/providers");
      await expect(response).toBeOK();
      return (await response.json()).holds;
    };
    const before = await holds();
    const purchases: string[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        /\/(?:checks|schedules)$/.test(request.url())
      )
        purchases.push(request.url());
    });
    await page.getByRole("button", { name: "Plan a check" }).click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("button", { name: "New question set" }).click();
    await select(page, "Question set", "Test ideas");
    await select(page, "Market", "United States");
    await expect(
      drawer.getByRole("combobox", { name: "Market" }),
    ).toContainText("United States");
    await select(page, "Market", "India");
    await select(page, "Language", "English");
    await page.setViewportSize({ width: 390, height: 844 });
    const footer = drawer.locator('[data-slot="sheet-footer"]');
    await expect(footer).toBeInViewport({ ratio: 1 });
    await fitsPhone(page);
    expect(
      await drawer.evaluate((el) => {
        const bar = el
          .querySelector('[data-slot="sheet-footer"]')!
          .getBoundingClientRect();
        const bounds = el.getBoundingClientRect();
        return (
          Math.abs(bar.width - bounds.width) < 3 &&
          Math.abs(bar.bottom - bounds.bottom) < 2
        );
      }),
    ).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await drawer.getByRole("button", { name: "Write a question" }).click();
    const question = "How can a freelancer reconcile card expenses?";
    await drawer
      .getByRole("textbox", { name: "Question", exact: true })
      .fill(question);
    await drawer
      .getByRole("textbox", { name: "Topic", exact: true })
      .fill("Expense tracking");
    await drawer.getByRole("button", { name: "Done", exact: true }).click();
    await drawer.getByRole("button", { name: "Review brand matching" }).click();
    await expect(
      drawer.getByRole("textbox", { name: "Brand name" }),
    ).toHaveValue("Acme");
    await drawer
      .getByRole("button", { name: "Approve 1 and save set" })
      .click();
    await expect(
      drawer.getByRole("button", { name: "Preview cost" }),
    ).toBeDisabled();
    await drawer.getByRole("checkbox", { name: "United States" }).click();
    await expect(
      drawer.getByRole("checkbox", { name: /GPT-5|OpenAI API/ }),
    ).toHaveCount(0);
    await expect(
      drawer.getByRole("checkbox", { name: /Perplexity.*DataForSEO/ }),
    ).toBeVisible();
    await drawer.getByRole("checkbox", { name: /ChatGPT/ }).click();
    await drawer.getByRole("checkbox", { name: /Claude.*DataForSEO/ }).click();
    await drawer.getByRole("spinbutton", { name: /Repeats/ }).fill("2");
    const preview = page.waitForResponse(
      (r) => r.url().endsWith("/quotes") && r.request().method() === "POST",
    );
    await drawer.getByRole("button", { name: "Preview cost" }).click();
    const response = await preview;
    expect(response.status()).toBe(201);
    const quote = await response.json();
    expect(quote).toMatchObject({
      planned: 8,
      eligible: 6,
      plan: { repeats: 2, judgment: false, retries: 0 },
    });
    expect(quote.plan.targetIds.sort()).toEqual(["app", "claude-response"]);
    for (const target of quote.targets)
      expect(target.supplier).toBe("dataforseo");
    await expect(drawer).toContainText("tokens and web searches");
    await expect(
      drawer.getByRole("combobox", { name: "Frequency" }),
    ).toContainText("One time");
    await expect(
      drawer.getByRole("heading", { name: /Review set/ }),
    ).toBeInViewport();
    expect(quote.cost.observation).toBeGreaterThan(0);
    expect(quote.cost.input + quote.cost.output).toBeGreaterThan(0);
    const total = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: quote.currency,
      maximumFractionDigits: 6,
    }).format(quote.cost.total / 1_000_000);
    const approve = drawer.getByRole("button", {
      name: "Approve 6 observations · " + total,
    });
    await expect(approve).toBeEnabled();
    await expect(
      drawer.getByRole("button", { name: /ChatGPT.*India/ }),
    ).toContainText("Excluded");
    await drawer
      .getByRole("button", { name: /ChatGPT.*United States/ })
      .click();
    await expect(drawer.getByText(question, { exact: false })).toBeVisible();
    await select(page, "Frequency", "Recurring");
    await expect(drawer.getByRole("alert")).toContainText(
      "Recurring checks require all selected combinations",
    );
    await expect(approve).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await page.getByRole("button", { name: "Schedules", exact: true }).click();
    await expect(
      drawer.getByRole("heading", { name: "No schedules yet" }),
    ).toBeVisible();
    await expect(drawer).toContainText(
      "Verify this website before scheduling checks",
    );
    expect(purchases).toEqual([]);
    expect(await holds()).toEqual(before);
  });
});
