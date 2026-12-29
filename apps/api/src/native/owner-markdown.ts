import { posix } from "node:path";
import type { NativeImplementation } from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { marked } from "marked";
import { inSite } from "../publication/live-address";
import { safeSourceText } from "../repository-archive";
import { articleStem, details } from "./markdown";
import { fileRoute, publicPath } from "./routes";
import { scope } from "./project";
import { eol } from "./write-content";

function invalid(): never {
  throw new WorkspaceError(409, "NATIVE_ROUTE");
}
export function pageSlug(
  site: string,
  native: NativeImplementation,
  url: string,
) {
  const candidate = URL.parse(url);
  const { kind, pattern } = native.articles;
  if (
    !pattern ||
    !["markdown", "mdx", "pages", "structured"].includes(kind) ||
    !candidate ||
    candidate.search ||
    !inSite(site, candidate)
  )
    return null;
  const route = publicPath(candidate.pathname);
  if (
    !route ||
    native.forwarded.some(
      (path) => path === "/" || route === path || route.startsWith(path + "/"),
    )
  )
    return null;
  const slug = posix.basename(route).replace(/\.html?$/, "");
  const base = new URL(site).pathname.replace(/\/$/, "");
  const path = pattern.replace("{slug}", slug);
  return [path, base + path].some((p) => publicPath(p) === route) ? slug : null;
}

export function pagePath(
  native: NativeImplementation,
  slug: string,
  paths: string[],
) {
  const { directory, template } = native.articles;
  const { paths: eligible, prefix } = scope({
    root: native.root,
    paths,
    routes: [],
    files: new Map(),
  });
  const store = native.articles.store;
  if (native.articles.kind === "structured" && store) {
    const path = store.path.replace("{slug}", slug);
    if (!eligible.includes(path)) return invalid();
    return path;
  }
  if (!directory || !template) return invalid();
  const nested = posix.dirname(template) !== directory;
  if (native.articles.kind === "pages") {
    const route = native.articles.pattern?.replace("{slug}", slug);
    const hits = eligible.filter((path) => {
      const file = fileRoute(path.slice(prefix.length));
      return (
        /\.[jt]sx?$/.test(path) && file && !file.dynamic && file.base === route
      );
    });
    if (hits.length !== 1) return invalid();
    return hits[0]!;
  }
  const candidates = eligible.filter((path) => {
    if (!/\.(mdx?|markdown)$/i.test(path)) return false;
    if (
      nested
        ? posix.dirname(posix.dirname(path)) !== directory ||
          posix.basename(path) !== posix.basename(template)
        : posix.dirname(path) !== directory
    )
      return false;
    return articleStem(path).replace(/^\d{4}-\d\d-\d\d-/, "") === slug;
  });
  if (candidates.length !== 1) return invalid();
  return candidates[0]!;
}

const heading = /^#\s+([^\n]+)(?:\n+|$)/;
export type Text = { title: string; description: string; body: string };
export function validateRewrittenBody(original: string, edit: Text) {
  const destinations = new Set<string>();
  function check(markdown: string, collect: boolean) {
    marked.walkTokens(marked.lexer(markdown), (token) => {
      if (token.type !== "link" && token.type !== "image") return;
      const key = token.type + ":" + token.href;
      if (collect) destinations.add(key);
      else if (!destinations.has(key))
        throw new WorkspaceError(409, "REWRITE_INVALID");
    });
  }
  check(original, true);
  check(ownerBody(edit), false);
}

export function ownerBody(change: Text) {
  const content = change.body
    .trim()
    .replaceAll("\r\n", "\n")
    .replace(heading, "");
  if (
    content.length < 100 ||
    content.length > 200000 ||
    /[{}]|<(?=[a-z!/])|^\s*(?:export|import)\s/m.test(content) ||
    /[{}<>\r\n]/.test(change.title + change.description)
  )
    return invalid();
  marked.walkTokens(marked.lexer(content), (token) => {
    if (
      token.type === "html" ||
      ((token.type === "link" || token.type === "image") &&
        (/[\\\p{Cc}]/u.test(token.href) ||
          /&(?:#|[a-z]+;)/i.test(token.href.split("/")[0]!) ||
          !/^https?:$/.test(
            URL.parse(token.href, "https://localhost")?.protocol ?? "",
          )))
    )
      invalid();
  });
  return content;
}
export function pageDocument(path: string, slug: string, source: string) {
  if (details(path, source).slug !== slug || !safeSourceText(source))
    return invalid();
  const nl = eol(source);
  const text = source.replaceAll("\r\n", "\n");
  const front = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n/.exec(text);
  if (!front) return invalid();
  let meta: Record<string, unknown>;
  try {
    meta = Bun.YAML.parse(front[1]!) as Record<string, unknown>;
  } catch {
    return invalid();
  }
  if (
    !meta ||
    typeof meta.title !== "string" ||
    meta.draft === true ||
    meta.private === true ||
    meta.published === false
  )
    return invalid();
  const raw = text.slice(front[0].length).trim();
  const body = raw.replace(heading, "").trim();
  const descriptionKey =
    ["description", "metaDescription", "excerpt", "summary"].find(
      (key) => typeof meta[key] === "string",
    ) ?? "description";
  const current = {
    title: meta.title,
    description: String(meta[descriptionKey] ?? ""),
    body,
  };
  function render(change: Text) {
    const content = ownerBody(change);
    let header = front![1]!;
    for (const [key, value] of [
      ["title", change.title],
      [descriptionKey, change.description],
    ] as const) {
      if (value === meta[key] || (!value && meta[key] === undefined)) continue;
      const field = new RegExp("^" + key + ":[^\\n]*$", "gm");
      const matches = [...header.matchAll(field)];
      if (
        matches.length > 1 ||
        matches.some((m) => /^[^:]+:\s*[|>]/.test(m[0]))
      )
        return invalid();
      const next = key + ": " + JSON.stringify(value);
      header = matches.length
        ? header.replace(field, () => next)
        : header + "\n" + next;
    }
    const result = (
      "---\n" +
      header +
      "\n---\n\n" +
      (heading.test(raw) ? "# " + change.title + "\n\n" : "") +
      content +
      "\n"
    ).replaceAll("\n", nl);
    if (!safeSourceText(result)) return invalid();
    const confirmed = pageDocument(path, slug, result).current;
    if (
      confirmed.body !== content ||
      confirmed.title !== change.title ||
      confirmed.description !== change.description
    )
      return invalid();
    return result;
  }
  return { current, render };
}
