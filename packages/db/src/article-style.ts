import type { CrawlPage, RepositoryWriting } from "@repo/contracts";
import type { ArticleInput } from "./article-runtime";
import { overlap } from "./content-order";
import { pageKey } from "./article-evidence-sources";

type StyleInput = Partial<
  Pick<ArticleInput, "writing" | "instructions" | "style" | "tone">
>;

export function writingContext(input: StyleInput) {
  const { writing } = input;
  return {
    houseRules: input.instructions ?? "",
    voice: input.style || input.tone || "",
    byline: writing?.namedAuthor ? "person" : "organization",
    skills: writing?.skills ?? [],
    examples: writing?.examples ?? [],
    siteCopy: writing?.siteCopy ?? "",
  };
}

function slug(path: string) {
  return path
    .replace(/\/(?:index|page)\.[^/]+$/i, "")
    .split("/")
    .filter(Boolean)
    .at(-1)
    ?.replace(/\.(mdx?|html?|[jt]sx?)$/i, "");
}

type Selection = {
  site: string;
  pages: CrawlPage[];
  keyword: string;
  language: string;
  target: string | null;
  namedAuthor: boolean;
  repository?: { sha: string; routes: string[]; writing?: RepositoryWriting };
};

export function selectWriting(input: Selection) {
  const { site, pages, keyword, target, repository, namedAuthor } = input;
  const language = input.language.split(/[-_]/)[0]!.toLowerCase();
  const paths = new Set(repository?.routes);
  const hints = new Set(repository?.writing?.examples.map(slug));
  const host = pageKey(site).split("/")[0];
  const available = pages.filter(
    (p) =>
      p.text.trim() &&
      pageKey(p.url).split("/")[0] === host &&
      (!target || pageKey(p.url) !== pageKey(target)) &&
      (!p.language || p.language.toLowerCase().split(/[-_]/)[0] === language),
  );
  const recent = available
    .filter(
      (p) => p.purpose === "article" || paths.has(new URL(p.url).pathname),
    )
    .sort(
      (a, b) =>
        (Date.parse(b.published ?? b.modified ?? "") || 0) -
        (Date.parse(a.published ?? a.modified ?? "") || 0),
    )
    .slice(0, 20);
  const candidates = recent
    .map((page) => ({
      page,
      topic: overlap(keyword, page.h1 || page.title || "", language),
      suggested: hints.has(slug(new URL(page.url).pathname)),
    }))
    .sort(
      (a, b) => Number(b.suggested) - Number(a.suggested) || b.topic - a.topic,
    );
  const first = candidates[0]?.page;
  const examples = first ? [first] : [];
  if (first && (!first.headings.length || first.wordCount < 300)) {
    const second = candidates.find(
      ({ page }) =>
        pageKey(page.url) !== pageKey(first.url) &&
        page.fingerprint !== first.fingerprint &&
        page.headings.length,
    )?.page;
    if (second) examples.push(second);
  }
  const writing: NonNullable<ArticleInput["writing"]> = {
    namedAuthor,
    skills: repository?.writing?.rules ?? [],
    examples: examples.map((p) => ({
      url: p.url,
      title: p.h1 || p.title || "",
      text: p.text,
    })),
  };
  if (repository) writing.repositorySha = repository.sha;
  if (!first) {
    const copy =
      available.find((p) => p.purpose === "home") ??
      available.find((p) =>
        ["product", "service", "landing"].includes(p.purpose),
      );
    if (copy) writing.siteCopy = copy.text.slice(0, 1800);
  }
  return { writing, recent };
}
