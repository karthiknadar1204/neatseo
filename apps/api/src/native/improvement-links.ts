import type { Improvement } from "@repo/contracts";
import { load } from "cheerio";
import { marked } from "marked";
import { sameAddress } from "../publication/live-address";
import { publicPath } from "./routes";
import { NativeWriteError, eol } from "./write-content";

export type IncomingLink = {
  destination?: string;
  path: string;
  anchor: string;
  consolidate: boolean;
};

export function incomingLinks(
  site: string,
  destination: string,
  improvement: Improvement | null | undefined,
): IncomingLink[] {
  if (!improvement) return [];
  const target = new URL(destination);
  const consolidate = improvement.kind === "consolidate";
  if (
    improvement.blocked ||
    (improvement.linkOnly &&
      (improvement.kind !== "link" ||
        improvement.links.length !== 1 ||
        !improvement.links[0]?.anchor.trim())) ||
    !sameAddress(site, improvement.url, target) ||
    target.search ||
    !publicPath(target.pathname) ||
    improvement.links.length > 2 ||
    (["orphan", "link", "consolidate"].includes(improvement.kind) &&
      !improvement.links.length)
  )
    throw new NativeWriteError(
      "The selected improvement no longer matches the approved article.",
    );
  const paths = new Set<string>();
  return improvement.links.map(({ from, to, anchor }) => {
    const page = URL.parse(from);
    const path = page && publicPath(page.pathname);
    if (
      !page ||
      !path ||
      page.search ||
      !sameAddress(site, from, page) ||
      !sameAddress(site, to, target) ||
      sameAddress(site, destination, page) ||
      paths.has(path) ||
      !improvement.related.some((r) => sameAddress(site, r.url, page)) ||
      anchor.length > 200 ||
      /[\p{Cc}<>{}[\]\x60\\]/u.test(anchor)
    )
      throw new NativeWriteError(
        "Review the internal link sources and destination before publication.",
      );
    paths.add(path);
    return { path: page.pathname, anchor: anchor.trim(), consolidate };
  });
}

export type Placement = IncomingLink & {
  exact?: boolean;
  from: string;
  to: string;
  title: string;
  language: string;
};

function textRange(text: string, { anchor, exact }: Placement) {
  const words = anchor
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const match = new RegExp(
    "(?<![\\p{L}\\p{N}./@_-])" +
      words.join("\\s+") +
      "(?![\\p{L}\\p{N}_-]|\\.\\p{L})",
    exact ? "u" : "iu",
  ).exec(text);
  if (
    !match ||
    /\S+(?:@|:\/\/)|www\./.test(text.slice(0, match.index).split(/\s/).at(-1)!)
  )
    return null;
  return { offset: match.index, label: match[0] };
}

function alreadyLinked(hrefs: string[], edit: Placement) {
  const base = new URL(edit.to).origin;
  let internal = 0;
  for (const href of hrefs) {
    const url = URL.parse(href, edit.from);
    if (
      !url ||
      url.origin.replace("://www.", "://") !== base.replace("://www.", "://")
    )
      continue;
    if (sameAddress(base, edit.to, url)) return true;
    if (!href.startsWith("#")) internal++;
  }
  if (internal >= 10)
    throw new NativeWriteError(
      "The source article already contains ten internal links.",
    );
  return false;
}

const faq =
  /^(?:faq\b|frequently asked|common questions|שאלות נפוצות|preguntas frecuentes|questions fréquentes|häufige fragen|perguntas frequentes|domande frequenti|veelgestelde vragen)/iu;
function fallback(edit: Placement) {
  if (edit.anchor)
    throw new NativeWriteError(
      "The selected link text no longer occurs in the source article’s prose.",
    );
  const language = edit.language.toLowerCase().split(/[-_]/)[0]!;
  const labels: Record<string, string> = {
    en: "Related",
    he: "כדאי לקרוא גם",
    es: "Relacionado",
    fr: "À lire aussi",
    de: "Siehe auch",
    pt: "Leia também",
    it: "Leggi anche",
    nl: "Lees ook",
  };
  const label = Object.hasOwn(labels, language) ? labels[language] : null;
  return label ? label + ": " : "";
}

