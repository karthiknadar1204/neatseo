import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { env } from "node:process";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fixture, fitsPhone, project } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-discovery", undefined, "google");
});
test.afterAll(async () => {
  await stop();
});

test("41 · Old backlink bookmarks open topic research and Trends requires setup", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, settings, api } = project(user.id, day);
    const path = api + "/discovery";
    expect((await request.get(path)).status()).toBe(401);
    const queue = `/queue?workspace=${workspaceId}&project=${projectId}`;
    const bookmarks = [
      queue + "&section=backlinks&prospect=find&keyword=hosting",
      settings.replace(
        "&view=google",
        "&view=search&section=backlinks&opportunities=directories",
      ),
    ];
    const nav = page.getByRole("navigation", { name: "Research tools" });
    for (const bookmark of bookmarks) {
      await page.goto(bookmark);
      await expect(page).toHaveURL(queue + "&section=research");
      await expect(
        nav.getByRole("link", { name: "Topic research" }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        page.getByRole("button", { name: "Run research" }),
      ).toBeDisabled();
      await expect(nav.getByRole("link", { name: "Backlinks" })).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: /Find opportunities|Add opportunity/,
        }),
      ).toHaveCount(0);
    }
    const trends = nav.getByRole("link", { name: "Trends" });
    await trends.click();
    await expect(trends).toHaveAttribute("aria-current", "page");
    await expect(page.getByText(/No trends yet/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Scan now" })).toBeDisabled();
    await expect(nav.getByRole("link", { name: "Backlinks" })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
  });
});

function savedTopic(
  workspaceId: string,
  projectId: string,
  market: { country: string; language: string; site: string },
) {
  const createdAt = new Date().toISOString();
  const title = "New requirements for static site hosting";
  const url =
    "https://docs.github.com/en/pages/getting-started-with-github-pages";
  const take = {
    title: "Publish a static site with a custom domain",
    keyword: "custom domain hosting",
    angle:
      "The setup checklist explains how teams can publish a static website.",
    demand: "Related support questions",
    ranking: "Official documentation ranks first",
    results: [{ title: "Getting started", url }],
    links: [],
    target: null,
    seed: false,
    status: "pending",
    createdAt,
  };
  const topic = {
    id: randomUUID(),
    title,
    whyNow: "Readers need guidance on publication settings.",
    evidence: [
      {
        title: "GitHub Pages documentation",
        url,
        signal:
          "People comparing hosting options need a source for setup requirements.",
        date: day,
      },
    ],
    seed: {
      url: "https://discussion.example/thread?id=23",
      stats: "123 comments on " + day,
    },
    createdAt,
    status: "expanded",
    expandAfter: null,
    notes: [],
    takes: [
      { ...take, id: randomUUID(), seed: true },
      {
        ...take,
        id: randomUUID(),
        title: "Host a project website",
        keyword: "project websites",
      },
    ],
  };
  const run = {
    id: randomUUID(),
    action: "expand",
    subject: title,
    status: "completed",
    step: "Saved ideas",
    createdAt,
    finishedAt: createdAt,
    notes: [],
    receipts: [
      {
        provider: "Search",
        key: "custom domain hosting",
        cached: true,
        costMicros: null,
        status: "completed",
        id: randomUUID(),
      },
    ],
  };
  execFileSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      `
    const url=process.env.DATABASE_URL_UNPOOLED;
    if(!["localhost","127.0.0.1"].includes(new URL(url).hostname)) throw new Error("Local fixture only");
    const {workspaceId,projectId,country,language,state}=JSON.parse(await Bun.stdin.text());
    const db=new Bun.SQL(url);
    await db\`insert into keyword_markets (workspace_id, project_id, country, language, discovery)
      values (\${workspaceId}, \${projectId}, \${country}, \${language}, \${JSON.stringify(state)}::text::jsonb)
      on conflict (workspace_id, project_id, country, language) do update set discovery=excluded.discovery\`;
    await db.close();
  `,
    ],
    {
      env: { PATH: env.PATH, DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED },
      input: JSON.stringify({
        workspaceId,
        projectId,
        country: market.country,
        language: market.language,
        state: {
          site: market.site,
          pending: null,
          topics: [topic],
          history: [run],
          lastScan: createdAt,
          scanAfter: new Date(Date.now() + 1800000).toISOString(),
        },
      }),
    },
  );
  return topic;
}

