import { expect, test, type Page, type Locator } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, project, fixture } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
const button = (parent: Page | Locator, name: string) =>
  parent.getByRole("button", { name, exact: true });
const queue = (page: Page) =>
  page.getByRole("list", { name: "Topics", exact: true });
async function filter(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Filter topics" }).click();
  await page
    .getByRole("option", { name: new RegExp("^" + label + " ·") })
    .click();
}
let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-content");
});
test.afterAll(async () => {
  await stop();
});

test("31 · An empty inventory links to research, rejects invalid settings and persists quiet days without starting a paid job", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, api, workspaceId, projectId } = project(user.id);
    fixture("content-data", workspaceId, projectId, "empty");
    const path = api + "/content";
    expect((await request.get(path)).status()).toBe(401);
    await page.goto(
      settings.replace("&view=google", "&view=search&section=research"),
    );

    await page
      .getByRole("navigation", { name: "Queue views" })
      .getByRole("link", { name: "Upcoming", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "No topics waiting" }),
    ).toBeVisible();
    const drawer = page.getByRole("dialog");
    await button(page, "Suggest topic").click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    const topic = drawer.getByRole("textbox", { name: "Topic" });
    await topic.fill("x");
    await expect(button(drawer, "Check topic")).toBeDisabled();
    await topic.fill("Small business bookkeeping");
    await page.mouse.click(14, 90);
    await expect(topic).toHaveValue("Small business bookkeeping");
    await button(drawer, "Check topic").click();
    await expect(drawer.getByRole("alert")).toContainText("worker");
    await button(drawer, "Close").click();
    await button(page, "Automation").click();
    const pace = drawer.getByRole("spinbutton", { name: "Articles per week" });
    const save = button(drawer, "Save automation");
    await pace.fill("8");
    await expect(save).toBeDisabled();
    await pace.fill("3");
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    for (const d of days) await button(drawer, d).click();
    await expect(save).toBeDisabled();
    for (const d of days.slice(0, 5)) await button(drawer, d).click();
    await save.click();
    await expect(drawer).toHaveCount(0);
    await page.reload();
    await button(page, "Automation").click();
    await expect(pace).toHaveValue("3");
    await expect(button(drawer, "Sat")).toHaveAttribute("aria-pressed", "true");
    await expect(button(drawer, "Sun")).toHaveAttribute("aria-pressed", "true");
    await button(drawer, "Close").click();
    const response = await page.request.get(path);
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({
      counts: { target: 6, backlog: 24, total: 0 },
      schedule: { enabled: false, refill: false, quietDays: [6, 0] },
    });
    expect(
      (
        await page.request.post(path, {
          headers,
          data: {
            action: "settings",
            enabled: false,
            refill: false,
            articlesPerWeek: 3,
            quietDays: [0, 0],
          },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await page.request.post(path, {
          headers: { Origin: "https://unrelated.invalid" },
          data: { action: "pause" },
        })
      ).status(),
    ).toBe(403);
    await page
      .getByRole("navigation", { name: "Queue views" })
      .getByRole("link", { name: "Research", exact: true })
      .click();
    await expect(page).toHaveURL(/section=research/);
  });
});

test("59F · Business priorities persist separately from demand and the owner can return to automatic selection", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [first] = fixture("content-data", workspaceId, projectId);
    await page.goto(settings.replace("&view=google", "&view=content"));
    const drawer = page.getByRole("dialog");
    const priority = drawer.getByRole("textbox", { name: "Business priority" });
    await button(page, "Set priority").click();
    await drawer.getByRole("combobox", { name: "Priority type" }).click();
    await page.getByRole("option", { name: "Buyer decision" }).click();
    await priority.fill("ab");
    await expect(button(drawer, "Save priority")).toBeDisabled();
    const text = "Monthly bank reconciliation";
    await priority.fill(text);
    await button(drawer, "Save priority").click();
    await expect(drawer).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(text, { exact: false }).first()).toBeVisible();
    const topic = button(queue(page), first.title);
    await expect(topic).toContainText("Business priority");
    await expect(topic).toContainText("280");
    await topic.click();
    await expect(drawer).toContainText("buyer decision");
    await expect(
      drawer.getByRole("definition").filter({ hasText: /^280$/ }).first(),
    ).toBeVisible();
    await button(drawer, "Close").click();
    const response = await page.request.get(api + "/content");
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({
      priority: { kind: "decision", text },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await button(page, "Edit priority").click();
    await expect(priority).toHaveValue(text);
    await fitsPhone(page);
    await button(drawer, "Clear priority").click();
    await expect(button(page, "Set priority")).toBeVisible();
    await expect(topic).not.toContainText("Business priority");
    await button(page, "Suggest topic").click();
    const format = drawer.getByRole("combobox", { name: "Page format" });
    await expect(format).toContainText("Automatic");
    await format.click();
    await page.getByRole("option", { name: "Landing page" }).click();
    await expect(format).toContainText("Landing page");
    await format.click();
    await page.getByRole("option", { name: "Audience page" }).click();
    await expect(drawer).toContainText("distinct task");
    await format.click();
    await page.getByRole("option", { name: "Comparison" }).click();
    await expect(drawer).toContainText("evidence for both sides");
    await fitsPhone(page);
  });
});

test("59F · Opportunities filter by page type and add a pending suggestion to the queue", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [guide, landing, suggestion, unclassified] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "formats",
      user.id,
    );
    const priority = await page.request.post(api + "/content", {
      headers,
      data: {
        action: "priority",
        priority: { kind: "audience", text: "Employee" },
      },
    });
    await expect(priority).toBeOK();
    await page.goto(settings.replace("&view=google", "&view=content"));
    const nav = page.getByRole("navigation", { name: "Queue views" });
    await nav.getByRole("link", { name: "Opportunities" }).click();
    await expect(page).toHaveURL(/section=opportunities/);
    const topics = page.getByRole("list", { name: "Opportunities" });
    const rows = topics.getByRole("listitem");
    const select = page.getByRole("combobox", { name: "Filter by page type" });
    await expect(rows).toHaveCount(4);
    await expect(rows.filter({ hasText: unclassified.title })).toContainText(
      "Choose with AI",
    );
    await select.click();
    await page.getByRole("option", { name: "Guides" }).click();
    await expect(rows).toHaveCount(1);
    await expect(topics).toContainText(guide.title);
    await select.click();
    await page.getByRole("option", { name: "Landing pages" }).click();
    await expect(rows).toHaveCount(1);
    await expect(topics).toContainText(landing.title);
    await expect(topics).toContainText("Landing page");
    await select.click();
    await page.getByRole("option", { name: "Comparisons" }).click();
    await expect(page.getByText("No topics of this type")).toBeVisible();
    await button(page, "Show all types").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await select.click();
    await page.getByRole("option", { name: "Audience pages" }).click();
    await expect(rows).toHaveCount(1);
    await expect(topics).toContainText(suggestion.title);
    await expect(topics).toContainText("Search demand unknown");
    await expect(topics).toContainText("New page");
    await expect(topics).toContainText("Evidence");
    await expect(
      topics.getByRole("link", { name: "Open outline" }),
    ).toHaveCount(0);
    await fitsPhone(page);
    await button(topics, "View details").click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toContainText(suggestion.title);
    await button(drawer, "Close").click();
    await button(topics, "Add to queue").click();
    await expect(topics).toContainText("In queue");
    await nav.getByRole("link", { name: "Upcoming" }).click();
    await expect(button(queue(page), suggestion.title)).toBeVisible();
    await page.reload();
    await expect(button(queue(page), suggestion.title)).toContainText(
      "Audience page",
    );
    await expect(button(queue(page), landing.title)).toContainText(
      "Landing page",
    );
  });
});

test("59F · Opportunities open an existing article outline without starting a new draft", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "articles",
      user.id,
    );
    await page.goto(
      settings.replace("&view=google", "&view=content&section=opportunities"),
    );
    const outline = page.getByRole("link", { name: "Open outline" });
    await expect(outline).toHaveAttribute(
      "href",
      new RegExp("/articles/" + article.id + "\\?.*tab=plan"),
    );
    await outline.click();
    await expect(page.getByRole("tab", { name: "Plan" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      page.getByText("Accounts payable teams", { exact: true }),
    ).toBeVisible();
  });
});

