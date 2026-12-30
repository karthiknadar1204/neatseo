import { WorkspaceError } from "./tenant";
import {
  formatDisabled,
  articleTypes,
  selectedFormat,
  pageFormatQuestion,
  pageFormats,
  type JudgmentAnswers,
  type ModelTask,
  type PageFormat,
  type PinnedTemplate,
} from "@repo/contracts";
import {
  ArticlePark,
  JudgmentUnavailable,
  writingLanguage,
  type ArticleInput,
} from "./article-runtime";
import { selectWriting } from "./article-style";

export type TemplateChoices = Partial<Record<PageFormat, PinnedTemplate>>;

export function templateChoices(
  resolve: (format: PageFormat) => PinnedTemplate | undefined,
) {
  const options: TemplateChoices = {};
  for (const format of pageFormats) {
    const template = resolve(format);
    if (template) options[format] = template;
  }
  return options;
}

export function formatTask(
  state: ModelTask["state"],
): Extract<ModelTask, { kind: "judge" }> {
  return {
    kind: "judge",
    state,
    questions: { format: pageFormatQuestion("Topic and page context") },
  };
}

export function completedFormat(result: {
  status: string;
  attempts: { answers: JudgmentAnswers | null }[];
}) {
  if (result.status === "running")
    throw new WorkspaceError(409, "REWRITE_PENDING");
  if (result.status === "uncertain")
    throw new WorkspaceError(409, "REWRITE_UNCERTAIN");
  const format = selectedFormat(result.attempts.at(-1)?.answers?.format);
  if (result.status !== "completed" || !format)
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  return format;
}

export function articleFormatTask(input: ArticleInput) {
  const { profile, market, keyword, selection, target, intent } = input;
  const original = target && input.pages.find((p) => p.url === target);
  return formatTask({
    keyword,
    intent,
    language: writingLanguage(input),
    market: market.country,
    site: {
      name: profile.name,
      about: profile.about,
      categories: profile.categories,
      capabilities: profile.capabilities ?? [],
    },
    title: selection?.suggestedTitle ?? "",
    ...(original && {
      existingPage: {
        title: original.h1 || original.title,
        headings: original.headings,
        excerpt: original.text.slice(0, 1200),
      },
    }),
  });
}

export function applyFormat(
  input: ArticleInput,
  options: TemplateChoices,
  answers: JudgmentAnswers | null | undefined,
): ArticleInput {
  const format = selectedFormat(answers?.format);
  if (!format)
    throw new JudgmentUnavailable(
      "The model did not return a valid page format.",
    );
  if (formatDisabled(format, input.disabledArchetypes))
    throw new ArticlePark(
      "This page type is disabled in publishing preferences.",
    );
  const template = options[format];
  if (!template) return { ...input, format };
  if (
    template.archetype &&
    input.disabledArchetypes?.includes(template.archetype)
  )
    throw new ArticlePark(
      "The selected article type is disabled in publishing preferences.",
    );
  const writing =
    template.version && input.writing
      ? {
          ...input.writing,
          examples: selectWriting({
            site: input.profile.url,
            language: template.language,
            pages: input.pages,
            keyword: input.keyword,
            target: input.target,
            namedAuthor: !!input.writing.namedAuthor,
            template,
          }).writing.examples,
        }
      : input.writing;
  return {
    ...input,
    format,
    template,
    writing,
    ...(template.archetype && {
      disabledArchetypes: articleTypes.filter(
        (type) => type !== template.archetype,
      ),
    }),
    disabledBlocks: [
      ...new Set([...input.disabledBlocks, ...template.prohibitedBlocks]),
    ],
  };
}
