import { expect, test } from "bun:test";
import { analyzeImplementation } from "../src/native";
import {
  pageDocument,
  pagePath,
  pageSlug,
  validateRewrittenBody,
} from "../src/native/owner-markdown";
import { changePage } from "../src/owner-pages";

const slug = "baking-bread";
const path = "site/content/guides/" + slug + ".mdx";
const intro =
  "Prepare the dough by mixing the flour with lukewarm water. Let it rest overnight before shaping and baking it in a preheated oven.";
const file =
  "---\ntitle: Bread\ndate: 2023-10-12\nsummary: A recipe\nslug: baking-bread\ntags: [home]\n---\n\n# Bread\n\n" +
  intro +
  "\n";
test("AI revisions preserve existing destinations and reject new Markdown references and media", () => {
  const original = intro + "\n\n[Read the recipe](/guide)";
  const check = (body: string) =>
    validateRewrittenBody(original, {
      title: "Bread",
      description: "A recipe",
      body,
    });
  expect(() => check(original.replace("Read", "Open"))).not.toThrow();
  expect(() =>
    check(original + "\n\n[Visit][more]\n\n[more]: /offer"),
  ).toThrow();
  expect(() => check(original.replace("[Read", "![Read"))).toThrow();
  expect(() =>
    check(original + "\n\n<iframe src='/guide'></iframe>"),
  ).toThrow();
});
const source = new Map([
  [path, file],
  ["site/content/guides/pasta.mdx", file.replace(slug, "pasta")],
]);
const native = analyzeImplementation({
  root: "site",
  files: source,
  paths: [...source.keys()],
  routes: ["/cook/baking-bread", "/cook/pasta"],
});
const site = "https://kitchen.example/";
const url = site + "cook/" + slug;

test("only an unambiguous public article in the verified root and section is eligible for adoption", () => {
  expect(pageSlug(site, native, url)).toBe(slug);
  expect(
    pageSlug(site, native, url.replace("kitchen.", "recipes.")),
  ).toBeNull();
  expect(
    pageSlug(site, native, url.replace("/cook/", "/settings/")),
  ).toBeNull();
  expect(pageSlug(site, native, url + "?preview=1")).toBeNull();
  expect(pageSlug(site, { ...native, forwarded: ["/cook"] }, url)).toBeNull();
  expect(
    pagePath(native, slug, ["other/content/guides/baking-bread.md", path]),
  ).toBe(path);
  expect(() =>
    pagePath(native, slug, [path, path.replace(".mdx", ".md")]),
  ).toThrow();
  expect(() =>
    pageDocument(path, slug, file.replace(slug, "another-page")),
  ).toThrow();
  expect(() =>
    pageDocument(path, slug, file.replace("summary:", "draft: true\nsummary:")),
  ).toThrow();
});

test("owner changes preserve the heading convention, line endings, metadata, and reject active components and unsafe links", () => {
  const input = pageDocument(path, slug, file.replaceAll("\n", "\r\n"));
  expect(input.current).toEqual({
    body: intro,
    title: "Bread",
    description: "A recipe",
  });
  const edited = {
    title: "Bread: Sunday",
    description: "Fresh dough",
    body: "# A redundant heading\n\n" + intro + " Today.",
  };
  const result = input.render(edited);
  expect(result).toContain("tags: [home]\r\n---\r\n\r\n# Bread: Sunday\r\n");
  expect(result).toContain('summary: "Fresh dough"');
  expect(result).toContain("date: 2023-10-12");
  expect(pageDocument(path, slug, result).current.body).toBe(intro + " Today.");
  for (const suffix of [
    "\n\nimport Widget from './demo'",
    "<Widget/>",
    " {run()}",
    " [run](javascript:alert)",
    "\n\nexport default null",
  ])
    expect(() => input.render({ ...edited, body: intro + suffix })).toThrow();
});
test("adoption, stacking edits and removal require explicit confirmation, source version and branch version", () => {
  const args = {
    url,
    head: "b".repeat(40),
    sha: "f".repeat(40),
    confirm: true,
  };
  for (const action of ["adopt", "edit", "remove"]) {
    const request = {
      action,
      ...args,
      ...(action === "edit" && pageDocument(path, slug, file).current),
    };
    expect(changePage.safeParse(request).success).toBeTrue();
    for (const key of ["confirm", "sha", "head"])
      expect(
        changePage.safeParse({ ...request, [key]: undefined }).success,
      ).toBeFalse();
    expect(
      changePage.safeParse({ ...request, path: "other/file.md" }).success,
    ).toBeFalse();
  }
});

import { layoutPaths, layoutWindow } from "../src/native/layout";

