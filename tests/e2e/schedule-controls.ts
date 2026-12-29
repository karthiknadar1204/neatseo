import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { baseURL } from "./api.js";

const button = (parent: Page | Locator, name: string) =>
  parent.getByRole("button", { name, exact: true });

async function read(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function cancel(page: Page, label: string) {
  await button(page, label).click();
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.request().method() === "POST" && res.url().includes("/cancel"),
    ),
    button(page, "Confirm cancellation").click(),
  ]);
  expect(response.ok()).toBe(true);
}

async function verifyCancellation(page: Page, path: string) {
  const progress = page.getByRole("region", { name: "Run progress" });
  await expect(progress).toContainText("4 planned");
  await expect(progress).toContainText("4 pending");
  await cancel(page, "Cancel this request");
  await expect(progress).toContainText("1 canceled");
  await expect(progress).toContainText("3 pending");
  expect(await read(page, path + "/progress")).toMatchObject({
    planned: 4,
    pending: 3,
    canceled: 1,
    spentMicros: 0,
    finishedAt: null,
  });
  await cancel(page, "Cancel check");
  await expect(progress).toContainText("4 canceled");
  await page.reload();
  await expect(progress).toContainText("0 pending");
  await expect(progress).toContainText("4 canceled");
  expect(await read(page, path + "/progress")).toMatchObject({
    planned: 4,
    pending: 0,
    answered: 0,
    noOverview: 0,
    failed: 0,
    skipped: 0,
    canceled: 4,
    unknown: 0,
    spentMicros: 0,
    finishedAt: expect.any(String),
  });
  const rows = await read(page, path + "/comparison");
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    expect(row).toMatchObject({
      status: "canceled",
      outcome: "canceled",
      receiptId: null,
      answer: null,
    });
  }
}

async function verifyRetirement(page: Page, api: string, plan: object) {
  const response = await page.request.post(api + "/quotes", {
    headers: { Origin: baseURL },
    data: { ...plan, targetIds: ["nano"] },
  });
  expect(response.status()).toBe(201);
  const quote = await response.json();
  expect(quote).toMatchObject({ eligible: 1, planned: 1 });
  await expect(button(page, "Run check")).toHaveCount(0);
  await expect(button(page, "Schedule")).toHaveCount(0);
  const denied = await page.request.post(api + "/schedules", {
    headers: { Origin: baseURL },
    data: {
      quoteId: quote.id,
      setVersion: quote.setVersion,
      requestKey: randomUUID(),
      timing: {
        cadence: "weekly",
        time: "17:45",
        timeZone: "Asia/Kolkata",
        weekday: 4,
      },
      missed: "skip",
    },
  });
  expect(denied.status()).toBe(410);
  expect(await denied.json()).toMatchObject({ code: "MONITORING_RETIRED" });
  const resume = await page.request.patch(api + "/schedules/" + randomUUID(), {
    headers: { Origin: baseURL },
    data: { action: "resume" },
  });
  expect(resume.status()).toBe(410);
  expect(await resume.json()).toMatchObject({ code: "MONITORING_RETIRED" });
  expect(await read(page, api + "/schedules")).toEqual([]);
}

export async function verifyScheduleControls(
  page: Page,
  api: string,
  dashboard: string,
  checkPath: string,
  plan: object,
) {
  await verifyCancellation(page, checkPath);
  await page.goto(dashboard + "&view=providers&section=plan");
  await expect(button(page, "Schedules")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "Connections" }),
  ).toBeVisible();
  await verifyRetirement(page, api, plan);
  expect(await read(page, api + "/checks")).toHaveLength(4);
  expect((await read(page, api + "/providers")).usage).toMatchObject({
    spentUnits: 0,
    spentMicros: 0,
  });
}
