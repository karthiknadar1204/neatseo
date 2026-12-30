import {
  templateLanguages,
  type PageFormat,
  type PageTemplate,
  type PageTemplates,
  type TemplateBlock,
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
export const localeOptions = templateLanguages
  .map((value) => ({ value, label: languages.of(value) ?? value }))
  .sort((a, b) => a.label.localeCompare(b.label));

export function selectTemplateLanguage(language: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("language", language);
  window.history.replaceState(null, "", url);
}

export function versionName(template: Pick<PageTemplate, "version">) {
  return template.version ? "Version " + template.version : "Starter";
}

export function templateHref(
  base: string,
  format: PageFormat,
  language: string | undefined,
) {
  return projectHref(base, "/articles", {
    section: "templates",
    format,
    ...(language && { language }),
  });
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
