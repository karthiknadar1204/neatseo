import { isDeepStrictEqual } from "node:util";
import { load } from "cheerio";
import { marked } from "marked";
import { nativeDestination, WorkspaceError } from "@repo/db";
import { posix } from "node:path";
import { sameAddress } from "../publication/live-address";
import {
  incomingLinks,
  linkHtml,
  linkMarkdown,
  type Placement,
} from "./improvement-links";
import { nativePage, linkPage, pageHtml } from "./update-page";
import { markdownMembers } from "./write-markdown";
import { editStoredArticle, prepareStore } from "./write-store";
import { proseKey } from "./write-fields";
import {
  keyOf,
  NativeWriteError,
  UnknownConvention,
  type Entry,
  type NativeInput,
} from "./write-content";
import { verifiedInput } from "./write";
import { publicPath } from "./routes";

const uncertain = () =>
  new NativeWriteError(
    "An approved source page or canonical field could not be matched unambiguously in this repository.",
  );
function canonicalValue(value: unknown, link: Placement) {
  if (typeof value !== "string") throw uncertain();
  const prior = URL.parse(value, link.from);
  const site = new URL(link.to).origin;
  if (
    !prior ||
    (!sameAddress(site, link.from, prior) && !sameAddress(site, link.to, prior))
  )
    throw uncertain();
  return value.startsWith("/") ? new URL(link.to).pathname : link.to;
}

function frontmatter(text: string) {
  return (
    /^\s*---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(
      text,
    )?.[0] ?? ""
  );
}
function markdown(text: string, link: Placement) {
  const header = frontmatter(text);
  const body = linkMarkdown(text.slice(header.length), link);
  if (!link.consolidate) return header + body;
  const fields = [
    ...header.matchAll(/^(canonical(?:[_-]?url)?):[ \t]*([^\r\n]+)$/gim),
  ];
  if (fields.length !== 1) throw uncertain();
  const pair = fields[0]!;
  const value = canonicalValue(Bun.YAML.parse(pair[2]!), link);
  return (
    header.replace(pair[0], () => pair[1] + ": " + JSON.stringify(value)) + body
  );
}

function stored(entry: Entry, link: Placement) {
  const keys = Object.keys(entry);
  const prose = keys.filter(proseKey);
  const body = prose.length === 1 && entry[prose[0]!];
  if (typeof body !== "string") throw uncertain();
  const next = {
    ...entry,
    [prose[0]!]: /<(?:p|h2)\b/i.test(body)
      ? linkHtml(body, link)
      : linkMarkdown(body, link),
  };
  if (link.consolidate) {
    const fields = keys.filter((k) => /^canonical(url)?$/.test(keyOf(k)));
    if (fields.length !== 1) throw uncertain();
    next[fields[0]!] = canonicalValue(entry[fields[0]!], link);
  }
  return next;
}

function source(input: NativeInput, path: string, slug: string) {
  const { kind, store } = input.native.articles;
  if (kind === "pages") return nativePage(input, path);
  if (store) return store.path.replace("{slug}", slug);
  const { found } = markdownMembers(input, slug);
  if (found.length !== 1) throw uncertain();
  return found[0]!;
}

function originalText(input: NativeInput, url: string, slug: string) {
  const path = source(input, new URL(url).pathname, slug);
  const text = input.files.get(path);
  if (!text) throw uncertain();
  const { store, kind } = input.native.articles;
  let body: unknown;
  if (store) {
    const row = prepareStore(input, store, slug).peers[0]!;
    const prose = Object.keys(row).filter(proseKey);
    body = prose.length === 1 && row[prose[0]!];
  } else
    body =
      kind === "pages"
        ? pageHtml(text, url)
        : text.slice(frontmatter(text).length);
  if (typeof body !== "string") throw uncertain();
  const page = load(marked.parse(body, { async: false }), null, false);
  const prose = page.root().text().trim().replace(/\s+/g, " ");
  if (!prose) throw uncertain();
  return prose;
}

export function coordinateImprovement(
  input: NativeInput,
  proposed: Map<string, string>,
  site: string,
  language: string,
) {
  const { article, native } = input;
  if (!article.improvement) return [];
  const { scoped } = verifiedInput(input);
  const { plan, target, preview } = article;
  if (
    !plan ||
    !target ||
    !preview ||
    plan.mode !== "edit" ||
    !plan.targetUrl ||
    !sameAddress(site, target, new URL(preview.url)) ||
    !sameAddress(site, plan.targetUrl, new URL(preview.url))
  )
    throw new NativeWriteError(
      "The approved original article must keep its existing URL.",
    );
  const { linkOnly } = article.improvement;
  const links = incomingLinks(site, preview.url, article.improvement);
  const edits = new Map<string, string>();
  try {
    nativeDestination(site, native, plan, plan.slug);
    if (linkOnly) originalText(scoped, preview.url, plan.slug);
    for (const incoming of links) {
      const slug = posix
        .basename(publicPath(incoming.path)!)
        .replace(/\.html?$/, "");
      const from = new URL(incoming.path, site).href;
      const link = {
        ...incoming,
        exact: linkOnly,
        from,
        to: preview.url,
        title: plan.title,
        language,
      };
      nativeDestination(site, native, { ...plan, targetUrl: from }, slug);
      const { kind, store } = native.articles;
      const path = source(scoped, incoming.path, slug);
      if (
        incoming.consolidate &&
        originalText(scoped, from, slug) !==
          originalText(scoped, preview.url, plan.slug)
      )
        throw new NativeWriteError(
          "The source pages are no longer identical. Recheck the overlap before consolidation.",
        );
      if (
        linkOnly &&
        originalText(scoped, from, slug).split(incoming.anchor).length !== 2
      )
        throw new NativeWriteError(
          "The approved anchor must occur exactly once in the source article.",
        );
      const original = scoped.files.get(path);
      if (!original) throw uncertain();
      const before = linkOnly
        ? original
        : (edits.get(path) ?? proposed.get(path) ?? original);
      const next = store
        ? editStoredArticle(store, before, slug, (row) => stored(row, link))
        : kind === "pages"
          ? linkPage(original, link)
          : markdown(original, link);
      if (!store && before !== original && before !== next)
        throw new NativeWriteError(
          "An internal link would overwrite another change to the same page.",
        );
      if (next !== before) edits.set(path, next);
    }
  } catch (error) {
    if (
      error instanceof UnknownConvention ||
      error instanceof SyntaxError ||
      error instanceof WorkspaceError
    )
      throw uncertain();
    throw error;
  }
  if (
    linkOnly &&
    (edits.size !== 1 || (proposed.size && !isDeepStrictEqual(proposed, edits)))
  )
    throw new NativeWriteError(
      "Only the approved link may change. Refresh the proposal if the source page has changed.",
    );
  for (const [path, change] of edits) proposed.set(path, change);
  return links;
}
