import { evidencePassages } from "@repo/contracts";
import {
  linkCandidates,
  safeUrl,
  type ArticleDraft,
  type EditorialIssue,
} from "@repo/contracts";
import {
  belongsTo,
  candidateDepth,
  pageKey,
  specificSource,
  unavailableLinks,
} from "./article-evidence-sources";
import {
  inlineCode,
  inlineLink,
  proseLines,
  sourceLabel,
} from "./editorial-check-numbers";
import type { EditorialContext } from "./editorial-context";
import { verifiedFigures } from "./article-writer-art";
import { syncFaq } from "./editorial-judge-sections";

const key = (raw: string) => (safeUrl(raw) ? pageKey(raw) : "");
const safe = (url: string) =>
  safeUrl(url) && !/[<>{}"[\]]|&(?:#|\w+;)/.test(url);
const encode = (s: string) => s.replaceAll("(", "%28").replaceAll(")", "%29");
const linksOf = (text: string) =>
  text.replace(inlineCode, "").matchAll(inlineLink);
type Citation = ArticleDraft["citations"][number];

function originalLinks(input: EditorialContext["input"]) {
  if (!input.improvement || input.improvement.url !== input.target) return [];
  return (
    input.pages.find((p) => p.url === input.target && p.exact)?.articleLinks ??
    []
  );
}
function destinations({ input, evidence }: EditorialContext) {
  const map = new Map<string, Omit<Citation, "section">>();
  const own = input.profile.domain;
  const target = key(input.target ?? "");
  const { site } = evidence;
  function add(
    url: string,
    title: string | null,
    factIds: string[],
    internal: boolean,
  ) {
    if (
      !safe(url) ||
      key(url) === target ||
      belongsTo(new URL(url).hostname, own) !== internal ||
      (internal && !input.internalLinks)
    )
      return;
    map.set(encode(url), {
      url: encode(url),
      title: title || new URL(url).hostname,
      factIds,
      internal,
    });
  }
  for (const link of originalLinks(input)) {
    if (safe(link.url))
      add(link.url, link.text, [], belongsTo(new URL(link.url).hostname, own));
  }
  add(new URL("/", input.profile.url).href, site.name, [], true);
  for (const p of [...input.pages, ...input.history.pages])
    add(p.url, p.title, [], true);
  for (const p of site.pages) add(p.url, p.title, ["S" + p.n], true);
  for (const s of evidence.sources) {
    const internal = belongsTo(s.host, own);
    const factIds = evidencePassages(evidence.facts)
      .filter((f) => f.url === s.url)
      .map((f) => f.id);
    add(s.url, s.title, factIds, internal);
  }
  return map;
}

export function citationVariants(ctx: EditorialContext) {
  const sources = new Set(
    ctx.evidence.sources.map((source) => encode(source.url)),
  );
  const variants = new Map<string, string>();
  const unavailable = unavailableLinks(ctx.evidence);
  for (const line of proseLines(ctx.draft.markdown).lines) {
    for (const match of linksOf(line)) {
      const raw = match[2]!;
      if (
        sources.has(raw) ||
        variants.has(raw) ||
        !safe(raw) ||
        unavailable(raw)
      )
        continue;
      const url = new URL(raw);
      if (
        url.pathname === "/" ||
        url.pathname.endsWith("//") ||
        url.href !== raw ||
        belongsTo(url.hostname, ctx.input.profile.domain)
      )
        continue;
      url.pathname = url.pathname.endsWith("/")
        ? url.pathname.slice(0, -1)
        : url.pathname + "/";
      if (sources.has(url.href) && !unavailable(url.href))
        variants.set(raw, url.href);
    }
  }
  return variants;
}

export function canonicalLinks(
  ctx: EditorialContext,
  redirects?: ReadonlyMap<string, string>,
) {
  const map = destinations(ctx);
  const sources = new Set(ctx.evidence.sources.map((s) => encode(s.url)));
  const unavailable = unavailableLinks(ctx.evidence);
  const original = originalLinks(ctx.input);
  const home = new Map(
    [...map.values()].filter((d) => d.internal).map((d) => [key(d.url), d.url]),
  );
  const { markdown } = ctx.draft;
  const root = new URL("/", ctx.input.profile.url).href;
  if (map.has(root)) home.set(key(root), root);
  const { lines } = proseLines(markdown);
  return markdown
    .split("\n")
    .map((line, i) => {
      if (!lines[i]) return line;
      let result = "";
      let cursor = 0;
      let previous: string | undefined;
      for (const match of line.matchAll(
        /`+[^`\n]*`+|\[([^[\]\n]*)\]\(([^()\n]*)\)/gu,
      )) {
        const [full, label, url] = match;
        if (
          !url ||
          label === undefined ||
          (!safe(url) && !/^\/(?![\\/])[^\s\\<>]*$/.test(url))
        )
          continue;
        const to = URL.parse(url, ctx.evidence.site.url);
        if (!to) continue;
        const verified = redirects?.get(url);
        const target =
          verified && sources.has(verified) && map.has(verified)
            ? verified
            : (!to.port && home.get(key(to.href))) || url;
        const destination = map.get(target);
        const marker =
          destination &&
          (destination.internal || sources.has(target)) &&
          (sourceLabel(label, target) ||
            (target !== url && sourceLabel(label, url)) ||
            (!destination.internal &&
              destination.factIds.includes(label.trim()))) &&
          !unavailable(target) &&
          !/^\s*#{1,6}\s/.test(line) &&
          !/[!\\]/.test(line[match.index - 1] ?? "") &&
          !original.some(
            (link) => encode(link.url) === target && link.text === label,
          );
        const gap = line.slice(cursor, match.index);
        if (!marker || previous !== target || gap.trim()) {
          const text = marker
            ? new URL(target).hostname.replace(/^www\./, "")
            : label;
          result += gap + "[" + text + "](" + target + ")";
        }
        previous = marker ? target : undefined;
        cursor = match.index + full.length;
      }
      return result + line.slice(cursor);
    })
    .join("\n");
}
function references(
  ctx: EditorialContext,
  issues: EditorialIssue[],
  insertions?: Map<string, string>,
) {
  const map = destinations(ctx);
  const draft = syncFaq(ctx.draft, ctx.draft.markdown);
  let section = ctx.plan.title;
  const citations: Citation[] = [];
  const lines = proseLines(draft.markdown).lines;
  const faq = new Set(draft.faq.map((q) => q.question));
  for (const line of lines) {
    if (line.startsWith("## ")) section = line.slice(3).trim();
    const question = line.replace(/^###\s+|^\*\*|\*\*$/g, "").trim();
    if (faq.has(question)) section = question;
    const prose = line.replace(inlineCode, "");
    if (
      /\]\s*\(|\[[fS]?\d+\]|https?:\/\/|\[[^[\]]+\]\[/.test(
        prose.replace(inlineLink, " "),
      )
    )
      issues.push({
        severity: "block",
        code: "invalid_link",
        message:
          "Use a complete inline link to an approved source instead of a raw URL, unknown reference or unfinished link.",
        passage: line,
      });
    for (const match of prose.matchAll(inlineLink)) {
      const url = match[2]!;
      const destination = map.get(url);
      if (!destination || !match[1]?.trim()) {
        issues.push({
          severity: "block",
          code: "invalid_link",
          message:
            "Link to a verified page or source using meaningful text. Remove self-links and unknown destinations.",
          passage: match[0],
        });
        continue;
      }
      if (citations.some((c) => c.section === section && c.url === url))
        continue;
      const prior = draft.citations.find(
        (c) => c.section === section && c.url === url,
      );
      const ids = prior?.factIds.filter((id) =>
        destination.factIds.includes(id),
      );
      const anchor =
        insertions?.get(url) ??
        draft.citations.find(
          (c) => c.url === url && c.insertedAnchor === match[1],
        )?.insertedAnchor;
      citations.push({
        ...(destination.internal && anchor && anchor === match[1]
          ? { insertedAnchor: anchor }
          : {}),
        ...destination,
        section,
        factIds: ids?.length ? ids : destination.factIds,
      });
    }
  }
  return { ...draft, citations, figures: verifiedFigures(draft, ctx.plan) };
}
export function synchronizeArticle(ctx: EditorialContext): ArticleDraft {
  if (ctx.input.citationOriginal) return references(ctx, []);
  return references(
    { ...ctx, draft: { ...ctx.draft, markdown: canonicalLinks(ctx) } },
    [],
  );
}

function addLinks(
  ctx: EditorialContext,
  fixes: string[],
  insertions: Map<string, string>,
  unavailable: (url: string) => boolean,
) {
  const { input, evidence, draft } = ctx;
  if (!input.internalLinks) return draft.markdown;
  const lines = proseLines(draft.markdown).lines;
  const existing = new Set(
    [...linksOf(lines.join("\n"))].map((m) => key(m[2]!)),
  );
  const own = input.profile.domain;
  const candidates = linkCandidates(input.pages);
  for (const p of evidence.site.pages)
    if (!candidates.some((c) => c.url === p.url))
      candidates.push({ url: p.url, title: p.title, keywords: [] });
  const phraseKey = (text: string) =>
    text.trim().replace(/\s+/g, " ").toLowerCase();
  const titles = new Set(candidates.map((page) => phraseKey(page.title)));
  const segments = draft.markdown.split("\n");
  const plain = lines.map((line) =>
    /^\s*#/.test(line)
      ? ""
      : line.replace(
          /`+[^`\n]*`+|\[[^[\]\n]*\]\([^()\n]*\)|&(?:\w+|#\d+);/g,
          (m) => "\0".repeat(m.length),
        ),
  );
  let count = new Set(
    draft.citations
      .filter((c) => c.insertedAnchor && existing.has(key(c.url)))
      .map((c) => key(c.url)),
  ).size;
  for (const { url, title, keywords } of candidates) {
    if (count >= 5) break;
    if (
      !safe(url) ||
      unavailable(url) ||
      !belongsTo(new URL(url).hostname, own) ||
      !candidateDepth(new URL(url)) ||
      existing.has(key(url)) ||
      key(input.target ?? "") === key(url)
    )
      continue;
    const labels = [title, ...keywords.filter((k) => !titles.has(phraseKey(k)))]
      .map((s) => s.trim())
      .filter((s) => s.length >= 3 && !/[[\]`\n|*]/.test(s))
      .sort((a, b) => b.length - a.length);
    for (const label of labels) {
      const phrase = new RegExp(
        String.raw`(?<![\p{L}\p{M}\p{N}])${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\p{L}\p{M}\p{N}])`,
        "iu",
      );
      const i = plain.findIndex((txt) => phrase.test(txt));
      if (i < 0) continue;
      const result = phrase.exec(plain[i]!)!;
      const { index } = result;
      const anchor = result[0];
      const after = index + anchor.length;
      const link = `[${anchor}](${encode(url)})`;
      const line = segments[i]!;
      segments[i] = line.slice(0, index) + link + line.slice(after);
      plain[i] =
        plain[i]!.slice(0, index) +
        "\0".repeat(link.length) +
        plain[i]!.slice(after);
      fixes.push(`Linked “${anchor}” to ${url}.`);
      insertions.set(encode(url), anchor);
      existing.add(key(url));
      count++;
      break;
    }
  }
  return segments.join("\n");
}
function beforeFaq(markdown: string, heading: string | null, content: string) {
  const end = heading ? markdown.lastIndexOf("\n## " + heading) : -1;
  const pos = end < 0 ? markdown.length : end;
  return (
    markdown.slice(0, pos).trimEnd() +
    "\n\n" +
    content +
    "\n" +
    markdown.slice(pos)
  );
}

function resourceLabel(text: string, url: string) {
  const label = text.replace(/[\\[\]{}<>`|*_~]/g, "").trim();
  if (label && !/\p{N}/u.test(label)) return label;
  const dest = new URL(url);
  const slug = dest.pathname.split("/").filter(Boolean).at(-1);
  const words = slug
    ?.split(/[-_]/)
    .filter((word) => /^\p{L}+$/u.test(word))
    .join(" ");
  return words && words.length >= 5 ? words : dest.hostname;
}

function retainLinks(
  ctx: EditorialContext,
  markdown: string,
  fixes: string[],
  unavailable: (url: string) => boolean,
) {
  const links = originalLinks(ctx.input);
  if (!links.length) return markdown;
  const map = destinations(ctx);
  const seen = new Set([...linksOf(markdown)].map((m) => key(m[2]!)));
  const missing: string[] = [];
  for (const link of links) {
    const target = map.get(encode(link.url));
    if (!target || seen.has(key(target.url)) || unavailable(link.url)) continue;
    const label = resourceLabel(link.text, target.url);
    missing.push("- [" + label + "](" + target.url + ")");
    seen.add(key(target.url));
  }
  if (!missing.length) return markdown;
  fixes.push("Retained links from the original article for live verification.");
  return beforeFaq(markdown, ctx.draft.faqHeading, missing.join("\n"));
}

type PageReference = {
  section: string;
  line: number;
  offset: number;
  text: string;
};

export function repeatedPageTitles(ctx: EditorialContext, markdown: string) {
  const original = new Set(originalLinks(ctx.input).map((p) => key(p.url)));
  const titles = new Map(
    ctx.evidence.site.pages
      .filter((page) => page.title && !original.has(key(page.url)))
      .map((page) => [encode(page.url), page.title]),
  );
  const repeated = new Map<string, PageReference[]>();
  if (!titles.size) return repeated;
  let section = "";
  for (const [index, line] of proseLines(markdown).lines.entries()) {
    if (/^##?\s/.test(line)) section = line.trim();
    if (!line || /^#/.test(line)) continue;
    const visible = line.replace(inlineCode, (s) => " ".repeat(s.length));
    for (const match of visible.matchAll(inlineLink)) {
      const url = match[2]!;
      if (
        titles.get(url) !== match[1] ||
        !/\S\s+$/u.test(visible.slice(0, match.index))
      )
        continue;
      if (!/^[.!?。！？؟।]/u.test(visible.slice(match.index + match[0].length)))
        continue;
      const entries = repeated.get(url) ?? [];
      entries.push({
        section,
        line: index,
        offset: match.index,
        text: match[0],
      });
      repeated.set(url, entries);
    }
  }
  for (const [url, entries] of repeated)
    if (entries.length < 2) repeated.delete(url);
  return repeated;
}

export function trimPageReferences(
  markdown: string,
  redundant: PageReference[],
) {
  const lines = markdown.split("\n");
  const seen = new Set<string>();
  const edits = redundant.map((entry) => {
    const first = !seen.has(entry.text);
    seen.add(entry.text);
    return { ...entry, first };
  });
  for (const { line, offset, text, first } of edits.sort(
    (a, b) => b.offset - a.offset,
  )) {
    const current = lines[line]!;
    if (!current.startsWith(text, offset)) continue;
    const prefix = current.slice(0, offset).trimEnd();
    lines[line] =
      prefix +
      (first ? " (" + text + ")" : "") +
      current.slice(offset + text.length);
  }
  return lines.join("\n");
}

function checkPageTitles(
  ctx: EditorialContext,
  markdown: string,
  issues: EditorialIssue[],
) {
  for (const [url, entries] of repeatedPageTitles(ctx, markdown)) {
    const sections = entries.map((entry) => entry.section);
    for (const [index, passage] of [...new Set(sections)].entries()) {
      const instruction =
        index === 0
          ? "Keep one link on a short phrase already in the sentence."
          : "The guide is already linked earlier. Omit this link here.";
      issues.push({
        code: "internal_link",
        severity: "block",
        passage,
        message: `Remove repeated page titles appended as citations to ${url}. ${instruction} Keep the surrounding advice and any external sources intact.`,
      });
    }
  }
}

export function checkLinks(
  ctx: EditorialContext,
  issues: EditorialIssue[],
  fixes: string[],
) {
  const { evidence, input } = ctx;
  const insertions = new Map<string, string>();
  const unavailable = unavailableLinks(evidence);
  const markdown = retainLinks(
    ctx,
    addLinks(ctx, fixes, insertions, unavailable),
    fixes,
    unavailable,
  );
  const draft = references(
    { ...ctx, draft: { ...ctx.draft, markdown } },
    issues,
    insertions,
  );
  checkPageTitles(ctx, draft.markdown, issues);
  const external = new Set<string>();
  for (const source of evidence.sources) {
    const url = URL.parse(source.url);
    if (url && belongsTo(url.hostname, input.profile.domain)) continue;
    const page = key(source.url);
    if (
      !page ||
      !url ||
      !specificSource(url.hostname, url.pathname) ||
      external.has(page)
    ) {
      issues.push({
        code: "fabricated_source",
        severity: "block",
        message: "Use unique, specific source pages in the evidence sheet.",
        passage: source.url,
      });
      continue;
    }
    external.add(page);
  }
  const attached = draft.citations.some(
    (c) => !c.internal && c.factIds.length && external.has(key(c.url)),
  );
  if ((input.requireSources && external.size < 2) || !attached)
    issues.push({
      code: "sources_present",
      severity: input.requireSources ? "block" : "warning",
      message:
        external.size < 2 && input.requireSources
          ? "Research at least two distinct external sources."
          : "Cite a specific external source alongside the factual claim.",
    });
  const related = evidence.site.pages.filter(
    (p) =>
      safe(p.url) &&
      !unavailable(p.url) &&
      belongsTo(new URL(p.url).hostname, input.profile.domain) &&
      key(p.url) !== key(input.target ?? "") &&
      candidateDepth(new URL(p.url)),
  );
  const first = related[0];
  if (
    !input.internalLinks ||
    !first ||
    draft.citations.some((c) => related.some((p) => key(p.url) === key(c.url)))
  )
    return draft;
  if (ctx.round < 2 || issues.some((i) => i.severity === "block")) {
    issues.push({
      code: "internal_link",
      severity: "block",
      message: `Link to “${first.title}” (${first.url}) where readers would benefit from more detail.`,
    });
    return draft;
  }
  const label =
    first.title
      .split(" · ")[0]!
      .replace(/[[\]{}<>`\n|*]/g, "")
      .trim() || new URL(first.url).hostname;
  const linked = beforeFaq(
    markdown,
    draft.faqHeading,
    `[${label}](${encode(first.url)})`,
  );
  fixes.push(`Added a closing link to ${first.url}.`);
  return references({ ...ctx, draft: { ...draft, markdown: linked } }, issues);
}
