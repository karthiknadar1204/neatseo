import { createHash, randomUUID } from "node:crypto";
import type { Improvement } from "@repo/contracts";
import { incomingLinks, type IncomingLink } from "../native/improvement-links";
import { load } from "cheerio";
import { marked } from "marked";
import { inspectDocument, renderDocument } from "worker/website";
import { publicPath } from "../native/routes";
import {
  missingPassage,
  plain,
  type ArticleExpectation,
} from "../sandbox/verify";
import { sameAddress } from "./live-address";

export { verifySitemap } from "./live-sitemap";

type Expected = Pick<
  ArticleExpectation,
  "url" | "title" | "markdown" | "faq"
> & {
  site: string;
  previousHash: string | null;
  ownerHash?: string;
  description?: string;
  previousMarkdown?: string;
  improvement?: Improvement | null;
  incoming?: IncomingLink[];
};

function readArticle(page: URL, html: string) {
  const $ = load(html);
  const description =
    $('meta[name="description" i]').first().attr("content") ?? "";
  const publishedAt =
    $('meta[property="article:published_time"]').attr("content") ??
    $("article time[datetime]").first().attr("datetime") ??
    null;
  const links = $('link[rel~="canonical" i]');
  const href = links.length === 1 && links.attr("href")?.trim();
  const base = URL.parse($("base[href]").first().attr("href") ?? "", page);
  const canonical = href && base ? URL.parse(href, base) : null;
  const redirect = $('meta[http-equiv="refresh" i]').length > 0;
  $(
    "script,template,style,noscript,svg,nav,footer,aside:not(article aside),form,[hidden],[aria-hidden=true]",
  ).remove();
  $("[style]").each((_, el) => {
    if (
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
        $(el).attr("style")!,
      )
    )
      $(el).remove();
  });
  const headings = $("h1");
  const title =
    headings.length === 1 ? headings.text().replace(/\s+/g, " ").trim() : "";
  const main = $("main").first();
  const article = $("article");
  const root = article.length === 1 ? article : main.length ? main : $("body");
  $("h1").remove();
  const text = root.text();
  root.find('header,time,[rel="author"]').remove();
  const hash = createHash("sha256")
    .update(plain(title) + "\n" + plain(root.text()))
    .digest("hex");
  const anchors = root
    .find("a[href]")
    .toArray()
    .map((a) => ({
      href: base && URL.parse($(a).attr("href")!, base),
      label: $(a).text().trim(),
    }));
  const ownerHash = createHash("sha256")
    .update(
      JSON.stringify([hash, description, anchors.map((a) => a.href?.href)]),
    )
    .digest("hex");
  return {
    title,
    text,
    canonical,
    hash,
    redirect,
    publishedAt,
    anchors,
    description,
    ownerHash,
  };
}

function failed(reason: string) {
  return { ok: false as const, reason };
}

function ownerContent(markdown: string, page: URL) {
  const $ = load(marked.parse(markdown, { async: false }), null, false);
  const links = new Set(
    $("a[href]")
      .toArray()
      .map((el) => URL.parse($(el).attr("href")!, page)?.href),
  );
  return { links, text: plain($.root().text()) };
}

export function checkArticle(input: Expected, page: URL, html: string) {
  const {
    canonical,
    redirect,
    title,
    text,
    hash,
    publishedAt,
    description,
    ownerHash,
    anchors,
  } = readArticle(page, html);
  if (redirect || !sameAddress(input.site, input.url, page))
    return failed("The website redirected to a different page.");
  if (!canonical || !sameAddress(input.site, page.href, canonical))
    return failed(
      "The public page needs one canonical link to the article URL.",
    );
  const linkOnly = input.improvement?.linkOnly;
  if (
    linkOnly &&
    (!input.previousHash || hash !== input.previousHash || !plain(text))
  )
    return failed(
      "The link destination changed. Review the original article before confirming this update.",
    );
  if (!linkOnly && !input.ownerHash && hash === input.previousHash)
    return failed(
      "The public article has not changed since the pull request opened.",
    );
  if (!plain(title) || plain(title) !== plain(input.title))
    return failed("The public heading does not match the approved article.");
  if (
    input.description !== undefined &&
    input.description.trim() !== description.trim()
  )
    return failed("The public description does not match the edit.");
  if (input.ownerHash && input.ownerHash !== ownerHash)
    return failed(
      "The public article has changed since its last verified edit.",
    );
  if (input.previousMarkdown !== undefined) {
    const prior = ownerContent(input.previousMarkdown, page);
    const next = ownerContent(input.markdown, page);
    if (
      prior.text &&
      !next.text.includes(prior.text) &&
      plain(text).includes(prior.text)
    )
      return failed("The website still serves the previous article text.");
    const links = new Set(anchors.map((a) => a.href?.href));
    for (const href of new Set([...prior.links, ...next.links])) {
      if (
        next.links.has(href) !== prior.links.has(href) &&
        links.has(href) !== next.links.has(href)
      )
        return failed("The public article links do not match the edit.");
    }
  }
  const missing =
    !linkOnly && !input.ownerHash && missingPassage(input, { text });
  if (missing) return failed(missing);
  return {
    ok: true as const,
    url: page.href,
    title,
    canonical: canonical.href,
    publishedAt,
    hash,
    ownerHash,
  };
}

