import { normalizeWebsite } from "@repo/contracts";

const bare = (url: URL) => url.hostname.replace(/^www\./, "");
const path = (url: URL) =>
  decodeURI(url.pathname).normalize("NFC").replace(/\/$/, "");

export function inSite(site: string, url: URL) {
  const home = normalizeWebsite(site);
  if (
    !home ||
    !normalizeWebsite(url.href) ||
    url.hash ||
    bare(home) !== bare(url) ||
    (home.protocol === "https:" && url.protocol !== "https:") ||
    /%(?:2f|25|5c|3f|23|00)/i.test(url.pathname)
  )
    return false;
  try {
    const folder = path(home);
    return path(url) === folder || path(url).startsWith(folder + "/");
  } catch {
    return false;
  }
}

export function sameAddress(site: string, expected: string, actual: URL) {
  const url = URL.parse(expected);
  return (
    !!url &&
    inSite(site, url) &&
    inSite(site, actual) &&
    (url.protocol === actual.protocol || actual.protocol === "https:") &&
    path(url) === path(actual) &&
    url.search === actual.search
  );
}
