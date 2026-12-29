"use client";

import { useSearchParams } from "next/navigation";
import { projectHref, researchSection } from "@/app/routes";
import { SectionNav } from "../section-nav";

const sections = [
  ["", "Upcoming"],
  ["opportunities", "Opportunities"],
  ["calendar", "Calendar"],
  ["research", "Research"],
  ["improvements", "Improvements"],
] as const;

export function QueueNav({ base }: { base: string }) {
  const section = useSearchParams().get("section") ?? "";
  const active = researchSection(section)
    ? "research"
    : (sections.find(([key]) => key === section)?.[0] ?? "");
  return (
    <SectionNav
      label="Queue views"
      links={sections.map(([key, label]) => ({
        label,
        href: projectHref(base, "/queue", key ? { section: key } : undefined),
        active: key === active,
      }))}
    />
  );
}
