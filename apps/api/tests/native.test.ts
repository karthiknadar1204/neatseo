import { PNG } from "pngjs";
import { changedPixels } from "../src/repository-preview";
import { storeInspection, inspectStore } from "../src/native/store-scout";
import { expect, test } from "bun:test";
import { designContext } from "../src/native/design";
import { analyzeImplementation } from "../src/native";
import { fileRoute, publicPath } from "../src/native/routes";

function inspect(data: Record<string, string>, routes: string[], root: string) {
  return analyzeImplementation({
    root,
    paths: Object.keys(data),
    files: new Map(Object.entries(data)),
    routes,
  });
}
const issue = "2026-01-08";
const story = (title: string) =>
  "---\ntitle: " +
  title +
  "\npubDatetime: " +
  issue +
  "\ntags:\n  - one\n---\n# " +
  title;
const collection = [
  {
    slug: "rivers",
    title: "Protecting waterways",
    date: "2025-07-01",
    body: "Text that should stay private",
  },
  {
    slug: "hills",
    title: "Hill paths",
    date: "2025-06-01",
    body: "Hill walking tips",
  },
  {
    slug: "caves",
    title: "Walking in caves",
    date: "2025-05-01",
    body: "Caving resources",
  },
];
const posts = collection.map((post) => "/blog/" + post.slug + "/");

test("the deployed workspace uses its own build and shared public UI, preserving externally routed articles and specialist pages", () => {
  const result = inspect(
    {
      "package.json": '{"packageManager":"pnpm@10.0.0"}',
      "apps/docs/src/content/blog/post.mdx": story("Documentation"),
      "apps/site/package.json": JSON.stringify({
        dependencies: { next: "16", shadcn: "latest" },
        scripts: { build: "next build && echo sensitive" },
      }),
      "apps/site/app/layout.tsx":
        'import { Page } from "@team/layout"; import { Playfair_Display } from "next/font/google"; export const metadata={openGraph:{}}',
      "apps/site/app/(private)/layout.tsx":
        'import { Other } from "@team/hidden";',
      "apps/site/app/(site)/reports/page.tsx":
        '<a href="/reports/river">Yearly report</a>',
      "apps/site/app/(site)/reports/river/page.tsx":
        'const schema={"@type":"Dataset"}; <article>Rainfall</article>',
      "apps/site/app/(site)/reports/unlinked/page.tsx":
        "<article>Nonpublic</article>",
      "apps/site/app/sitemap.ts": "export default function sitemap(){}",
      "apps/site/app/opengraph-image.tsx": "new ImageResponse()",
      "apps/site/app/page.tsx":
        'import Image from "next/image"; <a href="/login">Log in</a>',
      "apps/site/vercel.json": JSON.stringify({
        rewrites: [
          { source: "/blog", destination: "https://external.example/hiddenID" },
          {
            source: "/blog/:path*",
            destination: "https://external.example/hiddenID/:path*",
          },
        ],
      }),
      "packages/layout/package.json": '{"name":"@team/layout"}',
      "packages/layout/src/components/banner.tsx": "<p>Banner</p>",
      "packages/layout/src/styles.css":
        '@import "tailwindcss"; :root {--primary: oklch(0.52 0.1 120); color:#abcdef}',
      "packages/hidden/package.json": '{"name":"@team/hidden"}',
      "packages/hidden/global.css": "body { color: #123123 }",
      "apps/site/components/secret-card.tsx":
        'import { Other } from "@team/hidden";',
    },
    posts,
    "apps/site",
  );
  expect(result).toMatchObject({
    root: "apps/site",
    framework: "Next.js",
    packageManager: "pnpm",
    buildCommand: "pnpm run build",
    routing: "App Router",
    articles: { kind: "forwarded", directory: null },
    articleRoutes: [],
    exampleRoutes: ["/reports/river"],
    forwarded: ["/blog"],
    fonts: ["Playfair Display"],
    layouts: ["apps/site/app/layout.tsx"],
    components: ["packages/layout/src/components/banner.tsx"],
    images: ["next/image"],
    metadata: ["apps/site/app/layout.tsx"],
    sitemaps: ["apps/site/app/sitemap.ts"],
    internalLinks: ["/reports/river"],
  });
  expect(result.openGraph).toContain("apps/site/app/opengraph-image.tsx");
  expect(result.occupied).toEqual(["/blog", "/reports"]);
  expect(result.styles).toContain("Tailwind CSS");
  expect(result.styles).toContain("shadcn");
  expect(result.colors).toEqual([
    "--primary: oklch(0.52 0.1 120)",
    "color: #abcdef",
  ]);
  expect(JSON.stringify(result)).not.toMatch(
    /sensitive|hiddenID|hidden|123123|secret|private|Nonpublic|docs/,
  );
});

