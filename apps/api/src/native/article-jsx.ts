import { parse } from "@babel/parser";
import type { JSXElement, JSXFragment, Node } from "@babel/types";
import { load } from "cheerio";
import { NativeWriteError, record } from "./write-content";
import { literal, roots } from "./stores";
import { sameAddress } from "../publication/live-address";

export const unsupported = () =>
  new NativeWriteError(
    "The existing page has no unambiguous, editable article body. Its template and application code were preserved.",
  );

export const script = (value: unknown) =>
  JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");

type Child = JSXElement["children"][number];
type Span = Pick<Node, "start" | "end">;
export type Edit = { node: Span; text: string };

export function patch(source: string, edits: Edit[]) {
  let limit = source.length;
  for (const { node, text } of edits.sort(
    (a, b) => b.node.start! - a.node.start! || b.node.end! - a.node.end!,
  )) {
    if (node.start == null || node.end == null || node.end > limit)
      throw unsupported();
    source = source.slice(0, node.start) + text + source.slice(node.end);
    limit = node.start;
  }
  return source;
}

function containers(source: string) {
  const nodes: (JSXElement | JSXFragment)[] = [];
  function visit(value: unknown) {
    if (Array.isArray(value)) value.forEach(visit);
    if (!record(value) || !value.type) return;
    if (value.type === "JSXElement" || value.type === "JSXFragment")
      nodes.push(value as unknown as JSXElement | JSXFragment);
    Object.values(value).forEach(visit);
  }
  visit(
    parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] })
      .program,
  );
  return nodes;
}

export function jsx(source: string) {
  return containers(source).filter((node) => node.type === "JSXElement");
}

export function staticCopy(source: string) {
  const spans: Span[] = [];
  for (const node of containers(source)) {
    for (const child of node.children) {
      if (child.type === "JSXText") spans.push(child);
      if (
        child.type === "JSXExpressionContainer" &&
        child.expression.type === "StringLiteral"
      )
        spans.push(child.expression);
    }
    if (node.type !== "JSXElement") continue;
    for (const attr of node.openingElement.attributes) {
      if (
        attr.type !== "JSXAttribute" ||
        attr.name.type !== "JSXIdentifier" ||
        !/^(?:href|src|alt|title|aria-label)$/.test(attr.name.name)
      )
        continue;
      const value =
        attr.value?.type === "JSXExpressionContainer"
          ? attr.value.expression
          : attr.value;
      if (value?.type === "StringLiteral") spans.push(value);
    }
  }
  return spans;
}

export function name(el: JSXElement) {
  const tag = el.openingElement.name;
  return tag.type === "JSXIdentifier" ? tag.name : "";
}

export function attr(el: JSXElement, key: string) {
  for (const item of el.openingElement.attributes) {
    if (item.type !== "JSXAttribute" || item.name.name !== key) continue;
    if (item.value?.type === "StringLiteral") return item.value.value;
    if (
      item.value?.type === "JSXExpressionContainer" &&
      item.value.expression.type === "StringLiteral"
    )
      return item.value.expression.value;
    throw unsupported();
  }
}

function text(child: Child) {
  if (child.type === "JSXText") return child.value;
  if (
    child.type === "JSXExpressionContainer" &&
    child.expression.type === "StringLiteral"
  )
    return child.expression.value;
}

export function label(el: JSXElement) {
  const parts = el.children.map(text);
  if (parts.every((s) => s !== undefined))
    return parts.join("").trim().replace(/\s+/g, " ");
}

export function replaceLabel(el: JSXElement, value: string) {
  return {
    node: { start: el.openingElement.end, end: el.closingElement!.start },
    text: "{" + script(value) + "}",
  };
}

