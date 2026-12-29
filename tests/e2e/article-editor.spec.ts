import { expect, test, type Page } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, project, fixture } from "./traffic-fixtures.js";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true });
let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-editor");
});
test.afterAll(async () => {
  await stop();
});

async function open(page: Page, userId: string) {
  const { workspaceId, projectId, api } = project(userId);
  const [article] = fixture(
    "content-data",
    workspaceId,
    projectId,
    "editorial",
    userId,
  );
  await page.goto(
    "/articles/" +
      article.id +
      "?workspace=" +
      workspaceId +
      "&project=" +
      projectId,
  );
  await button(page, "Edit draft").click();
  await expect(tab(page, "Visual")).toHaveAttribute("aria-selected", "true");
  return api + "/content/articles/" + article.id;
}

test("51 · Visual edits preserve link targets and table structure through undo, review and save", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const path = await open(page, user.id);
    const saved = async () => (await page.request.get(path)).json();
    const original = await saved();
    const paragraph = page.getByRole("textbox", { name: /^Paragraph on line/ });
    await expect(paragraph.getByRole("link")).toHaveAttribute(
      "href",
      original.draft.citations[0].url,
    );
    await paragraph.focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < "Compare".length; i++)
      await page.keyboard.press("Shift+ArrowRight");
    await button(page, "Bold").click();
    await expect(paragraph.locator("b,strong")).toHaveText("Compare");
    await expect(
      page.getByText("Unsaved changes", { exact: true }),
    ).toBeVisible();
    await button(page, "Undo").click();
    await expect(button(page, "Save revision")).toBeDisabled();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(paragraph.locator("b,strong")).toHaveText("Compare");
    const cell = page
      .getByRole("cell")
      .filter({ hasText: "Match" })
      .getByRole("textbox");
    await cell.fill("Confirmed");
    await tab(page, "Markdown").click();
    const expected = original.draft.markdown
      .replace("Compare the", "**Compare** the")
      .replace("| Match |", "| Confirmed |");
    await expect(page.getByLabel("Article Markdown")).toHaveValue(
      expected.replace(/^# [^\n]*\n+/, ""),
    );
    await tab(page, "Compare").click();
    await expect(
      page.getByText("Changes from revision 2 to unsaved draft"),
    ).toBeVisible();
    await expect(
      page.locator("ins").filter({ hasText: "Confirmed" }),
    ).toBeVisible();
    await expect(
      page.locator("del mark").filter({ hasText: "Match" }),
    ).toBeVisible();
    await expect(
      page.locator("ins mark").filter({ hasText: "Confirmed" }),
    ).toBeVisible();
    await button(page, "Unified").click();
    await expect(button(page, "Unified")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await button(page, "Markdown").click();
    await expect(button(page, "Markdown")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      page.locator("ins").filter({ hasText: "payment reference" }),
    ).toContainText(
      `**Compare** the [payment reference](${original.draft.citations[0].url})`,
    );
    await button(page, "Markdown").click();
    await button(page, "Split").click();
    await expect(button(page, "Split")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("combobox", { name: "Compare with" }).click();
    await page.getByRole("option", { name: "Revision 1" }).click();
    await button(page, "Load revision 1 into editor").click();
    await expect(page.getByRole("table")).toHaveCount(0);
    await button(page, "Undo").click();
    await expect(
      page.getByRole("cell").filter({ hasText: "Confirmed" }),
    ).toBeVisible();
    await tab(page, "Preview").click();
    await expect(paragraph).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /payment reference/ }),
    ).toHaveAttribute("href", original.draft.citations[0].url);
    await page.keyboard.press("ControlOrMeta+s");
    await expect(button(page, "Verify draft")).toBeVisible();
    const result = await saved();
    expect(result.draft.markdown).toBe(expected);
    expect(result.revision).toBe(original.revision + 1);
    expect(result.review).toBe("blocked");
  });
});