test("Markdown ranking preserves editorial hierarchy, date prefixes and neighboring front matter without exposing prose", () => {
  const source: Record<string, string> = {
    "README.md": story("Start"),
    ".changeset/notes.md": story("Ignore"),
    "docs/blog/demo.md": story("Ignore"),
    ["src/content/guides/" + issue + "-winter.md"]: story("A winter walk"),
    ["src/content/guides/" + issue + "-spring.mdx"]: story("A spring walk"),
  };
  for (let i = 0; i < 12; i++)
    source["src/content/misc-" + i + ".md"] = story("Other");
  const result = inspect(source, ["/guides/winter", "/guides/spring"], "");
  expect(result.articles).toMatchObject({
    kind: "mdx",
    directory: "src/content/guides",
    pattern: "/guides/{slug}",
    dated: true,
    frontmatter: ["title", "pubDatetime", "tags"],
    bodyHeading: true,
  });
  expect(result.articleRoutes.sort()).toEqual([
    "/guides/spring",
    "/guides/winter",
  ]);
  expect(JSON.stringify(result)).not.toContain("spring walk");
});

test("unconventional folders require two verified front matter titles and ignore manuals and dot folders", () => {
  const one = {
    "manuals/one.md": story("One"),
    "manuals/two.md": "# Two",
    "docs/guide/post.md": story("Guide"),
    "README.md": story("Company"),
    ".changeset/blog/post.md": "---\ntitle: nope\n---",
  };
  expect(inspect(one, [], "").articles.kind).toBe("none");
  const two = { ...one, "manuals/two.md": story("Two") };
  expect(inspect(two, [], "").articles).toMatchObject({
    kind: "markdown",
    directory: "manuals",
    pattern: null,
  });
});

test("nested JSON and typed literal arrays retain field names and detect changes to real URL evidence", () => {
  const data = JSON.stringify({ data: { entries: collection } });
  const route = { "app/blog/[slug]/page.tsx": "<article />" };
  const json = inspect({ ...route, "content/library.json": data }, posts, "");
  expect(json.articles).toMatchObject({
    kind: "structured",
    template: "app/blog/[slug]/page.tsx",
    pattern: "/blog/{slug}/",
    store: {
      collection: ["data", "entries"],
      format: "json",
      matched: 3,
      slugKey: "slug",
      titleKey: "title",
      order: "start",
    },
  });
  expect(json.articleRoutes).toEqual(posts);
  const typed = {
    ...route,
    "src/weekly.ts":
      "export const archive: Library = " +
      data +
      " as const satisfies Library;",
  };
  const code = inspect(typed, posts, "");
  expect(code.articles.store).toMatchObject({
    collection: ["archive", "data", "entries"],
    format: "code",
    matched: 3,
  });
  expect(JSON.stringify(code)).not.toContain(collection[0]!.body);
  const changed = inspect(
    {
      ...typed,
      "src/weekly.ts": typed["src/weekly.ts"].replace("rivers", "forests"),
    },
    posts,
    "",
  );
  expect(changed.articles).toMatchObject({ kind: "uncertain", store: null });
});

test("individual article JSON files must correspond to published slugs", () => {
  const files = Object.fromEntries(
    collection.map((post) => [
      "data/" + post.slug + ".json",
      JSON.stringify(post),
    ]),
  );
  const result = inspect(files, posts, "");
  expect(result.articles.store).toMatchObject({
    format: "file",
    path: "data/{slug}.json",
    matched: 3,
  });
});