export function headChanges(
  nodes: JSXElement[],
  start: Span["start"],
  route: { title: string; description: string; nextPages: boolean },
  url: string,
) {
  const heads = nodes.filter((el) =>
    ["Head", "Helmet", "ArticleHead"].includes(name(el)),
  );
  const target = heads[0];
  if (heads.length > 1 || target?.openingElement.selfClosing)
    throw unsupported();
  const children = target ? target.children : nodes;
  const edits: Edit[] = [];
  const seen = new Set<string>();
  for (const field of children) {
    if (field.type !== "JSXElement") continue;
    const tag = name(field);
    if (
      tag === "title" &&
      !target &&
      nodes.some(
        (el) =>
          name(el) === "svg" &&
          el.start! < field.start! &&
          el.end! > field.end!,
      )
    )
      continue;
    if (
      tag !== "title" &&
      !(tag === "meta" && attr(field, "name") === "description") &&
      !(tag === "link" && attr(field, "rel") === "canonical")
    )
      continue;
    if (
      seen.has(tag) ||
      field.openingElement.attributes.some(
        (a) => a.type === "JSXSpreadAttribute",
      )
    )
      throw unsupported();
    seen.add(tag);
    if (tag === "title") {
      if (!label(field)) throw unsupported();
      edits.push(replaceLabel(field, route.title));
    }
    if (tag === "meta") {
      const content = field.openingElement.attributes.find(
        (a) => a.type === "JSXAttribute" && a.name.name === "content",
      );
      if (
        content?.type !== "JSXAttribute" ||
        !content.value ||
        attr(field, "content") === undefined
      )
        throw unsupported();
      edits.push({
        node: content.value,
        text: "{" + script(route.description) + "}",
      });
    }
  }
  if (!target && seen.size && route.nextPages) throw unsupported();
  let tags = "";
  if (!seen.has("title"))
    tags += "<title>{" + script(route.title) + "}</title>";
  if (!seen.has("meta"))
    tags +=
      '<meta name="description" content={' + script(route.description) + "} />";
  if (!seen.has("link"))
    tags += '<link rel="canonical" href={' + script(url) + "} />";
  const prefix =
    !target && route.nextPages ? 'import ArticleHead from "next/head";\n' : "";
  const pos = target?.openingElement.end ?? start;
  if (tags)
    edits.push({
      node: { start: pos, end: pos },
      text: prefix ? "<ArticleHead>" + tags + "</ArticleHead>" : tags,
    });
  return { prefix, edits };
}

export function updateListing(
  source: string,
  url: string,
  prior: { title: string; description: unknown },
  next: { title: string; description: string },
) {
  const edits: Edit[] = [];
  const matches = (ref: unknown) => {
    const target = typeof ref === "string" && URL.parse(ref, url);
    return target && sameAddress(new URL(url).origin, url, target);
  };
  for (const el of jsx(source)) {
    if (
      !["a", "Link", "NavLink"].includes(name(el)) ||
      label(el) !== prior.title
    )
      continue;
    if (
      matches(attr(el, "href") ?? attr(el, "to")) &&
      next.title !== prior.title
    )
      edits.push(replaceLabel(el, next.title));
  }
  for (const list of roots("listing.tsx", source).values()) {
    if (list.type !== "ArrayExpression") continue;
    for (const row of list.elements) {
      if (row?.type !== "ObjectExpression") continue;
      const data = literal(row, 0);
      if (
        !record(data) ||
        !matches(data.href ?? data.url ?? data.path ?? data.to)
      )
        continue;
      for (const prop of row.properties) {
        if (
          prop.type !== "ObjectProperty" ||
          prop.value.type !== "StringLiteral"
        )
          continue;
        const key =
          prop.key.type === "Identifier"
            ? prop.key.name
            : prop.key.type === "StringLiteral"
              ? prop.key.value
              : "";
        const slot = /^(?:title|headline)$/.test(key)
          ? "title"
          : /^(?:excerpt|description|summary)$/.test(key)
            ? "description"
            : null;
        if (
          slot &&
          prop.value.value === prior[slot] &&
          prior[slot] !== next[slot]
        )
          edits.push({ node: prop.value, text: script(next[slot]) });
      }
    }
  }
  return patch(source, edits);
}

