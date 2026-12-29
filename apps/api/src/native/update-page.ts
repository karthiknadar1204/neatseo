import type { JSXElement, StringLiteral } from "@babel/types";
import { posix } from "node:path";
import { preserveContent } from "./preserve";
import { sameAddress } from "../publication/live-address";
import { fileRoute, publicPath } from "./routes";
import { literal, roots } from "./stores";
import { articleElements, retainProse } from "./elements";
import {
  jsx,
  name,
  attr,
  label,
  updateListing,
  headChanges,
  patch,
  replaceLabel,
  jsxBody,
  script,
  unsupported,
  type Edit,
} from "./article-jsx";
import { type Placement, linkHtml } from "./improvement-links";
import {
  NativeWriteError,
  content,
  record,
  type NativeInput,
} from "./write-content";

export function nativePage(input: NativeInput, route: string) {
  const prefix = input.native.root ? input.native.root + "/" : "";
  const path = publicPath(route);
  const base = input.article.evidence?.site.url
    ? new URL(input.article.evidence.site.url).pathname.replace(/\/+$/, "")
    : "";
  const matches = [...input.files.keys()].filter((p) => {
    const file = fileRoute(p.slice(prefix.length));
    return (
      file && !file.dynamic && (file.base === path || base + file.base === path)
    );
  });
  if (matches.length !== 1) throw unsupported();
  return matches[0]!;
}

function embeddedHtml(nodes: JSXElement[]) {
  const blocks = new Map<string, StringLiteral>();
  let afterBody: number | null | undefined;
  const images = new Set<string>();
  function inspect(el: JSXElement) {
    const { name, attributes } = el.openingElement;
    if (name.type !== "JSXIdentifier") return;
    const tag = name.name;
    if (tag === "img" || tag === "Image") {
      for (const attr of attributes)
        if (
          attr.type === "JSXAttribute" &&
          attr.name.name === "src" &&
          attr.value?.type === "StringLiteral"
        )
          images.add(attr.value.value);
    }
    if (
      tag === "script" &&
      !attributes.some(
        (a) =>
          a.type === "JSXAttribute" &&
          a.name.name === "type" &&
          a.value?.type === "StringLiteral" &&
          a.value.value === "application/ld+json",
      )
    )
      return;
    for (const attr of attributes) {
      if (
        attr.type !== "JSXAttribute" ||
        attr.name.name !== "dangerouslySetInnerHTML"
      )
        continue;
      if (
        attr.value?.type !== "JSXExpressionContainer" ||
        attr.value.expression.type !== "ObjectExpression"
      )
        throw unsupported();
      const properties = attr.value.expression.properties;
      const pair = properties[0];
      if (
        properties.length !== 1 ||
        pair?.type !== "ObjectProperty" ||
        pair.computed ||
        !(
          (pair.key.type === "Identifier" && pair.key.name === "__html") ||
          (pair.key.type === "StringLiteral" && pair.key.value === "__html")
        ) ||
        pair.value.type !== "StringLiteral"
      )
        throw unsupported();
      const kind = tag === "script" ? "schema" : "body";
      if (blocks.has(kind)) throw unsupported();
      blocks.set(kind, pair.value);
      if (kind === "body") afterBody = el.end;
    }
  }
  for (const node of nodes) inspect(node);
  return {
    body: blocks.get("body"),
    graph: blocks.get("schema"),
    images,
    afterBody,
  };
}