test("41 · Review evidence and costs, queue one idea, reject another and keep viewer access read-only", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, settings, api, workspace, otherId } =
      project(user.id, day);
    fixture("google-data", user.id, workspaceId, projectId, day);
    const path = api + "/discovery";
    const search = settings.replace("&view=google", "&view=search&section=");
    const response = await page.request.get(path);
    await expect(response).toBeOK();
    const market = await response.json();
    const topic = savedTopic(workspaceId, projectId, market);
    await page.goto(
      `/reports?workspace=${workspaceId}&project=${projectId}&tab=content`,
    );
    await expect(
      page.getByRole("heading", { name: "Content performance" }),
    ).toBeVisible();
    for (const tab of ["Rankings", "Queries", "Research"]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByRole("tab", { name: tab })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    }
    await page
      .getByRole("link", { name: /Discovery · / })
      .first()
      .click();
    await expect(page).toHaveURL(/section=trends/);
    await expect(page.getByText(/Next scan available/)).toBeVisible();
    await page.getByRole("button", { name: "Activity and costs" }).click();
    const drawer = page.getByRole("dialog");
    await expect(
      drawer.getByRole("table", { name: "Provider requests" }),
    ).toContainText("Cached");
    await drawer.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: new RegExp(topic.title) }).click();
    await expect(
      drawer.getByRole("link", { name: /GitHub Pages documentation/ }),
    ).toHaveAttribute("href", topic.evidence[0]!.url);
    await expect(
      drawer.getByRole("link", { name: /Getting started/ }),
    ).toHaveCount(2);
    await expect(
      drawer.getByRole("link", { name: /Find referring pages/ }),
    ).toHaveCount(0);
    await expect(
      drawer.getByRole("button", { name: "Get article ideas" }),
    ).toHaveCount(0);
    await page.reload();
    await expect(drawer).toHaveAccessibleName(topic.title);
    await expect(
      drawer.getByText("Original video or discussion"),
    ).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: /discussion.example/ }),
    ).toHaveAttribute("href", topic.seed.url);
    await expect(
      drawer.getByText("Responds to the original discussion"),
    ).toBeVisible();
    async function confirm(name: string) {
      await page
        .getByRole("dialog", { name: topic.title })
        .getByRole("button", { name })
        .first()
        .click();
      const dialog = page.getByRole("dialog", { name, exact: true });
      if (name === "Add to queue")
        await expect(dialog).toContainText(
          "Automatic rank tracking starts after the live page is verified.",
        );
      await dialog.getByRole("button", { name }).click();
      await expect(dialog).toBeHidden();
    }
    const ranks = async () => {
      const response = await page.request.get(api + "/keywords", {
        params: { country: market.country, language: market.language },
      });
      await expect(response).toBeOK();
      return (await response.json()).tracked;
    };
    expect(await ranks()).toEqual([]);
    await confirm("Add to queue");
    const queued = drawer.getByRole("link", { name: "View in content queue" });
    await expect(queued).toHaveAttribute(
      "href",
      /^\/queue\?[^#]+&idea=[a-f0-9-]{36}/,
    );
    await expect(drawer.getByText("approved", { exact: true })).toBeVisible();
    expect(await ranks()).toEqual([]);
    await queued.click();
    const queueDetails = page.getByRole("dialog", {
      name: topic.takes[0]!.title,
    });
    await expect(
      queueDetails.getByText("Approved", { exact: true }),
    ).toBeVisible();
    await expect(
      queueDetails.getByRole("heading", { name: "Why now" }),
    ).toBeVisible();
    await expect(
      queueDetails.getByText(topic.takes[0]!.angle, { exact: true }),
    ).toBeVisible();
    await expect(
      queueDetails.getByRole("link", {
        name: /Find backlinks|Find referring pages/,
      }),
    ).toHaveCount(0);
    await page.goto(search + "trends&trend=" + topic.id);
    await expect(drawer.getByText("approved", { exact: true })).toBeVisible();
    const manual = topic.takes[1]!.keyword;
    await expect(
      await page.request.post(api + "/keywords/track", {
        headers,
        data: {
          country: market.country,
          language: market.language,
          keywords: [manual],
          tracked: true,
        },
      }),
    ).toBeOK();
    await confirm("Reject idea");
    await expect(drawer.getByText("rejected", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await confirm("Dismiss trend");
    expect(await ranks()).toMatchObject([{ keyword: manual }]);
    await page.getByRole("button", { name: "Dismissed" }).click();
    await expect(
      page.getByRole("button", { name: new RegExp(topic.title) }),
    ).toBeVisible();
    await fitsPhone(page);
    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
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
        for (const data of [
          { action: "scan" },
          { action: "dismiss", id: topic.id },
        ])
          expect(
            (await viewer.request.post(path, { headers, data })).status(),
          ).toBe(403);
        await viewer.goto(search + "trends&trend=" + topic.id);
        await expect(
          viewer.getByRole("dialog", { name: topic.title }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("button", { name: "Scan now" }),
        ).toHaveCount(0);
        await expect(
          viewer.getByRole("link", { name: /Find referring pages/ }),
        ).toHaveCount(0);
      });
    } finally {
      await viewer.close();
    }
  });
});
