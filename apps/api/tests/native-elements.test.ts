import {
  checkSource,
  embedArticle,
  isBoundedInsertion,
  listingProposal,
} from "../src/native/design";
import { expect, test } from "bun:test";
import { load } from "cheerio";
import {
  articleElements,
  includeSitemapRoutes,
  responsiveTables,
  retainProse,
} from "../src/native/elements";

test("article text and static URLs can mention browser globals while code stays restricted", () => {
  const check = (body: string) => {
    const prefix = "export default () => <article>";
    checkSource(
      "app/page.tsx",
      prefix + body + "</article>",
      prefix.length,
      body.length,
    );
  };
  check('<a href="/document-process">A window into the design process</a>');
  check('<img src="/images/window.svg" alt="Open window" />');
  check(
    '<><a href={"/document"} aria-label={"The process"}>{"A window"}</a>Window light</>',
  );
  const listing =
    "const prior = window.innerWidth; export default () => <p>Window light</p>";
  checkSource(
    "app/page.tsx",
    listing,
    listing.indexOf("Window light"),
    "Window light".length,
  );
  for (const source of [
    "<p>{window.location}</p>",
    '<p>{"window" + window.location}</p>',
    "<p>{document.title}</p>",
    "<p>{process.env.VALUE}</p>",
    '<a href="javascript:void(0)">window</a>',
    "<a onClick={() => {}}>Read the document</a>",
    '<img src={fetch("/image")} />',
    "<script>window.alert(1)</script>",
    "<a>window",
  ])
    expect(() => check(source)).toThrow("static, public components");
});

test("section links address actual headings across scripts, repeated titles and inline markup", () => {
  const page = articleElements(
    "## A & **B**\n\nText\n\n## テスト\n\n## A & **B**\n\n|A|B|\n|---|---|\n|1|2|",
  );
  const doc = load(page.html);
  expect(page.sections.map((s) => s.title)).toEqual([
    "A & B",
    "テスト",
    "A & B",
  ]);
  for (const { id, title } of page.sections) {
    expect(doc("#" + id)).toHaveLength(1);
    expect(doc("#" + id).text()).toBe(title);
  }
  expect(doc("table").parent().attr("style")).toContain("overflow-x:auto");
});

test("narrow comparisons repeat their own headings, preserve links and survive article updates", () => {
  const wide = articleElements(
    "| Option | Time & cost | Next step |\n| --- | --- | --- |\n| Express | 1 day | [See details](/details) |\n| Standard | 2 days | Compare |",
  );
  const html = responsiveTables(wide.html);
  const doc = load(html);
  expect(doc("table th")).toHaveLength(3);
  expect(doc("td[data-heading='Time & cost']")).toHaveLength(2);
  expect(doc("td[data-heading='Next step'] a").attr("href")).toBe("/details");
  expect(responsiveTables(html)).toBe(html);
  expect(responsiveTables("<p>Text</p>")).toBe("<p>Text</p>");
  const revised = articleElements(
    "| Name | Cost |\n| --- | --- |\n| Basic | Free |",
  );
  const updated = load(retainProse(revised, html).html);
  expect(updated("td[data-heading=Cost]").text()).toBe("Free");
  expect(updated("style[data-article-layout]")).toHaveLength(1);
  expect(updated("td[data-heading='Next step']")).toHaveLength(0);
});

test("a listing may add one bounded entry while preserving every existing character", () => {
  const rows = "<article>Existing link</article>".repeat(100);
  const before = "<main>" + rows + "</main>";
  expect(
    isBoundedInsertion(
      before,
      "<main><article>First</article>" + rows + "</main>",
    ),
  ).toBeTrue();
  expect(
    isBoundedInsertion(before, before.replace("Existing", "Replacement")),
  ).toBeFalse();
  expect(isBoundedInsertion(before, "added" + before + "last")).toBeFalse();
  expect(isBoundedInsertion(before, before + "x".repeat(3601))).toBeFalse();
  expect(isBoundedInsertion(before, before)).toBeFalse();
});

test("preview repairs keep one listing card even when the proposed copy changes", () => {
  const url = "https://site.test/notes/customs";
  const card =
    '<article><header><h2><Link href="/notes/customs">Customs</Link></h2></header><p>First</p></article>';
  const base =
    '<main><article><a href="/notes/other">Other</a></article></main>';
  const insert = (source: string, entry: string) =>
    source.replace("<main>", "<main>" + entry);
  const proposal = (previous: string, next: string) =>
    listingProposal(previous, next, "/notes", url);
  const first = proposal(base, insert(base, card));
  const revised =
    '<article><NavLink to={"https://www.site.test/notes/customs/?ref=list"}>Customs</NavLink><p>Second</p></article>';
  expect(first).toBe(insert(base, card));
  expect(proposal(first, insert(first, revised))).toBe(first);
  expect(proposal(first, first.replace(card, revised))).toBe(
    insert(base, revised),
  );
  expect(() => proposal(base, insert(base, revised + card))).toThrow(
    "one entry",
  );
  expect(() =>
    proposal(first, insert(first, revised).replace("Other", "Changed")),
  ).toThrow("one entry");
});

