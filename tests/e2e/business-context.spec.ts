import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import {
  apiEnv,
  baseURL,
  connectOpenAI,
  startApi,
  withSession,
} from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
const fact = "The annual plan includes six training sessions.";
const rules = "Write in short paragraphs.";
let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-business-context");
});
test.afterAll(async () => {
  await stop();
});

async function website(page: Page, userId: string) {
  const site = project(userId);
  const { workspaceId, projectId, api } = site;
  fixture("content-data", workspaceId, projectId, "live", userId);
  fixture("articles-data", workspaceId, projectId);
  await expect(
    await page.request.patch(api + "/setup", {
      headers,
      data: { ownerFacts: [fact], houseRules: rules },
    }),
  ).toBeOK();
  const query =
    "?" + new URLSearchParams({ workspace: workspaceId, project: projectId });
  return {
    ...site,
    query,
    path: "/settings/business-context" + query,
    endpoint: api + "/business-context",
  };
}

const tab = (page: Page, name: string) =>
  page
    .getByRole("tablist", { name: "Business context" })
    .getByRole("tab", { name, exact: true });
const refresh = (page: Page) =>
  page.getByRole("button", { name: "Refresh website", exact: true });
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search knowledge" });

test("A project rejects unsolicited callbacks, unauthorized reads and unsupported providers", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { endpoint } = await website(page, user.id);
    const callback = await page.request.get(
      endpoint + "/callback?state=invalid",
      {
        maxRedirects: 0,
      },
    );
    expect(callback.status()).toBe(303);
    expect(callback.headers().location).toContain("connectionFailed=1");
    const read = await page.request.post(endpoint + "/preview", {
      headers,
      data: {
        provider: "notion",
        urls: [
          "https://www.notion.so/" + crypto.randomUUID().replaceAll("-", ""),
        ],
      },
    });
    expect(read.status()).toBe(409);
    for (const provider of ["github", "slack"]) {
      const unsupported = await page.request.post(
        endpoint + "/authorize/" + provider,
        {
          headers,
          data: {},
        },
      );
      expect(unsupported.status()).toBe(400);
    }
    const legacy = await page.request.post(endpoint + "/preview", {
      headers,
      data: {
        provider: "slack",
        urls: ["https://acme.slack.com/archives/C123456"],
      },
    });
    expect(legacy.status()).toBe(400);
    for (const query of ["    ", "a".repeat(257), "a\0b"]) {
      const invalid = await page.request.post(endpoint + "/search", {
        headers,
        data: { query },
      });
      expect(invalid.status()).toBe(400);
    }
  });
});

test("A paraphrase retrieves the original fact across languages without exposing evidence in the search response", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { endpoint, path } = await website(page, user.id);
    await page.goto(path + "&tab=knowledge");
    const entry = page.getByRole("button").filter({ hasText: fact });
    await expect(entry).toBeVisible();
    const query = "Das Jahresabo beinhaltet sechs Schulungen.";
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith(endpoint + "/search") &&
        r.request().method() === "POST",
    );
    await search(page).fill(query);
    const result = await response;
    expect(result.ok()).toBe(true);
    expect(result.headers()["cache-control"]).toContain("no-store");
    const body = await result.json();
    expect(body.semanticAvailable).toBe(true);
    expect(await result.text()).not.toContain(fact);
    expect(await result.text()).not.toContain(rules);
    await expect(entry).toContainText("Similar meaning");
    const id = (await entry.getAttribute("id"))?.replace(/^fact-/, "");
    expect(body.matches).toContainEqual({ id, via: "semantic" });
    await page.setViewportSize({ width: 390, height: 844 });
    await entry.click();
    const sheet = page.getByRole("dialog", { name: "Evidence and history" });
    await expect(sheet.locator("blockquote")).toHaveText(fact);
    await fitsPhone(page);
    await page.keyboard.press("Escape");
    await expect(search(page)).toHaveValue(query);
    await search(page).fill("Owner fact 1");
    await expect(entry).toContainText(/Keyword match|Keywords and meaning/);
    await search(page).clear();
    await expect(entry).not.toContainText(
      /Similar meaning|Keyword match|Keywords and meaning/,
    );
  });
});