export function checkOwnerPage(
  site: string,
  url: string,
  edit: {
    title: string;
    body: string;
    description?: string;
    previousBody?: string;
  } | null,
  observed: Awaited<ReturnType<typeof inspectDocument>>,
) {
  if (!sameAddress(site, url, observed.page))
    return failed("The website redirected to a different page.");
  if (!edit) {
    if (observed.status === 404 || observed.status === 410)
      return { ok: true as const, status: observed.status };
    return failed("The article is still publicly accessible.");
  }
  if (observed.status !== 200)
    return failed("The edited article is unavailable at its public URL.");
  return checkArticle(
    {
      site,
      url,
      title: edit.title,
      description: edit.description,
      markdown: edit.body,
      previousMarkdown: edit.previousBody,
      faq: [],
      previousHash: null,
    },
    observed.page,
    observed.body,
  );
}

export async function verifyOwnerPage(
  site: string,
  url: string,
  exclusions: string[],
  edit: Parameters<typeof checkOwnerPage>[2],
) {
  try {
    const target = new URL(url);
    if (!publicPath(target.pathname) || !sameAddress(site, url, target))
      return failed("The article address is outside the approved site.");
    const observed = await inspectDocument(site, url, exclusions);
    return checkOwnerPage(site, url, edit, observed);
  } catch {
    return failed("Could not confirm the change at the public article URL.");
  }
}

async function fetchArticle(site: string, url: string) {
  const target = new URL(url);
  if (!publicPath(target.pathname) || !sameAddress(site, url, target))
    throw new Error("invalid_url");
  return renderDocument(site, url, []);
}

export async function captureLiveHash(site: string, url: string) {
  try {
    const { body, page } = await fetchArticle(site, url);
    return sameAddress(site, url, page) ? readArticle(page, body).hash : null;
  } catch {
    return null;
  }
}

export function checkIncomingLink(
  site: string,
  url: string,
  link: IncomingLink,
  page: URL,
  html: string,
) {
  const source = new URL(link.path, site).href;
  const { canonical, redirect, anchors } = readArticle(page, html);
  if (redirect || !sameAddress(site, source, page))
    return "The link source redirected away from " + link.path + ".";
  if (
    link.consolidate
      ? !canonical || !sameAddress(site, url, canonical)
      : canonical && !sameAddress(site, source, canonical)
  )
    return "The canonical destination is incorrect on " + link.path + ".";
  if (
    !anchors.some(
      (a) =>
        a.href &&
        !!a.label &&
        sameAddress(site, url, a.href) &&
        (!link.anchor || matchesLabel(link.anchor, a.label)),
    )
  )
    return "The approved article link is missing from " + link.path + ".";
  return null;
}

function matchesLabel(a: string, b: string) {
  const normalize = (s: string) => s.replace(/\s+/g, " ").toLowerCase();
  return normalize(a) === normalize(b);
}

export async function verifyLive(input: Expected) {
  let targetRead = false;
  try {
    const { body, page } = await fetchArticle(input.site, input.url);
    targetRead = true;
    const result = checkArticle(input, page, body);
    if (!result.ok) return result;
    for (const link of (input.improvement?.linkOnly
      ? undefined
      : input.incoming) ??
      incomingLinks(input.site, input.url, input.improvement)) {
      const source = await fetchArticle(
        input.site,
        new URL(link.path, input.site).href,
      );
      const reason = checkIncomingLink(
        input.site,
        link.destination
          ? new URL(link.destination, input.site).href
          : input.url,
        link,
        source.page,
        source.body,
      );
      if (reason) return failed(reason);
    }
    const probe = new URL(page);
    probe.pathname = probe.pathname.replace(
      /[^/]+\/?$/,
      "neatseo-probe-" + randomUUID(),
    );
    try {
      const other = await renderDocument(input.site, probe.href, []);
      if (readArticle(other.page, other.body).hash === result.hash)
        return failed(
          "The website serves the same article for a missing path.",
        );
    } catch (error) {
      if (!(
        error instanceof Error &&
        ["http_404", "http_410"].includes(error.message)
      ))
        return failed(
          "The missing-route check could not finish. Public verification is pending.",
        );
    }
    return result;
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (!targetRead && ["http_404", "http_410"].includes(code))
      return {
        ...failed("The article returned HTTP " + code.slice(5) + "."),
        absent: true as const,
      };
    if (/^http_\d{3}$/.test(code))
      return failed("The article returned HTTP " + code.slice(5) + ".");
    if (code === "robots_denied" || code === "crawl_delay")
      return failed("The website’s crawler policy prevented verification.");
    if (code === "external_redirect" || code === "invalid_url")
      return failed(
        "The article address or redirect is outside the approved site.",
      );
    return failed("Could not read a public HTML page at the article URL.");
  }
}
