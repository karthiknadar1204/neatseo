import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { expect, test as base, type Page } from "@playwright/test";
import {
  apiDirectory,
  baseURL,
  connectOpenAI,
  startApi,
  withSession,
} from "./api.js";
import { fitsPhone } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
const website = "https://northstar.invalid/";
const discovery = "Which tools support shared budgets?";
const comparison = "How does Ledger compare with Harbor?";
const branded = "Does Beacon support monthly reports?";
const constraint = "Under $50 a month";
const buyer = { name: "Founders", evidence: "Sales call" };
const topic = { name: "Budgeting", evidence: "Pricing page" };
const rival = {
  name: "Southbank",
  aliases: ["Harbor"],
  exclusions: ["Harbor Street"],
  evidence: "Customer interview",
  domains: ["southbank.invalid"],
  confirmed: true,
};

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

async function read(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function setup(page: Page) {
  const workspace = await post(page, "/api/v1/workspaces", { name: "Agency" });
  const path = "/api/v1/workspaces/" + workspace.id;
  const project = await post(page, path + "/projects", { name: "Northstar" });
  const api = path + "/projects/" + project.id;
  const dashboard = `/dashboard?workspace=${workspace.id}&project=${project.id}`;
  expect((await page.request.get(api + "/library")).status()).toBe(409);
  await post(page, api + "/domains", { url: website });
  await expect(
    await page.request.patch(api + "/site-profile", {
      headers,
      data: {
        company: "Northstar",
        language: "en",
        market: "India",
        timeZone: "Asia/Kolkata",
        description: "",
        exclusions: [],
        subdomains: [],
        products: ["Beacon", "Ledger"],
        reviewed: true,
      },
    }),
  ).toBeOK();
  await connectOpenAI(page.request, api, false);
  return { api, path, projectId: project.id as string, dashboard };
}

const test = base.extend<{ project: Awaited<ReturnType<typeof setup>> }>({
  project: async ({ page }, use) => {
    const stop = await startApi("e2e-library");
    try {
      await withSession(page.context(), async () => use(await setup(page)));
    } finally {
      await stop();
    }
  },
});

async function patch(page: Page, path: string, data: object) {
  const response = await page.request.patch(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

type Prompt = { id: string; revision: number; buyerId: string; status: string };

async function review(
  page: Page,
  api: string,
  prompts: Prompt[],
  status: "approved" | "paused" | "archived" | "draft",
) {
  const items = prompts.map(({ id, revision }) => ({ id, revision }));
  expect(await post(page, api + "/prompts/review", { items, status })).toEqual({
    updated: items.length,
  });
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const textbox = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
const question = (page: Page, text: string) =>
  page
    .getByRole("list", { name: "Prompts", exact: true })
    .getByRole("listitem")
    .filter({ has: page.getByText(text, { exact: true }) });

async function openArchive(
  page: Page,
  dashboard: string,
  filters: Record<string, string> = {},
) {
  const day = new Date().toISOString().slice(0, 10);
  const params = new URLSearchParams({
    from: day,
    to: day,
    timeZone: "UTC",
    cohort: "all",
    ...filters,
  });
  await page.goto(dashboard.replace("/dashboard", "/prompts") + "&" + params);
  await expect(page.getByText("Archived assistant report")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Question library" }),
  ).toHaveCount(0);
  await expect(button(page, "New question")).toHaveCount(0);
}

test("unfinished projects require a website profile and old library bookmarks open the queue", async ({
  page,
  project: { path, dashboard, projectId },
}) => {
  const fresh = await post(page, path + "/projects", { name: "New company" });
  const project = dashboard.replace(projectId, fresh.id);
  const api = path + "/projects/" + fresh.id;
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  for (const route of ["/monitoring", "/prompts"]) {
    await page.goto(project.replace("/dashboard", route));
    await expect(page).toHaveURL(project.replace("/dashboard", "/reports"));
    await expect(
      page.getByRole("heading", { name: "Reports & alerts", level: 1 }),
    ).toBeVisible();
    await expect(link("Question library")).toHaveCount(0);
  }
  await page.goto(project + "&view=library");
  await expect(page).toHaveURL(project.replace("/dashboard", "/queue"));
  await expect(
    page.getByRole("heading", { name: "Queue", level: 1 }),
  ).toBeVisible();
  await link("Settings").click();
  await expect(textbox(page, "Website URL")).toBeVisible();
  await link("Connections").click();
  await expect(
    page.getByRole("heading", { name: "Connections", level: 1 }),
  ).toBeVisible();
  await expect(button(page, "Plan")).toHaveCount(0);
  await link("General").click();
  await textbox(page, "Website URL").fill("https://new-company.invalid/");
  await button(page, "Add website").click();
  await expect(textbox(page, "Company name")).toBeVisible();
  const blocked = await page.request.get(api + "/library");
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toMatchObject({ code: "PROFILE_REQUIRED" });
  await page.reload();
  await textbox(page, "Company name").fill("New company");
  await textbox(page, "Market").fill("India");
  await textbox(page, "Language").fill("en");
  await textbox(page, "Product 1").fill("Studio");
  await button(page, "Finish setup").click();
  await expect(link("Open dashboard")).toBeVisible();
  expect(await read(page, api + "/library")).toMatchObject({
    company: "New company",
    products: [{ name: "Studio" }],
    prompts: [],
  });
  await openArchive(page, project);
  await expect(link("Buyer questions")).toHaveAttribute("aria-current", "page");
  await expect(button(page, "Add buyer")).toHaveCount(0);
});

test("reviewed products support CSV preview, variants, saved filters and bulk approval", async ({
  page,
  project: { api, dashboard },
}) => {
  test.setTimeout(60_000);
  const input = await baseQuestion(page, api);
  const finance = await post(page, api + "/buyers", {
    name: "Finance teams",
    evidence: "Customer interview",
  });
  await patch(page, api + "/products/" + input.productId, {
    aliases: ["Beacon Lite"],
    exclusions: ["Beacon Street"],
    evidence: "Site heading",
  });
  const suggestion = await post(page, api + "/competitors", {
    ...rival,
    confirmed: false,
  });
  expect(suggestion.confirmed).toBe(false);
  const confirmed = await patch(
    page,
    api + "/competitors/" + suggestion.id,
    rival,
  );
  expect(confirmed).toMatchObject({ id: suggestion.id, confirmed: true });
  const providers = await read(page, api + "/providers");
  const { targetId, connectionId } = providers.automation.onboarding;
  const ledger = (await read(page, api + "/products"))[1];
  const variation = {
    count: 20,
    productId: ledger.id,
    buyerId: input.buyerId,
    topicId: input.topicId,
  };
  const quote = await post(page, api + "/quotes", {
    purpose: "onboarding",
    variation,
    targetIds: [targetId],
    connectionId,
    markets: [input.market],
    language: input.language,
    repeats: 1,
    inputTokens: 8192,
    outputTokens: 3072,
    retries: 0,
    judgment: false,
    rendering: false,
  });
  expect(quote).toMatchObject({
    eligible: 1,
    planned: 1,
    currency: "USD",
    products: [ledger.name],
    plan: { variation, funding: "customer" },
  });
  const { price } = quote.targets[0];
  const total =
    Math.ceil((price.input * 8192) / 1_000_000) +
    Math.ceil((price.output * 3072) / 1_000_000) +
    price.observation;
  expect(total).toBeGreaterThan(0);
  expect(quote.cost.total).toBe(total);
  expect(
    (await read(page, api + "/quotes/" + quote.id)).plan.variation,
  ).toEqual(variation);
  expect(await read(page, api + "/checks")).toEqual([]);

  const draft = {
    ...input,
    text: discovery,
    specificity: "mid",
    intent: "Find tools",
  };
  const first = await post(page, api + "/prompts", draft);
  expect(first).toMatchObject({
    status: "draft",
    kind: "discovery",
    specificity: "mid",
  });
  const duplicate = await page.request.post(api + "/prompts", {
    headers,
    data: draft,
  });
  expect(duplicate.status()).toBe(409);
  expect(await duplicate.json()).toMatchObject({ code: "DUPLICATE_QUESTION" });
  const csv = [
    "text,product,buyer,topic,market,language,journey,intent,targetUrl,evidence",
    `"${comparison}",Ledger,Finance teams,Budgeting,Canada,en,decision,Compare,${website}ledger,"Email, Apr 2"`,
    `"${branded}",Beacon,Founders,Budgeting,India,en,consideration,Assess,${website}beacon,Sales`,
    `"${comparison}",Ledger,Finance teams,Budgeting,Canada,en,decision,Compare,${website}ledger,Email`,
  ].join("\r\n");
  const catalog = await read(page, api + "/library");
  const preview = JSON.parse(
    execFileSync(
      "bun",
      [
        "--no-env-file",
        "-e",
        `
    import { classifyQuestion, previewQuestions, questionTemplate, questionVariant } from "@repo/contracts";
    const { csv, catalog, draft, constraint } = JSON.parse(await Bun.stdin.text());
    const template = questionTemplate("comparison", catalog.products[0].name,
      catalog.buyers.find(({id}) => id === draft.buyerId).name, catalog.topics[0].name,
      catalog.competitors[0].name);
    process.stdout.write(JSON.stringify({
      template, kind: classifyQuestion(template, catalog),
      variant: questionVariant(draft.text, constraint),
      rows: previewQuestions(csv, catalog, draft)
    }));
  `,
      ],
      {
        cwd: apiDirectory,
        env: { PATH: env.PATH },
        encoding: "utf8",
        input: JSON.stringify({ csv, catalog, draft, constraint }),
      },
    ),
  );
  expect(preview.template).toContain("Beacon and Southbank");
  expect(preview.kind).toBe("comparison");
  expect(preview.variant).toContain(constraint);
  await post(page, api + "/prompts", {
    ...draft,
    text: preview.variant,
    constraints: constraint,
    source: "variant",
    track: "experiment",
  });
  expect(preview.rows).toMatchObject([
    { duplicate: false, kind: "comparison", error: null },
    { duplicate: false, kind: "branded", error: null },
    { duplicate: true, kind: "comparison", error: null },
  ]);
  const questions = preview.rows.flatMap(
    (row: { duplicate: boolean; question: object }) =>
      row.duplicate ? [] : [row.question],
  );
  expect(await post(page, api + "/prompts/import", { questions })).toEqual({
    imported: 2,
    duplicates: 0,
  });
  const drafts: Prompt[] = await read(page, api + "/prompts");
  expect(drafts).toHaveLength(4);
  expect(drafts.every((prompt) => prompt.status === "draft")).toBe(true);
  await review(page, api, drafts, "approved");
  const saved = await post(page, api + "/saved-views", {
    name: "Finance buyers",
    filters: { buyerId: finance.id },
  });
  await openArchive(page, dashboard);
  await expect(question(page, comparison)).toContainText(
    /approved · comparison/,
  );
  await expect(question(page, discovery)).toContainText(/approved · discovery/);
  await expect(question(page, branded)).toContainText(/approved · branded/);
  await expect(
    page.getByRole("checkbox", { name: "Select this page" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Generated variants" }).click();
  await expect(question(page, preview.variant)).toContainText("experiment");
  await page.getByRole("link", { name: "Buyer questions" }).click();
  await expect(question(page, discovery)).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search prompts" })
    .fill(finance.name);
  await expect(question(page, comparison)).toBeVisible();
  await expect(question(page, discovery)).toHaveCount(0);
  await page.reload();
  expect(await read(page, api + "/saved-views")).toEqual([saved]);
  await openArchive(page, dashboard, saved.filters);
  await expect(question(page, comparison)).toContainText(/approved/i);
  await expect(question(page, discovery)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await fitsPhone(page);

  const state = await read(page, api + "/library");
  expect(state.hostname).toBe("northstar.invalid");
  expect(state.products).toMatchObject([
    {
      name: "Beacon",
      aliases: ["Beacon Lite"],
      exclusions: ["Beacon Street"],
      evidence: "Site heading",
    },
    { name: "Ledger" },
  ]);
  expect(state.buyers).toHaveLength(2);
  expect(state.prompts).toHaveLength(4);
  expect(state.prompts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: discovery,
        productId: state.products[0].id,
        kind: "discovery",
        market: "India",
        source: "manual",
      }),
      expect.objectContaining({
        text: comparison,
        productId: state.products[1].id,
        kind: "comparison",
        market: "Canada",
        evidence: "Email, Apr 2",
        source: "csv",
      }),
      expect.objectContaining({
        text: branded,
        kind: "branded",
        source: "csv",
      }),
      expect.objectContaining({
        constraints: constraint,
        source: "variant",
        track: "experiment",
      }),
    ]),
  );
  expect(state).not.toHaveProperty("providerSearches");
  for (const prompt of state.prompts) {
    expect(prompt.status).toBe("approved");
    expect(prompt).not.toHaveProperty("providerSearches");
  }
  const set = await post(page, api + "/prompt-sets", {});
  expect(set.questions).toHaveLength(3);
  for (const prompt of set.questions) expect(prompt.track).toBe("monitoring");
  const filtered = drafts.filter(
    (item) => item.buyerId === saved.filters.buyerId,
  );
  expect(filtered).toHaveLength(1);
  await review(page, api, filtered, "archived");
  await page.reload();
  await expect(question(page, comparison)).toContainText(/archived/i);
  await review(page, api, filtered, "draft");
  await page.reload();
  await expect(question(page, comparison)).toContainText(/draft/i);
  await expect(
    await page.request.delete(api + "/saved-views/" + saved.id, { headers }),
  ).toBeOK();
  expect(await read(page, api + "/saved-views")).toEqual([]);
  await openArchive(page, dashboard);
  await expect(question(page, discovery)).toContainText(/approved/i);
});

async function baseQuestion(page: Page, api: string) {
  const products = await read(page, api + "/products");
  const { id: buyerId } = await post(page, api + "/buyers", buyer);
  const { id: topicId } = await post(page, api + "/topics", topic);
  return {
    productId: products[0].id,
    targetUrl: website + "beacon",
    buyerId,
    topicId,
    language: "en",
    market: "India",
    journey: "consideration",
    intent: "Compare options",
    constraints: "",
    source: "manual",
    track: "monitoring",
    evidence: "Sales call",
  };
}

test("the import endpoint handles 100 rows atomically and skips duplicates on replay", async ({
  page,
  project: { api },
}) => {
  const input = await baseQuestion(page, api);
  const path = api + "/prompts/import";
  const rows = Array.from({ length: 99 }, (_, i) => ({
    ...input,
    text: `Which tools support shared budgets for ${i + 1} people?`,
    evidence: "Sales interview. ".repeat(30),
  }));
  const questions = [...rows, rows[0]];
  const oversized = await page.request.post(path, {
    headers,
    data: { questions: [...questions, questions[0]] },
  });
  expect(oversized.status()).toBe(400);
  expect(await read(page, api + "/prompts")).toEqual([]);
  expect(await post(page, path, { questions })).toEqual({
    imported: 99,
    duplicates: 1,
  });
  expect(await post(page, path, { questions })).toEqual({
    imported: 0,
    duplicates: 100,
  });
  const saved = await read(page, api + "/prompts");
  expect(saved).toHaveLength(99);
  for (const row of saved)
    expect(row).toMatchObject({ source: "csv", status: "draft", revision: 1 });
});

test("new revisions and paused questions leave the first approved set unchanged", async ({
  page,
  project: { api, dashboard },
}) => {
  test.setTimeout(60_000);
  const input = await baseQuestion(page, api);
  const competitor = await post(page, api + "/competitors", rival);
  const first = await post(page, api + "/prompts", {
    ...input,
    text: discovery,
  });
  const second = await post(page, api + "/prompts", {
    ...input,
    text: comparison,
    productId: (await read(page, api + "/products"))[1].id,
    targetUrl: website + "ledger",
  });
  await post(page, api + "/prompts/review", {
    items: [first, second].map(({ id, revision }) => ({ id, revision })),
    status: "approved",
  });
  const firstSet = await post(page, api + "/prompt-sets", {});
  expect(firstSet).toMatchObject({ version: 1, count: 2 });
  const [summary] = await read(page, api + "/prompt-sets");
  const original = await read(page, api + "/prompt-sets/" + summary.id);
  expect(original.questions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: discovery,
        targetUrl: website + "beacon",
      }),
      expect.objectContaining({
        text: comparison,
        targetUrl: website + "ledger",
      }),
    ]),
  );
  await patch(page, api + "/competitors/" + competitor.id, {
    ...rival,
    aliases: ["Wharf"],
  });
  const revised = "Which tools support shared budgets for ten people?";
  const edited = await patch(page, api + "/prompts/" + first.id, {
    ...input,
    revision: first.revision,
    text: revised,
    targetUrl: website + "teams",
  });
  expect(edited).toMatchObject({ id: first.id, revision: 2, status: "draft" });
  await openArchive(page, dashboard);
  await expect(question(page, revised)).toContainText(/draft/i);
  const stale = await page.request.post(api + "/prompts/review", {
    headers,
    data: {
      items: [{ id: first.id, revision: first.revision }],
      status: "approved",
    },
  });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "STALE_REVISION" });
  await review(page, api, [edited], "approved");
  expect(
    await read(page, api + "/prompts/" + first.id + "/history"),
  ).toMatchObject([
    { question: { text: revised, revision: 2, status: "approved" } },
    { question: { text: revised, revision: 2, status: "draft" } },
    { question: { text: discovery, revision: 1, status: "approved" } },
    { question: { text: discovery, revision: 1, status: "draft" } },
  ]);
  await review(page, api, [second], "paused");
  await page.reload();
  await expect(question(page, revised)).toContainText(/approved/i);
  await expect(question(page, revised)).toContainText(website + "teams");
  await expect(question(page, comparison)).toContainText(/paused/i);
  const secondSet = await post(page, api + "/prompt-sets", {});
  expect(secondSet).toMatchObject({ version: 2, count: 1 });
  const sets = await read(page, api + "/prompt-sets");
  expect(sets).toHaveLength(2);
  const next = sets.find((set: { version: number }) => set.version === 2);
  expect(await read(page, api + "/prompt-sets/" + next.id)).toMatchObject({
    count: 1,
    context: { competitors: [{ aliases: ["Wharf"] }] },
    questions: [
      {
        id: first.id,
        revision: 2,
        text: revised,
        targetUrl: website + "teams",
      },
    ],
  });
  expect(original.context.competitors[0].aliases).toEqual(["Harbor"]);
  expect(await read(page, api + "/prompt-sets/" + summary.id)).toEqual(
    original,
  );
});