test("Owner can filter the knowledge list, inspect a source with the keyboard, and return to the same search", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { query, endpoint } = await website(page, user.id);
    await page.goto("/settings" + query);
    const loading = page.getByRole("status", {
      name: "Loading business context",
    });
    await page.route(
      baseURL + endpoint,
      async (route) => {
        try {
          await expect(loading).toBeVisible();
        } finally {
          await route.continue();
        }
      },
      { times: 1 },
    );
    await page
      .getByRole("link", { name: "Business context", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Business context", level: 1 }),
    ).toBeVisible();
    for (let i = 0; i < 2; i++) {
      const saved = page.waitForResponse(
        (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
      );
      await refresh(page).click();
      expect((await saved).ok()).toBe(true);
    }
    await tab(page, "Knowledge").click();
    const row = page.getByRole("button").filter({ hasText: fact });
    const sheet = page.getByRole("dialog", { name: "Evidence and history" });
    const kind = page.getByRole("combobox", { name: "Filter by kind" });
    await search(page).fill("absent-term");
    await expect(page.getByText("No matching entries")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await search(page).fill("six training");
    await kind.click();
    await page.getByRole("option", { name: "Fact", exact: true }).click();
    await expect(row).toHaveCount(1);
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("kind") === "fact" &&
        url.searchParams.get("q") === "six training",
    );
    const filtered = page.url();
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("blockquote")).toHaveText(fact);
    await expect(sheet).toContainText("Owner fact 1");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(filtered);
    await expect(sheet).toHaveCount(0);
    await expect(row).toBeFocused();
    await expect(search(page)).toHaveValue("six training");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(kind).toContainText("Fact");
    await row.click();
    await expect(sheet).toBeVisible();
    await fitsPhone(page);
    await page.goBack();
    await expect(page).toHaveURL(filtered);
    await expect(sheet).toHaveCount(0);
    await expect(search(page)).toHaveValue("six training");
    await fitsPhone(page);
    await page.context().setOffline(true);
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByRole("alert").filter({ hasText: "Check your connection" }),
      ).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByText(/Check your connection/)).toHaveCount(0);
    await expect(row).toHaveCount(1);
    await tab(page, "Activity").click();
    await expect(
      page.getByRole("heading", { name: "Context history" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Project totals" }).click();
    await expect(
      page.getByText("Articles affected", { exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
  });
});

test("Website suggestions retain source links and the decision after a reload, even without external accounts", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { path, endpoint } = await website(page, user.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path + "&tab=sources&connect=slack");
    await expect(
      page.getByText(/Connection incomplete or expired/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Connect Slack" }),
    ).toHaveCount(0);
    for (const name of ["Notion", "Google Docs"]) {
      await expect(
        page.getByRole("button", { name: "Connect " + name, exact: true }),
      ).toBeDisabled();
    }
    await fitsPhone(page);
    await tab(page, "Knowledge").click();
    const filter = page.getByRole("combobox", { name: "Filter by source" });
    await filter.click();
    await page
      .getByRole("option", { name: "Website · Accounting home" })
      .click();
    const suggested = page
      .getByRole("button", { name: /\bFact\b/ })
      .filter({ hasText: "Professional language classes" });
    await suggested.click();
    const sheet = page.getByRole("dialog", { name: "Evidence and history" });
    await expect(
      sheet.getByRole("link", { name: "Accounting home" }),
    ).toHaveAttribute("href", "https://reports.invalid/");
    await sheet.getByRole("button", { name: "Review suggestion" }).click();
    await expect(
      page.getByRole("heading", { name: "Affected articles" }),
    ).toBeVisible();
    await fitsPhone(page);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(tab(page, "Review")).toHaveAttribute("aria-selected", "true");
    await tab(page, "Knowledge").click();
    await expect(suggested).toContainText("Approved");
    await fitsPhone(page);
  });
});