test("repository layout excludes other projects, private routes and server code and redacts complete tokens before paging", () => {
  const safe = "site/app/blog/page.tsx";
  const { paths, summary } = layoutPaths(
    native,
    [
      path,
      safe,
      "site/.env",
      "other/app/blog/page.tsx",
      "site/package.json",
      "site/app/dashboard/page.tsx",
      "site/app/blog/secret.json",
      "site/components/session.server.ts",
      "site/app/../private.ts",
      "site/app/api/blog/route.ts",
      "site/components/id_rsa.txt",
    ],
    "site/app",
  );
  expect(paths).toEqual([safe, path, "site/package.json"]);
  expect(summary.under?.paths).toEqual([safe]);
  expect(() => layoutPaths(native, [path], "../site")).toThrow();
  expect(() =>
    layoutWindow(safe, "export default process.env.PRIVATE_NAME", 0),
  ).toThrow();
  const fake = "ghp_" + "v".repeat(32);
  const source =
    ".".repeat(7995) + fake + "\nprovider_token: ABCDEFGH\n" + "x".repeat(8200);
  const first = layoutWindow(safe, source, 0);
  const second = layoutWindow(safe, source, 8000);
  expect(first.cut).toBeTrue();
  expect(first.text + second.text).not.toContain(fake.slice(4));
  expect(second.text).not.toContain("ABCDEFGH");
  expect(first.text + second.text).toContain("[redacted]");
});

import {
  nativeDocument,
  ownerListing,
  ownerPaths,
  removeSitemapPage,
} from "../src/native/owner-native";
import { includeSitemapRoutes } from "../src/native/elements";
import { reapplyEdit, recoverRejectedEdit } from "../src/owner-pages";

test("44L · edit only verified static native prose and keep its public listing, structured data and navigation in sync", () => {
  const route = "/guides/" + slug;
  const address = new URL(route, site).href;
  const sourcePath = "site/app" + route + "/page.tsx";
  const indexPath = "site/app/guides/page.tsx";
  const mapPath = "site/app/sitemap.ts";
  const source = `export const metadata={title:{absolute:"Bread"},description:"Seed recipe",alternates:{canonical:"${address}"}};
 export default function Page(){return <main><article><header><h1>Bread</h1><p>Seed recipe</p><time dateTime="2025-03-25" /></header>
 <section dangerouslySetInnerHTML={{__html:'<p>${intro}</p><h2 id="section-1">Mix</h2><p>Mix the dough.</p>'}} /></article>
 <aside><a href="#section-1">Mix</a></aside></main>}`;
  const listing = `export default function Index(){return <main><article><Link href="${route}">Bread</Link><p>Seed recipe</p></article><article><Link href="/guides/another">Another</Link></article></main>}`;
  const files = new Map([
    [sourcePath, source],
    [indexPath, listing],
    [mapPath, ""],
  ]);
  const paths = [...files.keys()];
  const found = analyzeImplementation({
    root: "site",
    paths,
    files,
    routes: ["/guides", route],
  });
  expect(found.articles.kind).toBe("pages");
  expect(pageSlug(site, found, address)).toBe(slug);
  expect(pagePath(found, slug, paths)).toBe(sourcePath);
  expect(() =>
    pagePath(found, slug, [...paths, sourcePath.replace(".tsx", ".jsx")]),
  ).toThrow();
  expect(ownerPaths(found, paths)).toEqual({
    listing: indexPath,
    sitemaps: [mapPath],
  });
  const page = nativeDocument(sourcePath, address, source);
  expect(page.current.body).toContain("## Mix");
  const prose = page.render({
    ...page.current,
    body: page.current.body.replace("Mix the dough.", "Knead the dough."),
  });
  expect(prose).toContain("Knead the dough.");
  expect(prose).toContain('<aside><a href="#section-1">Mix</a></aside>');
  expect(prose).toContain("<p>Seed recipe</p>");
  const edit = {
    title: "Bread recipe",
    description: "Dough preparation",
    body: page.current.body.replace("## Mix", "## Prepare"),
  };
  const result = page.render(edit);
  expect(result).toContain("application/ld+json");
  expect(result).toContain('href="#section-1">{"Prepare"}</a>');
  expect(nativeDocument(sourcePath, address, result).current).toEqual(edit);
  expect(ownerListing(listing, address, page.current, edit)).toContain(
    '{"Dough preparation"}',
  );
  const removed = ownerListing(listing, address, page.current, null);
  expect(removed).not.toContain(route);
  expect(removed).toContain("/guides/another");
  const sitemap = includeSitemapRoutes(
    "export default function sitemap(): MetadataRoute.Sitemap {return [];}",
    [address, site],
  )!;
  const shorter = removeSitemapPage(sitemap, address);
  expect(shorter).not.toContain(address);
  expect(shorter).toContain(site);
  expect(removeSitemapPage(shorter, address)).toBe(shorter);
  expect(() =>
    page.render({ ...edit, body: edit.body + " [go](javascript:run)" }),
  ).toThrow();
  expect(() =>
    page.render({ ...edit, body: edit.body + " [go](javascript&#58;run)" }),
  ).toThrow();
  expect(() =>
    nativeDocument(sourcePath, address, source.replace(address, site)),
  ).toThrow();
});
test("44L · keep unrelated edits during a rebase and never overwrite a competing edit", () => {
  const old = { title: "First", description: "Description", body: intro };
  const change = { ...old, title: "Second" };
  const current = { ...old, description: "Revised description" };
  expect(reapplyEdit(old, current, change)).toEqual({
    ...current,
    title: "Second",
  });
  expect(reapplyEdit(old, { ...current, title: "Third" }, change)).toBeNull();
});