test("31 · The queue preserves priority, approvals, parked topics, pauses and activity across desktop and mobile", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [first, second, agent, parked] = fixture(
      "content-data",
      workspaceId,
      projectId,
    );
    await page.goto(settings.replace("&view=google", "&view=content"));
    const topics = queue(page);
    const rows = topics.getByRole("button");
    const drawer = page.getByRole("dialog");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAccessibleName(first.title);
    await expect(rows.first()).toContainText("Difficulty 0");
    await expect(rows.last()).toContainText("Volume unknown");
    await button(topics, second.title).click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    const difficulty = button(drawer, "Difficulty unavailable. Learn why");
    const hint = page.getByRole("tooltip");
    await difficulty.hover();
    await expect(hint).toContainText("Priority uses 50");
    await page.keyboard.press("Escape");
    await expect(hint).toBeHidden();
    await expect(drawer).toBeVisible();
    await button(drawer, "Monthly searches unavailable. Learn why").focus();
    await expect(hint).toContainText("selected market");
    await page.keyboard.press("Escape");
    await button(drawer, "Move to front").click();
    await expect(rows.first()).toHaveAccessibleName(second.title);
    await button(topics, second.title).click();
    await button(drawer, "Move down").click();
    await expect(rows.first()).toHaveAccessibleName(first.title);
    await button(topics, second.title).click();
    await button(drawer, "Move up").click();
    await expect(rows.first()).toHaveAccessibleName(second.title);
    await page.reload();
    await expect(rows.first()).toHaveAccessibleName(second.title);
    await button(topics, first.title).click();
    await expect(difficulty).toHaveCount(0);
    await expect(drawer.locator("dl").first()).toContainText("Difficulty0");
    await button(drawer, "Park topic").click();
    await expect(button(topics, parked.title)).toBeVisible();
    await button(topics, first.title).click();
    await button(drawer, "Restore to queue").click();
    await expect(rows.last()).toHaveAccessibleName(first.title);
    await filter(page, "Reserve");
    await button(topics, agent.title).click();
    await button(drawer, "Queue position unavailable. Learn why").click();
    await expect(hint).toContainText("in reserve");
    await page.keyboard.press("Escape");
    await button(drawer, "Approve topic").click();
    await expect(rows).toHaveCount(3);
    await button(topics, agent.title).click();
    await button(drawer, "Dismiss").click();
    await button(
      page.getByRole("dialog", { name: "Dismiss topic" }),
      "Dismiss topic",
    ).click();
    await expect(button(topics, agent.title)).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Filter topics" }),
    ).toContainText("Rejected");
    await button(page, "Pause").click();
    await expect(drawer).toContainText("scheduled ranking checks");
    await button(drawer, "Cancel").click();
    await button(page, "Pause").click();
    await button(drawer, "Pause automation").click();
    await expect(button(page, "Resume")).toBeVisible();
    const keywords = () =>
      page.request.get(api + "/keywords").then((response) => response.json());
    expect((await keywords()).schedule).toMatchObject({
      paused: true,
      enabled: false,
    });
    await page.reload();
    await button(page, "Resume").click();
    await expect(drawer).toContainText("Enabled rank and domain checks resume");
    await button(drawer, "Resume scheduling").click();
    await expect(button(page, "Pause")).toBeVisible();
    expect((await keywords()).schedule).toMatchObject({
      paused: false,
      enabled: false,
    });
    const snapshot = await (await page.request.get(api + "/content")).json();
    expect(snapshot.schedule.paused).toBe(false);
    expect(snapshot.counts.approved).toBe(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Today", exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
    await page.getByRole("link", { name: "Activity", exact: true }).click();
    await expect(
      page.getByRole("list", { name: "Content activity" }),
    ).toBeVisible();
    await fitsPhone(page);
    await button(page, "Open navigation").click();
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Queue", exact: true })
      .click();
    await button(topics, first.title).click();
    await expect(drawer).toBeVisible();
    await fitsPhone(page);
  });
});

test("31 · A project viewer can inspect topics but cannot change content automation", async ({
  page,
  context,
  browser,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspace, api, settings, workspaceId, projectId, otherId } =
      project(user.id);
    const [first] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "shared",
      user.id,
    );
    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
        const path = api + "/content";
        expect((await viewer.request.get(path)).status()).toBe(404);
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
        expect(
          (await viewer.request.get(path.replace(projectId, otherId))).status(),
        ).toBe(404);
        expect(
          (
            await viewer.request.post(path, {
              headers,
              data: { action: "park", id: first.id },
            })
          ).status(),
        ).toBe(403);
        const evidencePath = path + "/topics/" + first.id;
        await expect(await viewer.request.get(evidencePath)).toBeOK();
        expect(
          (
            await page.request.get(evidencePath.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        expect(
          (
            await viewer.request.get(evidencePath.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        const ownerQueue = await (await page.request.get(path)).json();
        const shared = await (await viewer.request.get(path)).json();
        expect(shared).toMatchObject({
          canManage: false,
          nextId: ownerQueue.nextId,
          counts: ownerQueue.counts,
          schedule: {
            enabled: true,
            quietDays: [0, 6],
            nextCheck: ownerQueue.schedule.nextCheck,
            cycle: { stage: "queue" },
            blockers: [],
          },
        });
        expect(shared.items).toEqual(ownerQueue.items);
        await viewer.goto(settings.replace("&view=google", "&view=content"));
        await expect(
          viewer.getByText("Scheduling on", { exact: true }),
        ).toBeVisible();
        await expect(viewer.getByText(/Connect a writable GitHub/)).toHaveCount(
          0,
        );
        await expect(button(viewer, "Pause")).toHaveCount(0);
        await expect(button(viewer, "Set priority")).toHaveCount(0);
        await button(queue(viewer), first.title).click();
        await expect(viewer.getByRole("dialog")).toBeVisible();
        await expect(
          viewer.getByRole("heading", { name: "Existing coverage" }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("link", { name: /Find backlinks/ }),
        ).toHaveCount(0);
        await expect(button(viewer, "Park topic")).toHaveCount(0);
        await expect(button(viewer, "Suggest topic")).toHaveCount(0);
      });
    } finally {
      await viewer.close();
    }
  });
});

test("31 · A scheduled topic uses one calendar slot and returns to the paused queue only after confirmation", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, api, settings } = project(user.id);
    const [first, second] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "scheduled",
    );
    const path = api + "/content";
    await page.goto(settings.replace("&view=google", "&view=content"));
    await expect(button(queue(page), first.title)).toHaveCount(0);
    await expect(button(page, first.title)).toBeVisible();
    const state = await (await page.request.get(path)).json();
    expect(state.nextId).toBe(first.id);
    expect(state.counts).toMatchObject({
      available: 1,
      approved: 1,
      pending: 0,
      total: 1,
      measured: 1,
      monthlySearches: 280,
    });
    await expect(
      page.getByText(/280 monthly searches across 1 measured topic/),
    ).toHaveCount(0);
    await filter(page, "Scheduled");
    await expect(
      page.getByText(/280 monthly searches across 1 measured topic/),
    ).toBeVisible();
    await filter(page, "Queue");
    expect(state.schedule.usedThisWeek).toBe(1);
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Overview", exact: true })
      .click();
    const upcoming = page
      .getByRole("region", { name: "Content overview" })
      .getByRole("complementary");
    await expect(upcoming.getByText(second.title)).toBeVisible();
    await expect(upcoming.getByText(first.title)).toHaveCount(0);
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    const cell = page
      .getByRole("list", { name: /in UTC$/ })
      .getByRole("button", { name: new RegExp(first.title) });
    await expect(cell).toHaveCount(1);
    await cell.click();
    const details = page.getByRole("dialog", { name: first.title });
    await button(details, "Return to queue").click();
    const confirm = page.getByRole("dialog", { name: "Return to queue" });
    await button(confirm, "Cancel").click();
    await expect(details).toBeVisible();
    await button(details, "Return to queue").click();
    await button(confirm, "Return to queue").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const resume = button(
      page.getByRole("region", { name: "Schedule" }),
      "Resume",
    );
    await expect(resume).toBeVisible();
    await resume.click();
    const restart = page.getByRole("dialog", { name: "Resume scheduling" });
    await button(restart, "Cancel").click();
    await expect(restart).toHaveCount(0);
    await expect(resume).toBeVisible();
    await page
      .getByRole("navigation", { name: "Queue views" })
      .getByRole("link", { name: "Upcoming", exact: true })
      .click();
    await expect(button(queue(page), first.title)).toBeVisible();
    expect(await (await page.request.get(path)).json()).toMatchObject({
      counts: { available: 2, approved: 2, pending: 0, total: 2 },
      schedule: { paused: true, usedThisWeek: 0 },
    });
  });
});

