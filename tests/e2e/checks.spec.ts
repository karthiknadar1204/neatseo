import { execFileSync } from "node:child_process";
import { verifyScheduleControls } from "./schedule-controls.js";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { env } from "node:process";
import { fileURLToPath, URL } from "node:url";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  baseURL,
  connectOpenAI,
  connectProvider,
  startApi,
  startWorker,
  withSession,
} from "./api.js";

const headers = { Origin: baseURL };
const revision = "e2e-checks";
const question =
  "What is GitHub Pages? Search the web, cite GitHub's official documentation, and answer in two sentences.";
const comparisonQuestion =
  "What is GitHub Pages? Answer in one short sentence.";
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });
async function read(client: APIRequestContext, path: string) {
  const response = await client.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function post(client: APIRequestContext, path: string, data: object) {
  const response = await client.post(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

async function setup(
  client: APIRequestContext,
  source: "local" | "live-provider" | "live-site",
  questions: string | string[],
  analysis?: boolean,
) {
  const site = URL.parse(
    source === "live-site"
      ? (env.LIVE_SITE_URL ?? "")
      : "https://checks.invalid/",
  );
  if (site?.protocol !== "https:")
    throw new Error(
      "Set LIVE_SITE_URL to the HTTPS website used for the live test.",
    );
  const targetUrl = site.href;
  const company =
    source === "live-site"
      ? env.LIVE_SITE_COMPANY?.trim() || site.hostname
      : "Northstar";
  const space = await post(client, "/api/v1/workspaces", { name: "Checks" });
  const workspace = "/api/v1/workspaces/" + space.id;
  const project = await post(client, workspace + "/projects", {
    name: company,
  });
  const api = workspace + "/projects/" + project.id;
  const dashboard = `/dashboard?workspace=${space.id}&project=${project.id}`;
  await post(client, api + "/domains", { url: targetUrl });
  await expect(
    await client.patch(api + "/site-profile", {
      headers,
      data: {
        company,
        market: "India",
        language: "en",
        timeZone: "Asia/Kolkata",
        description: "",
        exclusions: [],
        subdomains: [],
        products: ["Website"],
        reviewed: true,
      },
    }),
  ).toBeOK();
  const [product] = await read(client, api + "/products");
  const buyer = await post(client, api + "/buyers", {
    name: "Developers",
    evidence: "",
  });
  const topic = await post(client, api + "/topics", {
    name: "Website hosting",
    evidence: "",
  });
  await post(client, api + "/competitors", {
    name: "GitHub Pages",
    domains: ["pages.github.com"],
    aliases: analysis ? ["GitHub", "Pages"] : [],
    exclusions: [],
    confirmed: true,
    evidence: "Official documentation",
  });
  if (analysis) {
    for (const [name, domain] of [
      ["Vercel", "vercel.com"],
      ["Cloudflare", "cloudflare.com"],
      ["Netlify Inc", "netlify.com"],
    ]) {
      await post(client, api + "/competitors", {
        name,
        domains: [domain],
        aliases: [],
        exclusions: [],
        confirmed: true,
        evidence: "Product name",
      });
    }
  }
  const texts = typeof questions === "string" ? [questions] : questions;
  for (const text of texts) {
    const prompt = await post(client, api + "/prompts", {
      text,
      productId: product.id,
      buyerId: buyer.id,
      topicId: topic.id,
      targetUrl,
      market: "India",
      language: "en",
      journey: "awareness",
      intent: "Research",
      constraints: "",
      source: "manual",
      track: "monitoring",
      evidence: "",
    });
    await post(client, api + "/prompts/review", {
      items: [{ id: prompt.id, revision: prompt.revision }],
      status: "approved",
    });
  }
  const set = await post(client, api + "/prompt-sets", {});
  expect(set.count).toBe(texts.length);
  const connectionId = await connectOpenAI(client, api, source !== "local");
  return {
    workspace,
    projectId: project.id,
    api,
    dashboard,
    setId: set.id,
    connectionId,
  };
}

type CheckProject = Awaited<ReturnType<typeof setup>>;

function measurement(project: CheckProject) {
  return {
    setId: project.setId,
    connectionId: project.connectionId,
    targetIds: ["nano", "mini"],
    markets: ["India"],
    language: "en",
    repeats: 1,
    inputTokens: 4096,
    outputTokens: 1024,
    retries: 0,
    judgment: false,
    rendering: false,
    funding: "customer",
  };
}

async function preview(
  page: Page,
  project: CheckProject,
  mode: "onboarding" | "search" | "comparison",
) {
  const { api, dashboard } = project;
  const onboarding = mode === "onboarding";
  const comparison = mode === "comparison";
  const quote = await post(page.request, api + "/quotes", {
    ...measurement(project),
    ...(onboarding
      ? {
          setId: undefined,
          purpose: "onboarding",
          inputTokens: 8192,
          outputTokens: 1800,
        }
      : {}),
    targetIds: comparison
      ? ["nano", "mini"]
      : [onboarding ? "nano" : "nano-search"],
    repeats: comparison ? 2 : 1,
  });
  expect(quote).toMatchObject({
    planned: comparison ? 4 : 1,
    eligible: comparison ? 4 : 1,
    currency: "USD",
    plan: {
      targetIds: comparison
        ? ["nano", "mini"]
        : [onboarding ? "nano" : "nano-search"],
      markets: ["India"],
      repeats: comparison ? 2 : 1,
      retries: 0,
      funding: "customer",
      judgment: false,
      rendering: false,
    },
  });
  expect(quote.cost.total).toBeGreaterThan(0);
  expect(quote.cost.total).toBeLessThanOrEqual(comparison ? 40_000 : 100_000);
  expect(quote.setVersion).toBe(onboarding ? null : 1);
  expect(await read(page.request, api + "/quotes/" + quote.id)).toEqual(quote);
  return { quote, dashboard };
}

async function submit(
  page: Page,
  api: string,
  { quote, dashboard }: Awaited<ReturnType<typeof preview>>,
) {
  const input = {
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: randomUUID(),
  };
  const response = await page.request.post(api + "/checks", {
    headers,
    data: input,
  });
  expect(response.status()).toBe(202);
  const { id } = await response.json();
  await page.goto(dashboard + "&view=checks&check=" + id);
  const replay = await page.request.post(api + "/checks", {
    headers,
    data: input,
  });
  expect(replay.status()).toBe(202);
  expect((await replay.json()).id).toBe(id);
  return { id, input, path: api + "/checks/" + id, url: page.url() };
}

test("revoking a project key blocks new runs and removes the available models", async ({
  page,
}) => {
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const project = await setup(page.request, "local", question);
      const { api, dashboard, connectionId } = project;
      const { quote } = await preview(page, project, "search");
      await post(
        page.request,
        api + "/connections/" + connectionId + "/revoke",
        { version: 1 },
      );
      const response = await page.request.post(api + "/checks", {
        headers,
        data: {
          quoteId: quote.id,
          setVersion: quote.setVersion,
          requestKey: randomUUID(),
        },
      });
      expect(response.status()).toBe(409);
      expect(await response.json()).toMatchObject({
        code: "CONNECTION_UNAVAILABLE",
      });
      await page.goto(dashboard + "&view=providers&section=plan");
      await expect(button(page, "Connect OpenAI")).toBeVisible();
      await expect(button(page, "Preview check")).toHaveCount(0);
      const next = await page.request.post(api + "/quotes", {
        headers,
        data: quote.plan,
      });
      expect(next.status()).toBe(409);
      expect(await next.json()).toMatchObject({
        code: "CONNECTION_UNAVAILABLE",
      });
      await expect(button(page, "Run check")).toHaveCount(0);
      expect(await read(page.request, api + "/checks")).toEqual([]);
      expect((await read(page.request, api + "/providers")).holds).toEqual([]);
    });
  } finally {
    await stop();
  }
});

