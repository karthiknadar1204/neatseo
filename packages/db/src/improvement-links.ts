import type { CrawlPage } from "@repo/contracts";
import { stopWords } from "./article-writer-plan";
import { terms } from "./research-choices-math";
import { pageKey } from "./search-history";
import type { Traffic } from "./improvement-search";

const tokens = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const significant = (word: string) => word.length >= 2 && !stopWords.has(word);
const subjects = (text: string) => new Set(tokens(text).filter(significant));
const common = (a: Set<string>, b: Set<string>) =>
  [...a].filter((word) => b.has(word));
function similarity(a: Set<string>, b: Set<string>) {
  const count = common(a, b).length;
  return count ? count / (a.size + b.size - count) : 0;
}

function phrases(page: CrawlPage, title: Set<string>) {
  const counts = new Map<string, number>();
  const quotes = new Map<string, string>();
  if (page.wordCount >= 40) {
    const matches = page.text.matchAll(/[\p{L}\p{M}\p{N}]+/gu);
    let prior: RegExpExecArray | undefined;
    for (const match of matches) {
      const word = match[0].toLowerCase();
      if (!significant(word) || word.length < 3 || /^\p{N}+$/u.test(word)) {
        prior = undefined;
        continue;
      }
      const note = (quote: string, weight: number) => {
        const term = quote.toLowerCase().replace(/\s+/g, " ");
        counts.set(term, (counts.get(term) ?? 0) + weight);
        if (!quotes.has(term)) quotes.set(term, quote);
      };
      note(match[0], 1);
      if (
        prior &&
        /^\s+$/.test(
          page.text.slice(prior.index + prior[0].length, match.index),
        )
      )
        note(page.text.slice(prior.index, match.index + match[0].length), 1.5);
      prior = match;
    }
  }
  const top = [...counts]
    .map(([term, n]) => ({
      term,
      weight: n * (term.split(" ").every((t) => title.has(t)) ? 3 : 1),
    }))
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        Number(b.term.includes(" ")) - Number(a.term.includes(" ")),
    )
    .slice(0, 20);
  return { quotes, top };
}

export function describe(
  page: CrawlPage,
  title: string,
  keyword: string,
  published: string | null,
  traffic: Traffic | undefined,
  blocked: string | null,
) {
  const headings = subjects(title);
  const topic = subjects(keyword);
  const stemmed = (words: Set<string>) =>
    terms([...words].filter((w) => w.length >= 3).join(" "));
  return {
    page,
    title,
    keyword,
    published,
    indexed:
      !!traffic?.history.some((d) => d.impressions > 0) ||
      !!traffic?.queries.length,
    queries: new Map(
      traffic?.queries
        .filter(
          (q) =>
            q.impressions >= 10 &&
            q.history.filter((d) => d.impressions).length >= 5,
        )
        .map((q) => [q.query, q.impressions]),
    ),
    alignment: topic.size ? common(topic, headings).length / topic.size : 0,
    blocked,
    headings,
    topic,
    stems: stemmed(new Set([...headings, ...topic])),
    focus: stemmed(topic),
    links: new Set(
      [...page.links, ...page.navigation.map((item) => item.url)]
        .map(pageKey)
        .filter(Boolean),
    ),
    ...phrases(page, headings),
  };
}
export type Article = ReturnType<typeof describe>;
export const reference = ({ page, title, keyword }: Article) => ({
  url: page.url,
  title,
  keyword,
});
export function competition(a: Article, b: Article) {
  const keyword = similarity(a.topic, b.topic);
  const score = 0.7 * keyword + 0.3 * similarity(a.headings, b.headings);
  const duplicate =
    a.page.text.length < 20000 &&
    a.page.wordCount >= 40 &&
    a.page.text.trim() === b.page.text.trim();
  const evidence: string[] = [];
  if (duplicate)
    evidence.push(
      "The two scanned articles have identical text. Keep a single canonical destination.",
    );
  else if (keyword === 1)
    evidence.push("Both pages target the same set of search terms.");
  else if (score >= 0.34)
    evidence.push(
      "Keyword and title overlap is " + Math.round(score * 100) + "%.",
    );
  for (const [query, first] of a.queries) {
    const second = b.queries.get(query);
    if (!second || Math.min(first, second) < 0.25 * Math.max(first, second))
      continue;
    evidence.push(
      `Search Console recorded ${first} and ${second} impressions for “${query}” on these pages across the latest reported days.`,
    );
    break;
  }
  if (!evidence.length) return null;
  const shared = common(a.topic, b.topic);
  if (shared.length)
    evidence.push("Shared terms include " + shared.join(", ") + ".");
  return { duplicate, evidence };
}

