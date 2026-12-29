import { nativeDestination } from "@repo/db";
import { expect, test } from "bun:test";
import type { ArticleDetail, Improvement } from "@repo/contracts";
import { pageHtml } from "../src/native/update-page";
import { analyzeImplementation } from "../src/native";
import { coordinateImprovement } from "../src/native/improvement";
import { incomingLinks } from "../src/native/improvement-links";
import { writeNative, NativeWriteError } from "../src/native/write";
import { readDocument, documentDigest } from "../src/native/owner-document";
import { checkArticle, checkIncomingLink } from "../src/publication/live";
import {
  websiteChanges,
  rollbackChanges,
  type Entry,
} from "../src/publication/changes";
import { createHash } from "node:crypto";

const site = "https://studio.example.org";
const route = "/guides/light";
const url = site + route;
const from = site + "/guides/setup";
const title = "Studio light and exposure";
const time = "2026-06-10T00:00:00.000Z";
const heading = "Set exposure";
const original = "Use daylight in the room.";
const revised =
  original +
  "\n\n## " +
  heading +
  "\n\nTake a test shot before adjusting the exposure.";
function project(sources: Record<string, string>, kind: Improvement["kind"]) {
  const files = new Map(Object.entries(sources));
  const native = analyzeImplementation({
    root: "",
    files,
    paths: [...files.keys()],
    routes: [
      route,
      "/guides/setup",
      ...(files.has("content/guides/flash.md") || files.has("src/guides.json")
        ? ["/guides/flash"]
        : []),
    ],
  });
  const article: ArticleDetail = {
    timeZone: "UTC",
    id: crypto.randomUUID(),
    ideaId: crypto.randomUUID(),
    status: "completed",
    mode: "immediate",
    review: "approved",
    stage: "verify",
    keyword: "studio light",
    title,
    target: url,
    createdAt: time,
    updatedAt: time,
    revision: 1,
    step: "Approved",
    reason: null,
    nextAt: null,
    facts: 0,
    sources: 0,
    taskId: null,
    costMicros: 0,
    receipts: [],
    unread: [],
    evidence: null,
    improvement: {
      id: crypto.randomUUID(),
      kind,
      keyword: "studio light",
      title,
      url,
      reason: "Related pages",
      evidence: [],
      blocked: null,
      fingerprint: crypto.randomUUID(),
      related: [{ url: from, title: "Setup", keyword: "equipment" }],
      links: [
        { from, to: url, anchor: kind === "consolidate" ? "" : "studio light" },
      ],
    },
    plan: {
      mode: "edit",
      targetUrl: url,
      slug: "light",
      title,
      description: original,
      introduction: original,
      reader: "Photographers",
      angle: "Lighting",
      intent: [],
      gain: { type: "decision_rule", where: heading, backedBy: [] },
      archetype: "tutorial",
      sections: [],
      faq: [],
      targetWords: 900,
      layout: { summary: false, table: false, faq: false },
      reviews: [],
    },
    draft: {
      markdown: revised,
      faq: [],
      faqHeading: null,
      cover: null,
      figures: [],
      citations: [],
      warnings: [],
    },
    preview: {
      published: time,
      modified: time,
      url,
      excerpt: original,
      author: { name: "Ava" },
      words: 16,
      minutes: 1,
      schema: { "@type": "Article", datePublished: time, headline: title },
    },
  };
  return { native, article, files, route };
}

const target = "content/guides/light.md";
const peer = "content/guides/setup.md";
function md(slug: string, body: string) {
  return (
    "---\ntitle: " +
    slug +
    "\ndate: 2024-03-01\ntags: [portrait]\ncanonical: /guides/" +
    slug +
    "\n---\n\n" +
    body +
    "\n"
  );
}
const source = md(
  "setup",
  "## Studio light\n\n`studio light` and [studio light](/sources) are examples.\n\nPlace the Studio Light next to the camera.",
);
const articles = { [target]: md("light", original), [peer]: source };