test("Revision comparison shows a changed link destination and expands unchanged lines", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const path = await open(page, user.id);
    const { draft } = await (await page.request.get(path)).json();
    await tab(page, "Markdown").click();
    const body = page.getByLabel("Article Markdown");
    const original = await body.inputValue();
    const source = new URL(draft.citations[0].url);
    await body.fill(original.replace("Compare the", " Compare the"));
    await tab(page, "Compare").click();
    await page.getByRole("button", { name: /Spacing changed/ }).click();
    await expect(button(page, "Markdown")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await button(page, "Markdown").click();
    await tab(page, "Markdown").click();
    await body.fill(
      original.replace(source.href, new URL("/updated", source).href),
    );
    await tab(page, "Compare").click();
    await expect(page.locator("ins small mark")).toHaveText("updated");
    await expect(page.locator("del small mark")).toHaveText(
      source.pathname.slice(1),
    );
    await tab(page, "Markdown").click();
    await body.fill(original + "\n\nCheck the payment date.");
    await tab(page, "Compare").click();
    const show = page.getByRole("button", { name: /Show \d+ unchanged lines/ });
    await show.click();
    await expect(show).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "payment reference" }).first(),
    ).toBeVisible();
    await tab(page, "Markdown").click();
    const [heading, ...sections] = original.split("\n\n");
    await body.fill([...sections, heading].join("\n\n"));
    await tab(page, "Compare").click();
    await expect(
      page.locator("del").filter({ hasText: heading!.slice(3) }),
    ).toBeVisible();
    await expect(
      page.locator("ins").filter({ hasText: heading!.slice(3) }),
    ).toBeVisible();
  });
});

test("51 · Phone editor preserves unsaved work and accepts only safe web links", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withSession(context, async ({ user }) => {
    const path = await open(page, user.id);
    const heading = page.getByRole("textbox", { name: /^Heading on line/ });
    await heading.fill("Verify the reference");
    await page.keyboard.press("ControlOrMeta+a");
    await button(page, "Add link").click();
    await page.getByLabel("Link URL").fill("javascript:alert(1)");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(button(page, "Apply")).toBeDisabled();
    await fitsPhone(page);
    await page
      .getByLabel("Link URL")
      .fill("https://accounts.example.org/reference");
    await button(page, "Apply").click();
    await tab(page, "Markdown").click();
    await expect(page.getByLabel("Article Markdown")).toHaveValue(
      /^## \[Verify the reference\]\(https:\/\/accounts\.example\.org\/reference\)/,
    );
    await tab(page, "Compare").click();
    await button(page, "Markdown").click();
    await expect(
      page.locator("ins").filter({ hasText: "Verify the reference" }),
    ).toContainText(
      "[Verify the reference](https://accounts.example.org/reference)",
    );
    await fitsPhone(page);
    await button(page, "Cancel").click();
    await button(page, "Keep editing").click();
    await tab(page, "Visual").click();
    await expect(heading.getByRole("link")).toHaveAttribute(
      "href",
      "https://accounts.example.org/reference",
    );
    await fitsPhone(page);
    await button(page, "Cancel").click();
    await button(page, "Discard changes").click();
    await expect(button(page, "Edit draft")).toBeVisible();
    expect((await (await page.request.get(path)).json()).revision).toBe(2);
  });
});

test("51 · List edits keep neighboring Markdown and a sidebar link asks before leaving", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    await open(page, user.id);
    const source = page.getByLabel("Article Markdown");
    await tab(page, "Markdown").click();
    const body =
      (await source.inputValue()) +
      "\n\n1. Check the reference\n2. Keep the original\n\n> A quoted note.\n\n~~~text\n  Indented code\n\nSecond line\n~~~";
    await source.fill(body);
    await tab(page, "Visual").click();
    const list = page.getByRole("textbox", { name: /^List item on line/ });
    await expect(list).toHaveCount(2);
    await list.first().fill("Verify the transfer");
    await tab(page, "Markdown").click();
    const expected = body.replace(
      "1. Check the reference",
      "1. Verify the transfer",
    );
    await expect(source).toHaveValue(expected);
    const queue = page
      .getByRole("navigation", { name: "Primary", exact: true })
      .getByRole("link", { name: "Queue", exact: true });
    await queue.click();
    await button(page, "Keep editing").click();
    await expect(source).toHaveValue(expected);
    await queue.click();
    await button(page, "Discard changes").click();
    await expect(page).toHaveURL(/\/queue\?/);
  });
});
