import { posix } from "node:path";
import type { NativeBuild } from "@repo/db";
import type { NativePreview } from "@repo/contracts";
import { articleStem } from "./markdown";
import { pageSlug } from "./owner-markdown";
import { linkMarkdown } from "./improvement-links";
import { markdownMembers } from "./write-markdown";
import { verifiedInput } from "./write";
import { NativeWriteError, type NativeInput } from "./write-content";

type Source = NonNullable<NativeBuild["linkSources"]>[number];
type Target = Pick<Source, "keyword" | "title" | "url">;
type Link = NonNullable<NativePreview["incoming"]>[number];
const words = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
const common = new Set(
  words(
    "the a an and but for with from on in to what how when where why about guide tips your best this that are can you have should from use de la para los con una las el por como das der die und ein eine les des pour avec של על עם את מה איך היא זה",
  ),
);
const topic = (word: string) =>
  word.length < 3 || common.has(word)
    ? ""
    : word.length > 4
      ? word.replace(/ies$/, "y").replace(/s$/, "")
      : word;
function terms(text: string) {
  return new Set(words(text).map(topic).filter(Boolean));
}
function related(target: Target, source: Source) {
  const primary = terms(target.keyword);
  const all = terms(target.keyword + " " + target.title);
  const available = terms(source.keyword + " " + source.title);
  let score = 0;
  let shared = false;
  for (const token of all)
    if (available.has(token)) {
      if (primary.has(token)) {
        shared = true;
        score += 2;
      } else score++;
    }
  return shared ? score : 0;
}
function* phrases(target: string, source: string) {
  const parts = words(target).slice(0, 20);
  const owned = terms(source);
  for (let n = Math.min(parts.length, 6); n > 1; n--) {
    for (let i = 0; i + n <= parts.length; i++) {
      const range = parts.slice(i, i + n);
      if (common.has(range[0]!) || common.has(range[n - 1]!)) continue;
      if (!range.some((word) => topic(word) && !owned.has(topic(word))))
        continue;
      const label = range.join(" ");
      if (label.length <= 200) yield label;
    }
  }
}
export function addBacklinks(
  input: NativeInput,
  proposed: Map<string, string>,
  site: string,
  language: string,
  older: Source[],
  now: Date,
): Link[] {
  const { article, native, route } = input;
  const { plan, preview } = article;
  if (
    !older.length ||
    !preview ||
    !plan ||
    plan.mode !== "new" ||
    article.target ||
    !["markdown", "mdx"].includes(native.articles.kind)
  )
    return [];
  const directory = posix.dirname(route.replace(/\/$/, ""));
  if (directory.split("/").some((segment) => /^\d+$/.test(segment))) return [];
  const { scoped } = verifiedInput(input);
  const peers = older.flatMap((row) => {
    const slug = pageSlug(site, native, row.url);
    if (!slug || slug === plan.slug || /[<>{}\r\n]/.test(row.title)) return [];
    const path = new URL(row.url).pathname;
    if (posix.dirname(path.replace(/\/$/, "")) !== directory) return [];
    const { found } = markdownMembers(scoped, slug);
    const file = found[0];
    if (
      !file ||
      found.length !== 1 ||
      !row.paths.includes(file) ||
      proposed.has(file) ||
      articleStem(file).replace(/^\d{4}-\d\d-\d\d-/, "") !== slug
    )
      return [];
    return [{ row, path, file }];
  });
  const added: Link[] = [];
  function place(target: Target, onlyIndexed: boolean) {
    const destination = new URL(target.url).pathname;
    const ranked = peers
      .filter(
        ({ row, path, file }) =>
          path !== destination &&
          !proposed.has(file) &&
          (!onlyIndexed || row.indexed),
      )
      .map((peer) => ({ ...peer, score: related(target, peer.row) }))
      .filter((peer) => peer.score >= 2)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.row.indexed) - Number(a.row.indexed) ||
          Date.parse(b.row.publishedAt) - Date.parse(a.row.publishedAt),
      )
      .slice(0, 2);
    for (const [index, { row, file, path }] of ranked.entries()) {
      const original = scoped.files.get(file)!;
      const header =
        /^\s*---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(
          original,
        )?.[0] ?? "";
      if (/^(?:draft|private):\s*true\s*$/im.test(header)) continue;
      const body = original.slice(header.length);
      const labels = [...phrases(target.keyword, row.keyword)].filter((label) =>
        body.toLowerCase().includes(label),
      );
      if (!index) labels.push("");
      for (const anchor of labels) {
        const link = { path, destination, anchor, consolidate: false as const };
        try {
          const result =
            header +
            linkMarkdown(body, {
              ...link,
              from: row.url,
              to: target.url,
              title: target.title,
              language,
            });
          if (result !== original) {
            proposed.set(file, result);
            added.push(link);
          }
          break;
        } catch (e) {
          if (!(e instanceof NativeWriteError)) throw e;
        }
      }
    }
  }
  place(
    { keyword: article.keyword, title: plan.title, url: preview.url },
    false,
  );
  const stuck = peers
    .map((p) => p.row)
    .filter(
      (row) =>
        row.missing && +now - Date.parse(row.publishedAt) >= 14 * 86400000,
    )
    .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))[0];
  if (stuck) place(stuck, true);
  return added;
}
