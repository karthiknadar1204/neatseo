import { expect, test } from "bun:test";
import { readEvidencePage } from "worker/article-evidence-fetch";
import { renderEvidence } from "../src/site-preview";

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