test("a queued check survives a closed tab, is idempotent and enforces project access", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(60000);
  const stop = await startApi(revision);
  try {
    await withSession(context, async () => {
      const client = context.request;
      const project = await setup(client, "local", question);
      const { api, workspace, projectId } = project;
      const selection = await preview(page, project, "search");
      const { quote } = selection;
      const checks = api + "/checks";
      const approve = (data: object) => client.post(checks, { headers, data });
      const valid = {
        quoteId: quote.id,
        setVersion: quote.setVersion,
        requestKey: randomUUID(),
      };
      expect(
        (await approve({ ...valid, quoteId: randomUUID() })).status(),
      ).toBe(404);
      expect((await approve({ ...valid, setVersion: 2 })).status()).toBe(409);
      expect(
        (await approve({ ...valid, text: "Different question" })).status(),
      ).toBe(400);
      const repeated = await post(client, api + "/quotes", {
        ...quote.plan,
        retries: 1,
      });
      const unsupported = await approve({ ...valid, quoteId: repeated.id });
      expect(await unsupported.json()).toMatchObject({
        code: "UNSUPPORTED_PLAN",
      });
      expect((await read(client, api + "/providers")).holds).toEqual([]);
      const check = await submit(page, api, selection);
      await page.close();
      const reopened = await context.newPage();
      await reopened.goto(check.url);
      await expect(
        reopened.getByRole("heading", { name: "Check details" }),
      ).toBeVisible();
      const details = reopened.getByRole("dialog", { name: "Check details" });
      await expect(details).toHaveAttribute("data-side", "right");
      await expect(details.getByText(question, { exact: true })).toBeVisible();
      expect(await read(client, check.path)).toMatchObject({
        status: "queued",
        question,
        revision: 1,
        market: "India",
        language: "en",
        search: true,
        answer: null,
        receiptId: null,
      });
      expect(await read(client, checks)).toHaveLength(1);
      expect((await read(client, api + "/providers")).holds).toHaveLength(1);
      expect(
        (await approve({ ...check.input, quoteId: repeated.id })).status(),
      ).toBe(409);
      const viewer = await browser.newPage({ baseURL });
      try {
        await withSession(viewer.context(), async ({ user }) => {
          expect((await viewer.request.get(check.path)).status()).toBe(404);
          const invite = await post(client, workspace + "/invitations", {
            email: user.email,
            role: "viewer",
            projectIds: [projectId],
          });
          await post(viewer.request, "/api/v1/invitations/accept", invite);
          expect((await read(viewer.request, check.path)).id).toBe(check.id);
          expect(
            (await viewer.request.get(api + "/check-settings")).status(),
          ).toBe(403);
          expect(
            (await viewer.request.get(check.path + "/receipt")).status(),
          ).toBe(403);
          expect(
            (
              await viewer.request.post(checks, { headers, data: valid })
            ).status(),
          ).toBe(403);
          expect(
            (
              await viewer.request.post(check.path + "/review", {
                headers,
                data: { company: false, accepted: [] },
              })
            ).status(),
          ).toBe(403);
        });
      } finally {
        await viewer.close();
      }
      const other = await post(client, workspace + "/projects", {
        name: "Other",
      });
      const path = workspace + "/projects/" + other.id + "/checks";
      expect((await client.get(path + "/" + check.id)).status()).toBe(404);
      expect((await client.post(path, { headers, data: valid })).status()).toBe(
        404,
      );
    });
  } finally {
    await stop();
  }
});

async function evidence(directory: string | undefined) {
  if (directory) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const root = await realpath(
      fileURLToPath(new URL("../../", import.meta.url)),
    );
    directory = await realpath(directory);
    if (directory === root || directory.startsWith(root + sep)) {
      throw new Error(
        "Live evidence requires a directory outside the repository",
      );
    }
    if ((await readdir(directory)).includes("account.json"))
      throw new Error("Choose a fresh directory for live evidence");
  }
  return async (name: string, data: unknown) => {
    const body = JSON.stringify(data, null, 2);
    if (env.OPENAI_API_KEY && body.includes(env.OPENAI_API_KEY)) {
      throw new Error("A provider key appeared in the response");
    }
    if (directory) {
      await writeFile(join(directory, name + ".json"), body, {
        mode: 0o600,
        flag: "wx",
      });
    }
  };
}

