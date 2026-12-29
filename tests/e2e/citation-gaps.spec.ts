import { expect, test } from "@playwright/test";
import { baseURL, connectProvider, startApi, withSession } from "./api.js";
import { fitsPhone, fixture } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("citation-gaps");
});
test.afterAll(async () => {
  await stop();
});

test("59I · Review repeated gaps and their original answers in both views without paying for a check", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { workspaceId, projectId } = fixture(
      "report-data",
      user.id,
      "citation-gaps",
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST")
        writes.push(new URL(request.url()).pathname);
    });
    await page.goto("/ai-visibility?" + params);
    const gaps = page.getByRole("region", { name: "Repeated gaps" });
    await expect(gaps.getByRole("listitem")).toHaveCount(2);
    await expect(gaps).not.toContainText("track expenses");
    const missing = gaps.getByRole("button", { name: /freelancers/ });
    await expect(missing).toContainText("Brand missing");
    await missing.click();
    const review = page.getByRole("dialog", { name: /freelancers/ });
    await expect(
      review.getByRole("button", { name: "Approve change" }),
    ).toHaveCount(0);
    await review.getByRole("tab", { name: "Evidence" }).click();
    await expect(review).toContainText(
      "Competitors mentioned without your brand",
    );
    await expect(
      review.getByRole("button", { name: /Answer [12]/ }),
    ).toHaveCount(2);
    await review.getByRole("button", { name: /Answer 1/ }).click();
    await expect(page.getByRole("dialog").last()).toContainText(
      "Orbit tracks invoices for freelancers.",
    );
    await page.keyboard.press("Escape");
    await review.getByRole("tab", { name: "Results" }).click();
    await expect(review).toContainText("Waiting for a verified change");
    await review.getByRole("button", { name: "Keep monitoring" }).click();
    await expect(missing).toContainText("Monitoring");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/queue?" + params + "&section=improvements");
    await expect(missing).toContainText("Monitoring");
    await fitsPhone(page);
    const wrongPage = gaps.getByRole("button", {
      name: /reconcile transactions/,
    });
    await expect(wrongPage).toContainText("Another page cited");
    await wrongPage.click();
    const proposal = page.getByRole("dialog", {
      name: /reconcile transactions/,
    });
    await proposal.getByRole("tab", { name: "Evidence" }).click();
    await expect(proposal).toContainText(
      "Your site was cited, but another page was used",
    );
    await fitsPhone(page);
    await proposal
      .getByRole("button", { name: "Dismiss", exact: true })
      .click();
    await expect(wrongPage).toHaveCount(0);
    await gaps.getByRole("button", { name: "Dismissed (1)" }).click();
    await expect(wrongPage).toContainText("Dismissed");
    expect(
      writes.filter((p) => p.endsWith("/reports/visibility/decisions")),
    ).toHaveLength(2);
    expect(
      writes.filter((p) => /\/(quotes|checks|schedules)$/.test(p)),
    ).toEqual([]);
  });
});

test("59I · A verified release separates complete site and page captures and retains the underlying answers", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { workspaceId, projectId } = fixture(
      "report-data",
      user.id,
      "citation-gaps",
      "published",
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    await page.goto("/ai-visibility?" + params);
    const gaps = page.getByRole("region", { name: "Repeated gaps" });
    await gaps.getByRole("button", { name: /Published.*freelancers/ }).click();
    const review = page.getByRole("dialog", { name: /freelancers/ });
    await review.getByRole("tab", { name: "Results" }).click();
    const results = review.getByRole("tabpanel", { name: "Results" });
    await expect(results).toContainText("Verified live");
    await expect(results).toContainText("5 of 5 answers");
    await expect(results).toContainText("0 of 4 answers");
    await expect(results).toContainText("2 of 5 answers");
    await expect(results).toContainText("+40 percentage points");
    await expect(results).toContainText("Still measuring");
    await expect(results).toContainText("First page citation after release");
    await expect(results).toContainText(
      "The original connection needs verification or authorization.",
    );
    await expect(
      results.getByRole("button", { name: "Check price" }),
    ).toHaveCount(0);
    await results
      .getByRole("button", { name: /After .*5 of 6 eligible/ })
      .click();
    await expect(results.getByRole("button", { name: /Excluded/ })).toHaveCount(
      1,
    );
    const hits = results.getByRole("button", { name: /Intended page cited/ });
    await expect(hits).toHaveCount(2);
    await hits.first().click();
    await expect(page.getByRole("dialog").last()).toContainText(
      "Acme tracks invoices and outstanding bills.",
    );
    await page.keyboard.press("Escape");
    await results
      .getByRole("button", { name: /Before .*4 of 4 eligible/ })
      .click();
    await results
      .getByRole("button", { name: /Site absent/ })
      .first()
      .click();
    await expect(page.getByRole("dialog").last()).toContainText(
      "Orbit tracks invoices for freelancers.",
    );
  });
});

