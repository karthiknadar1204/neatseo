import { expect, test } from "bun:test";
import {
  pageFormats,
  pageTemplate,
  pageTemplateCommand,
  starterTemplate,
  templateBlocks,
  templateConflicts,
  templateHeadings,
} from "./page-templates";

test("each starter is independently editable and assigns every block exactly once", () => {
  const templates = pageFormats.map((format) => starterTemplate(format, "en"));
  expect(new Set(templates.map((t) => t.sample)).size).toBe(pageFormats.length);
  expect(new Set(templates.map((t) => t.cta)).size).toBe(pageFormats.length);
  for (const template of templates) {
    const { requiredBlocks, optionalBlocks, prohibitedBlocks } = template;
    expect(
      [...requiredBlocks, ...optionalBlocks, ...prohibitedBlocks].sort(),
    ).toEqual([...templateBlocks].sort());
    expect(templateConflicts(template, [])).toEqual([]);
    template.sections[0] = "Custom section";
    expect(starterTemplate(template.format, "en").sections).not.toContain(
      "Custom section",
    );
  }
});

test("approval rejects duplicate, conflicting, unsafe or incomplete settings", () => {
  const guide = starterTemplate("guide", "en");
  for (const invalid of [
    { sections: ["One", "Two"] },
    { sections: ["One", "Two", " ONE "] },
    { sections: ["One", "Two", "Three\n## Four"] },
    { prohibitedBlocks: ["cta"] },
    { requiredBlocks: [] },
    { language: "zzz" },
    { examples: ["file:///private"] },
    { requiredLinks: ["https://secret@example.com"] },
    { version: -1 },
    { projectId: crypto.randomUUID() },
  ])
    expect(
      pageTemplateCommand.safeParse({
        action: "approve",
        template: { ...guide, ...invalid },
      }).success,
    ).toBe(false);
  expect(pageTemplate.safeParse(guide).success).toBe(true);
  const comparison = starterTemplate("comparison", "en");
  comparison.forbiddenPhrases = ["how THE options", "opt"];
  const conflicts = templateConflicts(comparison, ["comparison_table", "faq"]);
  expect(conflicts).toHaveLength(2);
  expect(conflicts[0]).toContain("comparison_table");
  expect(conflicts[1]).toContain("how THE options");
});

test("a starter in another language cannot lock inherited English copy", () => {
  const template = starterTemplate("landing", "es");
  const approve = (fields: Partial<typeof template>) =>
    pageTemplateCommand.safeParse({
      action: "approve",
      template: { ...template, ...fields },
    }).success;
  const sections = ["Qué incluye", "Cómo funciona", "Casos de uso"];
  const cta = "Solicita una demostración.";
  expect(approve({ sections })).toBe(false);
  expect(approve({ cta })).toBe(false);
  expect(approve({ sections, cta })).toBe(true);
});

test("approved heading order excludes code examples, nested headings and the separate FAQ block", () => {
  expect(
    templateHeadings(
      [
        "## First",
        "~~~md",
        "## Code",
        "~~~",
        "## Second",
        "### Detail",
        "````md",
        "## Code",
        "```",
        "## More code",
        "````",
        "## Third",
        "## Questions",
      ].join("\r\n"),
      "Questions",
    ),
  ).toEqual(["First", "Second", "Third"]);
});