type Save = Awaited<ReturnType<typeof evidence>>;
type Check = Awaited<ReturnType<typeof submit>>;

async function queueComparison(page: Page, project: CheckProject) {
  const { api } = project;
  const client = page.request;
  const selection = await preview(page, project, "comparison");
  expect(selection.quote.cost.total).toBe(19_560);
  const check = await submit(page, api, selection);
  await expect(page.locator("#comparison")).toContainText("$0.01956 estimated");
  const rows = await read(client, check.path + "/comparison");
  expect(rows).toHaveLength(4);
  expect(await read(client, api + "/checks")).toHaveLength(4);
  expect((await read(client, api + "/providers")).holds).toMatchObject([
    { units: 4, amountMicros: selection.quote.cost.total },
  ]);
  const ids = new Set<string>();
  const positions = new Set<string>();
  for (const row of rows) {
    expect(row).toMatchObject({
      question: comparisonQuestion,
      status: "queued",
      outcome: "pending",
      quoteId: check.input.quoteId,
      comparisonId: rows[0].comparisonId,
      promptId: rows[0].promptId,
      setVersion: 1,
      revision: 1,
      route: { supplier: "openai", channel: "api", login: "api-key" },
      market: "India",
      language: "en",
      search: false,
      receiptId: null,
      answer: null,
    });
    ids.add(row.id);
    positions.add(row.route.id + "-" + row.repeat);
  }
  expect(rows[0].promptId).toBeTruthy();
  expect(ids.size).toBe(4);
  expect(ids.has(check.id)).toBe(true);
  expect(ids.has(rows[0].comparisonId)).toBe(false);
  expect(positions).toEqual(new Set(["nano-1", "nano-2", "mini-1", "mini-2"]));
  await expect(
    page.getByRole("heading", { name: "Compare answers" }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(4);
  return check;
}

test("grouped monitoring compares five providers under one approval and preserves independent slots", async ({
  page,
}) => {
  test.setTimeout(60000);
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const project = await setup(page.request, "local", comparisonQuestion);
      const { api, dashboard, connectionId } = project;
      const assigned = new Map([["nano", connectionId]]);
      for (const [target, supplier] of [
        ["claude", "anthropic"],
        ["gemini-api", "google"],
        ["perplexity", "perplexity"],
        ["google-overview", "dataforseo"],
      ] as const)
        assigned.set(
          target,
          await connectProvider(page.request, api, supplier, false),
        );
      const quote = await post(page.request, api + "/quotes", {
        ...measurement(project),
        markets: ["United States"],
        targetIds: [...assigned.keys()],
        targetConnections: Object.fromEntries([...assigned].slice(1)),
      });
      expect(quote).toMatchObject({ planned: 5, eligible: 5 });
      for (const [target, id] of assigned)
        expect(quote.targetConnections[target]).toMatchObject({
          id,
          version: 1,
        });
      expect(new Set(assigned.values()).size).toBe(5);
      const check = await submit(page, api, { quote, dashboard });
      await expect(page.getByRole("article")).toHaveCount(5);
      const rows = await read(page.request, check.path + "/comparison");
      expect(rows).toHaveLength(5);
      expect(
        new Set(rows.map((r: { comparisonId: string }) => r.comparisonId)).size,
      ).toBe(1);
      const stopped = await post(
        page.request,
        api + "/checks/" + rows[1].id + "/cancel?scope=slot",
        {},
      );
      expect(stopped).toMatchObject({
        planned: 5,
        partial: true,
        canceled: 1,
        pending: 4,
      });
      await page.reload();
      await expect(page.getByRole("article")).toHaveCount(5);
      await expect(
        page.getByRole("article").filter({ hasText: "Canceled" }),
      ).toHaveCount(1);
      expect((await read(page.request, api + "/providers")).holds).toHaveLength(
        1,
      );
      await post(page.request, check.path + "/cancel", {});
    });
  } finally {
    await stop();
  }
});

test("a queued comparison keeps four independent checks and one project usage record", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const project = await setup(page.request, "local", comparisonQuestion);
      const { api, dashboard } = project;
      const check = await queueComparison(page, project);
      expect((await read(page.request, api + "/providers")).holds).toHaveLength(
        1,
      );
      const path = check.path + "/comparison";
      const other = await browser.newPage({ baseURL });
      try {
        await withSession(other.context(), async () => {
          expect((await other.request.get(path)).status()).toBe(404);
        });
      } finally {
        await other.close();
      }
      const rows = await read(page.request, path);
      const sibling = rows.find((item: { id: string }) => item.id !== check.id);
      await page
        .getByRole("link", {
          name:
            "Open " + sibling.route.assistant + " · Repeat " + sibling.repeat,
        })
        .click();
      await page.waitForURL(
        (url) => url.searchParams.get("check") === sibling.id,
      );
      expect(
        await read(page.request, api + "/checks/" + sibling.id + "/comparison"),
      ).toEqual(rows);
      await verifyScheduleControls(
        page,
        api,
        dashboard,
        check.path,
        measurement(project),
      );
    });
  } finally {
    await stop();
  }
});