const block = /^(?:p|h[2-6]|ol|ul|pre|blockquote|table|hr|figure)$/;
const inline =
  /^(?:li|strong|em|b|i|a|br|code|span|del|img|figcaption|thead|tbody|tr|th|td|div|s|sup|sub)$/;
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function staticHtml(child: Child): string {
  const value = text(child);
  if (value !== undefined) return escape(value);
  if (child.type !== "JSXElement") throw unsupported();
  const tag = name(child);
  if (!block.test(tag) && !inline.test(tag)) throw unsupported();
  let html = "<" + tag;
  for (const prop of child.openingElement.attributes) {
    if (prop.type !== "JSXAttribute" || prop.name.type !== "JSXIdentifier")
      throw unsupported();
    const key = prop.name.name;
    if (
      tag === "div" &&
      key === "style" &&
      prop.value?.type === "JSXExpressionContainer" &&
      prop.value.expression.type === "ObjectExpression"
    ) {
      const style = literal(prop.value.expression, 0);
      if (
        !record(style) ||
        Object.keys(style).length !== 2 ||
        style.maxWidth !== "100%" ||
        style.overflowX !== "auto"
      )
        throw unsupported();
      html += ' style="max-width:100%;overflow-x:auto"';
      continue;
    }
    if (
      !/^(?:className|id|href|src|title|alt|rel|target|width|height|loading|align|start)$/.test(
        key,
      )
    )
      throw unsupported();
    html +=
      " " +
      (key === "className" ? "class" : key) +
      '="' +
      escape(attr(child, key)!) +
      '"';
  }
  return (
    html +
    ">" +
    child.children.map(staticHtml).join("") +
    (child.openingElement.selfClosing ? "" : "</" + tag + ">")
  );
}

function tableWrap(el: JSXElement) {
  if (name(el) !== "div") return false;
  const children = el.children.filter((c) => text(c)?.trim() !== "");
  return (
    children.length === 1 &&
    children[0]?.type === "JSXElement" &&
    name(children[0]) === "table"
  );
}

function renderJsx(html: string) {
  const $ = load(html, null, false);
  const nodes = $.root().contents().toArray();
  function render(node: (typeof nodes)[number]): string {
    if (node.type === "text")
      return node.data.trim() || node.data === " "
        ? "{" + script(node.data) + "}"
        : "\n";
    if (
      node.type !== "tag" ||
      (!block.test(node.name) && !inline.test(node.name))
    )
      throw unsupported();
    let open = "<" + node.name;
    for (const [key, value] of Object.entries(node.attribs)) {
      if (
        key === "style" &&
        node.name === "div" &&
        value === "max-width:100%;overflow-x:auto"
      ) {
        open += ' style={{ maxWidth:"100%", overflowX:"auto" }}';
        continue;
      }
      if (
        !/^(?:class|id|href|src|title|alt|rel|target|width|height|loading|align|start)$/.test(
          key,
        )
      )
        throw unsupported();
      open +=
        " " +
        (key === "class" ? "className" : key) +
        '="' +
        escape(value).replaceAll("{", "&#123;").replaceAll("}", "&#125;") +
        '"';
    }
    return (
      open +
      (/^(img|br|hr)$/.test(node.name)
        ? " />"
        : ">" + node.children.map(render).join("") + "</" + node.name + ">")
    );
  }
  return nodes.map(render).join("").trim();
}

export function jsxBody(nodes: JSXElement[]) {
  const articles = nodes.filter((el) => name(el) === "article");
  const roots = articles.length
    ? articles
    : nodes.filter((el) => name(el) === "main");
  if (roots.length !== 1) throw unsupported();
  const choices: Child[][] = [];
  function find(el: JSXElement) {
    const children = el.children;
    const blocks = children.filter(
      (child) =>
        child.type === "JSXElement" &&
        (block.test(name(child)) || tableWrap(child)),
    );
    if (blocks.length) {
      const range = children.slice(
        children.indexOf(blocks[0]!),
        children.indexOf(blocks.at(-1)!) + 1,
      );
      if (range.some((c) => !blocks.includes(c) && text(c)?.trim() !== ""))
        throw unsupported();
      choices.push(range);
    }
    for (const child of children)
      if (
        child.type === "JSXElement" &&
        ["div", "section"].includes(name(child)) &&
        !tableWrap(child)
      )
        find(child);
  }
  find(roots[0]!);
  if (choices.length !== 1) throw unsupported();
  const group = choices[0]!;
  const html = group.map(staticHtml).join("");
  if (!/<p[ >]/.test(html)) throw unsupported();
  return {
    html,
    node: { start: group[0]!.start, end: group.at(-1)!.end },
    encode: renderJsx,
  };
}