test("Notion changes and unchanged Drive checks preserve their last full reads on desktop and mobile", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { path, endpoint, workspaceId, projectId } = await website(
      page,
      user.id,
    );
    const connectionWrites: string[] = [];
    const externalWrites: string[] = [];
    page.on("request", (request) => {
      const { origin, pathname } = new URL(request.url());
      if (
        request.method() === "POST" &&
        pathname.includes(endpoint) &&
        pathname !== endpoint + "/preview"
      )
        connectionWrites.push(pathname);
      if (
        origin !== baseURL &&
        !["GET", "HEAD", "OPTIONS"].includes(request.method())
      )
        externalWrites.push(origin);
    });
    const fullReads: { notion: string; docs: string } = fixture(
      "context-reads-data",
      workspaceId,
      projectId,
      user.id,
    );
    const sources = [
      {
        provider: "Notion",
        title: "Course schedule",
        scope: "Selected page only",
        result: "Changes only",
        passages: "2 passages",
        fullRead: fullReads.notion,
      },
      {
        provider: "Google Docs",
        title: "Course fees",
        scope: "Selected document with Drive change tracking",
        result: "No changes",
        passages: "1 passage",
        fullRead: fullReads.docs,
      },
    ];
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(path + "&tab=sources");
      await expect(
        page.getByText(/Neatseo has read-only access/),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: /^Connect / })).toHaveCount(
        0,
      );
      await expect(page.getByText("Connected", { exact: true })).toHaveCount(2);
      await expect(page.getByText(/Slack/i)).toHaveCount(0);
      for (const source of sources) {
        await expect(
          page.getByRole("heading", { name: source.provider, exact: true }),
        ).toBeVisible();
        const label = "Add " + source.provider + " links";
        const add = page.getByRole("button", { name: label, exact: true });
        const card = page.getByRole("article").filter({
          has: page.getByRole("link", { name: source.title, exact: true }),
        });
        const savedId = (await card.getAttribute("id"))?.replace(
          /^source-/,
          "",
        );
        expect(savedId).toBeTruthy();
        await add.click();
        const drawer = page.getByRole("dialog", { name: label, exact: true });
        await expect(drawer).toContainText(user.email);
        await drawer
          .getByPlaceholder("One link per line")
          .fill("http://example.invalid");
        await drawer.getByRole("button", { name: "Preview selection" }).click();
        await expect(drawer.getByRole("alert")).toContainText("HTTPS link");
        if (width === 390) await fitsPhone(page);
        const preview = page.waitForResponse(
          (r) =>
            r.url().endsWith(endpoint + "/preview") &&
            r.request().method() === "POST",
        );
        await drawer
          .getByPlaceholder("One link per line")
          .fill("https://example.invalid");
        await drawer.getByRole("button", { name: "Preview selection" }).click();
        const response = await preview;
        expect(response.ok()).toBe(true);
        expect(response.request().postDataJSON()).toMatchObject({
          sourceId: savedId,
        });
        await expect(
          drawer.getByText("Check the link and try again."),
        ).toBeVisible();
        await expect(
          drawer.getByRole("button", { name: "Confirm import" }),
        ).toBeDisabled();
        await drawer
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await expect(drawer).toHaveCount(0);
        await add.click();
        await expect(drawer.getByPlaceholder("One link per line")).toHaveValue(
          "",
        );
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        expect(connectionWrites).toEqual([]);
        await expect(card).toContainText(
          [source.provider, user.email, source.scope].join(" · "),
        );
        await expect(card.getByText("Current", { exact: true })).toBeVisible();
        await expect(
          card.getByText("Last success · " + source.result),
        ).toBeVisible();
        await expect(
          card.getByRole("button", { name: source.passages, exact: true }),
        ).toBeVisible();
        const stamp = await page.evaluate(
          (value) =>
            new Date(value).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          source.fullRead,
        );
        const full = card
          .locator("dl > div")
          .filter({ hasText: "Last full read" });
        await expect(full.locator("dd")).toHaveText(stamp);
      }
      if (width === 390) await fitsPhone(page);
    }
    expect(externalWrites).toEqual([]);
  });
});