test("31 · A duplicate suggestion keeps the drawer editable and the existing queue intact", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await stop();
  try {
    stop = await startApi("e2e-content-duplicate", undefined, "jobs");
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId, api, settings } = project(user.id);
      const [first, second] = fixture("content-data", workspaceId, projectId);
      await expect
        .poll(
          async () =>
            (await (await page.request.get(api + "/workflows")).json()).service,
          { timeout: 20_000 },
        )
        .toBe("ready");
      const path = api + "/content";
      const initial = await (await page.request.get(path)).json();
      await page.goto(settings.replace("&view=google", "&view=content"));
      await button(page, "Suggest topic").click();
      const drawer = page.getByRole("dialog");
      const topic = drawer.getByRole("textbox", { name: "Topic" });
      const submit = button(drawer, "Check topic");
      for (const row of [first, second]) {
        const keyword = initial.items.find(
          (i: { id: string }) => i.id === row.id,
        ).keyword;
        await topic.fill(keyword);
        const response = page.waitForResponse(
          (r) => r.url().endsWith(path) && r.request().method() === "POST",
        );
        await submit.click();
        const result = await response;
        expect(result.status()).toBe(409);
        expect(await result.json()).toMatchObject({ code: "TOPIC_DUPLICATE" });
        await expect(drawer.getByRole("alert")).toContainText("similar topic");
        await expect(topic).toBeEditable();
        await expect(submit).toBeEnabled();
      }
      await button(drawer, "Close").click();
      await expect(drawer).toHaveCount(0);
      await expect(button(queue(page), first.title)).toBeVisible();
      const owner = initial.items.find(
        (i: { id: string }) => i.id === second.id,
      );
      const replay = await page.request.post(path, {
        headers,
        data: { action: "suggest", id: owner.id, keyword: owner.keyword },
      });
      await expect(replay).toBeOK();
      expect((await replay.json()).items).toEqual(initial.items);
      const order = (ids: string[]) =>
        page.request.post(path, { headers, data: { action: "order", ids } });
      const partial = await order([second.id]);
      await expect(partial).toBeOK();
      const sorted = await partial.json();
      expect(sorted.nextId).toBe(second.id);
      expect(sorted.items.slice(0, 2)).toMatchObject([
        { id: second.id, position: 1 },
        { id: first.id, position: 2 },
      ]);
      expect((await order([first.id, first.id])).status()).toBe(400);
      const parked = initial.items.find(
        (i: { status: string }) => i.status === "parked",
      );
      expect((await order([parked.id])).status()).toBe(409);
      expect((await (await page.request.get(path)).json()).items).toEqual(
        sorted.items,
      );
    });
  } finally {
    await stop();
    stop = await startApi("e2e-content");
  }
});

test("32–33 · Writing settings apply to future work, survive a reload and leave automatic scheduling off", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    fixture("content-data", workspaceId, projectId, "empty");
    await page.goto(settings.replace("&view=google", "&view=content"));
    const articles = page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Articles", exact: true });
    await articles.click();
    const drawer = page.getByRole("dialog");
    await button(page, "Writing settings").click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    const mode = drawer.getByRole("combobox", { name: "Generation mode" });
    await mode.click();
    await page.getByRole("option", { name: "CLI or MCP" }).click();
    await drawer.getByRole("checkbox", { name: /illustrator/i }).click();
    await page.mouse.click(12, 96);
    await expect(drawer).toBeVisible();
    await button(drawer, "Save writing settings").click();
    await expect(drawer).toBeHidden();
    const response = await page.request.get(api + "/content/articles");
    expect(await response.json()).toMatchObject({
      settings: {
        mode: "agent",
        delegate: ["writer", "illustrator"],
        requireSources: true,
      },
      articles: [],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Articles", exact: true }),
    ).toBeVisible();
    await button(page, "Writing settings").click();
    await expect(mode).toContainText("CLI or MCP");
    await fitsPhone(page);
    await expect(
      drawer.getByRole("checkbox", { name: /illustrator/i }),
    ).toBeChecked();
    await button(drawer, "Close").click();
    await expect(
      page.getByText("Scheduling off", { exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
  });
});

test("45D · Interrupted verification rechecks saved results and preserves the draft when the worker is unavailable", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, api, workspaceId, projectId } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "interrupted",
      user.id,
    );
    const path = api + "/content/articles";
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    await page.goto(list);
    const row = page.getByRole("link").filter({ hasText: article.title });
    await expect(row).toContainText("Verification interrupted");
    await row.click();
    await page.getByRole("tab", { name: "Review" }).click();
    await expect(
      page.getByRole("heading", { name: "Verification incomplete" }),
    ).toBeVisible();
    await expect(page.getByText("Verification in progress")).toHaveCount(0);
    await expect(page.getByText(/Next retry/)).toHaveCount(0);
    await page.getByRole("tab", { name: "Activity" }).click();
    const timeline = page.getByRole("list", { name: "Article activity" });
    await expect(timeline).toContainText("Verification interrupted");
    await expect(timeline).not.toContainText("Automatic retry scheduled");
    await expect(timeline).not.toContainText("Draft approved");
    const activitySearch = page.getByRole("searchbox", {
      name: "Search article activity",
    });
    await activitySearch.fill("no matching revision");
    await expect(timeline.getByRole("listitem")).toHaveCount(0);
    await activitySearch.fill("verification interrupted");
    await expect(timeline.getByRole("listitem")).toHaveCount(1);
    await activitySearch.fill("AI provider");
    const receipts = page.getByRole("link", { name: /View provider activity/ });
    const providers = page.getByRole("button", { name: /Provider activity/ });
    await expect(page.getByText("Article run · " + article.id)).toHaveCount(0);
    await receipts.click();
    await expect(providers).toHaveAttribute("aria-expanded", "true");
    await providers.click();
    await expect(providers).toHaveAttribute("aria-expanded", "false");
    await receipts.click();
    await expect(page.getByText("Article run · " + article.id)).toBeVisible();
    const run = await page.request.get(path + "/" + article.id);
    await expect(run).toBeOK();
    const [receipt] = (await run.json()).receipts;
    const trace = page.getByRole("button", { name: /View trace/ });
    await trace.click();
    const details = page.getByRole("dialog");
    await expect(details).toHaveAttribute("data-side", "right");
    await expect(
      details.getByText("Request ID", { exact: true }),
    ).toBeVisible();
    await expect(details.locator("code")).toContainText(receipt.id);
    await expect(details).toContainText("AI provider");
    await expect(details).toContainText("Unknown cost");
    await button(details, "Close").click();
    await expect(details).toBeHidden();
    await expect(activitySearch).toHaveValue("AI provider");
    await activitySearch.clear();
    await button(timeline, "View checks").click();
    const recheck = button(page, "Recheck saved results");
    await recheck.click();
    const dialog = page.getByRole("dialog", { name: "Resume verification" });
    await expect(dialog).toContainText("Reuse saved results");
    const resume = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === path,
    );
    await button(dialog, "Resume verification").click();
    const response = await resume;
    expect(response.request().postDataJSON()).toEqual({
      action: "resume",
      id: article.id,
    });
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "WORKFLOW_UNAVAILABLE",
    });
    await expect(dialog.getByRole("alert")).toContainText(
      "The automation worker is unavailable",
    );
    await button(dialog, "Cancel").click();
    await page.reload();
    await expect(recheck).toBeVisible();
    expect(
      await (await page.request.get(path + "/" + article.id)).json(),
    ).toMatchObject({
      status: "uncertain",
      review: "checking",
      revision: 1,
      receipts: [{ status: "uncertain" }],
    });
  });
});

test("45D · Scheduled verification shows the next retry without offering a manual resume", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "retry",
      user.id,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      settings.replace("&view=google", "&view=content&section=articles"),
    );
    const row = page.getByRole("link").filter({ hasText: article.title });
    await expect(row).toContainText("Retry scheduled");
    const time = 'time[datetime="' + article.nextAt + '"]';
    await expect(row.locator(time)).toContainText("Next retry");
    await row.click();
    const steps = page.getByRole("list", { name: "Writing progress" });
    await expect(steps.getByRole("listitem")).toHaveCount(4);
    await expect(steps.getByRole("listitem").last()).toContainText("Queued");
    await page.getByRole("tab", { name: "Review" }).click();
    await expect(
      page.getByRole("heading", { name: "Waiting for verification" }),
    ).toBeVisible();
    await expect(page.getByText("Verification in progress")).toHaveCount(0);
    await expect(page.getByText(/Next retry/).locator(time)).toBeVisible();
    await page.getByRole("tab", { name: "Activity" }).click();
    const timeline = page.getByRole("list", { name: "Article activity" });
    await expect(timeline).toContainText("Automatic retry scheduled");
    await expect(timeline).not.toContainText("Draft approved");
    await expect(
      page.getByRole("button", {
        name: /Resume verification|Recheck saved results|Resume article/,
      }),
    ).toHaveCount(0);
    await fitsPhone(page);
  });
});