export function contextualLink(source: Article, target: Article) {
  const keyword = tokens(target.keyword);
  for (let length = Math.min(keyword.length, 6); length >= 2; length--) {
    for (let i = 0; i + length <= keyword.length; i++) {
      const part = keyword.slice(i, i + length);
      if (
        !significant(part[0]!) ||
        !significant(part.at(-1)!) ||
        part.every((w) => source.topic.has(w))
      )
        continue;
      const phrase = part.join(" ");
      if (phrase.length > 200 || !source.quotes.has(part[0]!)) continue;
      if (length === 2) {
        const quote = source.quotes.get(phrase);
        if (quote) return quote;
      } else {
        const found = new RegExp(
          "(?<![\\p{L}\\p{M}\\p{N}])" + phrase + "(?![\\p{L}\\p{M}\\p{N}])",
          "iu",
        ).exec(source.page.text);
        if (found) return found[0];
      }
    }
  }
  return "";
}

function linksFrom(source: Article, articles: Article[]) {
  if (source.links.size >= 10) return [];
  const date = Date.parse(source.published ?? "");
  return articles
    .flatMap((target) => {
      if (
        source === target ||
        source.links.has(pageKey(target.page.url)) ||
        date > Date.parse(target.published ?? "")
      )
        return [];
      const best = target.top[0]?.weight ?? 1;
      const shared = common(target.stems, source.stems);
      const topic = shared.some((w) => target.focus.has(w))
        ? shared.reduce((n, w) => n + (target.focus.has(w) ? 2 : 1), 0)
        : 0;
      const term = target.top.find(
        ({ term, weight }) =>
          weight / best >= 0.15 &&
          term.length <= 200 &&
          source.quotes.has(term) &&
          term.split(" ").some((t) => !source.topic.has(t)) &&
          (term.includes(" ") ||
            target.headings.has(term) ||
            target.topic.has(term)),
      );
      if (!topic && !term) return [];
      const quote = term?.term.includes(" ")
        ? source.quotes.get(term.term)
        : null;
      return [
        { source, target, quote, score: topic + (term?.weight ?? 0) / best },
      ];
    })
    .sort(
      (a, b) =>
        Number(!!a.target.blocked) - Number(!!b.target.blocked) ||
        b.score - a.score,
    )
    .slice(0, 5);
}

export function linkSources(articles: Article[]) {
  const ranked = articles
    .flatMap((source) => linksFrom(source, articles))
    .sort(
      (a, b) =>
        Number(!!a.source.blocked) - Number(!!b.source.blocked) ||
        b.score - a.score ||
        Number(b.source.indexed) - Number(a.source.indexed) ||
        (Date.parse(b.source.published ?? "") || 0) -
          (Date.parse(a.source.published ?? "") || 0),
    );
  return (target: Article) =>
    ranked
      .filter((item) => item.target === target)
      .filter((x, _, all) => !x.source.blocked || !!all[0]?.source.blocked)
      .slice(0, 2)
      .map(({ source, quote }) => ({
        source,
        link: {
          from: source.page.url,
          to: target.page.url,
          anchor: contextualLink(source, target) || quote || "",
        },
      }));
}