test("one card may link its heading and image alongside navigation and external links", () => {
  const url = "https://site.test/notes/customs";
  const link = '<a href="/notes/customs">Customs</a>';
  const source = `<nav>${link}</nav><main><ul><li>${link}<a href="/notes/customs"><img /></a></li><li><a href="https://another.test/notes/customs">More</a></li></ul></main><footer>${link}</footer>`;
  expect(listingProposal("", source, "/notes", url)).toBe(source);
});

async function sitemapEntries(source: string) {
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(source);
  const sitemap = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
  return sitemap.default();
}

test("typed sitemap extension retains the original entry and adds only missing destinations", async () => {
  const original =
    'export default function sitemap(): MetadataRoute.Sitemap {return [{url:"https://site.test/guides",priority:1, changeFrequency:"monthly"}];}';
  const routes = ["https://site.test/guides", "https://site.test/guides/words"];
  const result = includeSitemapRoutes(original, routes);
  expect(result).toBeString();
  expect(await sitemapEntries(result!)).toEqual([
    { url: routes[0], priority: 1, changeFrequency: "monthly" },
    { url: routes[1] },
  ]);
  expect(
    includeSitemapRoutes(
      original.replace("sitemap()", "sitemap(id: string)"),
      routes,
    ),
  ).toBeNull();
  expect(
    includeSitemapRoutes(
      original.replace("return", "if (closed) return [];return"),
      routes,
    ),
  ).toBeNull();
});

test("later publications retain dynamic and previously added entries and backfill missing siblings once", async () => {
  const original = `export default function sitemap(): MetadataRoute.Sitemap {
    return ["/", "/notes"].map(path => ({url: "https://site.test" + path, priority: path === "/" ? 1 : 0.6}));
  }`;
  const index = "https://site.test/notes";
  const first = index + "/one";
  const second = index + "/two";
  const third = index + "/three";
  const published = includeSitemapRoutes(original, [index, first]);
  expect(published).toBeString();
  const routes = [index, first, second, third];
  const recovered = includeSitemapRoutes(published!, routes);
  expect(recovered).toBeString();
  expect(await sitemapEntries(recovered!)).toEqual([
    { url: "https://site.test/", priority: 1 },
    { url: index, priority: 0.6 },
    { url: first },
    { url: second },
    { url: third },
  ]);
  expect(includeSitemapRoutes(recovered!, routes)).toBe(recovered);
  const next = index + "/four";
  const updated = includeSitemapRoutes(recovered!, [index, next]);
  expect(updated).toBeString();
  expect(await sitemapEntries(updated!)).toEqual([
    ...(await sitemapEntries(recovered!)),
    { url: next },
  ]);
});

test("leave custom sitemap logic that uses a similar variable name untouched", () => {
  const custom = `export default function sitemap(): MetadataRoute.Sitemap {
    const existingEntries: MetadataRoute.Sitemap = collectPublicRoutes();
    return existingEntries.concat(extraRoutes.filter(isPublic));
  }`;
  expect(includeSitemapRoutes(custom, ["https://site.test/notes"])).toBeNull();
});

test("reviewed Markdown inherits typography and spacing from its repository wrapper", () => {
  const page = articleElements(
    "## Tax reports\n\nUse [the ledger](/docs).\n\n- First\n- Second\n\n> Quote\n\n```js\nconst a=1\n```",
  );
  const doc = load(page.html);
  expect(doc("[style]")).toHaveLength(0);
  expect(doc("h2").text()).toBe("Tax reports");
  expect(doc("p a").attr("href")).toBe("/docs");
  expect(doc("li")).toHaveLength(2);
  expect(doc("pre code").attr("class")).toBe("language-js");
});

test("template compilers receive reviewed markup as literal data, including code samples and structured data", () => {
  const html = "<pre><code>{{amount}} {value} &lt;/script&gt;</code></pre>";
  const schema = JSON.stringify({ "@type": "Article", headline: "{balance}" });
  const render = (file: string) =>
    embedArticle(file, "<article>__ARTICLE_BODY__</article>", {
      html,
      schema,
      metadata: "",
    });
  const literal =
    html + '<script type="application/ld+json">' + schema + "</script>";
  const svelte = render("src/routes/notes/+page.svelte");
  expect(
    JSON.parse(svelte.slice("<article>{@html ".length, -"}</article>".length)),
  ).toBe(literal);
  const vue = load(render("pages/notes.vue"));
  expect(JSON.parse(vue("article div").attr("v-html")!)).toBe(literal);
  expect(render("pages/notes.astro")).toContain("set:html=");
  expect(render("notes/index.html")).toBe("<article>" + literal + "</article>");
});
