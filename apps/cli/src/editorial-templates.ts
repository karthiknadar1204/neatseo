import {
  pageTemplate,
  canLockTemplate,
  pageFormats,
  availableArchetypes,
  starterTemplate,
  templateConflicts,
  templateLanguageIssue,
  templateHeadings,
  type PageTemplate,
  type PageTemplates,
  type PageFormat,
  type ArticleDetail,
} from "@repo/contracts";
import { CliError } from "./session";
import {
  type Fields,
  type Client,
  requireValue,
  parseObject,
  readText,
  integer,
  version,
  diff,
  render,
  jsonObject,
  select,
} from "./editorial-common";

const presets: Record<string, [PageFormat, string, string, string[]]> = {
  explainer: [
    "guide",
    "Explain one concept to a new reader.",
    "Use a worked example and identify limits.",
    ["Definition", "Why it matters", "Worked example", "Limitations"],
  ],
  tutorial: [
    "guide",
    "Help the reader complete a task.",
    "Verify every action and expected result.",
    ["Prerequisites", "Steps", "Expected result", "Troubleshooting"],
  ],
  "technical-deep-dive": [
    "guide",
    "Explain how a system works.",
    "Use primary documentation and reproducible examples.",
    ["Mechanism", "Design choices", "Trade-offs", "Failure cases"],
  ],
  comparison: [
    "comparison",
    "Compare alternatives for the same task.",
    "Use like-for-like sources and disclose limitations.",
    ["Criteria", "Differences", "Who should choose each"],
  ],
  opinion: [
    "guide",
    "Defend a point of view.",
    "Separate judgments from checkable facts.",
    ["Position", "Evidence", "Counterarguments"],
  ],
  "case-study": [
    "guide",
    "Describe a customer outcome.",
    "Require approved customer evidence and permission to identify them.",
    ["Situation", "Intervention", "Results", "Limitations"],
  ],
  "research-report": [
    "guide",
    "Report measured results.",
    "Use verified measurements, the sample and uncertainty.",
    ["Question", "Method", "Sample", "Results", "Uncertainty"],
  ],
  troubleshooting: [
    "guide",
    "Diagnose and resolve a problem.",
    "Test whether the remedy addresses the symptom.",
    ["Symptoms", "Diagnosis", "Remedy", "Validation"],
  ],
  "best-practices": [
    "guide",
    "Prioritize recommendations.",
    "Support each choice and mention exceptions.",
    ["Priorities", "Recommendations", "Exceptions"],
  ],
  glossary: [
    "guide",
    "Clarify technical terms.",
    "Use precise sources and preserve meanings across languages.",
    ["Definitions", "Distinctions", "Examples"],
  ],
  listicle: [
    "guide",
    "Present distinct, useful options.",
    "Explain inclusion criteria without inventing rankings.",
    ["Criteria", "Options", "Differences"],
  ],
  "audience-specific": [
    "audience",
    "Solve a task for a particular audience.",
    "Show how verified capabilities match reader constraints.",
    ["Reader goal", "Constraints", "Recommended approach"],
  ],
  "landing-page": [
    "landing",
    "Explain an offer and its limits.",
    "Verify product availability and the destination.",
    ["Offer", "Benefits", "Limits", "Next action"],
  ],
  custom: [
    "guide",
    "Use the team's purpose and structure.",
    "Follow approved evidence requirements.",
    [],
  ],
};
const presetTypes: Record<string, PageTemplate["archetype"]> = {
  tutorial: "tutorial",
  troubleshooting: "tutorial",
  comparison: "comparison",
  opinion: "opinion",
  "case-study": "data-study",
  "research-report": "data-study",
  glossary: "reference",
  "audience-specific": "audience",
};
export type Registry = PageTemplates & { languages: string[] };
function format(value: unknown) {
  const result = pageFormats.find((f) => f === value);
  if (!result) throw new CliError("Choose a page format from templates list.");
  return result;
}
export function resolveTemplate(
  data: Registry,
  name: string,
  language: string,
  n?: number,
  approved = false,
) {
  if (!data.languages.includes(language))
    throw new CliError("Choose a supported language from templates list.");
  if (pageFormats.some((f) => f === name)) {
    const t =
      [...data.templates, ...data.variants].find(
        (x) => x.template.format === name && x.template.language === language,
      )?.template ?? starterTemplate(format(name), language);
    if (n !== undefined && t.version !== n)
      throw new CliError("Refresh the current format version.");
    return t;
  }
  const versions = data.library?.entries.find(
    (e) =>
      e.name.toLowerCase() === name.toLowerCase() &&
      e.versions[0]?.language === language,
  )?.versions;
  const saved = versions
    ?.slice()
    .reverse()
    .find(
      (v) =>
        (n === undefined || v.version === n) && (!approved || v.approvedAt),
    );
  if (!saved)
    throw new CliError(
      approved
        ? "No approved version exists in this language. Review the template first."
        : "Unknown template, language or version. Run templates list.",
    );
  return saved;
}
function checked(template: unknown, data: Registry) {
  const parsed = pageTemplate.safeParse(template);
  if (!parsed.success)
    throw new CliError(
      "Invalid template. Check " +
        parsed.error.issues
          .map((i) => i.path.join(".") || "sections and block assignments")
          .join(", ") +
        ".",
    );
  const allowed = availableArchetypes(parsed.data.format, data.disabledTypes);
  if (
    !allowed.length ||
    (parsed.data.archetype && !allowed.includes(parsed.data.archetype))
  )
    throw new CliError("This article type is disabled in publishing settings.");
  const issues = [
    templateLanguageIssue(parsed.data),
    ...templateConflicts(parsed.data, data.disabledBlocks),
  ].filter(Boolean);
  if (issues.length) throw new CliError(issues.join("\n"));
  return parsed.data;
}
export async function templates(
  api: Client,
  [action, arg]: string[],
  v: Fields,
) {
  if (action === "presets")
    return Object.entries(presets).map(
      ([name, [format, purpose, evidence, sections]]) => ({
        name,
        format,
        archetype: presetTypes[name],
        purpose,
        evidence,
        sections,
      }),
    );
  if (action === "preview" && v.preset) {
    const id = requireValue(v.preset, "--preset");
    const selected = Object.hasOwn(presets, id) ? presets[id] : undefined;
    if (!selected)
      throw new CliError("Choose a preset from templates presets.");
    const [format, purpose, evidence, sections] = selected;
    return {
      preset: id,
      format,
      archetype: presetTypes[id],
      purpose,
      evidence,
      sections,
      paid: false,
    };
  }
  const data = await api.get<Registry>("get_templates");
  const language = requireValue(v.language ?? data.language, "language");
  const versionNumber =
    v.version === undefined ? undefined : integer(v.version, "version");
  if (action === "list") return { ...data, presets: Object.keys(presets) };
  if (action === "versions") {
    const entries = data.library?.entries ?? [];
    return arg ? entries.filter((e) => e.name === arg) : entries;
  }
  if (action === "preview") {
    select(v, [
      "topic",
      "audience",
      "intent",
      "target",
      "language",
      "request",
      "confirm",
      "dryRun",
    ]);
    const preview = {
      topic: requireValue(v.topic, "--topic"),
      language,
      target: v.target,
      audience: v.audience,
      intent: v.intent,
      request: v.request ?? crypto.randomUUID(),
    };
    const result = await api.mutate(
      "preview_template",
      { preview, confirm: true },
      "The connected project model can charge for a format recommendation.",
    );
    if (!api.confirmed) return result;
    const choice = jsonObject(result);
    return {
      ...choice,
      selected: resolveTemplate(
        data,
        requireValue(choice.format, "format"),
        language,
      ),
      inputs: preview,
      projectDefault: data.library?.defaults[language] ?? null,
    };
  }
  if (action === "lock") {
    const articleId = requireValue(arg ?? v.article, "an approved article ID");
    const a = await api.get<ArticleDetail>("get_review", { id: articleId });
    if (!a.revision || !a.draft || !canLockTemplate(a))
      throw new CliError(
        "Choose an approved, unlocked article using the current format. For a named template, save the outline with templates create --article instead.",
      );
    version(
      String(a.revision),
      v.revision === undefined ? undefined : String(v.revision),
      "revision",
      api.confirmed,
    );
    return api.mutate(
      "change_template",
      {
        change: {
          action: "lock",
          articleId,
          revision: a.revision,
          version: a.template?.version ?? 0,
        },
        confirm: true,
      },
      "Lock this approved article's headings for future matching pages.",
      { sections: templateHeadings(a.draft.markdown, a.draft.faqHeading) },
    );
  }
  let imported: Fields = {};
  if (action === "import") {
    const raw = await readText(arg ?? v.file);
    if (raw.trimStart().startsWith("{")) imported = parseObject(raw);
    else imported = { sections: templateHeadings(raw, null) };
  }
  const name = requireValue(
    action === "import" ? (v.name ?? imported.name) : (arg ?? v.name),
    "a template name",
  );
  const builtIn = pageFormats.some((f) => f === name);
  const get = (n?: number) => resolveTemplate(data, name, language, n);
  if (action === "default") {
    const previous = data.library?.defaults[language] ?? null;
    if (name !== "auto" && builtIn)
      throw new CliError("Choose an approved named template or auto.");
    const chosen =
      name === "auto"
        ? null
        : resolveTemplate(data, name, language, versionNumber, true);
    return api.mutate(
      "manage_template",
      {
        change: {
          action: "default",
          name: chosen ? name : null,
          language,
          version: chosen?.version ?? 0,
          previous,
        },
        confirm: true,
      },
      "Set this language's default for future eligible articles.",
      { chosen },
    );
  }
  if (action === "show" || action === "validate" || action === "export") {
    const template = get(versionNumber);
    if (action === "validate")
      return { valid: true, template: checked(template, data) };
    return { name, template };
  }
  if (action === "diff") {
    const after = get(v.to === undefined ? undefined : integer(v.to, "to"));
    const before = get(
      v.from === undefined ? after.version - 1 : integer(v.from, "from"),
    );
    return { name, patch: diff(render(before), render(after)) };
  }
  if (action === "approve" && !builtIn) {
    const latest = get(versionNumber);
    version(
      String(latest.version),
      versionNumber?.toString(),
      "version",
      api.confirmed,
    );
    return api.mutate(
      "manage_template",
      {
        change: { action: "approve", name, language, version: latest.version },
        confirm: true,
      },
      "Approve this template version without changing the default.",
      { template: latest },
    );
  }
  if (!["create", "import", "restore", "edit", "approve"].includes(action!))
    throw new CliError("Choose a template action.");
  const {
    preset,
    from,
    article,
    file,
    template: custom,
    confirm,
    dryRun,
    version: ver,
    name: label,
    pageFormat,
    visuals,
    cover,
    faq,
    summary,
    ...fields
  } = v;
  const patch = custom
    ? jsonObject(custom)
    : file && action !== "import"
      ? parseObject(await readText(file))
      : fields;
  const existing = action === "create" || action === "import" ? null : get();
  if (existing && api.confirmed && action !== "restore")
    version(
      String(existing.version),
      versionNumber?.toString(),
      "version",
      true,
    );
  const copied = from
    ? resolveTemplate(data, requireValue(from, "--from"), language)
    : undefined;
  const selected =
    preset && Object.hasOwn(presets, requireValue(preset, "--preset"))
      ? presets[String(preset)]
      : undefined;
  if (preset && !selected)
    throw new CliError("Choose a preset from templates presets.");
  const importedFields = imported.template
    ? jsonObject(imported.template)
    : imported;
  const code = requireValue(
    v.language ?? importedFields.language ?? language,
    "language",
  );
  const base =
    existing ??
    copied ??
    starterTemplate(
      format(
        v.format ??
          pageFormat ??
          importedFields.format ??
          selected?.[0] ??
          "guide",
      ),
      code,
    );
  let source: PageTemplate = base;
  if (action === "restore") {
    if (versionNumber === undefined)
      throw new CliError("Supply --version to restore.");
    source = get(versionNumber);
  }
  let sections: string[] | undefined;
  if (article) {
    const a = await api.get<ArticleDetail>("get_review", { id: article });
    if (!a.draft || a.review !== "approved")
      throw new CliError("Select a reviewed and approved article.");
    sections = templateHeadings(a.draft.markdown, a.draft.faqHeading);
  }
  if (selected && selected[0] !== base.format && preset !== "custom")
    throw new CliError("The preset is incompatible with this page format.");
  if (selected && code !== "en" && !patch.sections && !sections)
    throw new CliError(
      "Provide translated headings and a call to action in --json.",
    );
  const combined = {
    ...source,
    ...(selected && {
      purpose: selected[1],
      archetype: presetTypes[String(preset)],
      evidence: selected[2],
      ...(selected[3].length && { sections: selected[3] }),
    }),
    ...importedFields,
    ...(sections && { sections }),
    ...patch,
    language: code,
    version: existing?.version ?? 0,
    approvedAt: null,
  };
  for (const [block, policy] of [
    ["visuals", visuals],
    ["cover", cover],
    ["faq", faq],
    ["tldr", summary],
  ] as const) {
    if (policy === undefined) continue;
    if (
      policy !== "required" &&
      policy !== "optional" &&
      policy !== "prohibited"
    )
      throw new CliError(
        "Use required, optional or prohibited for the " + block + " block.",
      );
    for (const key of [
      "requiredBlocks",
      "optionalBlocks",
      "prohibitedBlocks",
    ] as const) {
      if (!Array.isArray(combined[key]))
        throw new CliError("Check block assignments.");
      combined[key] = combined[key].filter((value) => value !== block);
    }
    combined[`${policy}Blocks`].push(block);
  }
  const template = checked(combined, data);
  if (builtIn && action !== "approve")
    return {
      name,
      template,
      next:
        "Inspect and submit the template using templates approve " +
        name +
        " --version " +
        template.version +
        " --json - --confirm.",
    };
  const change = builtIn
    ? { action: "approve", template }
    : { action: "save", name, template };
  return api.mutate(
    builtIn ? "change_template" : "manage_template",
    { change, confirm: true },
    builtIn
      ? "Approve this site format for future articles."
      : "Save an unapproved named template version.",
    { patch: diff(render(existing), render(template)) },
  );
}