test("Private comments and replies are read-only and only owner wording from a suggestion reaches articles", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { api, path, endpoint, workspaceId, projectId } = await website(
      page,
      user.id,
    );
    await connectOpenAI(page.request, api, false);
    const records = (mode: "discussion" | "public") =>
      fixture("context-reads-data", workspaceId, projectId, user.id, mode);
    const {
      comment,
      reply,
      url,
      suggestion,
    }: Record<"comment" | "reply" | "url" | "suggestion", string> =
      records("discussion");
    const blocked = await page.request.post(endpoint, {
      headers,
      data: { action: "review", id: suggestion, decision: "approve" },
    });
    expect(blocked.status()).toBe(400);
    expect(records("public")).toEqual([]);
    await page.goto(path + "&tab=sources");
    await expect(
      page.getByText(/Selected document, comments and replies/),
    ).toBeVisible();
    await tab(page, "Knowledge").click();
    const feedback = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Feedback", exact: true }),
    });
    await expect(feedback.getByRole("button")).toHaveCount(2);
    const drawer = page.getByRole("dialog", { name: "Feedback and history" });
    for (const [kind, message] of [
      ["Comment", comment],
      ["Reply", reply],
    ] as const) {
      if (kind === "Reply")
        await page.setViewportSize({ width: 390, height: 844 });
      await feedback.getByRole("button").filter({ hasText: message }).click();
      await expect(drawer.getByText(/read-only/)).toBeVisible();
      await expect(drawer.getByText("Google Docs · " + kind)).toBeVisible();
      const thread = drawer.getByRole("list", { name: "Private discussion" });
      await expect(thread.locator("blockquote")).toHaveText([comment, reply]);
      await expect(
        thread.getByRole("listitem").filter({ hasText: "Selected" }),
      ).toContainText(message);
      await expect(
        drawer.getByRole("link", { name: "Mentoring" }),
      ).toHaveAttribute("href", url);
      await expect(
        drawer.getByRole("button", { name: /Review|Approve|Respond/ }),
      ).toHaveCount(0);
      await expect(drawer.getByRole("textbox")).toHaveCount(0);
      if (kind === "Reply") await fitsPhone(page);
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
    }
    await tab(page, "Review").click();
    const review = page.getByRole("tabpanel", { name: "Review" });
    const proposal = review.getByRole("button", {
      name: /Suggested from comments/,
    });
    await expect(proposal).toContainText(reply);
    await expect(
      review.getByRole("button").filter({ hasText: comment }),
    ).toHaveCount(0);
    await proposal.click();
    await expect(
      page.getByText(/Suggested from a private discussion/),
    ).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: "Private discussion" })
        .locator("blockquote"),
    ).toHaveText([comment, reply]);
    const approve = page.getByRole("button", { name: "Approve", exact: true });
    await expect(approve).toBeDisabled();
    await page
      .getByRole("checkbox", {
        name: "Allow specific wording in public articles",
      })
      .check();
    const wording = page.getByRole("textbox", { name: /Exact public wording/ });
    await expect(wording).toHaveValue("");
    await expect(wording).toHaveJSProperty("required", true);
    await fitsPhone(page);
    const approved = "Weekly mentoring is included with each course.";
    await wording.fill(approved);
    await approve.click();
    await expect(page.getByText("Review decision saved.")).toBeVisible();
    expect(records("public")).toEqual([approved]);
  });
});