test("article review recovers after an API restart without a reload", async ({
  context,
  page,
}) => {
  test.setTimeout(65000);
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "deploying",
      user.id,
    );
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    await page.goto(list + "&article=" + article.id);
    const heading = page.getByRole("heading", {
      level: 1,
      name: article.title,
    });
    const stale = page.getByText(
      /Refresh failed. Showing the last saved version/,
    );
    await expect(heading).toBeVisible();
    await stop();
    try {
      await expect(stale).toBeVisible({ timeout: 25000 });
      await expect(heading).toBeVisible();
    } finally {
      stop = await startApi("e2e-content");
    }
    await expect(stale).toHaveCount(0, { timeout: 25000 });
    await expect(heading).toBeVisible();
  });
});

test("32–33 · Article review supports deep links, history and incomplete runs on desktop and mobile", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [ready, parked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "articles",
      user.id,
    );
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    await page.goto(list);
    const article = page.getByRole("link", {
      name: new RegExp(ready.title, "i"),
    });
    const overview = page.getByRole("region", { name: "Content overview" });
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Overview", exact: true })
      .click();
    await expect(
      overview.getByText(ready.title, { exact: true }),
    ).toBeVisible();
    await expect(overview.getByText("Recent articles")).toBeVisible();
    await overview.getByRole("link", { name: "All articles" }).click();
    await expect(
      page
        .getByRole("navigation", { name: "Primary" })
        .getByRole("link", { name: "Articles", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(overview).toHaveCount(0);
    const review = page.getByRole("tablist", { name: "Article details" });
    const tab = (name: string) => review.getByRole("tab", { name });
    await article.click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/articles/" + ready.id,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: ready.title }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(tab("Draft")).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("link", { name: /payment reference/i }),
    ).toHaveAttribute("href", "https://accounts.example.org/guide");
    const outline = page.getByRole("navigation", { name: "On this page" });
    await expect(outline.getByText("Links and citations")).toBeVisible();
    await page.goBack();
    await expect(article).toBeVisible();
    await page.goForward();
    await tab("Plan").click();
    await expect(outline.getByText("Page details")).toBeVisible();
    await expect(outline.getByText("Links and citations")).toHaveCount(0);
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("tab") === "plan",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(tab("Plan")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Accounts payable teams")).toBeVisible();
    await fitsPhone(page);
    const quote = "Use the payment reference to find the invoice.";
    await button(
      page,
      "Supporting facts for Match payments to the ledger",
    ).click();
    const references = page.getByRole("dialog");
    await expect(references.getByText(quote)).toBeVisible();
    await fitsPhone(page);
    await button(references, "Close").click();
    await tab("Evidence").click();
    const evidence = page.getByRole("tabpanel", { name: "Evidence" });
    await expect(evidence.getByText(quote)).toBeVisible();
    const search = evidence.getByRole("searchbox", { name: "Search evidence" });
    await search.fill("unrelated phrase");
    await expect(
      evidence.getByText("No passages match this search."),
    ).toBeVisible();
    await search.fill("payment reference");
    await expect(evidence.getByText(quote)).toBeVisible();
    await evidence.getByRole("tab", { name: "Sources" }).click();
    await expect(
      evidence.getByRole("link", { name: "Payment matching" }),
    ).toHaveAttribute("href", "https://accounts.example.org/guide");
    await fitsPhone(page);
    await tab("Activity").click();
    await expect(tab("Activity")).toHaveAttribute("aria-selected", "true");
    await fitsPhone(page);
    await page.getByRole("link", { name: "Back to articles" }).click();
    await expect(article).toBeVisible();
    await page
      .getByRole("link", { name: new RegExp(parked.title, "i") })
      .click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/articles/" + parked.id,
    );
    await expect(tab("Activity")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Draft")).toBeDisabled();
    await expect(page.getByText(parked.reason)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "View queue" }),
    ).toHaveAttribute("href", /\/queue\?/);
    const timeline = page.getByRole("list", { name: "Article activity" });
    await expect(timeline).toContainText("Topic selected");
    await expect(timeline).not.toContainText("Research completed");
    await expect(timeline).not.toContainText("Article written");
    await fitsPhone(page);
  });
});