test("multiple stores, inconsistent URL suffixes, dynamic values and duplicate slugs require reinspection", () => {
  const data = JSON.stringify(collection);
  const first = { "data/posts.json": data };
  const stale = [...collection.slice(1), collection[2]!];
  const executable = {
    "blog/posts.ts":
      "export const items=" +
      data.replace('"Protecting waterways"', "readTitle()"),
  };
  for (const result of [
    inspect({ ...first, "more.json": data }, posts, ""),
    inspect(first, [...posts, "/blog/fourth"], ""),
    inspect(executable, posts, ""),
    inspect({ "data/posts.json": JSON.stringify(stale) }, posts, ""),
    inspect(
      { "data/posts.json": JSON.stringify(collection.slice(0, 2)) },
      posts,
      "",
    ),
  ]) {
    expect(result.articles).toMatchObject({ kind: "uncertain", store: null });
    expect(result.articleRoutes).toEqual([]);
  }
});

test("only linked, non-specialist article templates can define a native section", () => {
  const result = inspect(
    {
      "app/field-notes/page.tsx": '<a href="/field-notes/one">Read</a>',
      "app/field-notes/one/page.tsx": 'const graph={"@type":"Article"}',
      "app/field-notes/two/page.tsx": "<article/>",
      "app/admin/list/page.tsx": "<article/>",
    },
    [],
    "",
  );
  expect(result.articles).toMatchObject({
    kind: "pages",
    pattern: "/field-notes/{slug}",
    directory: "app/field-notes",
    template: "app/field-notes/one/page.tsx",
  });
  expect(result.articleRoutes).toEqual(["/field-notes/one"]);
});

test("Netlify, Next, and static host rules reserve occupied sections without retaining destinations", () => {
  const result = inspect(
    {
      "netlify.toml":
        '[[redirects]]\nfrom = "/blog/*"\nto = "https://elsewhere.example"',
      "next.config.ts":
        'export default {rewrites(){return [{source:"/guides/:path*",destination:"https://elsewhere.example/:path*"}]}}',
      "public/_redirects": "/articles/* https://elsewhere.example/:splat 200",
      "app/research/page.tsx": "",
    },
    [],
    "",
  );
  expect(result.occupied).toEqual([
    "/articles",
    "/blog",
    "/guides",
    "/research",
  ]);
  expect(result.forwarded).toEqual(["/articles", "/blog", "/guides"]);
  expect(JSON.stringify(result)).not.toContain("elsewhere");
});

test("file routes omit API, internal and private destinations and preserve dynamic route bases", () => {
  for (const [file, base] of [
    ["src/app/(landing)/pricing/page.tsx", "/pricing"],
    ["src/routes/+page.svelte", "/"],
    ["app/routes/news._index.tsx", "/news"],
    ["app/routes/(site).news._index.tsx", "/news"],
    ["src/pages/index.astro", "/"],
    ["index.html", "/"],
    ["pricing/index.html", "/pricing"],
  ] as const)
    expect(fileRoute(file)).toEqual({ base, dynamic: false });
  expect(fileRoute("pages/post/[slug].tsx")).toEqual({
    base: "/post",
    dynamic: true,
  });
  for (const file of [
    "app/private/page.tsx",
    "pages/api/index.tsx",
    "app/@tools/page.tsx",
    "src/app/_components/page.tsx",
  ])
    expect(fileRoute(file)).toBeNull();
  for (const path of [
    "https://other.example",
    "/account",
    "/%2fsecret",
    "/..",
    "/b/%2e%2e",
    "//other.example",
  ])
    expect(publicPath(path)).toBeNull();
});

test("framework detection keeps unresolved builds explicit", () => {
  for (const [marker, framework] of [
    ["astro.config.mjs", "Astro"],
    ["nuxt.config.ts", "Nuxt"],
    ["src/routes/+page.svelte", "SvelteKit"],
    ["vite.config.ts", "Vite"],
    ["index.html", "Static HTML"],
  ] as const) {
    const result = inspect({ [marker]: "" }, [], "");
    expect(result.framework).toBe(framework);
    expect(result.buildCommand).toBeNull();
  }
  const pkg = '{"scripts":{"build":"vite build"}}';
  expect(
    inspect(
      { "package.json": pkg, "package-lock.json": "", "yarn.lock": "" },
      [],
      "",
    ).packageManager,
  ).toBeNull();
});