test("the approved section edit retains the exact route, metadata and surrounding linked sections and refuses stale sources", () => {
  const body =
    "## Introduction\n\nUse the [setup guide](/guides/setup) before starting.\n\n## Set exposure\n\n" +
    original +
    "\n\n## Output\n\nKeep a reference image of the scene.";
  const initial = md("light", body);
  const ctx = project({ ...articles, [target]: initial }, "refresh");
  const page = readDocument(ctx.native, target, url, "light", initial);
  ctx.article.improvement = {
    ...ctx.article.improvement!,
    related: [],
    links: [],
    focused: true,
    originalDigest: documentDigest(page.current),
  };
  const replacement =
    "Measure daylight where your subject stands before setting exposure.";
  ctx.article.draft!.markdown =
    "# " + page.current.title + "\n\n" + body.replace(original, replacement);
  const files = writeNative(ctx);
  coordinateImprovement(ctx, files, site, "en");
  expect([...files]).toEqual([
    [target, initial.replace(original, replacement)],
  ]);
  ctx.files.set(target, initial.replace("scene.", "studio."));
  expect(() => writeNative(ctx)).toThrow(NativeWriteError);
  ctx.files.delete(target);
  expect(() => writeNative(ctx)).toThrow();
});

test("two scoped Markdown links publish and roll back with their target as one change", () => {
  const second = "content/guides/flash.md";
  const ctx = project(
    {
      ...articles,
      [second]: md(
        "flash",
        "More examples.\n\n## Frequently asked questions\n\n### Which flash?\n\nA reversible one.",
      ).replaceAll("\n", "\r\n"),
    },
    "orphan",
  );
  const plan = ctx.article.improvement!;
  plan.links.push({ from: site + "/guides/flash", to: url, anchor: "" });
  plan.related.push({
    url: site + "/guides/flash",
    title: "Flash",
    keyword: "flash",
  });
  const patch = writeNative(ctx);
  const incoming = coordinateImprovement(ctx, patch, site, "en");
  expect(incoming).toHaveLength(2);
  expect(patch.get(peer)).toBe(
    source.replace("the Studio Light", "the [Studio Light](/guides/light)"),
  );
  expect(patch.get(second)).toContain(
    "Related: [Studio light and exposure](/guides/light)\r\n\r\n## Frequently asked",
  );
  expect(patch.get(target)).toContain("tags: [portrait]");
  expect(patch.get(target)).toContain("date: 2024-03-01");
  const snapshot = [...patch];
  coordinateImprovement(ctx, patch, site, "en");
  expect([...patch]).toEqual(snapshot);
  const tree = (files: Map<string, string>) =>
    new Map<string, Entry>(
      [...files].map(([file, text]) => [
        file,
        {
          mode: "100644",
          type: "blob",
          sha: createHash("sha1")
            .update("blob " + Buffer.byteLength(text) + "\0" + text)
            .digest("hex"),
        },
      ]),
    );
  const initial = tree(ctx.files),
    final = tree(patch);
  const edits = websiteChanges(initial, patch);
  expect(edits).toHaveLength(3);
  const rollback = rollbackChanges(initial, final, final, edits);
  expect(rollback).toEqual(
    edits.map((c) => ({
      path: c.path,
      type: "blob",
      mode: "100644",
      sha: initial.get(c.path)!.sha,
    })),
  );
  expect(() =>
    rollbackChanges(
      initial,
      final,
      tree(new Map([...patch, [peer, "New editorial change"]])),
      edits,
    ),
  ).toThrow();
});