test("An assigned viewer cannot read private context or submit changes", async ({
  page,
  browser,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { workspace, projectId, otherId, path, endpoint } = await website(
      page,
      user.id,
    );
    await page.goto(path);
    await expect(refresh(page)).toBeVisible();
    const guest = await browser.newPage({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    try {
      await withSession(guest.context(), async ({ user: viewer }) => {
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
        expect(
          (
            await guest.request.get(endpoint.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        const result = await guest.request.get(endpoint);
        await expect(result).toBeOK();
        expect(await result.json()).toMatchObject({
          canManage: false,
          canConnect: false,
        });
        expect(await result.text()).not.toContain(fact);
        expect(await result.text()).not.toContain(rules);
        const denied = await guest.request.post(endpoint + "/search", {
          headers,
          data: { query: "six training" },
        });
        expect(denied.status()).toBe(403);
        expect(await denied.text()).not.toContain("matches");
        expect(await denied.text()).not.toContain(fact);
        expect(
          (
            await guest.request.post(endpoint, {
              headers,
              data: { action: "refresh" },
            })
          ).status(),
        ).toBe(403);
        await guest.goto(path + "&tab=sources");
        await expect(
          guest.getByText(/Only the owner can see private sources/),
        ).toBeVisible();
        await expect(refresh(guest)).toHaveCount(0);
        await expect(
          guest.getByRole("button", { name: /^Connect (Notion|Google Docs)$/ }),
        ).toHaveCount(0);
        await expect(
          guest.getByRole("heading", { name: "Sources are private" }),
        ).toBeVisible();
        for (const [section, heading] of [
          ["Overview", "Business context is private"],
          ["Knowledge", "Saved information is private"],
          ["Activity", "Context history is private"],
          ["Review", "Review decisions are private"],
        ] as const) {
          await tab(guest, section).click();
          await expect(
            guest.getByRole("heading", { name: heading, exact: true }),
          ).toBeVisible();
          await expect(
            guest.getByText(
              /Manage linked pages|All caught up|No knowledge yet|No activity yet/,
            ),
          ).toHaveCount(0);
          await fitsPhone(guest);
        }
        await expect(
          guest.getByRole("button", { name: "Approve", exact: true }),
        ).toHaveCount(0);
        await fitsPhone(guest);
      });
    } finally {
      await guest.close();
    }
  });
});

test("An owner correction survives a stale second session, mobile history and trace links", async ({
  page,
  browser,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { path, endpoint } = await website(page, user.id);
    const initial = "L’abonnement inclut trois cours par an.";
    const corrected = "L’abonnement inclut cinq cours par an.";
    const reason = "Quantité confirmée au dernier renouvellement.";
    await page.goto(path + "&tab=knowledge");
    await page.getByRole("button", { name: "Add statement" }).click();
    await page.getByLabel("Owner statement").fill(initial);
    await page.getByLabel("How do you know this?").fill(reason);
    await page.getByRole("button", { name: "Send to review" }).click();
    await expect(
      page.getByRole("heading", { name: /^\d+ items? waiting for review$/ }),
    ).toBeVisible();
    await page.getByRole("button").filter({ hasText: initial }).click();
    const version = new URL(page.url()).searchParams.get("compare");
    expect(version).toBeTruthy();
    const other = await browser.newContext({
      baseURL,
      storageState: await page.context().storageState(),
    });
    try {
      const stale = await other.newPage();
      await stale.goto(page.url());
      await expect(
        stale.getByRole("button", { name: "Approve", exact: true }),
      ).toBeVisible();
      await page.getByRole("combobox", { name: "Owner decision" }).click();
      await page.getByRole("option", { name: "Correct and approve" }).click();
      await page.getByLabel("Corrected statement").fill(corrected);
      await page.getByLabel("Reason for this decision").fill(reason);
      await page
        .getByRole("button", { name: "Correct and approve", exact: true })
        .click();
      await expect(
        page.locator("ins").filter({ hasText: "cinq" }),
      ).toBeVisible();
      await expect(
        page.locator("del").filter({ hasText: "trois" }),
      ).toBeVisible();
      const raced = await stale.request.post(endpoint, {
        headers,
        data: { action: "review", decision: "reject", id: version },
      });
      expect(raced.status()).toBe(409);
      await stale.reload();
      await expect(stale.getByText("This version has changed")).toBeVisible();
      await stale.getByRole("button", { name: "View latest version" }).click();
      await expect(
        stale.locator("ins").filter({ hasText: "cinq" }),
      ).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await fitsPhone(page);
      await tab(page, "Activity").click();
      await page.getByRole("combobox", { name: "Filter by status" }).click();
      await page.getByRole("option", { name: "approved", exact: true }).click();
      await page.getByRole("button", { name: "More filters" }).click();
      await fitsPhone(page);
      const event = page.getByRole("button").filter({ hasText: corrected });
      await event.click();
      const trace = page.getByRole("dialog", { name: "Activity details" });
      await expect(trace).toContainText(reason);
      await expect(trace.locator("ins")).toContainText("cinq");
      await fitsPhone(page);
      await page.reload();
      await expect(trace).toContainText(reason);
      await page.keyboard.press("Escape");
      await expect(trace).toHaveCount(0);
      await expect(event).toBeVisible();
      await fitsPhone(page);
    } finally {
      await other.close();
    }
  });
});

test("An owner schedules future wording and withdraws it with a reason without a model", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { path, endpoint } = await website(page, user.id);
    const text = "Le tarif sera valable au prochain renouvellement.";
    const reason = "Le contrat signé définit la date.";
    const result = await page.request.post(endpoint, {
      headers,
      data: { action: "statement", text, reason },
    });
    await expect(result).toBeOK();
    const { facts }: { facts: { id: string; text: string }[] } =
      await result.json();
    const selected = facts.find((f) => f.text === text);
    if (!selected)
      throw new Error("The statement should be waiting for review.");
    await page.goto(path + "&tab=review&compare=" + selected.id);
    await page.getByRole("combobox", { name: "Owner decision" }).click();
    await page.getByRole("option", { name: "Schedule", exact: true }).click();
    const start = new Date(Date.now() + 2 * 86400_000)
      .toISOString()
      .slice(0, 16);
    await page.getByLabel("Effective from").fill(start);
    await page.getByLabel("Reason for this decision").fill(reason);
    await page.getByRole("button", { name: "Schedule", exact: true }).click();
    await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Owner decision" }).click();
    await page.getByRole("option", { name: "Withdraw", exact: true }).click();
    await page.getByLabel("Reason for this decision").fill("Contrat annulé.");
    await page.getByRole("button", { name: "Withdraw", exact: true }).click();
    await expect(page.getByText("Review decision saved.")).toBeVisible();
    await tab(page, "Knowledge").click();
    const row = page.getByRole("button").filter({ hasText: text });
    await expect(row).toContainText("Withdrawn");
    await row.click();
    await expect(page.getByRole("dialog")).toContainText("Contrat annulé.");
  });
});

