import { posix } from "node:path";
import { parse } from "@babel/parser";
import { NodeHtmlMarkdown } from "node-html-markdown";
import type { NativeImplementation } from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { safeSourceText } from "../repository-archive";
import {
  attr,
  jsx,
  label,
  name,
  patch,
  replaceLabel,
  script,
  unsupported,
  updateListing,
  type Edit,
} from "./article-jsx";
import { editable } from "./update-page";
import { ownerBody, type Text } from "./owner-markdown";
import { articleElements, retainProse } from "./elements";
import { record } from "./write-content";
import { fileRoute } from "./routes";
import { scope } from "./project";

export function nativeDocument(path: string, url: string, source: string) {
  if (!safeSourceText(source)) throw unsupported();
  const page = editable(source, url);
  const current = {
    title: page.headline,
    description:
      typeof page.data.description === "string" ? page.data.description : "",
    body: NodeHtmlMarkdown.translate(page.html),
  };
  function render(change: Text) {
    const body = ownerBody(change);
    const { title, description } = change;
    const next = retainProse(articleElements(body), page.html);
    const data = page.data;
    if (record(data.title)) data.title.absolute = title;
    else data.title = title;
    data.description = description;
    for (const channel of [data.openGraph, data.twitter])
      if (record(channel)) Object.assign(channel, { title, description });
    Object.assign(page.main, {
      "@type": page.main["@type"] ?? "Article",
      headline: title,
      description,
    });
    if (page.date) page.main.datePublished = page.date;
    if (body !== current.body) {
      delete page.main.articleBody;
      if (Array.isArray(page.schema["@graph"]))
        page.schema["@graph"] = page.schema["@graph"].filter(
          (item) => !record(item) || item["@type"] !== "FAQPage",
        );
    }
    const rendered = page.save(
      body === current.body ? page.html : next.html,
      page.date ? page.schema : null,
      { title, description, path, nextPages: /(?:^|\/)pages\//.test(path) },
    );
    const nodes = jsx(rendered);
    const edits: Edit[] = [];
    const links = nodes.filter(
      (el) => name(el) === "a" && /^#section-\d+$/.test(attr(el, "href") ?? ""),
    );
    const sameNavigation =
      links.length === next.sections.length &&
      next.sections.every(
        (section, i) =>
          attr(links[i]!, "href") === "#" + section.id &&
          label(links[i]!) === section.title,
      );
    if (links.length && body !== current.body && !sameNavigation) {
      const [first] = links;
      const nav = nodes.find(
        (el) =>
          name(el) === "nav" &&
          links.every((a) => el.children.includes(a)) &&
          el.children.every((child) =>
            child.type === "JSXText"
              ? !child.value.trim()
              : child.type === "JSXElement" && links.includes(child),
          ),
      );
      if (nav && first && nav.closingElement) {
        const list = next.sections.map(({ id, title }, i) => {
          const anchor = links[i] ?? first;
          if (
            !anchor.closingElement ||
            !label(anchor) ||
            !/^section-\d+$/.test(id)
          )
            throw unsupported();
          const open = rendered.slice(
            anchor.start!,
            anchor.openingElement.end!,
          );
          if (!/href=["']#section-\d+["']/.test(open)) throw unsupported();
          return (
            open.replace(/href=["']#section-\d+["']/, 'href="#' + id + '"') +
            "{" +
            script(title) +
            "}</a>"
          );
        });
        edits.push({
          node: {
            start: nav.openingElement.end,
            end: nav.closingElement.start,
          },
          text: list.join("\n"),
        });
      } else {
        if (links.length !== next.sections.length) throw unsupported();
        for (const link of links) {
          const section = next.sections.find(
            (s) => "#" + s.id === attr(link, "href"),
          );
          if (!section || !label(link)) throw unsupported();
          edits.push(replaceLabel(link, section.title));
        }
      }
    }
    for (const el of nodes)
      if (
        name(el) === "p" &&
        description !== current.description &&
        current.description &&
        label(el) === current.description
      )
        edits.push(replaceLabel(el, description));
    const result = patch(rendered, edits);
    if (!safeSourceText(result) || editable(result, url).headline !== title)
      throw unsupported();
    return result;
  }
  return { current, render };
}

export function ownerPaths(native: NativeImplementation, paths: string[]) {
  const { prefix, paths: eligible } = scope({
    root: native.root,
    files: new Map(),
    paths,
    routes: [],
  });
  const listing =
    native.articles.listing ?? posix.dirname(native.articles.pattern!);
  const matching = eligible.filter((path) => {
    const relative = path.slice(prefix.length);
    const file = fileRoute(relative);
    return (
      /\.[jt]sx?$/.test(path) && file && !file.dynamic && file.base === listing
    );
  });
  if (matching.length !== 1) throw new WorkspaceError(409, "NATIVE_ROUTE");
  return {
    listing: matching[0]!,
    sitemaps: eligible.filter((path) =>
      /^(?:src\/)?app\/sitemap\.[jt]s$/.test(path.slice(prefix.length)),
    ),
  };
}

export function ownerListing(
  source: string,
  url: string,
  prior: Text,
  next: Text | null,
) {
  const nodes = jsx(source);
  const matches = nodes.filter((el) => {
    if (!["Link", "a", "NavLink"].includes(name(el))) return false;
    const href = attr(el, "href") ?? attr(el, "to");
    return (
      href &&
      URL.parse(href, url)?.href.replace(/\/$/, "") === url.replace(/\/$/, "")
    );
  });
  if (matches.length !== 1) throw unsupported();
  const link = matches[0]!;
  const card = nodes.find(
    (el) =>
      ["article", "li"].includes(name(el)) &&
      el.start! < link.start! &&
      el.end! > link.end!,
  );
  if (!next) {
    const item = card ?? link;
    if (
      nodes.some(
        (el) =>
          el !== link &&
          el.start! > item.start! &&
          el.end! < item.end! &&
          ["Link", "a", "NavLink"].includes(name(el)),
      )
    )
      throw unsupported();
    const result = patch(source, [{ node: item, text: "" }]);
    jsx(result);
    return result;
  }
  const edits: Edit[] = [];
  if (card && prior.description && next.description !== prior.description)
    for (const el of nodes)
      if (
        name(el) === "p" &&
        el.start! > card.start! &&
        el.end! < card.end! &&
        label(el) === prior.description
      )
        edits.push(replaceLabel(el, next.description));
  const result = updateListing(patch(source, edits), url, prior, next);
  jsx(result);
  return result;
}

export function removeSitemapPage(source: string, url: string) {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  const exp = ast.program.body.find(
    (n) => n.type === "ExportDefaultDeclaration",
  );
  if (
    exp?.type !== "ExportDefaultDeclaration" ||
    exp.declaration.type !== "FunctionDeclaration"
  )
    return source;
  const last = exp.declaration.body.body.at(-1);
  const output = last?.type === "ReturnStatement" ? last.argument : null;
  const first = output?.type === "CallExpression" ? output.arguments[0] : null;
  const list =
    first?.type === "CallExpression" && first.callee.type === "MemberExpression"
      ? first.callee.object
      : output;
  if (list?.type !== "ArrayExpression") return source;
  const keep = list.elements.filter(
    (el) =>
      !(
        el?.type === "ObjectExpression" &&
        el.properties.some(
          (p) =>
            p.type === "ObjectProperty" &&
            !p.computed &&
            ((p.key.type === "StringLiteral" && p.key.value === "url") ||
              (p.key.type === "Identifier" && p.key.name === "url")) &&
            p.value.type === "StringLiteral" &&
            p.value.value.replace(/\/$/, "") === url.replace(/\/$/, ""),
        )
      ),
  );
  if (keep.length === list.elements.length) return source;
  if (list.elements.some((el) => !el)) throw unsupported();
  return patch(source, [
    {
      node: list,
      text:
        "[" +
        keep.map((el) => source.slice(el!.start!, el!.end!)).join(",") +
        "]",
    },
  ]);
}