test("only identical pages can share a canonical while retaining both files and primary content", () => {
  const ctx = project(
    { ...articles, [peer]: md("setup", original) },
    "consolidate",
  );
  const changes = writeNative(ctx);
  const [incoming] = coordinateImprovement(ctx, changes, site, "en");
  expect(changes.get(peer)).toContain('canonical: "/guides/light"');
  expect(changes.get(peer)).toContain(original);
  expect(changes.get(peer)).toContain(
    "Related: [" + title + "](" + route + ")",
  );
  expect(changes.get(target)).toContain(heading);
  const html =
    '<link rel="canonical" href="' +
    url +
    '"><article><a href="' +
    route +
    '">' +
    title +
    "</a></article>";
  const live = (body: string) =>
    checkIncomingLink(site, url, incoming!, new URL(from), body);
  expect(live(html)).toBeNull();
  expect(live(html.replace(url, from))).toContain("canonical");
  expect(live(html.replace("<a ", "<a hidden "))).toContain("missing");
  ctx.files.set(peer, source);
  expect(() => coordinateImprovement(ctx, new Map(), site, "en")).toThrow(
    "no longer identical",
  );
});

test("a shared JSON collection updates only the intended rows and preserves the secondary canonical", () => {
  const file = "src/guides.json";
  const items = ["light", "setup", "flash"].map((slug, i) => ({
    slug,
    title: "Guide " + i,
    canonical: "/guides/" + slug,
    body:
      i === 1
        ? "<p>Place a studio light beside the subject.</p>"
        : i === 0
          ? original
          : "More on flash.",
  }));
  const ctx = project({ [file]: JSON.stringify(items) }, "differentiate");
  expect(ctx.native.articles.kind).toBe("structured");
  const changes = writeNative(ctx);
  coordinateImprovement(ctx, changes, site, "en");
  expect(changes.size).toBe(1);
  const result = JSON.parse(changes.get(file)!);
  expect(result[0].title).toBe(title);
  expect(result[1]).toEqual({
    ...items[1],
    body: '<p>Place a <a href="/guides/light">studio light</a> beside the subject.</p>',
  });
  expect(result[2]).toEqual(items[2]);
});

test("forwarded paths, changed ownership, broken destinations and unsafe source text stop the whole proposal", () => {
  const ctx = project(articles, "link");
  const improvement = ctx.article.improvement!;
  for (const source of [
    site + "/admin",
    "https://outside.example.org/guide",
    url,
    from + "?account=1",
    from + "#notes",
  ]) {
    expect(() =>
      incomingLinks(site, url, {
        ...improvement,
        related: [{ url: source, title: "Setup", keyword: "setup" }],
        links: [{ from: source, to: url, anchor: "" }],
      }),
    ).toThrow(NativeWriteError);
  }
  const patch = writeNative(ctx);
  ctx.native.forwarded.push("/guides/setup");
  expect(() => coordinateImprovement(ctx, patch, site, "en")).toThrow(
    NativeWriteError,
  );
  ctx.native.forwarded.pop();
  ctx.files.set(peer, md("setup", "`studio light`"));
  expect(() => coordinateImprovement(ctx, patch, site, "en")).toThrow(
    NativeWriteError,
  );
  expect([...patch.keys()]).toEqual([target]);
  ctx.files.set(target, md("light", "Use [the original](/source)."));
  expect(() => writeNative(ctx)).toThrow("existing destination");
  ctx.files.set(target, md("light", "<form action='/search'></form>"));
  expect(() => writeNative(ctx)).toThrow("interactive controls");
});

function page(address: string, body: string) {
  const metadata = {
    title: "Light",
    description: "Original excerpt",
    alternates: { canonical: address },
  };
  const schema = {
    "@type": "Article",
    datePublished: "2025-01-01",
    headline: "Light",
    image: site + "/previous.svg",
  };
  return (
    "export const metadata = " +
    JSON.stringify(metadata) +
    ';\nexport default function Guide(){return <main><h1>{"Light"}</h1><article className="story"><div dangerouslySetInnerHTML={{__html:' +
    JSON.stringify(body) +
    '}} /><script type="application/ld+json" dangerouslySetInnerHTML={{__html:' +
    JSON.stringify(JSON.stringify(schema)) +
    "}} /></article></main>}"
  );
}