test("34 · Approvals are revision-specific, stale edits are refused and restoring a previous draft requires verification", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [ready] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    const path = api + "/content/articles/" + ready.id;
    const detail = async () => (await page.request.get(path)).json();
    await page.goto(list);
    await page
      .getByRole("region", { name: "Awaiting approval" })
      .getByRole("link", { name: /Review draft/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Editorial score" }),
    ).toBeVisible();
    await expect(button(page, "Score 100/100")).toBeVisible();
    const summary = await detail();
    expect(summary.reviewWeights).toMatchObject({
      score: 100,
      lost: 0,
      checks: 0,
    });
    await button(page, "How is the score calculated?").click();
    await expect(
      page.getByText(
        "100 × (1 − 0 / " + summary.reviewWeights.total + ") ≈ 100",
      ),
    ).toBeVisible();
    await button(page, "Difficulty and rank explained").click();
    await expect(page.getByText(/Page rank tracking starts/)).toBeVisible();
    await button(page, "Read draft").click();
    await expect(
      page.getByRole("tab", { name: "Draft", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await button(page, "View checks").click();
    await expect(
      page.getByRole("tab", { name: "Review", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    const preview = page.getByRole("region", { name: "Search preview" });
    await preview.getByText("Structured data", { exact: true }).click();
    const schema = JSON.parse(await preview.locator("pre").innerText());
    const article = schema["@graph"]?.[0] ?? schema;
    expect(article.author["@type"]).toBe("Organization");
    expect(article.headline).toBe(ready.title);
    expect(article.description.length).toBeLessThanOrEqual(155);
    expect(article.dateModified).toBe(article.datePublished);
    await preview.getByText("Structured data", { exact: true }).click();
    await expect(page.getByRole("list", { name: "Claims" })).toContainText(
      "Supported",
    );
    await button(page, "Revise with AI").click();
    const feedback = page.getByLabel("What should change?");
    const note = "Clarify the payment table.";
    await feedback.fill(note);
    const older = await context.newPage();
    try {
      await older.goto(page.url());
      await button(older, "Edit draft").click();
      await older.getByLabel("Article title").fill("Earlier title");
      await button(page, "Approve draft").click();
      await button(page.getByRole("dialog"), "Approve draft").click();
      await expect(page.getByText("Approved", { exact: true })).toBeVisible();
      await button(older, "Save revision").click();
      await expect(
        older.getByRole("alert").filter({ hasText: "This draft changed" }),
      ).toContainText("This draft changed");
      await expect(older.getByLabel("Article title")).toHaveValue(
        "Earlier title",
      );
      expect((await detail()).review).toBe("approved");
      await button(older, "Cancel").click();
      await button(older, "Discard changes").click();
    } finally {
      await older.close();
    }
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(feedback).toHaveValue(note);
    await button(page, "Edit draft").click();
    await page
      .getByLabel("Article title")
      .fill("Invoice reconciliation for suppliers");
    await page
      .getByLabel("Search description")
      .fill("Find the matching payment before you approve an invoice.");
    await page.getByRole("tab", { name: "Blocks" }).click();
    await page.getByLabel("Table row 2, column 2").fill("Confirmed");
    await page
      .getByLabel("Article block 2")
      .fill(
        "Review the [payment reference](https://accounts.example.org/guide) before recording each invoice.",
      );
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Preview" })
        .getByRole("cell", { name: "Confirmed" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /payment reference/i }),
    ).toHaveAttribute("href", "https://accounts.example.org/guide");
    await button(page, "Save revision").click();
    await expect(
      page.getByRole("heading", {
        name: "Invoice reconciliation for suppliers",
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Needs verification", { exact: true }),
    ).toBeVisible();
    await expect(button(page, "Approve draft")).toHaveCount(0);
    const changed = await detail();
    expect(changed.revision).toBe(3);
    expect(changed.draft.markdown).toContain("Confirmed");
    expect(changed.draft.citations[0].factIds).toEqual(["f1"]);
    expect(changed.editorial.decisions).toMatchObject([
      { revision: 2, action: "approve" },
    ]);
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(
      page.getByText("Unsent feedback from an earlier revision"),
    ).toBeVisible();
    await expect(page.getByText(note, { exact: true })).toBeVisible();
    await expect(feedback).toHaveCount(0);
    await button(page, "Use on this revision").click();
    await expect(feedback).toHaveValue(note);
    await page.getByRole("tab", { name: "Activity" }).click();
    await page
      .getByRole("link", { name: "Revision 2 · Draft edited", exact: true })
      .click();
    await expect(page).toHaveURL(/#article-revision-2$/);
    await expect(page.getByText("Changes from revision 2 to 3")).toBeVisible();
    const comparison = page.getByRole("combobox", {
      name: "Compare with revision",
    });
    await comparison.click();
    await page.getByRole("option", { name: "Revision 1" }).click();
    await expect(page.getByText("Changes from revision 1 to 2")).toBeVisible();
    await comparison.click();
    await page.getByRole("option", { name: "Revision 3" }).click();
    await expect(
      page.locator("ins mark").filter({ hasText: "Confirmed" }),
    ).toBeVisible();
    await expect(
      page.getByText("Meta description", { exact: true }),
    ).toBeVisible();
    await button(page, "Restore revision 2").click();
    await button(page.getByRole("dialog"), "Restore revision").click();
    await expect(
      page.getByRole("heading", { level: 1, name: ready.title }),
    ).toBeVisible();
    await expect(button(page, "Verify draft")).toBeVisible();
    const restored = await detail();
    expect(restored.revision).toBe(4);
    expect(restored.draft.markdown).toBe(
      changed.editorial.revisions[1].markdown,
    );
    expect(restored.review).toBe("blocked");
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(page.getByText(note, { exact: true })).toBeVisible();
    await button(page, "Discard feedback").click();
    await expect(feedback).toHaveValue("");
    await page.getByRole("tab", { name: "Activity", exact: true }).click();
    await page.reload();
    await expect(page.getByText("Revision 4 · Restored")).toBeVisible();
    const activity = page.getByRole("button", { name: /Provider activity/ });
    await expect(activity).toHaveAttribute("aria-expanded", "false");
    await activity.click();
    await expect(activity).toHaveAttribute("aria-expanded", "true");
  });
});

test("34 · Phone review shows the blocking passage, matching evidence, filtered claims and discard confirmation", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [, blocked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      settings.replace(
        "&view=google",
        "&view=content&section=articles&article=" + blocked.id + "&tab=review",
      ),
    );
    const findings = page.getByRole("list", { name: "Editorial findings" });
    await expect(findings).toContainText("Blocking");
    await expect(findings).toContainText(
      "The source does not support this claim.",
    );
    await expect(button(page, "Approve draft")).toHaveCount(0);
    await findings.getByText(/Supporting facts/).click();
    await expect(findings).toContainText(
      "Use the payment reference to find the invoice.",
    );
    await expect(findings.getByRole("link")).toHaveAttribute(
      "href",
      "https://accounts.example.org/guide",
    );
    await page
      .getByRole("searchbox", { name: "Search claims" })
      .fill("not in this draft");
    await expect(page.getByText("No matching claims.")).toBeVisible();
    await button(page, "1 of 2 claims unchecked · Approval blocked").click();
    const claims = page.getByRole("list", { name: "Claims" });
    await expect(claims.getByRole("listitem")).toHaveCount(1);
    await expect(claims).toContainText("The reviewer did not save a result");
    await button(page, "Revise with AI").click();
    const feedback = page.getByLabel("What should change?");
    const note =
      "Remove the unsupported description and preserve the verified payment steps.";
    await feedback.fill(note);
    await page.getByRole("link", { name: "Back to articles" }).click();
    await button(page.getByRole("dialog"), "Keep editing").click();
    await expect(feedback).toHaveValue(note);
    await page.getByRole("tab", { name: "Draft", exact: true }).click();
    await page.getByRole("tab", { name: "Activity", exact: true }).click();
    await page
      .getByRole("link", { name: "Revision 2 · Draft edited", exact: true })
      .click();
    await expect(page).toHaveURL(/#article-revision-2$/);
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(feedback).toHaveValue(note);
    await page
      .getByRole("button", { name: "Revise with AI", exact: true })
      .last()
      .click();
    const rewrite = page.getByRole("dialog");
    await expect(rewrite).toContainText("clears any previous approval");
    await button(rewrite, "Cancel").click();
    await expect(feedback).toHaveValue(note);
    await button(page, "Verify draft").click();
    await button(page.getByRole("dialog"), "Verify draft").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "worker is unavailable",
    );
    await button(page.getByRole("dialog"), "Cancel").click();
    await expect(feedback).toHaveValue(note);
    await expect(
      page.getByRole("searchbox", { name: "Search claims" }),
    ).toHaveValue("");
    await page.getByRole("combobox", { name: "Filter verdicts" }).click();
    await page.getByRole("option", { name: /Contradicted/ }).click();
    await expect(page.getByRole("list", { name: "Claims" })).toContainText(
      "The reference is unrelated.",
    );
    await fitsPhone(page);
    await button(page, "Edit draft").click();
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Markdown" }).click();
    await fitsPhone(page);
    await button(page, "Cancel").click();
    await expect(feedback).toHaveValue(note);
    await button(page, "Discard draft").click();
    await expect(page.getByRole("dialog")).toContainText("unsent feedback");
    await button(page.getByRole("dialog"), "Cancel").click();
    await expect(feedback).toHaveValue(note);
    await button(page, "Discard draft").click();
    await button(page.getByRole("dialog"), "Discard draft").click();
    await expect(page.getByText("Discarded", { exact: true })).toBeVisible();
    await expect(button(page, "Edit draft")).toHaveCount(0);
    await fitsPhone(page);
  });
});

test("34 · Review preferences preserve waiting articles and require two enabled formats", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    fixture("content-data", workspaceId, projectId, "editorial", user.id);
    await page.goto(
      settings.replace("&view=google", "&view=content&section=articles"),
    );
    await button(page, "Editorial preferences").click();
    const drawer = page.getByRole("dialog");
    const types = drawer
      .getByRole("group", { name: /Article types/i })
      .getByRole("checkbox");
    await expect(types).toHaveCount(6);
    await expect(
      drawer.getByRole("checkbox", { name: "Audience page" }),
    ).toBeChecked();
    for (const item of (await types.all()).slice(1)) await item.uncheck();
    const save = button(drawer, "Save editorial preferences");
    await save.click();
    await expect(drawer.getByRole("alert")).toContainText("at least two");
    await types.nth(1).check();
    await drawer.getByRole("checkbox", { name: "Comparison table" }).uncheck();
    await drawer
      .getByRole("checkbox", { name: "Review articles before publication" })
      .uncheck();
    await drawer
      .getByLabel("Editorial guidelines")
      .fill("Write in short paragraphs.");
    const name = drawer.getByLabel("Author name");
    const url = drawer.getByLabel("Author page (optional)");
    await url.fill("https://example.org/about");
    await save.click();
    await expect(drawer.getByRole("alert")).toContainText("author name");
    await name.fill("  Jordan Lee  ");
    await save.click();
    await expect(drawer).toHaveCount(0);
    await page.reload();
    await expect(
      page
        .getByRole("region", { name: "Awaiting approval" })
        .getByRole("link", { name: /Review draft/ }),
    ).toBeVisible();
    const snapshot = await (await page.request.get(api + "/setup")).json();
    expect(snapshot.preferences).toMatchObject({
      review: false,
      author: { name: "Jordan Lee", url: "https://example.org/about" },
      houseRules: "Write in short paragraphs.",
    });
    expect(snapshot.preferences.disabledBlocks).toContain("comparison_table");
    expect(snapshot.preferences.disabledTypes).toHaveLength(4);
    expect(snapshot.preferences.disabledTypes).toContain("audience");
    await button(page, "Editorial preferences").click();
    await expect(name).toHaveValue("Jordan Lee");
    await name.clear();
    await url.clear();
    await save.click();
    await expect(drawer).toHaveCount(0);
    const updated = await (await page.request.get(api + "/setup")).json();
    expect(updated.preferences.author ?? null).toBeNull();
    expect(updated.preferences.houseRules).toBe("Write in short paragraphs.");
  });
});

