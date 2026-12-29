import type { ArticleStore } from "@repo/contracts";
import { marked } from "marked";
import { NodeHtmlMarkdown } from "node-html-markdown";
import { safeSourceText } from "../repository-archive";
import { ownerBody, type Text } from "./owner-markdown";
import { keyOf, record, UnknownConvention, type Entry } from "./write-content";
import { blocks, description, proseKey } from "./write-fields";
import { editStoredArticle } from "./write-store";

function markdown(body: unknown, html: boolean) {
  if (typeof body === "string")
    return html ? NodeHtmlMarkdown.translate(body) : body;
  if (!Array.isArray(body)) throw new UnknownConvention();
  return body
    .map((part: unknown) => {
      if (typeof part === "string") return part;
      if (!record(part)) throw new UnknownConvention();
      const text = part.text ?? part.value ?? part.content;
      const type = part.type;
      if (typeof text !== "string" || typeof type !== "string")
        throw new UnknownConvention();
      if (type === "paragraph") return text;
      const level =
        type === "heading"
          ? part.level
          : /^h[1-6]$/.test(type)
            ? Number(type[1])
            : null;
      if (typeof level !== "number" || level < 1 || level > 6)
        throw new UnknownConvention();
      return "#".repeat(level) + " " + text;
    })
    .join("\n\n");
}

function fields(store: ArticleStore, row: Entry) {
  const title = row[store.titleKey];
  const keys = Object.keys(row);
  const [key, other] = keys.filter(proseKey);
  if (
    !key ||
    other ||
    !title ||
    typeof title !== "string" ||
    row.draft === true ||
    row.private === true ||
    row.published === false
  )
    throw new UnknownConvention();
  const summaries = keys.filter(
    (k) => description.test(keyOf(k)) && typeof row[k] === "string",
  );
  const summary =
    summaries.find((k) => keyOf(k) === "description") ?? summaries[0];
  const raw = row[key];
  const html =
    typeof raw === "string" &&
    (/html$/i.test(key) || /<(?:p|h[1-6])[\s>]/i.test(raw));
  const current = {
    title,
    description: summary ? String(row[summary]) : "",
    body: markdown(raw, html).trim(),
  };
  return { key, raw, html, current, summaries };
}

export function storeDocument(
  store: ArticleStore,
  slug: string,
  source: string,
) {
  if (!safeSourceText(source)) throw new UnknownConvention();
  let previous: Entry | undefined;
  editStoredArticle(store, source, slug, (row) => (previous = row));
  if (!previous) throw new UnknownConvention();
  const { key, raw, html, current, summaries } = fields(store, previous);
  function render(change: Text) {
    const body = ownerBody(change);
    const text = editStoredArticle(store, source, slug, (row) => {
      const next = { ...row, [store.titleKey]: change.title };
      for (const name of Object.keys(row)) {
        if (
          row[name] === current.title &&
          /^(?:seotitle|metatitle|headline)$/.test(keyOf(name))
        )
          next[name] = change.title;
      }
      if (current.description !== change.description) {
        if (!summaries.length) next.description = change.description;
        for (const name of summaries)
          if (row[name] === current.description)
            next[name] = change.description;
      }
      if (body !== current.body)
        next[key] = Array.isArray(raw)
          ? blocks(raw, body)
          : html
            ? marked.parse(body, { async: false })
            : body;
      return next;
    });
    if (!safeSourceText(text)) throw new UnknownConvention();
    return text;
  }
  return { current, render };
}
