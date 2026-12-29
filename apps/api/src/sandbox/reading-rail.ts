import type { Page } from "playwright-core";

export async function inspectRail(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const root = document.querySelector("main") ?? document.body;
    const headings = [...root.querySelectorAll("h2[id]")].filter(
      (h) => !h.closest("aside,nav") && h.getClientRects().length,
    );
    if (!headings.length) return null;
    const visible = (el: Element) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      el.getClientRects().length > 0;
    const links = [
      ...root.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'),
    ].filter((a) => visible(a) && headings.some((h) => "#" + h.id === a.hash));
    if (innerWidth < 768) {
      return links.some((a) => a.closest("aside"))
        ? "Hide the article sidebar on small screens."
        : null;
    }
    if (!headings.every((h) => links.some((a) => a.hash === "#" + h.id)))
      return "Link the desktop section index to each article heading.";
    const first = links[0]!;
    let rail: Element | null = first;
    while (
      rail &&
      rail !== root &&
      getComputedStyle(rail).position !== "sticky"
    )
      rail = rail.parentElement;
    if (!rail || rail === root || getComputedStyle(rail).top === "auto")
      return "Pin the desktop section index beside the article using sticky positioning and a top offset.";
    const top = parseFloat(getComputedStyle(rail).top);
    const bounds = rail.getBoundingClientRect();
    const start = Math.max(0, scrollY + bounds.top - top);
    const distance = Math.min(
      120,
      document.documentElement.scrollHeight - innerHeight - start,
    );
    if (distance < 24) return null;
    const y = scrollY;
    const scroll = (at: number) =>
      window.scrollTo({ top: at, behavior: "instant" });
    try {
      scroll(start);
      const before = first.getBoundingClientRect().top;
      scroll(start + distance);
      if (Math.abs(first.getBoundingClientRect().top - before) > 2)
        return "The desktop section links scroll away. Make the sidebar itself sticky and self-aligned at the start of the full article grid.";
      return null;
    } finally {
      scroll(y);
    }
  });
}