test("35 · Only an approved article can request a website preview and a missing connection preserves the approval", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    const path = settings.replace(
      "&view=google",
      "&view=content&section=articles&article=" + draft.id + "&tab=preview",
    );
    await page.goto(path);
    const preview = page.getByRole("tab", { name: "Preview", exact: true });
    await expect(
      page.getByRole("heading", { name: draft.title, level: 1 }),
    ).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expect(button(page, "Build preview")).toHaveCount(0);
    const dialog = page.getByRole("dialog");
    await button(page, "Approve draft").click();
    await button(dialog, "Approve draft").click();
    await expect(preview).toHaveAttribute("aria-selected", "true");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(preview).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("heading", {
        name: "Preview this article on your website",
      }),
    ).toBeVisible();
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await button(page, "Revise with AI").click();
    const feedback = page.getByLabel("What should change?");
    const note = "Move the reference table closer to the introduction.";
    await feedback.fill(note);
    await preview.click();
    await button(page, "Build preview").click();
    await expect(dialog).toContainText("provider credits");
    await button(dialog, "Build preview").click();
    await expect(dialog.getByRole("alert")).toContainText(/repository|worker/i);
    await button(dialog, "Cancel").click();
    const after = await (
      await page.request.get(api + "/content/articles/" + draft.id)
    ).json();
    expect(after.review).toBe("approved");
    expect(after.implementation ?? null).toBeNull();
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(feedback).toHaveValue(note);
    await expect(
      page.getByRole("heading", { name: "Editorial score" }),
    ).toBeVisible();
    await fitsPhone(page);
  });
});

test("36 · A verified article requires explicit GitHub consent and manual merge is the default", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "publication",
      user.id,
    );
    const path = settings.replace(
      "&view=google",
      "&view=content&section=articles&article=" + draft.id,
    );
    const articles = api + "/content/articles";
    const detail = articles + "/" + draft.id;
    expect((await request.get(detail)).status()).toBe(401);
    const before = await (await page.request.get(detail)).json();
    expect(before).toMatchObject({
      review: "approved",
      publication: null,
      publicationActions: ["publish"],
    });
    const version = {
      id: draft.id,
      updatedAt: before.updatedAt,
      build: before.implementation.id,
    };
    for (const data of [
      { ...version, action: "publish" },
      { ...version, action: "publish", autoMerge: "false" },
      { ...version, action: "merge-pr", publication: draft.id },
    ])
      expect(
        (await page.request.post(articles, { data, headers })).status(),
      ).toBe(400);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const panel = page.getByRole("region", { name: "GitHub publication" });
    await expect(panel).toContainText(before.implementation.repository);
    await expect(page.getByText("Screenshots expired")).toBeVisible();
    await fitsPhone(page);
    const open = "Create pull request";
    const dialog = page.getByRole("dialog", { name: open });
    await button(panel, open).click();
    const merge = dialog.getByRole("checkbox", { name: /Merge automatically/ });
    await expect(merge).not.toBeChecked();
    await merge.check();
    await expect(dialog).toContainText("deploy the article");
    await button(dialog, "Cancel").click();
    await button(panel, open).click();
    await expect(merge).not.toBeChecked();
    await fitsPhone(page);
    const outgoing = page.waitForRequest(
      (r) => r.url().endsWith(articles) && r.method() === "POST",
    );
    await button(dialog, open).click();
    expect((await outgoing).postDataJSON()).toEqual({
      ...version,
      action: "publish",
      autoMerge: false,
    });
    await expect(dialog.getByRole("alert")).toContainText("worker");
    await button(dialog, "Cancel").click();
    expect(await (await page.request.get(detail)).json()).toMatchObject({
      updatedAt: before.updatedAt,
      publication: null,
      publicationActions: ["publish"],
    });
  });
});

test("36 · An owner opts into repository publishing and restores manual review without publishing an existing build", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, api, workspaceId, projectId } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "publication",
      user.id,
    );
    const path = api + "/content/articles";
    const read = async () =>
      (await (await page.request.get(path)).json()).publishing;
    const original = await read();
    expect(original.mode).toBe("manual");
    const drawer = page.getByRole("dialog", { name: "Content automation" });
    const choice = drawer.getByRole("combobox", { name: "GitHub publishing" });
    const save = button(drawer, "Save publishing settings");
    async function open(label: string) {
      await button(page, "Automation").click();
      await drawer.getByRole("tab", { name: "Publishing" }).click();
      await expect(choice).toContainText(label);
      await expect(save).toBeDisabled();
      await expect(drawer).toContainText(original.fullName);
    }
    async function select(label: string) {
      await choice.click();
      await page.getByRole("option", { name: label, exact: true }).click();
      await save.click();
    }
    async function saved(mode: string) {
      await expect(drawer).toHaveCount(0);
      await expect(page.getByText("Publishing settings saved.")).toBeVisible();
      expect(await read()).toEqual({ ...original, mode });
      const article = await (
        await page.request.get(path + "/" + draft.id)
      ).json();
      expect(article).toMatchObject({
        publication: null,
        publicationActions: ["publish"],
      });
      await page.reload();
    }
    const manual = "Publish manually";
    const request = "Open a pull request";
    const merge = "Open and merge automatically";
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(settings.replace("&view=google", "&view=content"));
    await open(manual);
    await select(request);
    const initial = page.getByRole("dialog", { name: "Enable pull requests" });
    await expect(initial).toContainText(original.fullName);
    await expect(initial).toContainText(original.branch);
    await expect(initial).toContainText("provider credits");
    await button(initial, "Cancel").click();
    expect(await read()).toEqual(original);
    await save.click();
    await button(initial, "Enable pull requests").click();
    await saved("request");
    await open(request);
    await select(merge);
    const consent = page.getByRole("dialog", { name: "Enable auto-merge" });
    await expect(consent).toContainText("deploy your website");
    await fitsPhone(page);
    await button(consent, "Enable auto-merge").click();
    await saved("merge");
    await open(merge);
    await select(manual);
    await saved("manual");
    await open(manual);
    await fitsPhone(page);
  });
});

test("37 · Merged articles wait for live verification before displaying outcomes", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "deploying",
      user.id,
    );
    const detail = api + "/content/articles/" + article.id;
    const saved = await (await page.request.get(detail)).json();
    expect(saved).toMatchObject({
      publication: { status: "merged" },
      live: {
        status: "pending",
        verifiedAt: null,
        nextCheck: expect.any(String),
      },
    });
    expect((await page.request.get(detail + "/performance")).status()).toBe(
      404,
    );
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(list);
    const entry = page
      .getByRole("table", { name: "Articles" })
      .getByRole("link", { name: /Awaiting deployment/ });
    await expect(page.getByText(article.title, { exact: true })).toHaveCount(1);
    await expect(entry).toContainText(article.title);
    await entry.click();
    const panel = page.getByRole("region", { name: "Live verification" });
    const stages = page.getByRole("list", { name: "Publication steps" });
    await expect(stages.getByRole("listitem")).toHaveCount(9);
    await expect(stages).toContainText("Desktop and mobile previews");
    await expect(stages.getByRole("listitem").nth(6)).toContainText("Merged");
    await expect(stages.getByRole("listitem").last()).toContainText(
      "Awaiting verification",
    );
    await expect(panel).toContainText("Awaiting deployment");
    await expect(panel).toContainText("Next check");
    await expect(
      page.getByRole("region", { name: "GitHub publication" }),
    ).toContainText("Merged");
    await expect(
      page.getByRole("link", { name: "View live page" }),
    ).toHaveCount(0);
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Performance" }).click();
    await expect(
      page.getByRole("heading", { name: "Awaiting live verification" }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Publication outcomes" }),
    ).toHaveCount(0);
    await button(page, "View deployment").click();
    await expect(panel).toBeVisible();
    await fitsPhone(page);
  });
});

test("51D · A failed deployment retains the merge and never shows a public screenshot or outcomes", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "deployment-failed",
      user.id,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      "/articles/" +
        article.id +
        "?" +
        new URLSearchParams({ workspace: workspaceId, project: projectId }),
    );
    const stages = page.getByRole("list", { name: "Publication steps" });
    await expect(stages.getByRole("listitem").nth(6)).toContainText("Merged");
    await expect(stages.getByRole("listitem").nth(7)).toContainText("Failed");
    await expect(stages.getByRole("listitem").last()).toContainText("Failed");
    await expect(
      page.getByRole("region", { name: "Live verification" }),
    ).toContainText("The deployment failed after merge.");
    await expect(
      page.getByRole("figure", { name: "Live website screenshot" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Publication outcomes" }),
    ).toHaveCount(0);
    await page.getByRole("tab", { name: "Activity" }).click();
    const timeline = page.getByRole("list", { name: "Article activity" });
    await expect(timeline).toContainText("Pull request opened");
    await expect(timeline).toContainText("Pull request merged");
    await expect(timeline).toContainText("Deployment failed");
    await expect(timeline).not.toContainText("Deployment verified");
    await expect(timeline).not.toContainText("Google indexed");
    await fitsPhone(page);
    await button(timeline, "View deployment").click();
    await expect(stages).toBeVisible();
  });
});