test("native route changes keep the existing page layout, original publication time and matching listing", () => {
  const file = "app/guides/light/page.tsx",
    source = "app/guides/setup/page.tsx",
    listing = "app/guides/page.tsx";
  const ctx = project(
    {
      [file]: page(url, "<p>" + original + "</p>"),
      [source]: page(from, "<p>Use a studio light.</p>").replaceAll(
        "dangerouslySetInnerHTML={{__html:",
        "dangerouslySetInnerHTML = {{ __html: ",
      ),
      [listing]:
        'export default function Guides(){return <main><a href="/guides/light">{"Light"}</a><a href="/guides/setup">Setup</a></main>}',
    },
    "differentiate",
  );
  expect(ctx.native.articles.kind).toBe("pages");
  const changes = writeNative(ctx);
  coordinateImprovement(ctx, changes, site, "en");
  expect(changes.get(listing)).toContain(title);
  expect(changes.get(file)).toContain('className="story"');
  expect(changes.get(file)).toContain("2025-01-01");
  expect(changes.get(file)).toContain(url);
  expect(changes.get(file)).toContain('"openGraph":{"title":"' + title + '"');
  expect(changes.get(source)).toContain("/guides/light");
  expect(changes.get(source)).toContain(from);
  ctx.files.set(file, "export default function Unrelated(){return <form/>}");
  expect(() => writeNative(ctx)).toThrow(NativeWriteError);
});

test("reapplying a link preserves emphasis, original destinations and unapproved siblings", () => {
  const ctx = project(
    {
      ...articles,
      [peer]: md(
        "setup",
        "Check the **studio light**. See [other notes](/sources).",
      ),
    },
    "link",
  );
  const changes = writeNative(ctx);
  coordinateImprovement(ctx, changes, site, "en");
  const text = changes.get(peer);
  expect(text).toContain("**[studio light](" + route + ")**");
  expect(text).toContain("[other notes](/sources)");
  changes.set(peer, text + "\nUnexpected edit");
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    "another change",
  );
});

test("39 · an approved cover is visible once whether the template shows its own image or only social metadata", () => {
  const file = "app/guides/light/page.tsx";
  for (const visible of [false, true]) {
    const html = page(url, "<p>" + original + "</p>");
    const ctx = project(
      {
        [file]: visible
          ? html.replace(
              "<article ",
              '<img src="/previous.svg" alt="Original" /><article ',
            )
          : html,
        "app/guides/setup/page.tsx": page(from, "<p>Use a studio light.</p>"),
        "app/guides/page.tsx":
          'export default function GuideList(){return <main><a href="/guides/light">{"Light"}</a><a href="/guides/setup">Setup</a></main>}',
      },
      "refresh",
    );
    ctx.article.draft!.cover = {
      heading: null,
      kind: "cover",
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="50" height="50"/></svg>',
      alt: "Lighting a backdrop",
      caption: "Lighting",
      factIds: [],
      hue: "#ace",
    };
    const output = writeNative(ctx);
    const result = output.get(file)!;
    expect(pageHtml(result, url).includes("<img")).toBe(!visible);
    expect(result).toContain("Lighting a backdrop");
    expect(result).not.toContain("/previous.svg");
    expect([...output.keys()].filter((f) => f.endsWith(".svg"))).toHaveLength(
      1,
    );
  }
});

