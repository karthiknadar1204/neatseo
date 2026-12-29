import { object, type ArticleDraft } from "@repo/contracts";
import { proseLines } from "./editorial-check-numbers";

function cells(row: string) {
  return row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

export function uniqueTables(markdown: string, fixes: string[]) {
  const { lines } = proseLines(markdown);
  const seen = new Set<string>();
  const remove = new Set<number>();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i - 1]!.includes("|") || !lines[i]!.includes("|")) continue;
    const separator = cells(lines[i]!);
    if (separator.length < 2 || !separator.every((c) => /^:?-+:?$/.test(c)))
      continue;
    const header = cells(lines[i - 1]!);
    if (header.length !== separator.length) continue;
    let end = i + 1;
    while (lines[end]?.includes("|")) end++;
    if (end === i + 1) continue;
    const key = JSON.stringify([header, ...lines.slice(i + 1, end).map(cells)]);
    if (seen.has(key)) {
      const gap =
        lines[i - 2] === "" && (end === lines.length || lines[end] === "");
      for (let j = i - (gap ? 2 : 1); j < end; j++) remove.add(j);
    }
    seen.add(key);
    i = end - 1;
  }
  if (!remove.size) return markdown;
  fixes.push("Removed a duplicate comparison table from the article body.");
  return markdown
    .split("\n")
    .filter((_, i) => !remove.has(i))
    .join("\n");
}

export function outsideFences(markdown: string) {
  const { lines } = proseLines(markdown);
  return markdown
    .split("\n")
    .map((line, i) => lines[i] || " ".repeat(line.length))
    .join("\n");
}

export function repairBlocks(output: string): {
  id?: string;
  heading?: string;
  body: string;
}[] {
  const text = output.replace(/\r\n?/g, "\n").trim();
  if (text.startsWith("{")) {
    try {
      const data: unknown = JSON.parse(text);
      if (!object(data) || !object(data.sections)) return [];
      return Object.entries(data.sections).flatMap(([heading, body]) =>
        typeof body === "string" ? [{ heading, body }] : [],
      );
    } catch {
      return [];
    }
  }
  const markers = [
    ...outsideFences(text).matchAll(
      /^[ \t]*(?:@@([^\n]*)|=== SECTION:[ \t]*([^\n]*?) ===)[ \t]*$/gm,
    ),
  ];
  return markers.map((marker, i) => ({
    id: marker[1]?.trim(),
    heading: marker[2]?.trim(),
    body: text.slice(marker.index + marker[0].length, markers[i + 1]?.index),
  }));
}

export function sectionBlocks(markdown: string) {
  const prose = outsideFences(markdown);
  const anchors = [...prose.matchAll(/^##[ \t]+([^\n]+)$/gm)];
  const title = markdown.match(/^# [^\n]*/)?.[0] ?? "";
  return [
    { start: 0, heading: "", line: title },
    ...anchors.map((a) => ({
      start: a.index,
      heading: a[1]!.trim(),
      line: a[0],
    })),
  ].map((section, i, all) => {
    const end = all[i + 1]?.start ?? markdown.length;
    const body = markdown.slice(section.start + section.line.length, end);
    return { ...section, end, text: body.trim(), id: "section_" + i };
  });
}

export function syncFaq(draft: ArticleDraft, markdown: string): ArticleDraft {
  if (!draft.faqHeading && !draft.faq.length) return { ...draft, markdown };
  const last = sectionBlocks(markdown).at(-1)!;
  if (!last.heading) return { ...draft, markdown, faqHeading: null, faq: [] };
  const faq = [
    ...last.text.matchAll(
      /^(?:\*\*([^*\n]+)\*\*|###[ \t]+([^\n]+))[ \t]*\n+([\s\S]+?)(?=\n(?:\*\*[^*\n]+\*\*|###[ \t]+[^\n]+)[ \t]*\n|(?![\s\S]))/gm,
    ),
  ].map((m) => ({ question: (m[1] ?? m[2]!).trim(), answer: m[3]!.trim() }));
  const matches =
    last.heading === draft.faqHeading ||
    faq.some((q) => draft.faq.some((old) => old.question === q.question));
  if (!matches || !faq.length)
    return { ...draft, markdown, faqHeading: null, faq: [] };
  return { ...draft, markdown, faqHeading: last.heading, faq };
}
