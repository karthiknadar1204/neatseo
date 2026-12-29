import { load } from "cheerio";

const prefix =
  /^(?:NEXT_PUBLIC|NUXT_PUBLIC|PUBLIC|VITE|VUE_APP|GATSBY|REACT_APP|EXPO_PUBLIC)_/;
export function publicName(name: string) {
  return (
    prefix.test(name) &&
    /^[A-Z][A-Z0-9_]{1,127}$/.test(name) &&
    !/(?:^|_)(?:PRIVATE|SECRET|PASSWORD|PASSWD|SERVICE_ROLE|ADMIN|TOKEN|CREDENTIALS?)(?:_|$)/.test(
      name,
    )
  );
}

const websiteAddress =
  /^(?:(?:APP|SITE|BASE|WEB|WEBSITE|FRONTEND|CANONICAL|ROOT|HOME|CLIENT|DEPLOYMENT)_)*(?:URL|ORIGIN)$/;

function localWebsiteDefault(key: string, value: string) {
  if (!websiteAddress.test(key.replace(prefix, ""))) return false;
  const url = URL.parse(value);
  return (
    !!url &&
    /^https?:$/.test(url.protocol) &&
    /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])$/.test(url.hostname)
  );
}

function referenced(files: ReadonlyMap<string, string>, root: string) {
  const names = new Set<string>();
  const defaults = new Set<string>();
  for (const [path, body] of files) {
    if (
      root
        ? !path.startsWith(root + "/") && !/^(?:packages|libs)\//.test(path)
        : /^apps\//.test(path)
    )
      continue;
    if (
      !/\.(?:[cm]?[jt]sx?|vue|astro|svelte|html)$/.test(path) ||
      /(?:^|\/)(?:\.|node_modules|vendor|tests?\/)|\.(?:test|spec)\./.test(path)
    )
      continue;
    for (const m of body.matchAll(/\b[A-Z][A-Z0-9_]{1,127}\b/g)) {
      const key = m[0];
      if (!publicName(key)) continue;
      const after = body.slice(m.index + key.length, m.index + key.length + 80);
      const fallback = /^(?:["']\s*\])?\s*(?:\|\||\?\?)\s*["'`]([^"'`]*)/.exec(
        after,
      );
      if (fallback && !localWebsiteDefault(key, fallback[1]!))
        defaults.add(key);
      names.add(key);
    }
  }
  return { names, defaults };
}

export function previewSettings(
  site: string,
  html: string,
  root: string,
  files: ReadonlyMap<string, string>,
) {
  const page = load(html);
  const origin = new URL(site);
  const name =
    page('meta[property="og:site_name"],meta[name="application-name"]')
      .first()
      .attr("content") || page("title").first().text();
  const published = new Map<string, string>();
  page("meta[name][content]").each((_, tag) => {
    const key = page(tag).attr("name")!;
    if (publicName(key)) published.set(key, page(tag).attr("content")!);
  });
  const clerk =
    page("[data-clerk-publishable-key]")
      .first()
      .attr("data-clerk-publishable-key") ??
    [...html.matchAll(/\bpk_(?:live|test)_([A-Za-z0-9_-]{15,128})\b/g)].find(
      (m) =>
        /^[a-z0-9.-]+\.[a-z]+\$$/i.test(
          Buffer.from(m[1]!, "base64url").toString(),
        ),
    )?.[0];
  const settings: Record<string, string> = {};
  const { names, defaults } = referenced(files, root);
  for (const key of names) {
    const suffix = key.replace(prefix, "");
    let value = published.get(key);
    if (!value && suffix === "CLERK_PUBLISHABLE_KEY") value = clerk;
    else if (!value && defaults.has(key)) continue;
    else if (!value && websiteAddress.test(suffix)) value = origin.origin;
    else if (
      !value &&
      /^(?:(?:APP|SITE|WEB|BASE)_)?(?:DOMAIN|HOST|HOSTNAME)$/.test(suffix)
    )
      value = origin.hostname;
    else if (!value && /^(?:(?:SITE|APP)_)?(?:TITLE|NAME)$/.test(suffix))
      value = name;
    else if (!value && /_(?:URL|ENDPOINT|ORIGIN)$/.test(suffix))
      value =
        "https://" + suffix.replaceAll("_", "-").toLowerCase() + ".invalid";
    else if (
      !value &&
      /(?:^|_)(?:ANON_KEY|PUBLISHABLE_KEY|API_KEY|CLIENT_ID)$/.test(suffix)
    )
      value = "preview-" + suffix.replaceAll("_", "-").toLowerCase();
    if (value && value.length <= 1024 && !/\p{Cc}/u.test(value))
      settings[key] = value;
  }
  return settings;
}
