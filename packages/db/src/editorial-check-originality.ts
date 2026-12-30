import { writingLanguage } from "./article-runtime";
import { createHash } from "node:crypto";
import type {
  ArticleDraft,
  ArticlePlan,
  EditorialIssue,
} from "@repo/contracts";
import {
  evidenceHashes,
  pageKey,
  shingleHashes,
  words,
} from "./article-evidence-sources";
import { sectionBlocks } from "./editorial-judge-sections";
import { outlineSignature, urlSegment } from "./article-writer-plan";
import type { EditorialContext } from "./editorial-context";
import { proseLines, inlineCode, inlineLink } from "./editorial-check-numbers";

function rolling(tokens: string[], size: number) {
  const phrases = new Set<string>();
  for (let end = size; end <= tokens.length; end++)
    phrases.add(tokens.slice(end - size, end).join(" "));
  return [...phrases];
}
function features(title: string, markdown: string, keyword: string) {
  const body = proseLines(markdown)
    .lines.join("\n")
    .replace(inlineCode, " ")
    .replace(inlineLink, " ")
    .replace(/^# .+$/m, "")
    .replace(/[*_>|]/g, " ");
  const tokenize = (t: string) =>
    t.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];
  const headings = [...body.matchAll(/^##[ \t]+(.+)/gm)].map((m) => m[1]!);
  const opening =
    body
      .split(/\n\s*\n/)
      .find((p) => p.trim().length > 40 && !p.trim().startsWith("#")) ?? "";
  return {
    outline: outlineSignature(title, headings, keyword),
    opening: rolling(tokenize(opening).slice(0, 12), 6),
    phrases: rolling(tokenize(body), 5),
    headings,
  };
}
const digest = (phrase: string) =>
  createHash("sha256").update(phrase).digest("base64url").slice(0, 16);
export function editorialSignature(
  plan: ArticlePlan,
  draft: ArticleDraft,
  keyword: string,
) {
  const { outline, opening, phrases } = features(
    plan.title,
    draft.markdown,
    keyword,
  );
  return [
    ...outline,
    `final:${opening.map(digest).join(" ")}:${phrases.map(digest).join(" ")}`,
  ];
}

function similarity(a: string[], b: string[]) {
  const first = new Set(a),
    second = new Set(b);
  const both = [...first].filter((p) => second.has(p)).length;
  return both ? both / (first.size + second.size - both) : 0;
}

export function audienceNeighbors({ input, draft, corpus }: EditorialContext) {
  const target = input.target ? pageKey(input.target) : null;
  const slug = input.target && urlSegment(input.target);
  const other = [
    ...corpus
      .filter((p) => !slug || p.slug !== slug)
      .map((p) => ({ title: p.title, text: p.markdown })),
    ...input.pages
      .filter(
        (p) =>
          p.text.trim() &&
          pageKey(p.url) !== target &&
          (!p.canonical || pageKey(p.canonical) !== target),
      )
      .map((p) => ({ title: p.h1 || p.title || p.url, text: p.text })),
  ];
  const phrases = (text: string) =>
    rolling(
      proseWords(text.replace(/^#{1,6}\s+.*$/gm, ""), writingLanguage(input)),
      5,
    );
  const current = phrases(draft.markdown);
  return other
    .map((p) => {
      const closeness = similarity(current, phrases(p.text));
      return { ...p, closeness, duplicate: closeness > 0.6 };
    })
    .sort((a, b) => b.closeness - a.closeness);
}

function checkCorpus(
  { draft, input, plan, corpus }: EditorialContext,
  issues: EditorialIssue[],
) {
  const template = input.template;
  const variableText = (markdown: string) => {
    if (!template?.version) return markdown;
    const body = markdown
      .split("\n")
      .filter(
        (line) =>
          !line.startsWith("## ") ||
          !template.sections.includes(line.slice(3).trim()),
      )
      .join("\n");
    return template.requiredBlocks.includes("cta")
      ? body.replace(template.cta, "")
      : body;
  };
  const here = features(
    plan.title,
    variableText(draft.markdown),
    input.keyword,
  );
  const recent = corpus
    .filter((p) => !input.target || p.slug !== urlSegment(input.target))
    .slice(0, 20);
  const frequency = new Map<string, number>();
  const own = new Set(here.phrases);
  for (const entry of recent) {
    const other = features(
      entry.title,
      variableText(entry.markdown),
      entry.keyword,
    );
    const match = here.opening.find((s) => other.opening.includes(s));
    if (match)
      issues.push({
        code: "opening_overlap",
        severity: "block",
        message: `The introduction repeats “${match}” from “${entry.title}”. Start from a different example.`,
        passage: match,
      });
    if (similarity(here.outline.slice(1), other.outline.slice(1)) > 0.6) {
      const shared = here.headings.filter((h) =>
        other.outline.includes(
          outlineSignature("", [h], input.keyword)[1] ?? "-",
        ),
      );
      issues.push({
        code: "heading_overlap",
        severity: "block",
        message: `Most headings repeat the structure of “${entry.title}”. Change how this article approaches the topic.`,
        passage: shared.join(" · "),
      });
    }
    for (const p of other.phrases)
      if (own.has(p)) frequency.set(p, (frequency.get(p) ?? 0) + 1);
  }
  const frequent = [...frequency]
    .filter(([, n]) => n >= Math.max(2, recent.length / 2))
    .map(([phrase]) => phrase);
  if (frequent.length > 3)
    issues.push({
      code: "phrase_overlap",
      severity: "block",
      message: `${frequent.length} repeated phrases appear in at least half the recent articles. Rewrite ${frequent.slice(0, 8).join(" · ")}.`,
      passage: frequent[0],
    });
  const openings = here.opening.map(digest),
    phrases = here.phrases.map(digest);
  const flags = new Set<string>();
  for (const other of input.crossSite.slice(0, 8)) {
    const [, start = "", body = ""] =
      other.find((e) => e.startsWith("final:"))?.split(":") ?? [];
    if (start.split(" ").some((s) => openings.includes(s)))
      flags.add("opening");
    if (
      similarity(
        here.outline.slice(1),
        other.slice(1).filter((h) => !h.startsWith("final:")),
      ) > 0.6
    )
      flags.add("heading");
    if (body && similarity(phrases, body.split(" ")) > 0.15)
      flags.add("phrase");
  }
  for (const code of flags)
    issues.push({
      code: code + "_overlap",
      severity: "block",
      message: `Change the ${code === "phrase" ? "phrasing" : code === "heading" ? "section structure" : "introduction"} to distinguish this draft from an existing article on this subject.`,
    });
}

function overlap(hashes: number[], source: Set<number>) {
  const runs: { start: number; end: number }[] = [];
  let hits = 0,
    longest = 0;
  for (const [i, hash] of hashes.entries()) {
    if (!source.has(hash)) continue;
    hits++;
    const last = runs.at(-1);
    if (last && last.end === i + 7) last.end++;
    else runs.push({ start: i, end: i + 8 });
    longest = Math.max(longest, i + 8 - runs.at(-1)!.start);
  }
  return { runs, longest, fraction: hits / Math.max(hashes.length, 1) };
}

function proseWords(markdown: string, language: string) {
  const text = proseLines(markdown)
    .lines.join("\n")
    .replace(inlineCode, " ")
    .replace(inlineLink, "$1")
    .replace(/"[^"\n]{20,}"|“[^”\n]{20,}”|「[^」\n]{8,}」|«[^»\n]{20,}»/g, " ");
  return words(text, language);
}

export function checkOriginality(
  ctx: EditorialContext,
  issues: EditorialIssue[],
) {
  checkCorpus(ctx, issues);
  const { markdown } = ctx.draft;
  const { language } = ctx.input.market;
  const tokens: string[] = [];
  const sections: { id: string; line: string; from: number; to: number }[] = [];
  const add = (id: string, line: string, text: string) => {
    const from = tokens.length;
    for (const word of proseWords(text, language)) tokens.push(word);
    sections.push({ id, line, from, to: tokens.length });
  };
  for (const { id, line, start, end } of sectionBlocks(markdown)) {
    if (id === "section_0" && line) {
      add("title", line, line);
      add(id, "Introduction", markdown.slice(line.length, end));
    } else add(id, line || "Introduction", markdown.slice(start, end));
  }
  const all = [...shingleHashes(tokens)];
  const samples = ctx.input.writing?.examples ?? [];
  const references = [
    ...(ctx.input.citation?.diagnosis.evidence.flatMap((p) =>
      p.kind !== "owned" && p.passage
        ? [
            {
              style: false,
              label: p.url,
              shingles: [...evidenceHashes(p.passage, language)],
            },
          ]
        : [],
    ) ?? []),
    ...ctx.evidence.sources.map((s) => ({
      style: false,
      label: s.host,
      shingles: s.shingles,
    })),
    ...samples.map((sample) => ({
      style: true,
      label: sample.title,
      shingles: [...evidenceHashes(sample.text, language)],
    })),
  ];
  for (const reference of references) {
    if (!reference.shingles.length) continue;
    const { runs, fraction, longest } = overlap(
      all,
      new Set(reference.shingles),
    );
    if (fraction <= 0.08 && longest < 25) continue;
    const problem = reference.style
      ? `Use “${reference.label}” for voice only.`
      : `${reference.label} matches ${(fraction * 100).toFixed(2)}% of eight-word phrases with a longest run of ${longest} words.`;
    let first = 0;
    for (const { id, line, from, to } of sections) {
      while (runs[first] && runs[first]!.end <= from) first++;
      const phrases = new Set<string>();
      for (let i = first; i < runs.length; i++) {
        const { start, end } = runs[i]!;
        if (start >= to) break;
        const phrase = tokens.slice(Math.max(start, from), Math.min(end, to));
        if (!phrase.length || (id === "title" && phrase.length < 8)) continue;
        phrases.add(
          phrase.length <= 48
            ? phrase.join(" ")
            : `${phrase.slice(0, 16).join(" ")} … ${phrase.slice(-8).join(" ")} (${phrase.length} words)`,
        );
      }
      if (!phrases.size) continue;
      issues.push({
        code: reference.style ? "style_overlap" : "source_overlap",
        severity: "block",
        sectionId: id,
        passage: line,
        message: `${problem} Rewrite the wording shared with the reference, including “${[...phrases].join("” · “")}”.`,
      });
    }
  }
}