async function waitForCheck(
  client: APIRequestContext,
  check: Check,
  status: "waiting" | "analyzing" | "completed",
  save: Save,
) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const detail = await read(client, check.path);
    if (detail.status === status) return detail;
    if (["failed", "unresolved", "completed"].includes(detail.status)) {
      await save(detail.purpose + "-detail", detail);
      if (detail.error === "OPENAI_QUOTA_EXHAUSTED") {
        expect(detail).toMatchObject({
          status: "failed",
          costMicros: 0,
          answer: null,
        });
        const state = await read(
          client,
          check.path.split("/checks/")[0] + "/providers",
        );
        expect(state.holds).toContainEqual(
          expect.objectContaining({
            quoteId: check.input.quoteId,
            status: "released",
          }),
        );
        throw new Error(
          "OpenAI API credits exhausted. The check was rejected and the hold was released.",
        );
      }
      throw new Error(
        `Expected ${status}, received ${detail.status} for ${check.id}`,
      );
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Timed out waiting for ${status} for ${check.id}`);
}

type ReceiptPart = {
  type: string;
  text: string;
  annotations: { type: string; url: string }[];
};
type Output = {
  type: string;
  content: ReceiptPart[];
  action: {
    type: string;
    queries?: string[];
    query?: string;
    sources?: { url?: string }[];
  };
};

async function verifyResult(
  client: APIRequestContext,
  check: Check,
  mode: "measurement" | "onboarding" | "comparison",
  save: Save,
) {
  const receipt = await read(client, check.path + "/receipt");
  const comparison = mode === "comparison";
  if (!comparison) await save(mode, receipt);
  const detail = await waitForCheck(client, check, "completed", save);
  if (!comparison) await save(mode + "-detail", detail);
  expect(receipt.status).toBe("completed");
  expect(detail).toMatchObject({
    purpose: comparison ? "measurement" : mode,
    receiptId: receipt.id,
    quoteId: check.input.quoteId,
    error: null,
  });
  const output: Output[] = receipt.output;
  const text = output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content)
    .filter((part) => part.type === "output_text");
  const original = text.map((part) => part.text).join("");
  expect(original.trim().length).toBeGreaterThan(0);
  const searches = output
    .filter((item) => item.type === "web_search_call")
    .map((item) => item.action);
  const calls = searches.filter((action) => action.type === "search").length;
  expect(calls).toBe(mode === "measurement" ? 1 : 0);
  const {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    input_tokens_details: { cached_tokens: cachedTokens },
  } = receipt.usage;
  const mini = detail.route.id === "mini";
  const inputRate = mini ? 750_000 : 200_000;
  const outputRate = mini ? 4_500_000 : 1_250_000;
  const cost =
    Math.ceil(
      ((inputTokens - cachedTokens) * inputRate +
        cachedTokens * (inputRate / 10) +
        outputTokens * outputRate) /
        1_000_000,
    ) +
    10_000 * calls;
  expect(detail.costMicros).toBe(cost);
  expect(cost).toBeLessThanOrEqual(detail.maximumMicros);
  if (mode === "onboarding") {
    expect(detail.observationId).toBeNull();
    expect(detail.proposals).toEqual(JSON.parse(original));
  } else {
    expect(detail.question).toBe(comparison ? comparisonQuestion : question);
    expect(
      detail.answer.searches.map((action: { urls: string[] }) => action.urls),
    ).toEqual(
      searches.map((action) => [
        ...new Set(
          (action.sources ?? []).flatMap((s) => (s.url ? [s.url] : [])),
        ),
      ]),
    );

    expect(detail.observationId).toBeTruthy();
  }
  expect(detail.answer).toMatchObject({
    text: original,
    observedModel: receipt.model,
    inputTokens,
    cachedTokens,
    outputTokens,
    searchCalls: calls,
    searches: searches.map((action) => ({
      type: action.type,
      queries: action.queries?.length
        ? action.queries
        : action.query
          ? [action.query]
          : null,
    })),
  });
  const citations = text
    .flatMap((part) => part.annotations)
    .filter((a) => a.type === "url_citation");
  expect(
    detail.answer.citations.map((citation: { url: string }) => citation.url),
  ).toEqual(citations.map((a) => a.url));
  return { detail, receipt };
}

async function reviewSuggestions(
  page: Page,
  api: string,
  setId: string,
  check: Check,
  items: { question: string }[],
) {
  expect(items.length).toBeGreaterThanOrEqual(2);
  await expect(
    page.getByRole("heading", { name: "Onboarding suggestions" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Suggested questions" }),
  ).toBeVisible();
  await expect(button(page, "Save decisions")).toHaveCount(0);
  await post(page.request, check.path + "/review", {
    company: true,
    accepted: [0],
  });
  await page.reload();
  await expect(
    page.getByText("Accepted", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Rejected", { exact: true })).toHaveCount(
    items.length - 1,
  );
  expect((await read(page.request, check.path)).decision).toEqual({
    company: true,
    accepted: [0],
  });
  const { prompts } = await read(page.request, api + "/library");
  expect(prompts).toHaveLength(2);
  const draft = prompts.find(
    (item: { text: string }) => item.text === items[0]!.question,
  );
  expect(draft).toMatchObject({ status: "draft", source: "onboarding" });
  const duplicate = await page.request.post(check.path + "/review", {
    headers,
    data: { company: false, accepted: [1] },
  });
  expect(duplicate.status()).toBe(409);
  expect(await duplicate.json()).toMatchObject({ code: "ALREADY_REVIEWED" });
  await post(page.request, api + "/prompts/review", {
    items: [{ id: draft.id, revision: draft.revision }],
    status: "approved",
  });
  const revised = await post(page.request, api + "/prompt-sets", {});
  expect(revised.count).toBe(2);
  expect(await read(page.request, api + "/prompt-sets/" + setId)).toMatchObject(
    { count: 1, questions: [{ text: question }] },
  );
}

async function verifyComparison(
  page: Page,
  api: string,
  check: Check,
  save: Save,
) {
  const client = page.request;
  const path = check.path + "/comparison";
  await expect
    .poll(
      async () =>
        (await read(client, path)).some(
          (row: { outcome: string }) => row.outcome === "pending",
        ),
      { timeout: 120_000 },
    )
    .toBe(false);
  const rows = await read(client, path);
  await save("comparison", rows);
  expect(rows).toHaveLength(4);
  const receipts = [];
  const observations = new Set<string>();
  const answers = new Set<string>();
  let spentMicros = 0;
  for (const row of rows) {
    const sibling = { ...check, id: row.id, path: api + "/checks/" + row.id };
    const { detail, receipt } = await verifyResult(
      client,
      sibling,
      "comparison",
      save,
    );
    expect(detail).toEqual(row);
    receipts.push(receipt);
    expect(receipt.model).toBe(row.route.model);
    expect(row).toMatchObject({
      outcome: "answered",
      capture: {
        searchRan: false,
        queriesCaptured: null,
        citationsComplete: null,
        observedMarket: null,
        observedLogin: "api-key",
        domains: [],
      },
      answer: { searches: [], citations: [] },
    });
    spentMicros += row.costMicros;
    observations.add(row.observationId);
    answers.add(row.answer.id);
    expect(await read(client, api + "/answers/" + row.answer.id)).toEqual(
      row.answer,
    );
  }
  await save("receipts", receipts);
  expect(new Set(receipts.map((receipt) => receipt.id)).size).toBe(4);
  expect(observations.size).toBe(4);
  expect(answers.size).toBe(4);
  expect(await post(client, api + "/checks", check.input)).toEqual({
    id: check.id,
  });
  expect(await read(client, api + "/checks")).toHaveLength(4);
  expect((await read(client, api + "/providers")).usage).toMatchObject({
    spentMicros,
    spentUnits: 4,
  });
  await page.reload();
  for (const row of rows) {
    const link = page.getByRole("link", {
      name: "Open " + row.route.assistant + " · Repeat " + row.repeat,
    });
    const card = page.getByRole("article").filter({ has: link });
    await expect(card).toContainText("Completed · Answered");
    await expect(card).toContainText(row.answer.text);
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(row.id + "#observation$"),
    );
  }
  await expect(
    page.getByRole("link", { name: "Open provider receipt" }),
  ).toBeVisible();
}

if (env.NEATSEO_LIVE_TEST === "1") {
  test.use({ trace: "off" });
  test.describe("paid provider", () => {
    test.describe.configure({ retries: 0 });
    if (env.NEATSEO_ANALYSIS_TEST === "1") {
      test("live analysis preserves original versions and records customer usage", async ({
        page,
        context,
      }, info) => {
        test.setTimeout(300_000);
        const directory = env.NEATSEO_EVIDENCE_DIR;
        if (
          !directory ||
          !env.OPENAI_API_KEY ||
          info.retry ||
          info.repeatEachIndex
        )
          throw new Error(
            "Run once with a provider key and fresh evidence directory",
          );
        const save = await evidence(directory);
        const stop = await startApi(revision, undefined, "jobs");
        const client = context.request;
        try {
          await read(client, "/api/health/ready");
          await withSession(
            context,
            async ({ user }) => {
              await save("account", user);
              const rank =
                "Rank GitHub Pages first, Vercel second and Netlify third for a portfolio website. Begin with 'Top 3:' then number 1. to 3. with the exact product names and one short reason each. After the list add only this reference link https://www.cloudflare.com/ . Never spell out the domain name elsewhere.";
              const prose =
                "What is GitHub Pages? Explain in one short unranked sentence using the word website.";
              const project = await setup(
                client,
                "live-provider",
                [rank, prose],
                true,
              );
              await save("project", project);
              const { api, dashboard } = project;
              const web = await setup(
                client,
                "live-provider",
                "Search the web for GitHub Pages vs Netlify hosting. Tell me two facts about GitHub Pages using https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages only. Include an inline citation to this same article after EACH sentence. Link that article twice.",
                true,
              );
              await save("web", web);
              async function collect(target: typeof project, search: boolean) {
                const path = target.api;
                const quote = await post(client, path + "/quotes", {
                  setId: target.setId,
                  connectionId: target.connectionId,
                  targetIds: [search ? "nano-search" : "nano"],
                  markets: ["India"],
                  language: "en",
                  repeats: 1,
                  inputTokens: 4096,
                  outputTokens: 512,
                  retries: 0,
                  judgment: false,
                  rendering: false,
                  funding: "customer",
                });
                expect(quote.planned).toBe(search ? 1 : 2);
                expect(quote.cost.total).toBeLessThanOrEqual(
                  search ? 93000 : 3000,
                );
                const id = (
                  await post(client, path + "/checks", {
                    quoteId: quote.id,
                    requestKey: randomUUID(),
                    setVersion: quote.setVersion,
                  })
                ).id;
                await save(search ? "web-check" : "check", { id, quote });
                return path + "/checks/" + id;
              }
              const path = await collect(project, false);
              const remote = await collect(web, true);
              const worker = await startWorker(stop, true);
              try {
                async function answers(url: string, name: string) {
                  await expect
                    .poll(
                      async () =>
                        (await read(client, url + "/progress")).pending,
                      { timeout: 100_000 },
                    )
                    .toBe(0);
                  const rows = await read(client, url + "/comparison");
                  await save(name, rows);
                  for (const item of rows)
                    expect(item.status).toBe("completed");
                  return rows;
                }
                const rows = await answers(path, "answers");
                const [searched] = await answers(remote, "web-answers");
                const ranked = rows.find(
                  (r: { question: string }) => r.question === rank,
                );
                const unranked = rows.find(
                  (r: { question: string }) => r.question === prose,
                );
                const answerPath = api + "/answers/" + ranked.answer.id;
                const otherPath = api + "/answers/" + unranked.answer.id;
                async function version(
                  url: string,
                  name: string,
                  revision: number,
                ) {
                  const history = () => read(client, url + "/analysis");
                  await expect
                    .poll(async () => (await history()).versions[0]?.revision, {
                      timeout: 40000,
                    })
                    .toBe(revision);
                  const data = await history();
                  await save(name, data);
                  return data.versions[0];
                }
                const original = await version(answerPath, "original", 1);
                const proseOriginal = await version(otherPath, "prose", 1);
                const linked = await version(
                  web.api + "/answers/" + searched.answer.id,
                  "linked",
                  1,
                );
                expect(original.queryState).toBe("no_search");
                expect(proseOriginal.mentions).toEqual(
                  expect.arrayContaining([
                    expect.objectContaining({
                      name: "GitHub Pages",
                      rank: null,
                    }),
                    expect.objectContaining({
                      name: "Website",
                      review: "common_word",
                      rank: null,
                    }),
                  ]),
                );
                expect(
                  original.mentions.filter(
                    (m: { name: string; start: number }) =>
                      m.name === "GitHub Pages" &&
                      m.start === ranked.answer.text.indexOf("GitHub Pages"),
                  ),
                ).toHaveLength(1);
                expect(original.mentions).toContainEqual(
                  expect.objectContaining({ name: "GitHub Pages", rank: 1 }),
                );
                expect(original.mentions).toContainEqual(
                  expect.objectContaining({ name: "Vercel", rank: 2 }),
                );
                expect(original.mentions).not.toContainEqual(
                  expect.objectContaining({ name: "Netlify Inc" }),
                );
                const before = (await read(client, api + "/providers")).holds;
                await page.goto(dashboard + "&view=checks&check=" + ranked.id);
                await expect(
                  page.locator(
                    'mark[data-name="GitHub Pages"][data-kind="name"]',
                  ),
                ).toHaveCount(1);
                const rivals = await read(client, api + "/competitors");
                const pages = rivals.find(
                  (item: { name: string }) => item.name === "GitHub Pages",
                );
                await expect(
                  await client.patch(api + "/competitors/" + pages.id, {
                    headers,
                    data: {
                      name: pages.name,
                      domains: ["pages.github.com"],
                      aliases: ["Pages"],
                      exclusions: [],
                      confirmed: true,
                      evidence: "GitHub alone refers to the company",
                    },
                  }),
                ).toBeOK();
                const rival = rivals.find(
                  (item: { name: string }) => item.name === "Netlify Inc",
                );
                await expect(
                  await client.patch(api + "/competitors/" + rival.id, {
                    headers,
                    data: {
                      name: rival.name,
                      domains: ["netlify.com"],
                      aliases: ["Netlify"],
                      exclusions: [],
                      confirmed: true,
                      evidence: "Product name",
                    },
                  }),
                ).toBeOK();
                const select = page.getByLabel("Analysis version");
                await expect(button(page, "Reanalyze comparison")).toHaveCount(
                  0,
                );
                expect(
                  await post(client, answerPath + "/reanalyze", {
                    scope: "comparison",
                    requestKey: randomUUID(),
                  }),
                ).toEqual({ queued: 2 });
                const revised = await version(answerPath, "revised", 2);
                const corrected = await version(otherPath, "prose-revised", 2);
                expect(corrected.mentions).not.toContainEqual(
                  expect.objectContaining({ quote: "GitHub" }),
                );
                expect(revised.mentions).toContainEqual(
                  expect.objectContaining({
                    name: "Netlify Inc",
                    kind: "alias",
                    rank: 3,
                    topThree: true,
                  }),
                );
                await page.reload();
                await expect(select).toHaveValue("2", { timeout: 20000 });
                const mark = page.locator('mark[data-name="Netlify Inc"]');
                await expect(mark).toHaveText("Netlify");
                await select.selectOption("1");
                await expect(mark).toHaveCount(0);
                await select.selectOption("2");
                await expect(mark).toHaveCount(1);
                expect((await read(client, api + "/providers")).holds).toEqual(
                  before,
                );
                await expect(
                  page.getByRole("button", { name: /^Assess mentions/ }),
                ).toHaveCount(0);
                const history = await read(client, answerPath + "/analysis");
                expect(history.canAssess).toBe(true);
                expect(history.quote.unitMicros).toBeLessThanOrEqual(2919);
                const assessment = {
                  requestKey: randomUUID(),
                  revision: revised.revision,
                  proof: history.quote.proof,
                };
                await post(client, answerPath + "/assess", assessment);
                await post(client, answerPath + "/assess", assessment);
                await expect
                  .poll(
                    async () =>
                      (await read(client, answerPath + "/analysis")).versions[0]
                        .assessment,
                    { timeout: 60000 },
                  )
                  .not.toBe("pending");
                const final = await version(answerPath, "assessed", 2);
                expect(final.assessment).toBe("completed");
                expect(final.judgments).toHaveLength(3);
                for (const item of final.judgments)
                  if (item.excerpt)
                    expect(ranked.answer.text).toContain(item.excerpt);
                expect(final.costMicros).toBeGreaterThan(0);
                expect(final.costMicros).toBeLessThanOrEqual(2919);
                expect(
                  (await read(client, api + "/providers")).holds,
                ).toHaveLength(before.length + 1);
                expect(
                  (await read(client, answerPath + "/analysis")).versions[1],
                ).toEqual(original);
                expect(await read(client, path + "/comparison")).toEqual(rows);
                await page.goto(
                  dashboard + "&view=checks&check=" + unranked.id,
                );
                await expect(button(page, "Dismiss Website")).toHaveCount(0);
                const { name, start, end } = corrected.mentions.find(
                  (m: { name: string; review: string | null }) =>
                    m.name === "Website" && m.review === "common_word",
                );
                expect(
                  await post(client, otherPath + "/reanalyze", {
                    scope: "answer",
                    requestKey: randomUUID(),
                    review: { name, start, end, accept: false },
                  }),
                ).toEqual({ queued: 1 });
                const reviewed = await version(otherPath, "reviewed", 3);
                expect(reviewed.mentions.length).toBe(
                  corrected.mentions.length - 1,
                );
                await page.goto(
                  web.dashboard + "&view=checks&check=" + searched.id,
                );
                await expect(
                  page.getByRole("heading", { name: "Sources and evidence" }),
                ).toBeVisible();
                const cited = linked.sources.filter(
                  (s: { firstCitation: boolean }) => s.firstCitation,
                );
                expect(cited).toHaveLength(1);
                expect(cited[0].host).toBe("docs.github.com");
                expect(
                  linked.sources.filter(
                    (s: { page: string }) => s.page === cited[0].page,
                  ).length,
                ).toBeGreaterThan(1);
                expect(linked.sources).toContainEqual(
                  expect.objectContaining({
                    role: "returned",
                    firstCitation: false,
                  }),
                );
                await expect(page.getByText(/1 cited page/)).toBeVisible();
              } finally {
                await worker();
              }
            },
            true,
          );
        } finally {
          await stop();
        }
      });
      return;
    }

    if (env.NEATSEO_BATCH_TEST === "1") {
      test("a manual batch delivers eight receipts with the browser closed and settles a canceled batch", async ({
        page,
        context,
      }, info) => {
        test.setTimeout(360_000);
        if (
          !env.NEATSEO_EVIDENCE_DIR ||
          !env.OPENAI_API_KEY ||
          !env.DATABASE_URL_UNPOOLED ||
          info.retry ||
          info.repeatEachIndex
        )
          throw new Error(
            "Run once with an isolated database, provider key and fresh evidence directory",
          );
        const directory = env.NEATSEO_EVIDENCE_DIR;
        const save = await evidence(directory);
        const stop = await startApi(revision, undefined, "jobs");
        const client = context.request;
        try {
          await read(client, "/api/health/ready");
          await withSession(
            context,
            async ({ user }) => {
              await save("account", user);
              const question2 =
                "What is a static website? Answer in one short sentence.";
              const project = await setup(client, "live-provider", [
                comparisonQuestion,
                question2,
              ]);
              const { api, dashboard, projectId } = project;
              await save("project", project);
              execFileSync(
                "bun",
                ["--no-env-file", "tests/schedule-site.ts", projectId],
                {
                  cwd: new URL("../../packages/db/", import.meta.url),
                  env: {
                    PATH: env.PATH,
                    DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
                  },
                  stdio: "ignore",
                },
              );
              await expect(
                await client.patch(api, { headers, data: { scheduled: true } }),
              ).toBeOK();
              const quote = await post(client, api + "/quotes", {
                ...measurement(project),
                repeats: 2,
                inputTokens: 2048,
                outputTokens: 128,
              });
              expect(quote).toMatchObject({
                eligible: 8,
                planned: 8,
                plan: {
                  repeats: 2,
                  funding: "customer",
                  targetIds: ["nano", "mini"],
                },
              });
              expect(quote.cost.total).toBe(10728);
              const { path, url } = await submit(page, api, {
                quote,
                dashboard,
              });
              await page.close();
              const worker = await startWorker(stop, true);
              try {
                const finish = async (url: string) => {
                  await expect
                    .poll(
                      async () =>
                        (await read(client, url + "/progress")).pending,
                      { timeout: 150000 },
                    )
                    .toBe(0);
                  return read(client, url + "/progress");
                };
                const progress = await finish(path);
                await save("progress", progress);
                expect(progress).toMatchObject({
                  planned: 8,
                  answered: 8,
                  failed: 0,
                  unknown: 0,
                  partial: false,
                  canceled: 0,
                });
                const rows = await read(client, path + "/comparison");
                await save("answers", rows);
                const receipts = [];
                const slots = new Set<string>();
                let cost = 0;
                for (const row of rows) {
                  expect([comparisonQuestion, question2]).toContain(
                    row.question,
                  );
                  slots.add(
                    row.question + "/" + row.route.id + "/" + row.repeat,
                  );
                  const receipt = await read(
                    client,
                    api + "/checks/" + row.id + "/receipt",
                  );
                  expect(receipt).toMatchObject({
                    id: row.receiptId,
                    status: "completed",
                    model: row.route.model,
                  });
                  expect(
                    receipt.output
                      .flatMap((part: Output) => part.content ?? [])
                      .map((part: ReceiptPart) => part.text)
                      .join(""),
                  ).toBe(row.answer.text);
                  cost += row.costMicros;
                  receipts.push(receipt);
                }
                await save("receipts", receipts);
                expect(new Set(receipts.map((r) => r.id)).size).toBe(8);
                expect(slots.size).toBe(8);
                expect(progress.spentMicros).toBe(cost);
                expect(cost).toBeLessThanOrEqual(quote.cost.total);
                const reopened = await context.newPage();
                await reopened.goto(url);
                await expect(reopened.getByRole("article")).toHaveCount(8);
                await expect(
                  reopened.getByRole("region", { name: "Run progress" }),
                ).toContainText("8 answered");
                for (const width of [1360, 390]) {
                  await reopened.setViewportSize({ width, height: 900 });
                  expect(
                    await reopened.evaluate(
                      () => document.documentElement.scrollWidth,
                    ),
                  ).toBeLessThanOrEqual(width);
                  await writeFile(
                    join(directory, "batch-" + width + ".png"),
                    await reopened.screenshot({ fullPage: true }),
                    { mode: 0o600, flag: "wx" },
                  );
                }
                await reopened.goto(dashboard + "&view=providers");
                await expect(button(reopened, "Schedules")).toHaveCount(0);
                const extra = await post(client, api + "/quotes", {
                  ...quote.plan,
                  targetIds: ["nano"],
                  repeats: 3,
                });
                expect(extra.cost.total).toBe(3420);
                const check = await post(client, api + "/checks", {
                  quoteId: extra.id,
                  setVersion: extra.setVersion,
                  requestKey: randomUUID(),
                });
                const second = api + "/checks/" + check.id;
                await expect
                  .poll(
                    async () =>
                      (await read(client, second + "/comparison")).some(
                        (r: { status: string }) => r.status === "waiting",
                      ),
                    { timeout: 25000, intervals: [100, 150] },
                  )
                  .toBe(true);
                const canceled = await post(client, second + "/cancel", {});
                expect(canceled.canceled).toBeGreaterThan(0);
                const partial = await finish(second);
                await save("partial", partial);
                expect(partial.answered).toBeGreaterThan(0);
                expect(partial.answered + partial.canceled).toBe(6);
                expect(partial.partial).toBe(true);
                const remaining = await read(client, second + "/comparison");
                await save("cancellation", remaining);
                for (const r of remaining.filter(
                  (r: { outcome: string }) => r.outcome === "canceled",
                ))
                  expect(r.receiptId).toBeNull();
                expect(await read(client, path + "/progress")).toEqual(
                  progress,
                );
                expect(await read(client, api + "/schedules")).toEqual([]);
                expect(
                  (await read(client, api + "/providers")).usage,
                ).toMatchObject({
                  spentMicros: cost + partial.spentMicros,
                  spentUnits: 8 + partial.answered,
                });
              } finally {
                await worker();
              }
            },
            true,
          );
        } finally {
          await stop();
        }
      });
      return;
    }
    if (env.NEATSEO_COMPARE_TEST === "1") {
      test("live comparison", async ({ context, page }, info) => {
        test.setTimeout(240_000);
        const directory = env.NEATSEO_EVIDENCE_DIR;
        if (
          !directory ||
          !env.OPENAI_API_KEY ||
          info.retry ||
          info.repeatEachIndex
        )
          throw new Error(
            "Run the comparison once with a provider key and a fresh evidence directory",
          );
        const save = await evidence(directory);
        const stop = await startApi(revision, undefined, "jobs");
        try {
          await read(context.request, "/api/health/ready");
          await withSession(
            context,
            async ({ user }) => {
              await save("account", user);
              const project = await setup(
                context.request,
                "live-site",
                comparisonQuestion,
              );
              await save("project", project);
              const { api } = project;
              const check = await queueComparison(page, project);
              await save("comparison-request", check);
              const worker = await startWorker(stop, true);
              try {
                await verifyComparison(page, api, check, save);
                for (const [name, width] of [
                  ["desktop", 1360],
                  ["mobile", 390],
                ] as const) {
                  await page.setViewportSize({ width, height: 900 });
                  await expect(page.getByRole("article")).toHaveCount(4);
                  expect(
                    await page.evaluate(
                      () => document.documentElement.scrollWidth,
                    ),
                  ).toBeLessThanOrEqual(width);
                  await writeFile(
                    join(directory, name + ".png"),
                    await page.screenshot({ fullPage: true }),
                    { mode: 0o600, flag: "wx" },
                  );
                }
              } finally {
                await worker();
              }
            },
            true,
          );
        } finally {
          await stop();
        }
      });
      return;
    }
    test("live measurement recovers after two worker stops and keeps onboarding separate", async ({
      context,
      page,
    }, info) => {
      test.setTimeout(300_000);
      if (!env.OPENAI_API_KEY || info.retry || info.repeatEachIndex) {
        throw new Error("Run the paid test once with a provider key");
      }
      const save = await evidence(env.NEATSEO_EVIDENCE_DIR);
      const stopApi = await startApi(revision, undefined, "jobs");
      let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
      async function interrupt() {
        const stop = worker!;
        worker = undefined;
        await stop("SIGKILL");
      }
      try {
        const client = context.request;
        await read(client, "/api/health/ready");
        worker = await startWorker(stopApi, true);
        await withSession(
          context,
          async ({ user }) => {
            await save("account", user);
            const project = await setup(client, "live-site", question);
            await save("project", project);
            const { api, dashboard, setId } = project;
            await expect
              .poll(
                async () =>
                  (await read(client, api + "/check-settings")).onboardingReady,
                { timeout: 45_000 },
              )
              .toBe(true);

            const measurement = await submit(
              page,
              api,
              await preview(page, project, "search"),
            );
            await save("measurement-request", measurement);
            await page.close();
            const waiting = await waitForCheck(
              client,
              measurement,
              "waiting",
              save,
            );
            await interrupt();
            expect(waiting.receiptId).toBeTruthy();
            worker = await startWorker(stopApi, true);
            const analyzing = await waitForCheck(
              client,
              measurement,
              "analyzing",
              save,
            );
            await interrupt();
            expect(analyzing.receiptId).toBe(waiting.receiptId);
            worker = await startWorker(stopApi, true);
            const { detail: result } = await verifyResult(
              client,
              measurement,
              "measurement",
              save,
            );
            expect(result.receiptId).toBe(waiting.receiptId);
            expect(
              await read(client, api + "/answers/" + result.answer.id),
            ).toEqual(result.answer);
            const reopened = await context.newPage();
            await reopened.goto(measurement.url);
            await expect(
              reopened.getByRole("heading", { name: "Answer", exact: true }),
            ).toBeVisible();
            await reopened.reload();
            await expect(
              reopened.getByRole("status").filter({ hasText: "Completed" }),
            ).toBeVisible();
            const heading = reopened.getByRole("heading", {
              name: "Answer",
              exact: true,
            });
            expect(
              await heading.locator("..").locator("div").first().textContent(),
            ).toBe(result.answer.text);
            await expect(
              reopened.getByRole("link", { name: "Open provider receipt" }),
            ).toBeVisible();
            expect(
              await post(client, api + "/checks", measurement.input),
            ).toEqual({ id: measurement.id });
            expect(await read(client, api + "/checks")).toHaveLength(1);

            const onboarding = await submit(
              reopened,
              api,
              await preview(reopened, project, "onboarding"),
            );
            await save("onboarding-request", onboarding);
            await waitForCheck(client, onboarding, "analyzing", save);
            const { detail: suggestions } = await verifyResult(
              client,
              onboarding,
              "onboarding",
              save,
            );
            await reviewSuggestions(
              reopened,
              api,
              setId,
              onboarding,
              suggestions.proposals.items,
            );
            expect(await read(client, api + "/checks")).toHaveLength(2);
            expect(
              (await read(client, api + "/providers")).usage,
            ).toMatchObject({
              spentMicros: result.costMicros + suggestions.costMicros,
              spentUnits: 2,
            });
            await reopened.goto(dashboard + "&view=checks");
            for (const name of ["Measurements (1)", "Onboarding (1)"]) {
              await expect(
                reopened.getByRole("heading", { name, exact: true }),
              ).toBeVisible();
            }
          },
          !!env.NEATSEO_EVIDENCE_DIR,
        );
      } finally {
        try {
          await worker?.();
        } finally {
          await stopApi();
        }
      }
    });
  });
}