test("live titles disambiguate unconventional collection field names without trusting stale slugs", () => {
  const items = collection.map(({ slug, title, body }) => ({
    permalink: slug,
    labelForIndex: title,
    body,
  }));
  const pages = collection.map(({ slug, title }) => ({
    url: "https://publication.example/blog/" + slug + "/",
    title: title + " | Field notes",
    h1: null,
  }));
  const inspectCollection = () =>
    analyzeImplementation({
      root: "",
      paths: ["stories.ts"],
      files: new Map([
        ["stories.ts", "export const stories=" + JSON.stringify(items)],
      ]),
      routes: posts,
      pages,
    });
  expect(inspectCollection().articles.store).toMatchObject({
    titleKey: "labelForIndex",
    slugKey: "permalink",
    format: "code",
    matched: 3,
  });
  items[0]!.labelForIndex = "Replaced article";
  expect(inspectCollection().articles.kind).toBe("uncertain");
  const files = Object.fromEntries(
    collection.map((post, i) => [
      "data/" + post.slug + ".json",
      JSON.stringify(collection[(i + 1) % collection.length]),
    ]),
  );
  expect(inspect(files, posts, "").articles.kind).toBe("uncertain");
});

test("native suggestions exclude occupied routes, wildcard roots, headers and existing collections", () => {
  const base = {
    "app/page.tsx": "<main/>",
    "vercel.json": JSON.stringify({
      headers: [{ source: "/articles/:path*", headers: [] }],
      rewrites: [
        {
          source: "/blog/:path*",
          destination: "https://publisher.example/:path*",
        },
      ],
    }),
  };
  expect(inspect(base, [], "")).toMatchObject({
    suggestedRoute: "/articles",
    forwarded: ["/blog"],
  });
  expect(
    inspect(
      { ...base, "app/(public)/articles/[...path]/page.tsx": "<main/>" },
      [],
      "",
    ).suggestedRoute,
  ).toBe("/guides");
  expect(
    inspect(
      { ...base, "src/routes/_layout/articles_.$slug.tsx": "<main/>" },
      ["/guides"],
      "",
    ).suggestedRoute,
  ).toBeNull();
  expect(
    inspect({ ...base, "app/[[...slug]]/page.tsx": "<main/>" }, [], "")
      .suggestedRoute,
  ).toBeNull();
  expect(
    inspect({ "app/page.tsx": "", "guides/test.mdx": story("Test") }, [], "")
      .suggestedRoute,
  ).toBeNull();
  for (const path of [
    "src/pages/Login.tsx",
    "src/pages/demo.test.tsx",
    "public/googleff12a.html",
  ])
    expect(fileRoute(path)).toBeNull();
});

test("public page imports select shared nested components without including unrelated features or dynamic links", () => {
  const report = inspect(
    {
      "src/app/page.tsx":
        'import { Banner } from "@/components/banner"; export const metadata = {}; <a href="/docs?ref=hero">Start</a>',
      "src/components/banner/index.tsx": 'import { Mark } from "../mark";',
      "src/components/mark.tsx": 'import { Banner } from "./banner"; <img/>',
      "src/components/other.tsx": "const metadata = readImage()",
      "src/jobs.ts": "const metadata = readImage()",
      "src/use.ts":
        '<a href="/billing">Pay</a><a href={`/result/${id}`}>View</a>',
    },
    [],
    "",
  );
  expect(report.components).toEqual([
    "src/components/banner/index.tsx",
    "src/components/mark.tsx",
  ]);
  expect(report.metadata).toEqual(["src/app/page.tsx"]);
  expect(report.internalLinks).toEqual(["/docs"]);
});

