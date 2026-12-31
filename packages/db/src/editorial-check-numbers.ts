import { evidencePassages, proseLines } from "@repo/contracts";
import { belongsTo, words } from "./article-evidence-sources";
import type { EditorialIssue } from "@repo/contracts";
import type { EditorialContext } from "./editorial-context";

export const inlineLink = /\[([^[\]\n]*)\]\(([^()\n]*)\)/gu;
export const inlineCode = /`+[^`\n]*`+/g;

export { proseLines };

export function sourceLabel(label: string, url: string) {
  const text = label.trim();
  const to = URL.parse(url);
  if (!to?.hostname) return false;
  if (text === url) return true;
  const host = to.hostname.replace(/^www\./, "");
  if (text.toLowerCase().replace(/^www\./, "") === host) return true;
  const raw = URL.parse(text);
  return (
    !!raw &&
    raw.origin === to.origin &&
    !raw.username &&
    !raw.password &&
    raw.pathname.replace(/\/$/, "") === to.pathname.replace(/\/$/, "") &&
    raw.search === to.search &&
    raw.hash === to.hash
  );
}

export function proseLabel(_link: string, label: string, url: string) {
  return sourceLabel(label, url) ? "" : label;
}

export function proseWords(text: string, language: string) {
  return words(
    text
      .replace(inlineCode, " ")
      .replace(inlineLink, proseLabel)
      .replace(/https?:\/\/\S+/giu, " "),
    language,
  );
}

function sentenceMask(line: string) {
  let mask = "";
  for (const match of line.matchAll(inlineLink)) {
    const before = line.slice(mask.length, match.index);
    const suffix = sourceLabel(match[1]!, match[2]!)
      ? before.trimEnd()
      : before;
    mask += suffix;
    const attached = mask.length > 0 && /\S/.test(mask.at(-1)!);
    mask += (attached ? "]" : "X").repeat(
      match.index + match[0].length - mask.length,
    );
  }
  return mask + line.slice(mask.length);
}

function cells(line: string) {
  const visible = line
    .replace(inlineCode, (s) => " ".repeat(s.length))
    .replace(/\\./g, "  ");
  const cuts = [...visible.matchAll(/\|/g)].map((match) => match.index);
  if (!cuts.length) return [];
  const bounds = [-1, ...cuts, line.length];
  return bounds.slice(1).flatMap((end, i) => {
    const begin = bounds[i]! + 1;
    const value = line.slice(begin, end);
    const raw = value.trim();
    if (!raw && (!i || end === line.length)) return [];
    return [{ raw, offset: begin + value.indexOf(raw) }];
  });
}

export type ComparisonCell = {
  subject: string;
  column: string;
  context: string;
};

export function editorialUnits(markdown: string, language: string) {
  const splitter = new Intl.Segmenter(language, { granularity: "sentence" });
  let section = "";
  const units: {
    raw: string;
    section: string;
    start: number;
    cell?: ComparisonCell;
    row?: { header: number; line: number; columns: string[] };
  }[] = [];
  let offset = 0;
  let headers: string[] = [];
  let header = -1;
  const { lines } = proseLines(markdown);
  for (const [i, line] of markdown.split("\n").entries()) {
    const base = offset;
    offset += line.length + 1;
    const text = lines[i]?.trim();
    if (!text?.includes("|")) headers = [];
    else {
      const row = cells(line);
      if (row.length > 1 && row.every((c) => /^:?-+:?$/.test(c.raw))) {
        header = i - 1;
        headers = cells(lines[header] ?? "").map((c) => c.raw);
        if (headers.length !== row.length) headers = [];
        continue;
      }
      if (headers.length && headers.length === row.length) {
        const location = { header, line: i, columns: headers };
        const cited = row
          .slice(1)
          .filter((c) => c.raw.replace(inlineCode, "").match(inlineLink));
        if (!row[0]?.raw || cited.length < 2) {
          units.push({
            raw: text,
            section,
            start: base + line.indexOf(text),
            row: location,
          });
          continue;
        }
        const subject = headers[0] + ": " + row[0].raw;
        const context = headers.join(" | ") + "\n" + text;
        for (const [index, { raw, offset }] of row.entries()) {
          if (raw)
            units.push({
              raw,
              section,
              start: base + offset,
              row: location,
              cell: { subject, column: headers[index]!, context },
            });
        }
        continue;
      }
    }
    if (!text || /^#\s/.test(text) || !/[^\s|:-]/.test(text)) continue;
    if (/^##\s/.test(text)) section = text.slice(3).trim();
    const parts = /^(?:\||#{2,6}\s|[-+*>]\s|\d+[.)]\s)/.test(text)
      ? [{ segment: line, index: 0 }]
      : splitter.segment(sentenceMask(line));
    for (const { segment, index } of parts) {
      const raw = line.slice(index, index + segment.length).trim();
      if (raw)
        units.push({
          raw,
          section,
          start: base + index + segment.length - segment.trimStart().length,
        });
    }
  }
  return units;
}

const codes: Record<string, string> = {
  USD: "$",
  US$: "$",
  EUR: "€",
  GBP: "£",
  INR: "₹",
  RS: "₹",
  THB: "฿",
  บาท: "฿",
  円: "¥",
  JPY: "¥",
  CNY: "¥",
  RMB: "¥",
  ILS: "₪",
  NIS: "₪",
  CAD: "C$",
  AUD: "A$",
};
const currency = String.raw`(?:US\$|[AC]\$|\p{Sc}|USD|EUR|GBP|INR|Rs|THB|JPY|CNY|RMB|ILS|NIS|CAD|AUD|บาท|円)`;
const scales = new Map([
  ["k", 3],
  ["K", 3],
  ["thousand", 3],
  ["million", 6],
  ["M", 6],
  ["mn", 6],
  ["billion", 9],
  ["bn", 9],
]);
const figure = String.raw`(?:(${currency})[ \t]?)?(\d+(?:\.\d+){0,3})(?!\.?\d)(?:[ \t]?(%|per[ \t]?cent\b|${currency}))?`;
const digits = /\p{Nd}/u;
function toDigit(ch: string) {
  const n = ch.codePointAt(0)!;
  let min = n;
  while (digits.test(String.fromCodePoint(min - 1))) min--;
  return String((n - min) % 10);
}
function normalize(text: string) {
  return text
    .normalize("NFKC")
    .replace(inlineCode, " ")
    .replace(inlineLink, "$1")
    .replace(/https?:\/\/[^\s)]+|&#(?:\d+|x[\da-f]+);|\[(?:f|s)?\d+\]/gi, " ")
    .replace(/\p{Nd}/gu, toDigit)
    .replace(/\b\d{4}-\d\d(?:-\d\d)?(?:T[\d:.]+Z?)?\b/g, " ")
    .replace(/(?<=\d)[,٬](?=\d{3}(?!\d))/g, "")
    .replace(/٫/g, ".")
    .replace(/٪/g, "%")
    .replace(
      /(?:this|our)\s+\d+[ -]words?\s+(?:guide|article|post|piece|read)\b/gi,
      " ",
    )
    .replace(
      /(?<![\d.])(\p{Sc})?(\d+(?:\.\d+)?) ?(billion|million|thousand|bn|mn|[kKmMB])(?![\p{L}\d])/gu,
      (whole, prefix: string | undefined, n: string, unit: string) => {
        const exponent =
          scales.get(unit) ?? (prefix ? (unit === "B" ? 9 : 6) : 0);
        if (!exponent) return whole;
        const [wholePart, decimals = ""] = n.split(".");
        return (
          (prefix ?? "") +
          wholePart +
          decimals.padEnd(exponent, "0").slice(0, exponent) +
          (decimals.length > exponent ? "." + decimals.slice(exponent) : "")
        );
      },
    );
}

export function editorialNumbers(text: string, language: string) {
  const value = normalize(text);
  const letters = /^(th|zh|ja|my|km|lo)\b/i.test(language)
    ? "a-z"
    : String.raw`\p{L}`;
  const matcher = new RegExp(
    String.raw`(?<![${letters}\d.])(?:v(\d+(?:\.\d+){1,3})|${figure})`,
    "giu",
  );
  const result = new Set<string>();
  for (const m of value.matchAll(matcher)) {
    if (m[1]) {
      result.add(m[1]);
      continue;
    }
    const amount = m[3]!;
    const sign = (m[2] || m[4])?.toUpperCase();
    if (!sign && (amount.length < 2 || /^(19|20)\d{2}$/.test(amount))) continue;
    if (!sign) result.add(amount);
    else if (sign === "%" || sign.startsWith("PER")) result.add(amount + "%");
    else result.add((codes[sign] ?? sign) + amount.replace(/\.0+$/, ""));
  }
  return [...result];
}
function evidenceNumbers(text: string, language: string) {
  const separated = text.replace(
    /(?<=\p{Ll})(\d+(?:\.\d+)?[kKM])(?=\p{Lu}\p{Ll}|\s|$)/gu,
    " $1 ",
  );
  return editorialNumbers(separated, language);
}
export function numberSupported(number: string, text: string) {
  const needle = editorialNumbers(number, "en")[0] ?? number;
  return evidenceNumbers(text, "ja").includes(needle);
}

export function sourceMarker(
  raw: string,
  match: RegExpMatchArray,
  url: string,
) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const marker = "[" + host + "](" + url + ")";
  const at = match.index!;
  if (
    sourceLabel(match[1]!, match[2]!) ||
    (raw[at - 1] === "(" && raw[at + match[0].length] === ")")
  )
    return marker;
  return match[1] + " (" + marker + ")";
}

export function verifyNumbers(
  { draft, evidence, input }: EditorialContext,
  issues: EditorialIssue[],
  fixes: string[],
) {
  const { language } = input.market;
  const { site } = evidence;
  const facts = evidencePassages(evidence.facts);
  const siteText = [site.about, ...input.ownerFacts, ...site.ownerFacts];
  const sourceNumbers = new Map<string, Set<string>>();
  function record(url: string, text: string) {
    const numbers = sourceNumbers.get(url) ?? new Set<string>();
    for (const n of evidenceNumbers(text, language)) numbers.add(n);
    sourceNumbers.set(url, numbers);
  }
  for (const fact of facts) record(fact.url, fact.quote);
  for (const p of site.pages)
    record(
      p.url,
      [...siteText, p.title, p.snippet, p.why, ...p.says].join("\n"),
    );
  record(new URL("/", site.url).href, siteText.join("\n"));
  const keyword = new Set(editorialNumbers(input.keyword, language));
  const available = new Set([
    ...keyword,
    ...[...sourceNumbers.values()].flatMap((s) => [...s]),
  ]);
  const edits: { start: number; end: number; replacement: string }[] = [];
  for (const { raw, start, cell } of editorialUnits(draft.markdown, language)) {
    const prose = raw.replace(
      /^(?:#{2,6}\s*)?(?:(?:part|tip|stage|step|week|rule|day|method|option|phase|level|month|mistake|way|no\.?)\s*#?\d+\b|\d+[.)])\s*/iu,
      "",
    );
    const figures = editorialNumbers(prose, language).filter(
      (n) => !keyword.has(n),
    );
    if (!figures.length) continue;
    const citations = [
      ...raw
        .replace(inlineCode, (m) => " ".repeat(m.length))
        .matchAll(inlineLink),
    ];
    const missing = figures.filter(
      (n) =>
        !(citations.length
          ? citations.some((m) => sourceNumbers.get(m[2]!)?.has(n))
          : available.has(n)),
    );
    if (!missing.length) continue;
    const [citation] = citations;
    const possible = evidence.sources.filter((s) =>
      figures.every((n) => sourceNumbers.get(s.url)?.has(n)),
    );
    const replacement = possible.length === 1 ? possible[0] : undefined;
    if (
      citations.length === 1 &&
      citation &&
      replacement &&
      evidence.sources.some(
        (s) =>
          s.url === citation[2] && !belongsTo(s.host, input.profile.domain),
      ) &&
      replacement.url !== input.target &&
      !/[()[\]<>\s]/.test(replacement.url)
    ) {
      const index = start + citation.index;
      edits.push({
        start: index,
        end: index + citation[0].length,
        replacement: sourceMarker(raw, citation, replacement.url),
      });
      fixes.push(
        `Reattributed ${missing.join(", ")} from ${citation[2]} to ${replacement.url}.`,
      );
      continue;
    }
    const factIds = facts
      .filter((f) =>
        missing.some(
          (n) =>
            sourceNumbers.get(f.url)?.has(n) && numberSupported(n, f.quote),
        ),
      )
      .map((f) => f.id);
    issues.push({
      code: "unsupported_number",
      severity: "block",
      passage: raw,
      factIds,
      message:
        (cell ? cell.subject + " · " + cell.column + ". " : "") +
        `${citations.length ? "The cited page" : "The evidence"} does not support ${missing.join(", ")}. Check the amount, unit and attribution.`,
    });
  }
  let markdown = draft.markdown;
  for (const { start, end, replacement } of edits.reverse())
    markdown = markdown.slice(0, start) + replacement + markdown.slice(end);
  return markdown;
}