export function linkMarkdown(body: string, edit: Placement) {
  const nl = eol(body);
  const text = body.replaceAll("\r\n", "\n");
  const tokens = marked.lexer(text);
  const hrefs: string[] = [];
  marked.walkTokens(tokens, (t) => {
    if (t.type === "link") hrefs.push(t.href);
  });
  if (alreadyLinked(hrefs, edit)) return body;
  if (
    tokens.some(
      (t) =>
        t.type === "html" ||
        (t.type !== "code" &&
          (/^\s*(?:import|export)\s/m.test(t.raw) ||
            /[{}]/.test(t.raw) ||
            ("tokens" in t && t.tokens?.some((p) => p.type === "html")))),
    )
  )
    throw new NativeWriteError(
      "The source contains embedded components that cannot be linked safely.",
    );
  const href = new URL(edit.to).pathname;
  let cursor = 0;
  let at = text.length;
  for (const token of tokens) {
    const start = text.indexOf(token.raw, cursor);
    if (start < 0)
      throw new NativeWriteError("The source paragraph could not be verified.");
    cursor = start + token.raw.length;
    if (token.type === "heading" && token.depth === 2 && faq.test(token.text)) {
      at = start;
      break;
    }
    if (!edit.anchor || token.type !== "paragraph") continue;
    let offset = start;
    for (const part of token.tokens ?? []) {
      if (!text.startsWith(part.raw, offset)) break;
      const found =
        (part.type === "text" ||
          ((part.type === "strong" || part.type === "em") &&
            part.tokens?.every((t) => t.type === "text"))) &&
        !/[[\]<>]/.test(part.raw) &&
        textRange(part.raw, edit);
      if (found) {
        const pos = offset + found.offset;
        const result =
          text.slice(0, pos) +
          "[" +
          found.label +
          "](" +
          href +
          ")" +
          text.slice(pos + found.label.length);
        return result.replaceAll("\n", nl);
      }
      offset += part.raw.length;
    }
  }
  const line =
    fallback(edit) +
    "[" +
    edit.title.replace(/[\\[\]\x60*_]/g, "\\$&") +
    "](" +
    href +
    ")";
  const suffix = text.slice(at);
  return (
    text.slice(0, at).trimEnd() +
    "\n\n" +
    line +
    (suffix ? "\n\n" + suffix : "\n")
  ).replaceAll("\n", nl);
}

const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function linkHtml(html: string, edit: Placement) {
  const $ = load(html, { sourceCodeLocationInfo: true }, false);
  if (
    alreadyLinked(
      $("a[href]")
        .toArray()
        .map((a) => $(a).attr("href")!),
      edit,
    )
  )
    return html;
  const href = new URL(edit.to).pathname;
  const link = (label: string) =>
    '<a href="' + href + '">' + escape(label) + "</a>";
  const before =
    $("h2")
      .toArray()
      .find((h) => faq.test($(h).text().trim()))?.sourceCodeLocation
      ?.startOffset ?? html.length;
  if (edit.anchor) {
    for (const el of $("p, p strong, p em").toArray()) {
      if (
        $(el).closest(
          "a,pre,code,nav,aside,footer,script,style,template,form,[hidden]",
        ).length
      )
        continue;
      for (const node of $(el).contents().toArray()) {
        const loc = node.sourceCodeLocation;
        if (node.type !== "text" || !loc || loc.startOffset >= before) continue;
        const found = textRange(
          html.slice(loc.startOffset, loc.endOffset),
          edit,
        );
        if (!found) continue;
        const pos = loc.startOffset + found.offset;
        return (
          html.slice(0, pos) +
          link(found.label) +
          html.slice(pos + found.label.length)
        );
      }
    }
  }
  return (
    html.slice(0, before) +
    "<p>" +
    fallback(edit) +
    link(edit.title) +
    "</p>" +
    html.slice(before)
  );
}