test("site design receives only public examples and keeps shared styles and unrelated routes read-only", () => {
  const data = {
    "apps/web/app/page.tsx": "<main>Home</main>",
    "apps/web/app/layout.tsx": 'import { Footer } from "@product/theme";',
    "apps/web/app/articles/page.tsx": "<main>Articles</main>",
    "apps/web/app/(app)/create/page.tsx": "Personal workspace",
    "apps/web/app/api/page.tsx": "Internal",
    "apps/web/app/internal/page.tsx": "Internal",
    "apps/web/app/unlisted/page.tsx": "Sensitive draft",
    "apps/web/app/terms/page.tsx": "Terms",
    "apps/web/components/marketing-footer.tsx": "<footer>Links</footer>",
    "apps/web/components/marketing-header.tsx":
      "const u = process.env.SERVICE_URL",
    "packages/theme/package.json": '{"name":"@product/theme"}',
    "packages/theme/theme.css": ":root {--brand: purple;}",
    "packages/theme/components/footer.tsx": "<footer>Shared</footer>",
    "apps/other/app/page.tsx": "A different product",
  };
  const native = inspect(data, ["/", "/articles", "/terms"], "apps/web");
  const result = designContext(native, "/articles", {
    files: new Map(Object.entries(data)),
    paths: Object.keys(data),
    excluded: 0,
  });
  expect(result.selected.get("apps/web/app/page.tsx")).toContain("Home");
  expect(result.selected.has("packages/theme/theme.css")).toBe(true);
  expect(result.selected.has("packages/theme/components/footer.tsx")).toBe(
    true,
  );
  expect(result.editable.has("packages/theme/components/footer.tsx")).toBe(
    false,
  );
  expect(result.editable.has("apps/web/app/terms/page.tsx")).toBe(false);
  expect(result.editable.has("apps/web/app/articles/page.tsx")).toBe(true);
  expect([...result.selected.values()].join(" ")).not.toMatch(
    /personal workspace|internal|sensitive draft|process\.env|different product/i,
  );
});

test("the active article route selects the metadata convention and only public examples inform layout", () => {
  for (const workspace of [
    {
      listing: "src/pages/learn/index.astro",
      article: "src/pages/learn/keys.astro",
      framework: "astro",
      appRouter: false,
    },
    {
      listing: "pages/learn/index.tsx",
      article: "pages/learn/keys.tsx",
      framework: "next",
      appRouter: false,
    },
    {
      listing: "app/learn/page.tsx",
      article: "app/learn/keys/page.tsx",
      framework: "next",
      appRouter: true,
    },
  ]) {
    const files = new Map(
      Object.entries({
        "package.json": JSON.stringify({
          dependencies: { [workspace.framework]: "latest" },
        }),
        ...(workspace.framework === "next"
          ? { "app/page.tsx": "<main>Overview</main>" }
          : {}),
        [workspace.listing]: '<a href="/learn/keys">Keys</a>',
        [workspace.article]:
          '<article class="guide"><h1>Keys</h1><p>Keep them private.</p></article>',
        "src/pages/learn/draft.astro": "<article>not linked</article>",
      }),
    );
    const paths = [...files.keys()];
    const native = analyzeImplementation({
      root: "",
      paths,
      files,
      routes: ["/learn/keys"],
    });
    const context = designContext(native, "/learn", {
      paths,
      files,
      excluded: 0,
    });
    expect(context.appRouter).toBe(workspace.appRouter);
    expect(context.exemplars).toEqual([workspace.article]);
    expect(context.editable.has(workspace.article)).toBe(false);
    expect(context.selected.get(workspace.article)).toContain("guide");
    expect(context.selected.has("src/pages/learn/draft.astro")).toBe(false);
  }
});

test("an owner-selected folder must explain live article URLs and remain within the verified website", () => {
  const files = new Map(
    collection.flatMap(({ slug, title }) =>
      ["apps/site/posts", "apps/other/posts", "apps/site/archive"].map(
        (folder) => [folder + "/" + slug + ".md", story(title)] as const,
      ),
    ),
  );
  files.set("apps/site/drafts/example.md", story("Never published"));
  const select = (directory: string) =>
    analyzeImplementation({
      directory,
      root: "apps/site",
      files,
      paths: [...files.keys()],
      routes: posts,
    }).articles;
  expect(select("apps/site/archive")).toMatchObject({
    kind: "markdown",
    directory: "apps/site/archive",
  });
  expect(select("apps/other/posts").kind).toBe("uncertain");
  expect(select("apps/site/drafts").kind).toBe("uncertain");
});