test("syncing a rejected edit preserves the review hold and protects the previous pull request", () => {
  const started = new Date().toISOString();
  const change = {
    id: crypto.randomUUID(),
    started,
    number: 12,
    action: "edit" as const,
    baseSha: "a".repeat(40),
    headSha: "b".repeat(40),
    prior: "c".repeat(40),
    policy: crypto.randomUUID(),
  };
  const failed = {
    url,
    path,
    change,
    verification: {
      action: "edit" as const,
      status: "failed" as const,
      reason: "Revise the edit.",
      checkedAt: started,
    },
  };
  const revision = {
    baseSha: "d".repeat(40),
    headSha: "e".repeat(40),
    paths: [path],
  };
  const held = recoverRejectedEdit(failed, revision);
  expect(held.change).toEqual({ ...change, ...revision, policy: undefined });
  expect(held.verification).toEqual(failed.verification);
  const conflict = recoverRejectedEdit(failed, null);
  expect(conflict.change?.number).toBe(change.number);
  expect(conflict.verification?.reason).toContain("pull request");
  const unpushed = {
    ...failed,
    change: { ...change, number: null, prior: null },
  };
  expect(recoverRejectedEdit(unpushed, null).change).toBeUndefined();
  expect(() =>
    recoverRejectedEdit({ ...failed, verification: undefined }, revision),
  ).toThrow();
  expect(() =>
    recoverRejectedEdit(
      { ...failed, change: { ...change, review: "reviewed" } },
      revision,
    ),
  ).toThrow();
});

import { storeDocument } from "../src/native/owner-store";
import { removeStoredArticle } from "../src/native/write-store";

test("structured owner edits and removals isolate the selected entry in JSON and typed collections", () => {
  const entries = ["bread", "cakes", "salads"].map((slug, i) => ({
    slug,
    title: slug.toUpperCase(),
    date: "2024-01-0" + (i + 1),
    excerpt: "Recipe",
    body: intro,
  }));
  const routes = entries.map((p) => "/cook/" + p.slug + "/");
  for (const path of ["src/posts.json", "src/posts.ts"]) {
    const typed = path.endsWith(".ts");
    const text =
      (typed ? "export const cookbook = " : "") +
      JSON.stringify({ recipes: entries }) +
      (typed ? " as const;" : "");
    const files = new Map([[path, text]]);
    const project = analyzeImplementation({
      root: "",
      files,
      paths: [path],
      routes,
    });
    const store = project.articles.store!;
    expect(project.articles.kind).toBe("structured");
    expect(pageSlug(site, project, site + "cook/cakes/")).toBe("cakes");
    expect(pagePath(project, "cakes", [path])).toBe(path);
    const doc = storeDocument(store, "cakes", text);
    expect(doc.current).toEqual({
      title: "CAKES",
      description: "Recipe",
      body: intro,
    });
    const next = {
      title: "Oat cakes",
      description: "Bake these oat cakes",
      body: intro + " Serve.",
    };
    const edited = doc.render(next);
    expect(storeDocument(store, "cakes", edited).current).toEqual(next);
    expect(edited).toContain(JSON.stringify(entries[0]));
    expect(edited).toContain(JSON.stringify(entries[2]));
    expect(() => doc.render({ ...next, body: intro + " <script/>" })).toThrow();
    for (const selected of entries) {
      const removed = removeStoredArticle(store, edited, selected.slug);
      expect(removed).not.toContain('"slug":"' + selected.slug + '"');
      for (const other of entries)
        if (other.slug !== selected.slug)
          expect(removed).toContain('"slug":"' + other.slug + '"');
    }
  }
});

test("individual JSON articles preserve metadata with paragraph blocks or HTML", () => {
  const entries = ["bread", "cakes", "salads"].map((slug, i) => ({
    slug,
    title: slug.toUpperCase(),
    date: "2024-01-0" + (i + 1),
    excerpt: "Recipe",
    body: intro,
  }));
  const files = new Map(
    entries.map((row) => ["data/" + row.slug + ".json", JSON.stringify(row)]),
  );
  const project = analyzeImplementation({
    root: "",
    files,
    paths: [...files.keys()],
    routes: entries.map((p) => "/cook/" + p.slug + "/"),
  });
  const store = project.articles.store!;
  expect(pagePath(project, "bread", [...files.keys()])).toBe("data/bread.json");
  for (const body of [
    [{ type: "paragraph", text: intro }],
    [intro],
    "<p>" + intro + "</p>",
  ]) {
    const original = JSON.stringify({ ...entries[0], body });
    const doc = storeDocument(store, "bread", original);
    const next = { ...doc.current, body: intro + " Serve." };
    const result = doc.render(next);
    expect(storeDocument(store, "bread", result).current).toEqual(next);
    expect(JSON.parse(result).date).toBe(entries[0]?.date);
    expect(() => removeStoredArticle(store, original, "bread")).toThrow();
  }
});