test("viewers can inspect only assigned libraries and cannot write", async ({
  page,
  browser,
  project: { api, path, projectId, dashboard },
}) => {
  const input = await baseQuestion(page, api);
  const prompt = await post(page, api + "/prompts", {
    ...input,
    text: discovery,
  });
  const other = await post(page, path + "/projects", { name: "Private" });
  const viewer = await browser.newPage({ baseURL });
  try {
    await withSession(viewer.context(), async ({ user }) => {
      expect((await viewer.request.get(api + "/library")).status()).toBe(404);
      const invitation = await post(page, path + "/invitations", {
        email: user.email,
        role: "viewer",
        projectIds: [projectId],
      });
      await post(viewer, "/api/v1/invitations/accept", invitation);
      await viewer.goto(dashboard + "&view=library");
      await expect(viewer).toHaveURL(dashboard.replace("/dashboard", "/queue"));
      await openArchive(viewer, dashboard);
      await expect(question(viewer, discovery)).toBeVisible();
      await expect(button(viewer, "Edit")).toHaveCount(0);
      await expect(button(viewer, "Add buyer")).toHaveCount(0);
      await expect(
        viewer.getByRole("checkbox", { name: "Select this page" }),
      ).toHaveCount(0);
      expect(await read(viewer, api + "/library")).toMatchObject({
        buyers: [buyer],
        prompts: [{ text: discovery }],
      });
      const forbidden = await viewer.request.post(api + "/prompts/review", {
        headers,
        data: {
          items: [{ id: prompt.id, revision: prompt.revision }],
          status: "approved",
        },
      });
      expect(forbidden.status()).toBe(403);
      const hidden = await viewer.request.get(
        path + "/projects/" + other.id + "/library",
      );
      expect(hidden.status()).toBe(404);
      expect(await read(page, api + "/prompts")).toEqual([prompt]);
    });
  } finally {
    await viewer.close();
  }
});
