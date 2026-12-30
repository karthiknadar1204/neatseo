import { isDeepStrictEqual } from "node:util";
import {
  formatDisabled,
  templateConflicts,
  templateLanguageIssue,
  type NamedTemplateCommand,
  type PageTemplate,
  type TemplateLibrary,
  type WritingDirection,
} from "@repo/contracts";
import { WorkspaceError } from "./tenant";

export function templateVersions(
  library: TemplateLibrary | undefined,
  name: string,
  language: string,
) {
  return library?.entries.find(
    (entry) =>
      entry.name.toLowerCase() === name.toLowerCase() &&
      entry.versions[0]?.language === language,
  );
}

export function selectNamedTemplate(
  library: TemplateLibrary | undefined,
  direction: WritingDirection | undefined,
  language: string,
  useDefault: boolean,
) {
  if (direction?.automatic) {
    if (direction.name || direction.version !== undefined)
      throw new WorkspaceError(409, "TEMPLATE_CONFLICT");
    return;
  }
  const choice = direction?.name
    ? { name: direction.name, version: direction.version }
    : useDefault
      ? library?.defaults[language]
      : null;
  if (!choice) return;
  const entry = templateVersions(library, choice.name, language);
  const version =
    choice.version === undefined
      ? entry?.versions.filter((t) => t.approvedAt).at(-1)
      : entry?.versions.find((t) => t.version === choice.version);
  if (!entry || !version?.approvedAt)
    throw new WorkspaceError(409, "TEMPLATE_CHANGED");
  return {
    ...version,
    name: entry.name,
    choice: direction?.name ? ("explicit" as const) : ("default" as const),
  };
}

export function assertTemplateCompatible(
  template: PageTemplate,
  base: PageTemplate | undefined,
  disabledBlocks: string[],
  disabledTypes: string[],
) {
  if (
    formatDisabled(template.format, disabledTypes) ||
    (template.archetype && disabledTypes.includes(template.archetype))
  )
    throw new WorkspaceError(409, "TOPIC_FORMAT_DISABLED");
  if (templateConflicts(template, disabledBlocks).length)
    throw new WorkspaceError(409, "TEMPLATE_CONFLICT");
  if (
    templateLanguageIssue(template) ||
    (base?.locked &&
      (!template.locked ||
        !isDeepStrictEqual(template.sections, base.sections)))
  )
    throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
}

export function updateLibrary(
  library: TemplateLibrary,
  command: NamedTemplateCommand,
  at: string,
  validate: (template: PageTemplate) => void,
) {
  const language =
    command.action === "save" ? command.template.language : command.language;
  const entry = command.name
    ? templateVersions(library, command.name, language)
    : undefined;
  const latest = entry?.versions.at(-1);
  const stale = () => new WorkspaceError(409, "TEMPLATE_CHANGED");
  if (command.action === "default") {
    if (
      !isDeepStrictEqual(library.defaults[language] ?? null, command.previous)
    )
      throw stale();
    if (!command.name) {
      delete library.defaults[language];
      return;
    }
    const selected = entry?.versions.find((v) => v.version === command.version);
    if (!entry || !selected?.approvedAt) throw stale();
    validate(selected);
    library.defaults[language] = {
      name: entry.name,
      version: selected.version,
    };
    return;
  }
  if (command.action === "approve") {
    if (!latest || latest.version !== command.version || latest.approvedAt)
      throw stale();
    validate(latest);
    latest.approvedAt = at;
    return;
  }
  const t = command.template;
  if (
    (latest?.version ?? 0) !== t.version ||
    (latest && latest.format !== t.format)
  )
    throw stale();
  if (
    (entry?.versions.length ?? 0) >= 100 ||
    (!entry && library.entries.length >= 100)
  )
    throw new WorkspaceError(400, "INVALID_INPUT");
  const next = { ...t, version: t.version + 1, approvedAt: null };
  validate(next);
  if (entry) entry.versions.push(next);
  else library.entries.push({ name: command.name, versions: [next] });
}
