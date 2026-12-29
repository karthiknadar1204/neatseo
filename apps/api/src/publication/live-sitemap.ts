import { load } from "cheerio/slim";
import { sitemapUrl } from "../google-sitemap";
import { publicText } from "../setup-google";
import { inSite, sameAddress } from "./live-address";

export function parseSitemap(site: string, xml: string) {
  if (
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    !/<\/(?:urlset|sitemapindex)>\s*$/.test(xml)
  )
    return null;
  const $ = load(xml, { xml: true });
  const root = $.root().children();
  if (root.length !== 1 || !root.is("urlset,sitemapindex")) return null;
  const index = root.is("sitemapindex");
  const entries = root.children(index ? "sitemap" : "url");
  if (
    !entries.length ||
    entries.length !== root.children().length ||
    entries.length !== xml.match(index ? /<\/sitemap>/g : /<\/url>/g)?.length
  )
    return null;
  const urls: URL[] = [];
  for (const entry of entries) {
    const loc = $(entry).children("loc");
    if (loc.length !== 1 || loc.children().length) return null;
    const url = URL.parse(loc.text().trim());
    if (!url || !inSite(site, url)) return null;
    urls.push(url);
  }
  return { index, urls };
}

export async function verifySitemap(site: string, articleUrl: string | null) {
  const invalid = {
    ok: false as const,
    reason: "No valid site sitemap lists this article.",
  };
  const root = URL.parse(site);
  const article = articleUrl && URL.parse(articleUrl);
  if (!root || (articleUrl !== null && (!article || !inSite(site, article))))
    return invalid;
  const candidates = new Set([await sitemapUrl(site)]);
  if (article) {
    const base = new URL(article);
    base.pathname = base.pathname.replace(/\/$/, "");
    let folder = new URL(".", base);
    for (let i = 0; i < 4 && inSite(site, folder); i++) {
      candidates.add(new URL("sitemap.xml", folder).href);
      if (folder.pathname === "/") break;
      folder = new URL("../", folder);
    }
  }
  candidates.add(
    new URL(root.pathname.replace(/\/?$/, "/sitemap.xml"), root).href,
  );
  const visited = new Set<string>();
  async function contains(url: URL, child: boolean): Promise<boolean> {
    if (
      url.protocol !== "https:" ||
      !inSite(site, url) ||
      visited.has(url.href) ||
      visited.size >= 12
    )
      return false;
    visited.add(url.href);
    const xml = await publicText(url, 2_000_000).catch(() => "");
    const sitemap = parseSitemap(site, xml);
    if (!sitemap) return false;
    if (!sitemap.index)
      return (
        !article ||
        sitemap.urls.some((entry) => sameAddress(site, article.href, entry))
      );
    if (child) return false;
    const parts = sitemap.urls.slice(0, 6);
    for (let i = 0; i < parts.length; i += 3) {
      const matches = await Promise.all(
        parts.slice(i, i + 3).map((part) => contains(part, true)),
      );
      if (matches.some(Boolean)) return true;
    }
    return false;
  }
  for (const url of candidates) {
    if (await contains(new URL(url), false)) return { ok: true as const, url };
  }
  return invalid;
}