test("article store inspection limits follow-up excerpts and verifies planner fields against public pages", async () => {
  const path = "src/content/current.json";
  const files = new Map([
    [path, JSON.stringify(collection)],
    ["src/content/backup.json", JSON.stringify(collection)],
    ["src/content/admin.ts", "export const password='secret-string'"],
    ["src/content/session.ts", "export const x=process.env.DB_URL"],
    ["src/content/list.ts", "export const apiKey='secret-string'"],
    ...Array.from({ length: 6 }, (_, i): [string, string] => [
      "src/content/item" + i + ".ts",
      "export const item=" + i,
    ]),
  ]);
  const pages = collection.map(({ slug, title }) => ({
    url: "https://example.org/blog/" + slug,
    title,
    h1: null,
  }));
  const project = {
    root: "",
    files,
    paths: [...files.keys()],
    routes: posts,
    pages,
  };
  const { initial, review } = storeInspection(project);
  expect(initial.articles.kind).toBe("uncertain");
  expect(await inspectStore(project, undefined)).toEqual(initial);
  if (!review) throw new Error("Missing inspection");
  const more = review.followUp(
    JSON.stringify({
      need: [
        "src/content/admin.ts",
        "src/content/session.ts",
        "../secret",
        "src/content/list.ts",
        "src/content/item0.ts",
        "src/content/item1.ts",
      ],
    }),
  );
  expect(more).toMatchObject({
    state: {
      additional: [
        { path: "src/content/list.ts" },
        { path: "src/content/item0.ts" },
      ],
    },
  });
  expect(JSON.stringify(more)).not.toContain("secret-string");
  expect(JSON.stringify(more)).not.toContain("process.env");
  const ready = {
    status: "ready",
    store: { path, format: "json" },
    fields: { slug: "slug", title: "title" },
  };
  expect(review.resolve(JSON.stringify(ready)).articles.store).toMatchObject({
    path,
    matched: 3,
  });
  for (const bad of [
    { ...ready, fields: { slug: "slug", title: "body" } },
    { ...ready, store: { path: "../secret", format: "json" } },
    { need: [path] },
  ])
    expect(review.resolve(JSON.stringify(bad))).toEqual(initial);
  expect(
    storeInspection({ ...project, directory: "content" }).review,
  ).toBeUndefined();
  expect(
    storeInspection({ ...project, pages: pages.slice(0, 1) }).review,
  ).toBeUndefined();
  const stale = storeInspection({
    ...project,
    pages: pages.map((p) => ({ ...p, title: "Replaced" })),
  });
  expect(
    stale.review?.resolve(JSON.stringify(ready)).articles.store,
  ).toBeNull();
});

test("article indexes reuse linked pages across languages and route conventions", () => {
  for (const section of ["learn", "recetas", "jp/読みもの"]) {
    const files: Record<string, string> = {};
    const urls = ["uno", "dos"].map((slug) => "/" + section + "/" + slug);
    files["src/pages/" + section + "/index.astro"] = urls
      .map((path) => '<a href="' + encodeURI(path) + '">' + path + "</a>")
      .join("");
    for (const path of urls)
      files["src/pages" + path + ".astro"] =
        "<main><h1>" +
        path +
        "</h1><p>Ingredientes locales</p><h2>Preparación</h2><p>Mezcla los ingredientes.</p></main>";
    const native = inspect(files, urls.map(encodeURI), "");
    expect(native.articles).toMatchObject({
      kind: "pages",
      pattern: "/" + section + "/{slug}",
    });
    expect(native.articleRoutes.sort()).toEqual(urls.sort());
    expect(native.suggestedRoute).toBeNull();
    const layout = designContext(native, "/" + section, {
      excluded: 0,
      paths: Object.keys(files),
      files: new Map(Object.entries(files)),
    });
    expect(layout.exemplars).toHaveLength(2);
    expect(layout.editable.has("src/pages/" + section + "/index.astro")).toBe(
      true,
    );
  }
});