export function editable(source: string, url: string) {
  const nodes = jsx(source);
  const { body, graph, images, afterBody } = embeddedHtml(nodes);
  const content = body
    ? { html: body.value, node: body, encode: script }
    : jsxBody(nodes);
  const declarations = roots("page.tsx", source);
  const node = declarations.get("metadata");
  const data = node ? literal(node, 0) : {};
  if (!record(data)) throw unsupported();
  const alternates = data.alternates ?? {};
  if (!record(alternates)) throw unsupported();
  const canonical = (ref: unknown) => {
    const target = typeof ref === "string" && URL.parse(ref, url);
    if (!target || !sameAddress(new URL(url).origin, url, target))
      throw unsupported();
  };
  if (alternates.canonical !== undefined) canonical(alternates.canonical);
  const links = nodes.filter(
    (el) => name(el) === "link" && attr(el, "rel") === "canonical",
  );
  for (const link of links) canonical(attr(link, "href"));
  if (links.length > 1 || (node && links.length)) throw unsupported();

  const schema: unknown = graph ? JSON.parse(graph.value) : {};
  if (!record(schema)) throw unsupported();
  const main: unknown = Array.isArray(schema["@graph"])
    ? schema["@graph"][0]
    : schema;
  if (
    !record(main) ||
    (graph &&
      (!["Article", "BlogPosting"].includes(String(main["@type"])) ||
        typeof main.headline !== "string" ||
        typeof main.datePublished !== "string"))
  )
    throw unsupported();
  const headings = nodes.filter((el) => name(el) === "h1");
  const heading = headings[0];
  const title = heading && label(heading);
  const terms = heading?.children.filter(
    (c) => c.type !== "JSXText" || !!c.value.trim(),
  );
  const expr =
    terms?.length === 1 && terms[0]?.type === "JSXExpressionContainer"
      ? terms[0].expression
      : null;
  const titleNode =
    expr?.type === "Identifier" ? declarations.get(expr.name) : null;
  const headingValue =
    title ?? (titleNode?.type === "StringLiteral" ? titleNode.value : null);
  if (
    headings.length > 1 ||
    !headingValue ||
    (!graph &&
      nodes.some(
        (el) =>
          name(el) === "script" && attr(el, "type") === "application/ld+json",
      ))
  )
    throw unsupported();
  const time = nodes.find((el) => name(el) === "time");
  const published = time && attr(time, "dateTime");
  const headline = headingValue;
  const date =
    main.datePublished ??
    (published && Number.isFinite(Date.parse(published)) ? published : null);
  const metadata = script(data);
  const priorSchema = script(schema);
  const save = (
    prose: string,
    nextGraph: unknown,
    route: {
      path: string;
      title: string;
      description: string;
      nextPages: boolean;
    } | null,
  ) => {
    const edits: Edit[] = [];
    if (content.html !== prose)
      edits.push({ node: content.node, text: content.encode(prose) });
    if (graph && priorSchema !== script(nextGraph))
      edits.push({ node: graph, text: script(script(nextGraph)) });
    if (node && metadata !== script(data))
      edits.push({ node, text: script(data) });
    let prefix = "";
    if (route) {
      if (heading && title && title !== route.title)
        edits.push(replaceLabel(heading, route.title));
      if (titleNode && headingValue !== route.title)
        edits.push({ node: titleNode, text: script(route.title) });
      if (!graph && nextGraph) {
        const pos = afterBody ?? content.node.end;
        edits.push({
          node: { start: pos, end: pos },
          text:
            '<script type="application/ld+json" dangerouslySetInnerHTML={{__html:' +
            script(script(nextGraph)) +
            "}} />",
        });
      }
      if (!node) {
        if (
          /\b(?:generateMetadata|export\s*\{[^}]*\bmetadata\b|use client)\b/.test(
            source,
          )
        )
          throw unsupported();
        if (/(?:^|\/)app\/(?:.*\/)?page\.[jt]sx?$/.test(route.path)) {
          if (links.length) throw unsupported();
          prefix = "export const metadata = " + script(data) + ";\n";
        } else {
          const head = headChanges(nodes, content.node.start, route, url);
          prefix = head.prefix;
          edits.push(...head.edits);
        }
      }
    }
    const text = prefix + patch(source, edits);
    jsx(text);
    return text;
  };
  return {
    html: content.html,
    schema,
    images,
    main,
    save,
    data,
    alternates,
    headline,
    date,
  };
}

export function pageHtml(source: string, url: string) {
  return editable(source, url).html;
}

export function linkPage(source: string, edit: Placement) {
  const page = editable(source, edit.from);
  if (edit.consolidate) {
    if (!page.alternates.canonical) throw unsupported();
    page.alternates.canonical = edit.to;
    page.main.mainEntityOfPage = { "@type": "WebPage", "@id": edit.to };
  }
  return page.save(linkHtml(page.html, edit), page.schema, null);
}

function repoint(text: string, old: string, value: string) {
  if (!old || old === value) return text;
  const original = JSON.stringify(old);
  if (text.indexOf(original) !== text.lastIndexOf(original))
    throw new NativeWriteError(
      "More than one location uses the original article text. Check the listing before publishing.",
    );
  return text.replace(original, () => script(value));
}

