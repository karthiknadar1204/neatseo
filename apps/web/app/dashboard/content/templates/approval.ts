import type {
  PageFormat,
  PageTemplate,
  PageTemplateCommand,
  PageTemplates,
} from "@repo/contracts";
import { useMutation } from "../../mutation";

const templateErrors = {
  TEMPLATE_CHANGED:
    "A newer version is available. Reload the current template before approving another version.",
  TEMPLATE_CONFLICT:
    "A site rule conflicts with this template. Check the block settings in Rules before approving.",
  TEMPLATE_EXAMPLE:
    "An example is no longer available. Remove it or choose another project page.",
  TEMPLATE_OUTLINE:
    "This outline can no longer be locked. Refresh the article and check the approved revision.",
};

export function useTemplateApproval(path: string) {
  const { run, pending, error, clearError } = useMutation();
  function approve(
    format: PageFormat,
    language: string | undefined,
    command: PageTemplateCommand,
    saved: (template: PageTemplate, data: PageTemplates) => void,
  ) {
    run(async (send) => {
      const response = await send(path, "POST", command, templateErrors);
      const data: PageTemplates = await response.json();
      const entry = [...data.templates, ...data.variants].find(
        (item) =>
          item.template.format === format &&
          item.template.language === (language ?? data.language),
      );
      if (!entry) throw new Error("Refresh to check the saved template.");
      saved(entry.template, data);
    });
  }
  return { approve, pending, error, clearError };
}