test("38 · Verified articles show publication history, comparable data and a link to the original topic", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, otherId, api } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "live",
      user.id,
    );
    const detail = api + "/content/articles/" + article.id;
    const endpoint = detail + "/performance";
    expect((await request.get(endpoint)).status()).toBe(401);
    expect(
      (await page.request.get(endpoint.replace(projectId, otherId))).status(),
    ).toBe(404);
    const saved = await (await page.request.get(detail)).json();
    expect(saved).toMatchObject({
      publication: { status: "merged" },
      live: {
        status: "live",
        verifiedAt: expect.any(String),
        first: true,
        tracking: "paused",
      },
    });
    const response = await page.request.get(endpoint);
    await expect(response).toBeOK();
    const report = await response.json();
    expect(report).toMatchObject({
      url: saved.live.url,
      idea: { id: saved.ideaId },
      keyword: saved.keyword,
      before: {
        search: { clicks: null, impressions: null },
        analytics: { organicSessions: null },
      },
      after: {
        search: { clicks: null, impressions: null },
        analytics: { organicSessions: null },
      },
      comparable: {
        search: false,
        analytics: false,
        ranking: false,
      },
    });
    expect(report.comparable).not.toHaveProperty("ai");
    expect(report.idea).not.toHaveProperty("signals");
    expect(report.before).not.toHaveProperty("ai");
    expect(report.after).not.toHaveProperty("ai");
    const path = settings.replace(
      "&view=google",
      "&view=content&section=articles&article=" + article.id,
    );
    await page.goto(path);
    const panel = page.getByRole("region", { name: "Live verification" });
    await expect(panel).toContainText("Verified live");
    await expect(panel).toContainText("First publication");
    await page.getByRole("tab", { name: "Activity" }).click();
    const timeline = page.getByRole("list", { name: "Article activity" });
    await expect(timeline).toContainText("Article written");
    await expect(timeline).toContainText("Deployment verified");
    await expect(timeline).not.toContainText("Google indexed");
    await button(timeline, "View performance").click();
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Paused");
    await expect(
      page.getByRole("link", { name: "View live page" }),
    ).toHaveAttribute("href", report.url);
    await panel.getByText("Publication history", { exact: true }).click();
    await expect(
      panel.getByRole("list", { name: "Publication history" }),
    ).toContainText("Verified the public article and canonical URL.");
    await button(panel, "Check live page").click();
    const consent = page.getByRole("dialog", { name: "Check live page" });
    await expect(consent).toContainText("sitemap");
    await button(consent, "Cancel").click();
    await page.getByRole("tab", { name: "Performance" }).click();
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("tab") === "performance",
    );
    const outcomes = page.getByRole("region", { name: "Publication outcomes" });
    await expect(outcomes).toContainText(report.keyword);
    await expect(outcomes).toContainText(
      "Connect Search Console to see when this page first appears",
    );
    await expect(outcomes).toContainText("Before publication");
    await expect(outcomes).toContainText("GA4 key events unavailable");
    await expect(outcomes).toContainText("After publication");
    await expect(outcomes).toContainText("Original opportunity");
    await expect(
      outcomes.getByRole("region", { name: "Ranking history" }),
    ).toContainText("No keyword checks");
    await expect(outcomes).toContainText("Why this article was written");
    await expect(outcomes.getByRole("link", { name: "AI checks" })).toHaveCount(
      0,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(outcomes).toContainText(report.idea.title);
    await fitsPhone(page);
    await button(outcomes, "Search Console history").click();
    const history = page.getByRole("dialog", {
      name: "Search Console history",
    });
    await expect(history.getByRole("alert")).toContainText("unavailable");
    await button(history, "Close").click();
    await outcomes.getByRole("link", { name: "Open topic" }).click();
    const topic = page.getByRole("dialog", { name: report.idea.title });
    await expect(topic).toBeVisible();
    await expect(
      topic.getByRole("link", { name: "View live page" }),
    ).toHaveAttribute("href", report.url);
    await fitsPhone(page);
    await button(topic, "Open latest article").click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/articles/" + article.id,
    );
    await expect(panel).toBeVisible();
  });
});

test("38 · Measured page updates compare complete periods and exclude launch day and paid traffic", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [article] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "live",
      user.id,
    );
    fixture("article-performance-data", workspaceId, projectId, article.id);
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    await page.goto(list);
    await page.getByRole("link", { name: "Activity", exact: true }).click();
    const history = page.getByRole("region", { name: "Automation history" });
    await expect(history.getByRole("definition").first()).toHaveText("1");
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Articles", exact: true })
      .click();
    const entry = page.getByRole("link", { name: /Verified live/ });
    await expect(entry).toContainText("112 clicks");
    await expect(entry).toContainText("1,120 impressions");
    await entry.click();
    await page.getByRole("tab", { name: "Performance" }).click();
    const table = page.getByRole("table", { name: "Article performance" });
    for (const [label, value, delta] of [
      ["Clicks", "112", "0"],
      ["Impressions", "1,120", "0"],
      ["Average position", "7", "0"],
      ["Organic sessions", "56", "0"],
      ["Share of site clicks", "20%", "0 pp"],
      ["Click-through rate", "10%", "0 pp"],
      ["Target keyword rank", "—", "—"],
    ] as const) {
      const row = table
        .getByRole("row")
        .filter({ has: page.getByRole("cell", { name: label, exact: true }) });
      await expect(row.getByRole("cell")).toHaveText([
        label,
        value,
        value,
        delta,
      ]);
    }
    const report = page.getByRole("region", { name: "Publication outcomes" });
    await expect(report).not.toContainText("AI answers to linked questions");
    await expect(report).not.toContainText("AI citations and competitors");
    for (const label of [
      "First impression",
      "First click",
      "Best day by clicks",
    ]) {
      await expect(
        report.getByText(label, { exact: true }).locator(".."),
      ).toContainText("Jan 31, 2026");
    }
    await expect(
      report.getByText("Latest daily avg. position").locator(".."),
    ).toContainText("Feb 27, 2026");
    await expect(
      report.getByText("Best daily avg. position").locator(".."),
    ).toContainText("Jan 31, 2026");
    await expect(report).toContainText("Jan 2, 2026 – Jan 29, 2026");
    await expect(report).toContainText("Jan 31, 2026 – Feb 27, 2026");
    await report.getByRole("tab", { name: "Average position" }).click();
    await expect(
      report.getByRole("slider", { name: "Inspect search day" }),
    ).toHaveAttribute("aria-valuetext", /Average position 7/);
    await report.getByRole("tab", { name: "Clicks", exact: true }).click();
    await expect(report.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      /Clicks 4/,
    );
    await expect(report.getByText(/Last 7 days/)).toContainText("28 vs 28");
    await expect(
      report
        .getByRole("tabpanel", { name: "After", exact: true })
        .getByRole("cell", { name: "my query", exact: true }),
    ).toBeVisible();
    await expect(report.getByRole("cell", { name: "unrelated" })).toHaveCount(
      0,
    );
    await report.getByRole("tab", { name: "Before", exact: true }).click();
    await expect(
      report
        .getByRole("tabpanel", { name: "Before", exact: true })
        .getByRole("cell", { name: "my query", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
  });
});