test("literal JSX refresh preserves homepage, layout, date, classes and URL, then edits a second time", () => {
  const file = "app/guides/light/page.tsx";
  const source = "app/guides/setup/page.tsx";
  const listing = "app/resources/page.tsx";
  const index =
    '<main><Link href="/guides/light">First</Link><Link href="/guides/setup">First</Link></main>';
  const ctx = project(
    {
      "app/page.tsx": '<a href="/resources">All resources</a>',
      [listing]: index,
      [file]:
        'export default function Guide(){return <main><header><time dateTime="2024-01-02">January 2</time></header><article className="editorial"><h1>First</h1><div className="prose"><p className="lead">A prior paragraph.</p><h2 className="question" id="original">Set exposure</h2><p className="body">Notes</p></div><footer>End</footer></article></main>}',
      [source]:
        "export default function Peer(){return <article><h1>First</h1><p>Use a studio light.</p></article>}",
    },
    "link",
  );
  expect(ctx.native.articles.listing).toBe("/resources");
  expect(
    nativeDestination(site, ctx.native, ctx.article.plan!, "light").listing,
  ).toBe("/resources");
  const changes = writeNative(ctx);
  coordinateImprovement(ctx, changes, site, "en");
  expect(changes.get(listing)).toContain('href="/guides/setup">First');
  expect(changes.get(listing)).toContain(title);
  expect(changes.has("app/page.tsx")).toBe(false);
  const after = changes.get(file)!;
  expect(after).toContain('<div className="prose"><p className="lead">');
  expect(after).toContain('id="original" className="question"');
  expect(after).toContain('className="body"');
  expect(after).toContain("2024-01-02");
  expect(after).toContain('canonical":"' + url);
  expect(after).toContain("<footer>End</footer>");
  expect(pageHtml(after, url)).toContain(original);
  expect(pageHtml(changes.get(source)!, from)).toContain(
    '<a href="/guides/light">studio light</a>',
  );
  ctx.files.set(file, after);
  ctx.files.set(listing, changes.get(listing)!);
  ctx.article.draft!.markdown += "\n\nA second revision with `{literal}`.";
  const again = writeNative(ctx).get(file)!;
  expect(again.match(/application\/ld\+json/g)).toHaveLength(1);
  expect(pageHtml(again, url)).toContain("<code>{literal}</code>");
});

test("JSX updates preserve other Head fields, create missing metadata using the correct router and reject application logic", () => {
  const file = "pages/guides/light.jsx";
  const listing = "pages/guides/index.jsx";
  const initial = "<article><h1>First</h1><p>Original</p></article>";
  const ctx = project(
    {
      "package.json": JSON.stringify({ dependencies: { next: "latest" } }),
      [file]: "export default function Page(){return " + initial + "}",
      [listing]: '<a href="/guides/light">First</a>',
    },
    "refresh",
  );
  const next = writeNative(ctx).get(file)!;
  expect(next).toContain('from "next/head"');
  expect(next).not.toContain("export const metadata");
  expect(next).toContain('rel="canonical"');
  ctx.files.set(
    file,
    'export default function Page(){return <><Head><title>Old</title><meta name="custom" content="kept"/></Head>' +
      initial +
      "</>}",
  );
  const withHead = writeNative(ctx).get(file)!;
  expect(withHead).toContain('name="custom" content="kept"');
  expect(withHead).not.toContain("<title>Old</title>");
  expect(withHead.match(/<title>/g)).toHaveLength(1);
  for (const body of [
    "<p>{account.name}</p>",
    "<p>Original</p><button>Save</button><p>More</p>",
    "<p onClick={login}>Login</p>",
    "<p><a href='/docs'>Read</a></p>",
    "<p>First</p><section><p>Second</p></section>",
    "<p>Original</p><article><p>Nested</p></article>",
  ]) {
    ctx.files.set(file, initial.replace("<p>Original</p>", body));
    expect(() => writeNative(ctx)).toThrow(NativeWriteError);
  }
  ctx.files.set(
    file,
    'export const metadata={alternates:{canonical:"/other"}};' + initial,
  );
  expect(() => writeNative(ctx)).toThrow(NativeWriteError);
});