function contents(source: string, sections: { id: string; title: string }[]) {
  const lists = [
    ...source.matchAll(/(<(?:ol|ul)\b[^>]*>)([\s\S]*?)(<\/(?:ol|ul)>)/g),
  ].filter((m) => m[2]!.includes('href="#section-'));
  if (!lists.length) return source;
  const list = lists[0]!;
  const items = [
    ...list[2]!.matchAll(
      /<li\b[^>]*>\s*<a\b[^>]* href="#section-\d+"[^>]*>[^<]*<\/a>\s*<\/li>/g,
    ),
  ];
  if (
    lists.length !== 1 ||
    !items.length ||
    items.map((m) => m[0]).join("") !==
      list[2]!.trim().replace(/<\/li>\s+<li/g, "</li><li")
  )
    throw unsupported();
  return source.replace(
    list[0],
    () =>
      list[1] +
      sections
        .map(({ id, title }, index) => {
          const line = items[index]?.[0] ?? items[0]![0];
          return line
            .replace(/href="#section-\d+"/, () => 'href="#' + id + '"')
            .replace(/>[^<]*<\/a>/, () => ">{" + script(title) + "}</a>");
        })
        .join("\n") +
      list[3],
  );
}

export function updateNativePage(input: NativeInput) {
  const { article, route, files } = input;
  const path = nativePage(input, route);
  const listing = nativePage(
    input,
    input.native.articles.listing ?? posix.dirname(route.replace(/\/+$/, "")),
  );
  const before = files.get(path)!;
  const index = files.get(listing)!;
  const { preview, plan, draft } = article;
  if (
    !article.target ||
    !preview ||
    !plan ||
    !draft ||
    !/\.[jt]sx?$/.test(path)
  )
    throw unsupported();
  const page = editable(before, article.target);
  const oldImage =
    typeof page.main.image === "string"
      ? URL.parse(page.main.image, preview.url)
      : null;
  const templateCover =
    oldImage &&
    (page.images.has(oldImage.href) || page.images.has(oldImage.pathname));
  const story = content(
    input,
    path,
    plan.slug,
    {},
    { titleInBody: false, coverInBody: !templateCover, separateFaq: false },
  );
  const next = retainProse(articleElements(story.markdown), page.html);
  const schema = structuredClone(preview.schema);
  const post = Array.isArray(schema["@graph"]) ? schema["@graph"][0] : schema;
  if (page.date) post.datePublished = page.date;
  if (story.image) post.image = new URL(story.image, preview.url).href;
  else if (page.main.image) post.image = page.main.image;
  preserveContent(page.html, next.html, preview.url);
  const description = page.data.description;
  const reviseExcerpt = (text: string) =>
    repoint(
      text,
      typeof description === "string" ? description : "",
      preview.excerpt,
    );
  page.data.alternates = {
    ...page.alternates,
    canonical: page.alternates.canonical ?? preview.url,
  };
  if (record(page.data.title)) page.data.title.absolute = plan.title;
  else page.data.title = plan.title;
  page.data.description = preview.excerpt;
  page.data.openGraph = {
    ...(record(page.data.openGraph) ? page.data.openGraph : {}),
    title: plan.title,
    description: preview.excerpt,
    url: preview.url,
    type: "article",
    ...(story.image ? { images: [post.image] } : {}),
  };
  let after = page.save(next.html, schema, {
    path,
    title: plan.title,
    description: preview.excerpt,
    nextPages: input.native.framework === "Next.js",
  });
  after = reviseExcerpt(after);
  if (typeof page.main.image === "string" && story.image) {
    const old = new URL(page.main.image, preview.url);
    after = repoint(
      repoint(after, old.href, post.image),
      old.pathname,
      story.image,
    );
    if (old.pathname !== story.image && draft.cover)
      after = after.replace(/<img\b[^>]*>/g, (tag) =>
        tag.includes('src="' + story.image + '"')
          ? tag.replace(
              /\balt="[^"]*"/,
              () => "alt={" + script(draft.cover!.alt) + "}",
            )
          : tag,
      );
  }
  after = contents(after, next.sections);
  const revised = updateListing(
    index,
    preview.url,
    { title: page.headline, description },
    { title: plan.title, description: preview.excerpt },
  );
  roots(path, after);
  if (revised !== index) {
    roots(listing, revised);
    story.changes.set(listing, revised);
  }
  if (after !== before) story.changes.set(path, after);
  return story.changes;
}