test("only corroborated article pages qualify outside named sections", () => {
  const listing = '<a href="/fiches/one">One</a><a href="/fiches/two">Two</a>';
  const paths = ["/fiches/one", "/fiches/two"];
  const discover = (body: string, routes: string[], links: string) =>
    inspect(
      {
        "app/fiches/page.tsx": links,
        "app/fiches/one/page.tsx": "<main><h1>One</h1>" + body + "</main>",
        "app/fiches/two/page.tsx": "<main><h1>Two</h1>" + body + "</main>",
      },
      routes,
      "",
    ).articles.pattern;
  const body = "<p>Introduction</p><h2>Methods</h2><p>Results</p>";
  expect(discover(body, paths, listing)).toBe("/fiches/{slug}");
  expect(discover(body, paths.slice(0, 1), listing)).toBeNull();
  expect(discover(body, paths, "")).toBeNull();
  expect(discover("<p>Contact</p>", paths, listing)).toBeNull();
  for (const extra of [
    '<meta property="og:type" content="product">',
    "<article><AddToCart /></article>",
    'const json = {"@type":"ProductGroup"};',
    '<meta itemprop="priceCurrency" content="EUR" />',
  ])
    expect(discover(body + extra, paths, listing)).toBeNull();
  expect(
    discover(
      '<meta property="article:published_time" content="2026-01-05"/>' + body,
      paths.slice(0, 1),
      listing,
    ),
  ).toBe("/fiches/{slug}");
});

test("localized page bundles need a matching title and published slugs, product feeds cannot become article destinations", () => {
  const routes = collection.map((post) => "/bundle/" + post.slug);
  const nested = Object.fromEntries(
    collection.map((post) => [
      "content/bundle/" + post.slug + "/index.md",
      story(post.title),
    ]),
  );
  expect(inspect(nested, routes, "").articles).toMatchObject({
    kind: "markdown",
    directory: "content/bundle",
    pattern: "/bundle/{slug}",
  });
  expect(inspect(nested, [], "").articles.kind).toBe("none");
  const products = collection.map(({ slug, title }) => ({
    slug,
    title,
    sku: slug,
    price: 49,
  }));
  const productFiles = Object.fromEntries(
    products.map((item) => [
      "content/bundle/" + item.slug + ".md",
      "---\ntitle: " + item.title + "\nprice: 49\nsku: " + item.sku + "\n---\n",
    ]),
  );
  expect(inspect(productFiles, routes, "").articles.pattern).toBeNull();
  expect(
    inspect({ "src/content/items.json": JSON.stringify(products) }, routes, "")
      .articles.pattern,
  ).toBeNull();
  expect(
    inspect(
      {
        "src/content/items.json": JSON.stringify(
          products.map(({ slug, title }) => ({ slug, title })),
        ),
      },
      routes,
      "",
    ).articles.pattern,
  ).toBeNull();
  expect(
    inspect(
      { "src/content/items.json": JSON.stringify(collection) },
      routes,
      "",
    ).articles.pattern,
  ).toBe("/bundle/{slug}");
});

test("rendered lists and article metadata reveal custom component routes without inferring a product section", () => {
  const files = new Map([
    ["app/notes/page.tsx", "<Listing />"],
    ["app/notes/river/page.tsx", "<Entry />"],
    ["app/notes/forest/page.tsx", "<Entry />"],
  ]);
  const routes = ["/notes", "/notes/forest", "/notes/river"];
  const find = (purpose: "article" | "landing" | "product") =>
    analyzeImplementation({
      root: "",
      paths: [...files.keys()],
      files,
      routes,
      pages: routes.map((path, index) => ({
        url: "https://example.org" + path,
        title: path,
        h1: path,
        purpose: index ? purpose : "other",
        published: index ? "2026-01-01" : null,
        headings: ["Introduction", "Observations"],
        links: index
          ? []
          : routes.slice(1).map((slug) => "https://example.org" + slug),
      })),
    });
  for (const purpose of ["article", "landing"] as const)
    expect(find(purpose).articles.pattern).toBe("/notes/{slug}");
  expect(find("product").articles.pattern).toBeNull();
});

test("57C · article comparison counts actual pixels at the recorded dimensions", () => {
  const image = new PNG({ width: 100, height: 100 });
  image.data.fill(255);
  const first = PNG.sync.write(image);
  for (let i = 0; i < 100; i++) image.data.fill(0, i * 4, i * 4 + 3);
  const next = PNG.sync.write(image);
  expect(changedPixels(first, first, 100, 100)).toBe(0);
  expect(changedPixels(first, next, 100, 100)).toBe(100);
  expect(() => changedPixels(first, next, 100, 101)).toThrow();
});