test("59I · An uninvited user cannot see gaps and a project viewer cannot act on them", async ({
  page,
  browser,
}) => {
  const headers = { Origin: baseURL };
  await withSession(page.context(), async ({ user }) => {
    const { workspaceId, projectId } = fixture(
      "report-data",
      user.id,
      "citation-gaps",
      "proposals",
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    const workspace = "/api/v1/workspaces/" + workspaceId;
    const report = workspace + "/projects/" + projectId + "/reports/visibility";
    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
        expect((await viewer.request.get(report)).status()).toBe(404);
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
        await viewer.goto("/ai-visibility?" + params);
        await viewer
          .getByRole("region", { name: "Repeated gaps" })
          .getByRole("button", { name: /freelancers/ })
          .click();
        const drawer = viewer.getByRole("dialog");
        await expect(drawer).toContainText("Create a page");
        await expect(drawer).toContainText("Only the workspace owner");
        await expect(
          drawer.getByRole("button", {
            name: /Analyze cited pages|Dismiss|Approve change|Keep monitoring/,
          }),
        ).toHaveCount(0);
        const result = await viewer.request.get(report);
        await expect(result).toBeOK();
        const { gaps } = await result.json();
        const { id, version } = gaps[0];
        for (const action of ["analyze", "queue", "monitor", "dismiss"]) {
          expect(
            (
              await viewer.request.post(report + "/decisions", {
                headers,
                data: { id, version, action, query: {} },
              })
            ).status(),
          ).toBe(403);
        }
      });
    } finally {
      await viewer.close();
    }
  });
});

test("59I · Approval queues each page once, with the same target and answer IDs in both views", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { workspaceId, projectId } = fixture(
      "report-data",
      user.id,
      "citation-gaps",
      "proposals",
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    const path = "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId;
    for (const provider of ["openai", "dataforseo"] as const)
      await connectProvider(page.request, path, provider, false);
    const report = path + "/reports/visibility";
    const improvements = path + "/content/improvements";
    for (const scenario of ["create", "update"]) {
      const first = scenario === "create";
      const question = first ? /freelancers/ : /reconcile transactions/;
      const title = first ? "Create a page" : "Update a section";
      const location = first
        ? "/ai-visibility?" + params
        : "/queue?" + params + "&section=improvements";
      await page.goto(location);
      const row = page
        .getByRole("region", { name: "Repeated gaps" })
        .getByRole("button", { name: question });
      await expect(row).toContainText(title);
      await row.click();
      const drawer = page.getByRole("dialog", { name: question });
      await expect(drawer).toContainText("Approval queues this change");
      await drawer.getByRole("tab", { name: "Evidence" }).click();
      await expect(drawer).toContainText("Acme shows outstanding invoices");
      await expect(drawer).toContainText("Orbit explains how freelancers");
      const submitted = page.waitForResponse(
        (res) =>
          res.url().endsWith("/reports/visibility/decisions") &&
          res.request().method() === "POST",
      );
      await drawer.getByRole("button", { name: "Approve change" }).click();
      const result = await submitted;
      expect(result.status()).toBe(200);
      await expect(row).toContainText("Approved");
      const duplicate = await page.request.post(report + "/decisions", {
        headers: { Origin: baseURL },
        data: result.request().postDataJSON(),
      });
      await expect(duplicate).toBeOK();
      const { id, status } = await duplicate.json();
      expect(status).toBe("approved");
      await row.click();
      const response = await page.request.get(report);
      await expect(response).toBeOK();
      const proposal = (await response.json()).gaps.find(
        (gap: { ideaId: string }) => gap.ideaId === id,
      );
      expect(proposal).toMatchObject({
        stage: "approved",
        url: first ? null : "https://reports.invalid/accounting",
        diagnosis: { outcome: scenario },
      });
      expect(proposal.checks).toHaveLength(2);
      const queue = await page.request.get(path + "/content");
      await expect(queue).toBeOK();
      const { items } = await queue.json();
      expect(items).toHaveLength(first ? 1 : 2);
      expect(
        items.find((item: { id: string }) => item.id === id),
      ).toMatchObject({
        status: "approved",
        title: proposal.question,
        destination: proposal.url,
        visibilityChecks: proposal.checks,
        improvement: first
          ? null
          : expect.objectContaining({
              url: proposal.url,
              reason: proposal.diagnosis.change,
            }),
      });
      const other = await page.request.get(improvements);
      await expect(other).toBeOK();
      expect(
        (await other.json()).gaps.find(
          (gap: { ideaId: string }) => gap.ideaId === id,
        ),
      ).toEqual(proposal);
      await drawer.getByRole("link", { name: "Queue item" }).click();
      await expect(page).toHaveURL(new RegExp("idea=" + id));
      await expect(page.getByRole("dialog", { name: question })).toBeVisible();
    }
  });
});
