import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { liveScreenshot } from "../src/live-screenshot";

test("article screenshots obey site scope, local network restrictions and exclusions", async () => {
  const project = randomUUID();
  const site = "https://articles.example.org/docs";
  const target = {
    site,
    exclusions: ["/docs/private"],
    verifiedAt: new Date().toISOString(),
  };
  for (const page of [
    { site, url: "https://unrelated.example.org/docs/article" },
    { site, url: "https://articles.example.org/outside" },
    { site, url: site + "/private/article" },
    { site: "https://127.0.0.1", url: "https://127.0.0.1/article" },
  ]) {
    expect(
      await liveScreenshot(project, { ...target, ...page }, false),
    ).toBeNull();
  }
}, 25_000);

const url = process.env.LIVE_ARTICLE_URL;

test.skipIf(!url)(
  "article screenshots cache a real deployment, coalesce concurrent requests and respect new exclusions",
  async () => {
    if (!url) throw new Error("Provide the URL of a deployed public article.");
    const project = randomUUID();
    const { origin: site, pathname } = new URL(url);
    const target = {
      site,
      url,
      exclusions: [],
      verifiedAt: new Date().toISOString(),
    };
    const [initial, parallel] = await Promise.all([
      liveScreenshot(project, target, false),
      liveScreenshot(project, target, false),
    ]);
    expect(initial?.jpeg.startsWith("/9j/")).toBe(true);
    expect(initial).toEqual(parallel);
    expect(await liveScreenshot(project, target, false)).toEqual(initial);
    const fresh = await liveScreenshot(project, target, true);
    expect(fresh?.jpeg.startsWith("/9j/")).toBe(true);
    expect(fresh?.capturedAt).not.toEqual(initial?.capturedAt);
    expect(await liveScreenshot(project, target, true)).toEqual(fresh);
    expect(
      await liveScreenshot(
        project,
        { ...target, exclusions: [pathname] },
        false,
      ),
    ).toBeNull();
  },
  100_000,
);
