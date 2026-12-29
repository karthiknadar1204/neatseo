import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import {
  parseEvidencePage,
  readEvidencePage,
} from "worker/article-evidence-fetch";
import { renderEvidence } from "../src/site-preview";

test("client-rendered text can be extracted from an initially empty document", async () => {
  const paragraph =
    "Each class includes an exercise and a short review with the instructor. ";
  const article = paragraph.repeat(6).trim();
  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === "/article.json")
        return Response.json({ article });
      return new Response(
        `<!doctype html><main><h1>Course guide</h1><p>Loading</p></main>
        <script type="module">
          const response = await fetch("/article.json");
          document.querySelector("p").textContent = (await response.json()).article;
        </script>`,
        { headers: { "Content-Type": "text/html" } },
      );
    },
  });
  try {
    const url = site.url.href;
    const html = await (await fetch(url)).text();
    expect(parseEvidencePage(url, html, "en")).toMatchObject({
      ok: false,
      unread: { reason: "too-short" },
    });
    const browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    });
    try {
      const tab = await browser.newPage();
      await tab.goto(url);
      await tab.getByText(article, { exact: true }).waitFor();
      const result = parseEvidencePage(tab.url(), await tab.content(), "en");
      if (!result.ok) throw new Error(result.unread.why);
      expect(result.page.url).toBe(url);
      expect(result.page.headings).toEqual(["Course guide"]);
      expect(result.page.text).toContain(article);
    } finally {
      await browser.close();
    }
  } finally {
    await site.stop(true);
  }
}, 30000);

const page = process.env.ARTICLE_JS_EVIDENCE_URL;
test.skipIf(!page)(
  "Browser evidence uses rendered text for a short public JavaScript shell",
  async () => {
    expect(await readEvidencePage(page!, "en")).toMatchObject({
      ok: false,
      unread: { reason: "too-short" },
    });
    const result = await readEvidencePage(page!, "en", renderEvidence);
    if (!result.ok) throw new Error(result.unread.why);
    expect(result.page.text.length).toBeGreaterThanOrEqual(300);
    expect(new URL(result.page.url).origin).toBe(new URL(page!).origin);
  },
  60000,
);

test("Browser evidence rejects private destinations", async () => {
  expect(await renderEvidence("http://127.0.0.1/")).toBeNull();
});