test("a refresh preserves the site's embedded prose styling without imposing it on other sites", () => {
  for (const style of [
    "line-height:1.9;letter-spacing:-.05em",
    "margin-block:var(--space-md)",
  ]) {
    const file = "app/guides/light/page.tsx";
    const ctx = project(
      {
        [file]: page(url, '<p style="' + style + '">Old</p>'),
        "app/guides/page.tsx": '<a href="/guides/light">Light</a>',
      },
      "refresh",
    );
    const body = pageHtml(writeNative(ctx).get(file)!, url);
    expect(body).toContain('style="' + style + '"');
    expect(body).not.toContain("font-size:");
  }
});

test("a homepage collection updates only the matching row, preserves heading bindings and reopens generated tables", () => {
  const file = "app/guides/light/page.tsx";
  const home = "app/page.tsx";
  const ctx = project(
    {
      [file]:
        'const heading="First";export default function Guide(){return <article><h1>{heading}</h1><p>Earlier</p></article>}',
      [home]:
        'const links=[{href:"/guides/light",title:"First"},{href:"/unrelated",title:"First"}];export default function Home(){return links.map(l=><a href={l.href}>{l.title}</a>)}',
    },
    "refresh",
  );
  expect(
    nativeDestination(site, ctx.native, ctx.article.plan!, "light").listing,
  ).toBe("/");
  ctx.article.draft!.markdown += "\n\n| Item | Price |\n|---|---|\n|Test|1|";
  const changes = writeNative(ctx);
  expect(changes.get(home)).toContain(
    'href:"/guides/light",title:"' + title + '"',
  );
  expect(changes.get(home)).toContain('href:"/unrelated",title:"First"');
  expect(changes.get(file)).toContain("<h1>{heading}</h1>");
  expect(pageHtml(changes.get(file)!, url)).toContain("<table>");
  ctx.native.articles.listing = "//outside.example/";
  expect(() =>
    nativeDestination(site, ctx.native, ctx.article.plan!, "light"),
  ).toThrow();
});

test("a static metadata refresh keeps owner attributes and rejects runtime head values", () => {
  const file = "pages/guides/light.jsx";
  const page =
    '<><Head><title data-key="name">First</title><meta key="summary" name="description" content="Prior"/><link rel="canonical" href="/guides/light" /></Head><main><h1>First</h1><p>Earlier</p></main></>';
  const ctx = project(
    {
      [file]: page,
      "pages/guides/index.jsx": '<a href="/guides/light">First</a>',
    },
    "refresh",
  );
  const after = writeNative(ctx).get(file)!;
  expect(after).toContain('data-key="name"');
  expect(after).toContain('key="summary"');
  expect(after.match(/rel="canonical"/g)).toHaveLength(1);
  ctx.files.set(file, after);
  ctx.article.draft!.markdown += "\n\nAnother paragraph.";
  const again = writeNative(ctx).get(file)!;
  expect(again.match(/name="description"/g)).toHaveLength(1);
  for (const invalid of [
    page.replace('content="Prior"', "content={currentUser.bio}"),
    page.replace(">First</title>", ">{runtimeTitle}</title>"),
  ]) {
    ctx.files.set(file, invalid);
    expect(() => writeNative(ctx)).toThrow(NativeWriteError);
  }
});

import { addBacklinks } from "../src/native/backlinks";

