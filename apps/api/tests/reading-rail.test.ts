import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { inspectRail } from "../src/sandbox/reading-rail";

test("the article index must stay pinned through a desktop scroll and disappear on mobile", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    await page.setContent(`<style>
      header {height: 1050px}
      article {display: grid; grid-template-columns: 1fr 14rem}
      section {height: 1800px}
      aside {position: sticky; top: 32px; align-self: start}
      @media(max-width: 767px) {aside {display:none}}
    </style><main><header>Journal</header><article>
      <div><section><h2 id="one">First</h2></section><section><h2 id="two">Second</h2></section></div>
      <aside><nav><a href="#one">First</a><a href="#two">Second</a></nav></aside>
    </article></main>`);
    await page.evaluate(() => scrollTo(0, 200));
    expect(await inspectRail(page)).toBeNull();
    expect(await page.evaluate(() => scrollY)).toBe(200);
    await page.addStyleTag({
      content: "aside{position:static}nav{position:sticky;top:32px}",
    });
    expect(await inspectRail(page)).toContain("scroll away");
    expect(await page.evaluate(() => scrollY)).toBe(200);
    await page.locator('a[href="#two"]').evaluate((el) => el.remove());
    expect(await inspectRail(page)).toContain("each article heading");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await inspectRail(page)).toBeNull();
    await page.addStyleTag({ content: "aside{display:block}" });
    expect(await inspectRail(page)).toContain("small screens");
  } finally {
    await browser.close();
  }
});