test("AI permission checks the saved route after a lost response and closes stale consent without submitting twice", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { api, path, endpoint, workspaceId, projectId } = await website(
      page,
      user.id,
    );
    await connectOpenAI(page.request, api, false);
    execFileSync(
      "bun",
      [
        "--no-env-file",
        "-e",
        `
      import { randomBytes, randomUUID } from "node:crypto";
      import { readDatabaseConfig } from "@repo/config";
      import { businessContext, openDatabase } from "./src";
      const config=readDatabaseConfig(process.env);
      if(!["localhost","127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname)) throw new Error("Local fixture only");
      const {user,workspaceId,projectId}=JSON.parse(await Bun.stdin.text());
      const db=openDatabase(config);
      try {
        const context=businessContext(db,user,{workspaceId,projectId},randomBytes(32).toString("base64"));
        const accountId=randomUUID();
        const externalId=randomUUID();
        await context.connect("google-docs",{userId:randomUUID(),accountId},[{
          status:"ok",account:user.email,accountId,externalId,title:"Course facts",
          url:"https://docs.google.com/document/d/"+externalId,
          modifiedAt:null,author:user.name,cursor:null,
          passages:[{location:"Course",text:"The plan includes workshops."}]
        }]);
      } finally { await db.close(); }
    `,
      ],
      {
        cwd: new URL("../../packages/db/", import.meta.url),
        env: { PATH: apiEnv.PATH, DATABASE_URL: apiEnv.DATABASE_URL },
        input: JSON.stringify({ user, workspaceId, projectId }),
      },
    );
    const stale = await page.context().newPage();
    try {
      for (const tab of [stale, page]) {
        await tab.goto(path + "&tab=sources");
        await expect(tab.getByText(/checks for changes hourly/)).toBeVisible();
        await tab.getByRole("button", { name: "Set up AI" }).click();
        await expect(
          tab.getByRole("button", { name: "Allow extraction" }),
        ).toBeEnabled();
      }
      let writes = 0;
      await page.route(baseURL + endpoint, async (route) => {
        const request = route.request();
        if (
          request.method() !== "POST" ||
          request.postDataJSON().action !== "processing"
        )
          return route.continue();
        writes++;
        if (writes === 1) await expect(await route.fetch()).toBeOK();
        await route.abort("connectionclosed");
      });
      await page.getByRole("button", { name: "Allow extraction" }).click();
      const disable = page.getByRole("button", { name: "Turn off AI" });
      await expect(disable).toBeEnabled();
      await expect(page.getByText("AI permission updated.")).toBeVisible();
      await expect(
        page.getByRole("alert").filter({
          hasText:
            /Could not save|Could not connect|Couldn’t confirm|permission differs/,
        }),
      ).toHaveCount(0);
      await stale.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        stale.getByRole("button", { name: "Turn off AI" }),
      ).toBeVisible();
      await expect(
        stale.getByRole("button", { name: "Allow extraction" }),
      ).toHaveCount(0);
      expect(writes).toBe(1);
      await disable.click();
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "The saved AI permission differs" }),
      ).toBeVisible();
      await expect(disable).toBeEnabled();
      expect(writes).toBe(2);
      const source = page
        .getByRole("article")
        .filter({ hasText: "Course facts" });
      const pause = source.getByRole("button", { name: "Pause", exact: true });
      await page.context().setOffline(true);
      try {
        await pause.click();
        await expect(source.getByRole("alert")).toContainText(
          "Could not connect",
        );
      } finally {
        await page.context().setOffline(false);
      }
      await pause.click();
      await expect(
        source.getByRole("button", { name: "Resume", exact: true }),
      ).toBeVisible();
      await expect(source.getByRole("alert")).toHaveCount(0);
    } finally {
      await stale.close();
    }
  });
});