test("43E · New Markdown articles get relevant incoming links in the same change, skipping busy files and unrelated pages", () => {
  const second = "content/guides/flash.md";
  const ctx = project(
    {
      ...articles,
      [second]: md("flash", "Use a reflector for softer shadows."),
    },
    "link",
  );
  ctx.article.improvement = null;
  ctx.article.target = null;
  ctx.article.plan = { ...ctx.article.plan!, mode: "new", targetUrl: null };
  const earlier = {
    url: from,
    title: "Setting up your studio",
    keyword: "studio setup",
    publishedAt: time,
    paths: [peer],
    indexed: true,
    missing: false,
  };
  const fallback = {
    ...earlier,
    title: "Flash light",
    keyword: "light sources",
    url: site + "/guides/flash",
    paths: [second],
  };
  const propose = new Map<string, string>();
  const changes = addBacklinks(
    ctx,
    propose,
    site,
    "en",
    [earlier, fallback],
    new Date(time),
  );
  expect(changes).toEqual([
    {
      path: "/guides/setup",
      anchor: "studio light",
      destination: route,
      consolidate: false,
    },
  ]);
  expect(propose.get(peer)).toContain("[Studio Light](/guides/light)");
  expect(propose.get(peer)).toContain(
    "`studio light` and [studio light](/sources)",
  );
  expect(propose.has(second)).toBeFalse();
  const skip = { ...earlier, paths: [] };
  const unrelated = {
    ...fallback,
    title: "Coffee preparation",
    keyword: "coffee maker",
  };
  expect(
    addBacklinks(ctx, new Map(), site, "en", [skip, unrelated], new Date(time)),
  ).toEqual([]);
  const related = new Map<string, string>();
  addBacklinks(ctx, related, site, "en", [skip, fallback], new Date(time));
  expect(related.get(second)).toContain(
    "Related: [" + title + "](" + route + ")",
  );
});

test("a citation link changes only the source paragraph, even on replay, and leaves the destination intact", () => {
  const ctx = project(articles, "link");
  const improvement = ctx.article.improvement!;
  improvement.linkOnly = true;
  improvement.links[0]!.anchor = "Studio Light";
  const changes = new Map<string, string>();
  const links = coordinateImprovement(ctx, changes, site, "en");
  const updated = source.replace(
    "the Studio Light",
    "the [Studio Light](/guides/light)",
  );
  expect([...changes]).toEqual([[peer, updated]]);
  expect(coordinateImprovement(ctx, changes, site, "en")).toEqual(links);
  expect([...changes]).toEqual([[peer, updated]]);
  const html =
    '<link rel="canonical" href="' +
    url +
    '"><article><h1>' +
    title +
    "</h1><p>" +
    original +
    "</p></article>";
  const input = {
    site,
    url,
    title,
    markdown: original,
    faq: [],
    previousHash: null,
  };
  const base = checkArticle(input, new URL(url), html);
  if (!base.ok) throw Error(base.reason);
  const after = {
    ...input,
    markdown: "Place the [Studio Light](/guides/light) next to the camera.",
    improvement,
    previousHash: base.hash,
  };
  expect(checkArticle(after, new URL(url), html).ok).toBe(true);
  expect(
    checkArticle(after, new URL(url), html.replace(original, "Changed")).ok,
  ).toBe(false);
  expect(
    checkArticle({ ...after, previousHash: null }, new URL(url), html).ok,
  ).toBe(false);
  const linked =
    '<article><p>Place the <a href="' +
    route +
    '">Studio Light</a> next to the camera.</p></article>';
  expect(
    checkIncomingLink(site, url, links[0]!, new URL(from), linked),
  ).toBeNull();
  expect(
    checkIncomingLink(
      site,
      url,
      links[0]!,
      new URL(from),
      linked.replace(route, "/other"),
    ),
  ).toMatch(/missing/);
  expect(
    checkIncomingLink(
      site,
      url,
      links[0]!,
      new URL(from),
      linked.replace("Studio Light", "Other"),
    ),
  ).toMatch(/missing/);
  changes.set(peer, updated + " unrelated copy");
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  changes.clear();
  changes.set(target, articles[target] + " changed");
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  changes.clear();
  ctx.files.set(peer, updated);
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  ctx.files.set(peer, source);
  const approved = improvement.links[0]!;
  approved.anchor = "";
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  approved.anchor = "Studio Light";
  ctx.files.set(peer, source.replace("the Studio Light", "the Studio light"));
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  ctx.files.set(peer, source + "\n\nAnother Studio Light.");
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  ctx.files.set(peer, source);
  ctx.files.delete(target);
  expect(() => coordinateImprovement(ctx, changes, site, "en")).toThrow(
    NativeWriteError,
  );
  expect(changes.size).toBe(0);
});
