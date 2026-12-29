import { expect, test } from "bun:test";
import { load } from "cheerio";
import { renderDocument } from "worker/website";
import { articleElements } from "../src/native/elements";
import {
  captureLiveHash,
  checkArticle,
  checkOwnerPage,
  verifyOwnerPage,
  verifyLive,
  verifySitemap,
} from "../src/publication/live";
import { parseSitemap } from "../src/publication/live-sitemap";

const site = "https://studio.example.org/fr/";
const address = new URL("guides/été", site);
const draft = {
  site,
  url: address.href,
  title: "L’été & le studio – 2026",
  markdown:
    "## L’éclairage\n\nCommencez à **2,5** mètres de la fenêtre.\n\nConsultez [la référence](https://example.org/) pour la suite.",
  faq: [{ question: "Quel réglage ?", answer: "Un essai à f/4." }],
  previousHash: null,
};
const canonical = '<link rel="canonical" href="/fr/guides/été/">';
const heading = "<h1>L&#39;été &amp; le studio &mdash; 2026</h1>";
const html =
  "<!doctype html><html><head>" +
  canonical +
  "</head><body><main><article><header>" +
  heading +
  "<time>2026-03-10</time></header>" +
  articleElements(draft.markdown).html +
  "<details><summary>Quel réglage ?</summary>Un essai à f/4.</details></article></main></body></html>";

test("native markup verifies normalized headings, complete passages, FAQ and the canonical destination", () => {
  const result = checkArticle(draft, new URL(address.href + "/"), html);
  expect(result).toMatchObject({ ok: true, canonical: address.href + "/" });
  if (!result.ok) throw new Error(result.reason);
  expect(
    checkArticle(
      { ...draft, previousHash: result.hash },
      address,
      html.replace("2026-03-10", "2026-12-12"),
    ),
  ).toMatchObject({
    ok: false,
    reason: expect.stringContaining("not changed"),
  });
  for (const copy of [
    html.replace("2,5", "25"),
    html.replace("f/4", "f/8"),
    html.replace(heading, "<h1>404</h1>"),
    html.replace(heading, heading + heading),
    html.replace("<article>", '<article style="display: none">'),
    html.replace("Commencez", "<script>Commencez</script>"),
    html.replace("la référence", "<span hidden>la référence</span>"),
    html.replace("la référence", "<nav>la référence</nav>"),
    html.replace("la référence", "<template>la référence</template>"),
    canonical + heading + "<main>Page not found</main>",
    canonical + heading + "<script>" + html + "</script>",
  ])
    expect(checkArticle(draft, address, copy).ok).toBeFalse();
});

test("verification rejects wrong redirects, host substitutions and ambiguous or missing canonical links", () => {
  for (const url of [
    site,
    "https://other.example.org/fr/guides/été",
    address.href + "?error=404",
    address.href.replace("https:", "http:"),
    address.href + "/login",
  ]) {
    expect(checkArticle(draft, new URL(url), html)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("redirect"),
    });
  }
  for (const links of [
    "",
    canonical + canonical,
    canonical.replace("/fr/guides/été/", "/"),
    canonical.replace("/fr/guides/été/", "/fr/guides/été/#another"),
    '<base href="https://other.example.org/">' + canonical,
    canonical + '<meta http-equiv="refresh" content="0;url=/">',
  ])
    expect(
      checkArticle(draft, address, html.replace(canonical, links)).ok,
    ).toBeFalse();
});

test("only complete, scoped sitemap documents or indexes qualify", () => {
  const xml =
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' +
    address.href +
    "</loc></url></urlset>";
  expect(parseSitemap(site, xml)?.urls[0]?.href).toBe(address.href);
  const index =
    "<sitemapindex><sitemap><loc>" +
    site +
    "guides.xml</loc></sitemap></sitemapindex>";
  expect(parseSitemap(site, index)?.index).toBeTrue();
  for (const content of [
    html,
    xml.slice(0, -1),
    xml.replace("</url>", ""),
    xml.replace(address.href, "https://studio.example.org/france"),
    xml.replace(address.href, "http://127.0.0.1/private"),
    xml.replace(address.href, "https://other.example.org/fr/"),
    xml.replace(address.href, ""),
    "<!DOCTYPE urlset>" + xml,
    xml + xml,
  ]) {
    expect(parseSitemap(site, content)).toBeNull();
  }
});

function publishedCopy(body: string) {
  const $ = load(body);
  $("template,nav,footer,form,[hidden],[aria-hidden=true]").remove();
  const headings = $("h1");
  expect(headings.length).toBe(1);
  const title = headings.text().replace(/\s+/g, " ").trim();
  expect(title).not.toBeEmpty();
  const articles = $("article");
  const root = articles.length === 1 ? articles : $("main").first();
  const paragraphs = root
    .find("p")
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);
  expect(paragraphs.length).toBeGreaterThan(1);
  return { title, markdown: paragraphs.join("\n\n") };
}