test("39 · Review competing pages and queue a verified link plan for an orphan page once", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const { primary, secondary, orphan } = fixture(
      "improvement-data",
      workspaceId,
      projectId,
      user.id,
    );
    const path = api + "/content/improvements";
    expect((await request.get(path)).status()).toBe(401);
    const response = await page.request.get(path);
    await expect(response).toBeOK();
    const { items } = await response.json();
    const plan = items.find((item: { kind: string }) => item.kind === "orphan");
    expect(plan).toMatchObject({
      blocked: null,
      url: orphan,
      links: [{ from: secondary, to: orphan, anchor: "receipt matching" }],
    });
    const data = { id: plan.id, fingerprint: plan.fingerprint };
    const stale = await page.request.post(path, {
      headers,
      data: { ...data, fingerprint: "x".repeat(data.fingerprint.length) },
    });
    expect(stale.status()).toBe(409);
    await page.goto(settings.replace("&view=google", "&view=content"));
    await page
      .getByRole("navigation", { name: "Queue views" })
      .getByRole("link", { name: "Improvements", exact: true })
      .click();
    await expect(page).toHaveURL(/section=improvements/);
    await page.reload();
    const list = page.getByRole("list", {
      name: "Page improvements by priority",
    });
    const drawer = page.getByRole("dialog");
    const comparison = list.getByRole("button", {
      name: /Separate competing pages/,
    });
    const competing = items.find(
      (item: { kind: string }) => item.kind === "differentiate",
    );
    await expect(comparison).toContainText(
      "Competes with " + competing.related[0].title,
    );
    await comparison.click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    await expect(
      drawer.getByRole("link", { name: primary }).first(),
    ).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: secondary }).first(),
    ).toBeVisible();
    await button(drawer, "Close").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await list.getByRole("button", { name: /Connect orphan page/ }).click();
    await expect(drawer).toContainText("receipt matching");
    await expect(
      drawer.getByRole("link", { name: secondary }).first(),
    ).toHaveAttribute("href", secondary);
    await expect(
      drawer.getByRole("link", { name: orphan }).first(),
    ).toHaveAttribute("href", orphan);
    await fitsPhone(page);
    const confirm = page.getByRole("dialog", { name: "Queue improvement" });
    await button(drawer, "Add to queue").click();
    await button(confirm, "Cancel").click();
    await expect(drawer).toHaveCount(1);
    await button(drawer, "Add to queue").click();
    const result = page.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === "POST",
    );
    await button(confirm, "Queue improvement").click();
    const queued = await result;
    expect(queued.ok()).toBe(true);
    const entry = (await queued.json()).items.find(
      (i: { improvement?: { id: string } }) => i.improvement?.id === plan.id,
    );
    expect(entry).toMatchObject({ status: "approved", improvement: plan });
    await expect(
      page
        .getByRole("navigation", { name: "Queue views" })
        .getByRole("link", { name: "Upcoming", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    expect((await page.request.post(path, { headers, data })).status()).toBe(
      409,
    );
    await page.reload();
    await button(queue(page), entry.title).click();
    await expect(drawer).toContainText("Proposed internal links");
    await expect(
      drawer.getByRole("combobox", { name: "Page to improve" }),
    ).toHaveCount(0);
    await expect(button(drawer, "Draft page update")).toBeEnabled();
    await fitsPhone(page);
    await button(drawer, "Close").click();
    const schedule = await page.request.post(api + "/research/schedule", {
      headers,
      data: {
        enabled: false,
        articlesPerWeek: 1,
        policy: "default",
        blockedTopics: ["bank reconciliation"],
      },
    });
    await expect(schedule).toBeOK();
    await page.reload();
    await button(queue(page), entry.title).click();
    await expect(drawer).toContainText("Reassess the update.");
    await expect(button(drawer, "Draft page update")).toHaveCount(0);
    await expect(button(drawer, "Move to front")).toHaveCount(0);
    await expect(button(drawer, "Move down")).toHaveCount(0);
    await button(drawer, "Queue position unavailable. Learn why").click();
    await expect(page.getByRole("tooltip")).toContainText("on hold");
  });
});

test("40 · Automation holds the saved page update policy while paused and refuses to schedule without the worker", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, api, workspaceId, projectId } = project(user.id);
    fixture("content-data", workspaceId, projectId, "empty");
    const route = api + "/content";
    const state = async () =>
      (await (await page.request.get(route)).json()).schedule;
    await page.goto(settings.replace("&view=google", "&view=content"));
    const schedule = page.getByRole("region", { name: "Schedule" });
    const drawer = page.getByRole("dialog", { name: "Content automation" });
    const improve = drawer.getByRole("checkbox", {
      name: "Include existing page improvements",
    });
    await expect(schedule).toContainText("Manual queue");
    await button(page, "Automation").click();
    await expect(improve).not.toBeChecked();
    await improve.check();
    await button(drawer, "Save automation").click();
    await expect(drawer).not.toBeVisible();
    expect(await state()).toMatchObject({
      enabled: false,
      refill: false,
      cycle: { stage: "off", improvements: true },
    });
    await button(schedule, "Pause").click();
    await button(page, "Pause automation").click();
    await expect(schedule).toContainText("Automation paused");
    await page.reload();
    await expect(schedule).toContainText("Paused by the owner");
    expect(await state()).toMatchObject({
      paused: true,
      nextCheck: null,
      cycle: { stage: "paused", improvements: true },
    });
    await button(schedule, "Resume").click();
    await button(page, "Resume scheduling").click();
    await expect(schedule).toContainText("Manual queue");
    await button(page, "Automation").click();
    await expect(improve).toBeChecked();
    await drawer
      .getByRole("checkbox", { name: "Automatically schedule articles" })
      .check();
    await drawer.getByRole("checkbox", { name: /Refill the queue/ }).check();
    await button(drawer, "Save automation").click();
    const confirm = page.getByRole("dialog", { name: "Confirm schedule" });
    await expect(confirm).toContainText("existing pages");
    await expect(confirm).toContainText("Recurring research");
    await button(confirm, "Confirm schedule").click();
    await expect(confirm.getByRole("alert")).toContainText("worker");
    expect(await state()).toMatchObject({
      enabled: false,
      refill: false,
      paused: false,
      cycle: { stage: "off", improvements: true },
    });
    await button(confirm, "Cancel").click();
    await button(drawer, "Close").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: "Activity", exact: true }).click();
    const history = page.getByRole("region", { name: "Automation history" });
    await expect(history).toContainText("Recorded cost");
    await page.getByRole("combobox", { name: "Filter activity" }).click();
    await page.getByRole("option", { name: "Queue changes" }).click();
    const activity = page.getByRole("list", { name: "Content activity" });
    await expect(activity).toContainText("Paused content automation");
    await expect(activity).toContainText("Resumed content automation");
    await fitsPhone(page);
  });
});

test("43E · Owner live pages require a verified source and confirmation before changing the article folder", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, api, workspaceId, projectId } = project(user.id);
    fixture("content-data", workspaceId, projectId, "publication", user.id);
    const owner = api + "/owner";
    expect((await request.get(owner)).status()).toBe(401);
    const before = await (await page.request.get(owner)).json();
    expect(before).toMatchObject({
      writable: true,
      checking: false,
      directory: "content",
      override: null,
    });
    for (const data of [
      { action: "destination", directory: "src/posts" },
      { action: "remove", confirm: true, url: "https://example.org/unknown" },
      { action: "edit", confirm: true, body: "An incomplete update" },
    ])
      expect((await page.request.post(owner, { headers, data })).status()).toBe(
        400,
      );
    await page.goto(
      settings.replace("&view=google", "&view=content&section=articles"),
    );
    await page.getByRole("link", { name: "Website pages" }).click();
    await page.getByRole("button", { name: /Manage pages in GitHub/ }).click();
    const folder = page.getByRole("textbox", { name: "Article folder" });
    await expect(folder).toHaveAttribute("placeholder", "content");
    await folder.fill("src/posts");
    await button(page, "Verify folder").click();
    await expect(
      page.getByText(
        "Connect the background worker before opening a pull request.",
      ),
    ).toBeVisible();
    expect(await (await page.request.get(owner)).json()).toEqual(before);
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
  });
});

test("52 · Upcoming dates match the weekly strip and topic drawer after a reload, including quiet days", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { api, settings, projectId, workspaceId } = project(user.id);
    const [first, second] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "shared",
      user.id,
    );
    const path = api + "/content";
    const state = await (await page.request.get(path)).json();
    const days = state.items.filter(
      (i: { status: string }) => i.status === "approved",
    );
    expect(days.map((i: { id: string }) => i.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(state.schedule.quietDays).toEqual([0, 6]);
    for (const row of days) {
      expect(row.expectedAt).toBeTruthy();
      expect(state.schedule.quietDays).not.toContain(
        new Date(row.expectedAt).getUTCDay(),
      );
    }
    const firstDate = new Date(days[0].expectedAt).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
    const writes: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().startsWith(baseURL + api))
        writes.push(req.url());
    });
    await page.goto(settings.replace("&view=google", "&view=content"));
    await expect(page.getByRole("region", { name: "Schedule" })).toContainText(
      firstDate,
    );
    await expect(button(queue(page), first.title)).toContainText(firstDate);
    const cell = button(page, firstDate + " · " + first.title);
    if (!(await cell.count())) await button(page, "Next week").click();
    await cell.click();
    const drawer = page.getByRole("dialog", { name: first.title });
    await expect(drawer).toContainText(firstDate);
    await expect(drawer).toContainText("Existing coverage");
    await expect(page).toHaveURL(new RegExp("idea=" + first.id));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(
      drawer.getByRole("heading", { name: "Competing search results" }),
    ).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: /Find backlinks/ }),
    ).toHaveCount(0);
    await expect(
      drawer.getByText(/No search results were saved/),
    ).toBeVisible();
    await fitsPhone(page);
    await button(drawer, "Close").click();
    await expect(drawer).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Automatic research status" }),
    ).toContainText("off");
    await fitsPhone(page);
    expect(writes).toEqual([]);
  });
});
