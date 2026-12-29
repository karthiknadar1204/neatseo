import { useSearchParams } from "next/navigation";
import { projectHref } from "@/app/routes";
import { SectionNav } from "../section-nav";

export function ArticleNav({ base }: { base: string }) {
  const section = useSearchParams().get("section");
  return (
    <SectionNav
      label="Article views"
      links={[
        {
          label: "Neatseo articles",
          href: projectHref(base, "/articles"),
          active: section !== "pages" && section !== "templates",
        },
        {
          label: "Website pages",
          href: projectHref(base, "/articles", { section: "pages" }),
          active: section === "pages",
        },
        {
          label: "Templates",
          href: projectHref(base, "/articles", { section: "templates" }),
          active: section === "templates",
        },
      ]}
    />
  );
}
