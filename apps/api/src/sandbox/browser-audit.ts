import type { Page } from "playwright-core";
import type { ArticleExpectation } from "./verify";

export async function inspectPage(
  page: Page,
  path: string,
  expected: ArticleExpectation,
  inspectRail: (page: Page) => Promise<string | null>,
) {
  const article = path === expected.route;
  const rail = article && expected.newSection ? await inspectRail(page) : null;
  const listing = path === expected.listing;
  const home = path === expected.home;
  const base = new URL(expected.url).origin;
  const incoming = expected.incoming?.find((link) => link.path === path);
  const destinations = incoming
    ? [incoming.destination ?? expected.route]
    : article
      ? [expected.listing, expected.home]
      : listing
        ? [expected.route]
        : home
          ? [expected.listing, expected.route]
          : [];
  const answers: string[] = [];
  if (article && expected.faq.length) {
    const disclosures = page.locator(
      "article summary, main summary, article button[aria-expanded], main button[aria-expanded]",
    );
    const buttons = await disclosures.all();
    for (const button of buttons.slice(0, 40).reverse()) {
      if (!(await button.isVisible())) continue;
      const label = await button
        .evaluate(
          (el) =>
            el.getAttribute("aria-expanded") === "true" ||
            el.closest("details[open]")
              ? ""
              : el.textContent?.trim(),
          undefined,
          { timeout: 750 },
        )
        .catch(() => "");
      if (
        !label ||
        !expected.faq.some(({ question }) => label.includes(question))
      )
        continue;
      if (
        !(await button.click({ timeout: 1000 }).then(
          () => true,
          () => false,
        ))
      )
        continue;
      const answer = await button
        .evaluate(
          (el) => {
            const id = el.getAttribute("aria-controls");
            const panel = id
              ? document.getElementById(id)
              : el.closest("details");
            return panel?.innerText.slice(0, 10000);
          },
          undefined,
          { timeout: 750 },
        )
        .catch(() => null);
      if (answer) answers.push(answer);
    }
  }
  const metrics = await page.evaluate(
    async ({ article, listing, route, base, forwarded, rail }) => {
      const main = document.querySelector("main") ?? document.body;
      const visible = (el: Element) =>
        el.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }) && !!el.getClientRects().length;
      const headings = [...document.querySelectorAll("h1")].filter(visible);
      const font = (el: Element) =>
        getComputedStyle(el)
          .fontFamily.split(",")[0]!
          .replace(/["']/g, "")
          .trim();
      const bodyStyle = getComputedStyle(document.body);
      const prose = [...main.querySelectorAll("p")].find(
        (el) => visible(el) && el.innerText.length > 60,
      );
      const skin = {
        family: font(document.body),
        heading: font(headings[0] ?? document.body),
        paragraph: font(prose ?? main),
        background: bodyStyle.backgroundColor,
        color: bodyStyle.color,
        size: parseFloat(getComputedStyle(prose ?? main).fontSize),
      };
      function duplicateListing() {
        const lists = new Map<Element, Element>();
        for (const link of main.querySelectorAll<HTMLAnchorElement>(
          "a[href]",
        )) {
          if (
            ![location.origin, base].includes(link.origin) ||
            link.pathname.replace(/\/$/, "") !== route.replace(/\/$/, "") ||
            link.closest("nav,footer") ||
            !visible(link)
          )
            continue;
          const item = link.closest(
            "article,li,[role=article],[role=listitem]",
          );
          if (!item?.parentElement) continue;
          const previous = lists.get(item.parentElement);
          if (previous && previous !== item) return true;
          lists.set(item.parentElement, item);
        }
        return false;
      }
      const details = {
        path: location.pathname,
        canonical:
          document.querySelectorAll('link[rel="canonical"]').length === 1
            ? document
                .querySelector('link[rel="canonical"]')!
                .getAttribute("href")
            : null,
        listing: listing ? main.innerText.slice(0, 160000) : null,
        duplicateListing: listing && duplicateListing(),
        skin,
        title: document.title.slice(0, 400),
        heading:
          headings.length === 1 ? headings[0]?.innerText.slice(0, 500) : null,
        overflow: Math.max(
          0,
          document.documentElement.scrollWidth - innerWidth,
        ),
      };
      if (!article) return { ...details, post: null };
      const images = [...main.querySelectorAll("img")]
        .filter(visible)
        .slice(0, 60);
      images.forEach((image) => (image.loading = "eager"));
      await Promise.race([
        Promise.allSettled(images.map((i) => i.decode())),
        new Promise((resolve) => setTimeout(resolve, 3200)),
      ]);
      const controls = [...main.querySelectorAll("a[href]")].filter(
        (el): el is HTMLAnchorElement =>
          el instanceof HTMLAnchorElement && visible(el),
      );
      const urls = controls.slice(0, 400).map((a) => a.href.slice(0, 2500));
      const broken = [...main.querySelectorAll<HTMLAnchorElement>("a[href]")]
        .filter(
          (a) =>
            (a.origin === location.origin || a.origin === base) &&
            a.pathname === location.pathname &&
            a.hash &&
            (visible(a) || !!a.closest("details")),
        )
        .some((a) => {
          try {
            return !document.getElementById(
              decodeURIComponent(a.hash.slice(1)),
            );
          } catch {
            return true;
          }
        });
      const keep = (el: Element) => !el.closest("header,nav,footer");
      const own = new URL(base).hostname.replace(/^www\./, "");
      const local = [
        ...new Set(
          controls
            .filter(
              (a) =>
                keep(a) &&
                (a.origin === location.origin ||
                  (/^https?:$/.test(a.protocol) &&
                    a.hostname.replace(/^www\./, "") === own)) &&
                a.pathname !== location.pathname,
            )
            .map((a) => a.pathname),
        ),
      ];
      const paths = local.filter(
        (path) =>
          !forwarded.some(
            (prefix) => path === prefix || path.startsWith(prefix + "/"),
          ),
      );
      const failures: number[] = [];
      for (let i = 0; i < Math.min(24, paths.length); i += 6) {
        await Promise.all(
          paths.slice(i, i + 6).map(async (p, j) => {
            const url = new URL(location.origin);
            url.pathname = p;
            const response = await fetch(url, {
              method: "GET",
              signal: AbortSignal.timeout(3500),
            }).catch(() => null);
            await response?.body?.cancel();
            if (!response?.ok) failures.push(i + j);
          }),
        );
      }
      const structured = [
        ...document.querySelectorAll('script[type="application/ld+json"]'),
      ]
        .slice(0, 32)
        .map((el) => el.textContent?.slice(0, 100000) || "");
      const meta = (query: string) =>
        document.querySelector<HTMLMetaElement>(query)?.content?.slice(0, 600);
      const links = [
        ...document.querySelectorAll<HTMLLinkElement>("link[rel=canonical]"),
      ];
      const photos = images.filter(
        (el) => !el.closest("nav") && el.getBoundingClientRect().width > 48,
      );
      const drawings = [...main.querySelectorAll("svg")].filter(
        (el) =>
          !el.closest("nav") &&
          visible(el) &&
          el.getBoundingClientRect().width > 60,
      );
      const flow = [...main.querySelectorAll<HTMLElement>("h2,p")].filter(
        (el) =>
          !el.closest("nav,header,footer,aside,details,figure,table") &&
          visible(el) &&
          el.innerText.trim(),
      );
      function luminance(color: string) {
        const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
        if (!rgb) return null;
        const [r, g, b] = rgb.slice(1).map((value) => {
          const c = Number(value) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      }
      function lowContrast(element: HTMLElement) {
        const style = getComputedStyle(element);
        const fg = luminance(style.color);
        if (fg === null) return false;
        let current: HTMLElement | null = element;
        while (current) {
          const css = getComputedStyle(current);
          if (css.backgroundImage !== "none" || Number(css.opacity) < 1)
            return false;
          const bg = luminance(css.backgroundColor);
          if (bg !== null) {
            const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
            const size = parseFloat(style.fontSize);
            const large =
              size >= 24 || (Number(style.fontWeight) >= 700 && size >= 56 / 3);
            return ratio < (large ? 3 : 4.5);
          }
          if (css.backgroundColor !== "rgba(0, 0, 0, 0)") return false;
          current = current.parentElement;
        }
        return false;
      }
      const sections = [];
      for (const [i, heading] of flow.entries()) {
        const paragraph = flow[i + 1];
        if (
          heading.tagName !== "H2" ||
          paragraph?.tagName !== "P" ||
          heading.closest("article") !== paragraph.closest("article")
        )
          continue;
        const h = getComputedStyle(heading);
        const p = getComputedStyle(paragraph);
        const gap =
          paragraph.getBoundingClientRect().top -
          heading.getBoundingClientRect().bottom;
        const flat =
          Math.abs(gap) < 0.5 &&
          !parseFloat(h.paddingBottom) &&
          !parseFloat(p.paddingTop) &&
          !parseFloat(h.marginTop) &&
          !parseFloat(h.paddingTop) &&
          h.fontFamily === p.fontFamily &&
          h.fontSize === p.fontSize &&
          h.fontWeight === p.fontWeight &&
          h.fontStyle === p.fontStyle &&
          h.lineHeight === p.lineHeight &&
          h.letterSpacing === p.letterSpacing &&
          h.textTransform === p.textTransform &&
          h.color === p.color;
        sections.push({ heading: heading.innerText.slice(0, 500), flat });
      }
      return {
        ...details,
        post: {
          rail,
          sections,
          text: main.innerText.slice(0, 320000),
          urls,
          structured,
          broken,
          failed: failures.sort((a, b) => a - b),
          tested: Math.min(paths.length, 24),
          total: paths.length,
          forwarded: local.length - paths.length,
          description: meta("meta[name=description]"),
          canonical:
            links.length === 1
              ? links[0]!.getAttribute("href")?.slice(0, 1600)
              : null,
          robots: meta("meta[name=robots]"),
          og: meta('meta[property="og:title"]'),
          ogUrl: meta('meta[property="og:url"]'),
          images: photos.length + drawings.length,
          unloaded: images.filter((el) => !el.complete || el.naturalWidth === 0)
            .length,
          lowContrast: flow.filter(lowContrast).length,
          alt: photos.filter((el) => !el.hasAttribute("alt")).length,
        },
      };
    },
    {
      article,
      listing,
      route: expected.route,
      base,
      forwarded: expected.forwarded ?? [],
      rail,
    },
  );
  if (metrics.post && answers.length)
    metrics.post.text += "\n" + answers.join("\n");
  async function navigate() {
    if (!destinations.length) return true;
    const anchors = page.locator(
      incoming
        ? "article a[href],main a[href]:not(nav a,header a,footer a)"
        : "a[href]",
    );
    async function find() {
      return anchors.evaluateAll(
        (links, { destinations, base, incoming }) => {
          for (const path of destinations) {
            const index = links.findIndex(
              (a) =>
                a instanceof HTMLAnchorElement &&
                (!incoming ||
                  (!a.hash &&
                    !a.search &&
                    !!a.innerText.trim() &&
                    !a.closest("nav,header,footer") &&
                    (!incoming.anchor ||
                      a.innerText.trim().replace(/\s+/g, " ").toLowerCase() ===
                        incoming.anchor.replace(/\s+/g, " ").toLowerCase()))) &&
                [location.origin, base].includes(a.origin) &&
                a.pathname.replace(/\/$/, "") === path.replace(/\/$/, "") &&
                a.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                }) &&
                !!a.getClientRects().length,
            );
            if (index >= 0) return { index, path };
          }
        },
        { destinations, base, incoming },
      );
    }
    let target = await find();
    if (!target) {
      const menus = page.locator(
        "header button[aria-expanded=false],nav button[aria-expanded=false],header button[aria-controls],header button[aria-label],nav summary",
      );
      for (const button of (await menus.all()).slice(0, 4)) {
        if (!(await button.isVisible())) continue;
        await button.click({ timeout: 700 }).catch(() => {});
        target = await find();
        if (target) break;
      }
    }
    if (!target) return false;
    const link = anchors.nth(target.index);
    const separate =
      (await link.getAttribute("target", { timeout: 700 })) === "_blank";
    const next = separate
      ? page.waitForEvent("popup", { timeout: 3000 }).catch(() => null)
      : Promise.resolve(page);
    if (
      !(await link.click({ timeout: 2500 }).then(
        () => true,
        () => false,
      ))
    )
      return false;
    const opened = await next;
    if (!opened) return false;
    await opened.waitForURL(
      (url) =>
        url.origin === new URL(page.url()).origin &&
        url.pathname.replace(/\/$/, "") === target.path.replace(/\/$/, ""),
      { timeout: 3000, waitUntil: "domcontentloaded" },
    );
    return true;
  }
  return { ...metrics, linked: await navigate().catch(() => false) };
}

export type Observation = Awaited<ReturnType<typeof inspectPage>>;