test("live checks use the headline and main text when the HTML title includes site branding", () => {
  const source = html
    .replace(
      "<head>",
      "<head><title>L’été &amp; le studio – 2026 | Studio</title>",
    )
    .replace("<article>", "")
    .replace("</article>", "")
    .replace("</main>", "<footer><p>Footer</p></footer></main>");
  const copy = publishedCopy(source);
  expect(copy.title).toBe("L'été & le studio — 2026");
  expect(copy.markdown).not.toContain("Footer");
  expect(checkArticle({ ...draft, ...copy }, address, source).ok).toBeTrue();
  expect(
    checkArticle(draft, address, source.replace(heading, "<h1>404</h1>")).ok,
  ).toBeFalse();
});

test.if(!!process.env.LIVE_ARTICLE_URL)(
  "deployed article, unchanged deployment, incorrect draft, unavailable article, and sitemap inclusion",
  async () => {
    const url = process.env.LIVE_ARTICLE_URL!;
    const site = new URL("/", url).href;
    const { body } = await renderDocument(site, url, []);
    const input = {
      site,
      url,
      ...publishedCopy(body),
      faq: [],
      previousHash: null,
    };
    const live = await verifyLive(input);
    expect(live).toMatchObject({
      ok: true,
      title: input.title,
      canonical: url,
    });
    const previousHash = await captureLiveHash(site, url);
    expect(previousHash).toBeTruthy();
    expect(await verifyLive({ ...input, previousHash })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("not changed"),
    });
    expect(
      await verifyLive({
        ...input,
        markdown: input.markdown + "\n\n" + crypto.randomUUID(),
      }),
    ).toMatchObject({ ok: false });
    expect(
      await verifyLive({
        ...input,
        url: new URL(crypto.randomUUID(), url).href,
      }),
    ).toMatchObject({ ok: false });
    expect(await verifySitemap(site, url)).toMatchObject({ ok: true });
  },
  60000,
);

test("51F · an owner edit must be deployed in full and subsequent checks use the edited page", () => {
  const edit = {
    title: draft.title,
    body: draft.markdown,
    description: "Nouvelle description",
  };
  const page = { page: address, status: 200 as const, body: html };
  expect(checkOwnerPage(site, address.href, edit, page).ok).toBeFalse();
  const body = html.replace(
    "</head>",
    '<meta name="description" content="Nouvelle description"></head>',
  );
  const verified = checkOwnerPage(site, address.href, edit, { ...page, body });
  if (!verified.ok || !("ownerHash" in verified))
    throw new Error("Missing verified edit");
  const monitoring = {
    ...draft,
    markdown: "Superseded draft.",
    ownerHash: verified.ownerHash,
  };
  expect(checkArticle(monitoring, address, body).ok).toBeTrue();
  expect(
    checkArticle(monitoring, address, body.replace("2,5", "4,5")).ok,
  ).toBeFalse();
  expect(checkArticle(monitoring, address, html).ok).toBeFalse();
  expect(
    checkOwnerPage(site, address.href, edit, {
      ...page,
      body: body.replace("2,5", "4,5"),
    }).ok,
  ).toBeFalse();
});

test("51F · removal requires HTTP 404 or 410 at the article address, never a redirect, soft error or failed fetch", async () => {
  for (const status of [404, 410] as const) {
    expect(
      checkOwnerPage(site, address.href, null, { page: address, status }).ok,
    ).toBeTrue();
    expect(
      checkOwnerPage(site, address.href, null, { page: new URL(site), status })
        .ok,
    ).toBeFalse();
  }
  expect(
    checkOwnerPage(site, address.href, null, {
      page: address,
      status: 200,
      body: "Page not found",
    }).ok,
  ).toBeFalse();
  expect(
    (await verifyOwnerPage(site, address.href, [address.pathname], null)).ok,
  ).toBeFalse();
});

test("51F · an unchanged deployment cannot verify a deletion-only or link-only edit", () => {
  const article = { title: draft.title, previousBody: draft.markdown };
  const page = { page: address, body: html, status: 200 as const };
  const shorter = {
    ...article,
    body: draft.markdown.split("\n\n").slice(0, 2).join("\n\n"),
  };
  expect(checkOwnerPage(site, address.href, shorter, page).ok).toBeFalse();
  const changed = {
    ...article,
    body: draft.markdown.replace("example.org/", "example.org/new"),
  };
  expect(checkOwnerPage(site, address.href, changed, page).ok).toBeFalse();
  const deployed = {
    ...page,
    body: html.replace("example.org/", "example.org/new"),
  };
  expect(checkOwnerPage(site, address.href, changed, deployed).ok).toBeTrue();
});
