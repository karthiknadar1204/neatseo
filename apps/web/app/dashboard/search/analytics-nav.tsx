"use client";

import { useSearchParams } from "next/navigation";
import { projectHref } from "../../routes";
import { SectionNav } from "../section-nav";

export function keywordContext(params: Pick<URLSearchParams, "get">) {
  const market = new URLSearchParams();
  for (const key of ["keywordCountry", "keywordLanguage"]) {
    const value = params.get(key);
    if (value) market.set(key, value);
  }
  return market;
}

export function searchContext(params: Pick<URLSearchParams, "get">) {
  const range = keywordContext(params);
  for (const key of ["range", "from", "to", "country", "device"]) {
    const value = params.get(key);
    if (value) range.set(key, value);
  }
  return range;
}

export function AnalyticsNav({
  base,
  current,
}: {
  base: string;
  current: "overview" | "keywords" | "traffic" | "reports";
}) {
  const params = useSearchParams();
  const range =
    current === "overview" || current === "keywords"
      ? searchContext(params)
      : new URLSearchParams();
  const rankings = new URLSearchParams(range);
  rankings.set("section", "keywords");
  return (
    <SectionNav
      label="Search views"
      links={[
        {
          label: "Search Console",
          href: projectHref(base, "/analytics", range),
          active: current === "overview",
        },
        {
          label: "Rankings",
          href: projectHref(base, "/analytics", rankings),
          active: current === "keywords",
        },
        {
          label: "Traffic",
          href: projectHref(base, "/sources", { view: "traffic" }),
          active: current === "traffic",
        },
        {
          label: "Reports",
          href: projectHref(base, "/reports"),
          active: current === "reports",
        },
      ]}
    />
  );
}
