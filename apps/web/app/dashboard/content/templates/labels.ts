import type {
  PageFormat,
  PageTemplate,
  PageTemplates,
  TemplateBlock,
} from "@repo/contracts";
import { projectHref } from "@/app/routes";

export const formatNames: Record<PageFormat, string> = {
  guide: "Guide",
  comparison: "Comparison",
  audience: "Audience page",
  landing: "Landing page",
};

export const blockNames: Record<TemplateBlock, string> = {
  cover: "Cover image",
  tldr: "Summary",
  comparison_table: "Comparison table",
  visuals: "Illustrations",
  faq: "FAQ",
  cta: "Call to action",
};

export const languages = new Intl.DisplayNames(["en"], { type: "language" });

export function versionName(template: PageTemplate) {
  return template.version ? "Version " + template.version : "Starter";
}

export function templateHref(base: string, format: PageFormat) {
  return projectHref(base, "/articles", { section: "templates", format });
}

export function selectedExample(
  template: PageTemplate,
  examples: PageTemplates["examples"],
) {
  return examples.find(
    (page) =>
      page.language === template.language &&
      template.examples.includes(page.url),
  );
}
