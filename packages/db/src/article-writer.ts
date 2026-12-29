import type { ArticleDraft, ArticlePlan, EvidenceSheet } from "@repo/contracts";
import {
  ArticlePark,
  type ArticleInput,
  type ArticleRuntime,
} from "./article-runtime";
import {
  illustrateCover,
  illustrateFigures,
  visualContext,
} from "./article-writer-art";
import { articleRequest, formatArticle } from "./article-writer-text";
import { citationPlan, writeCitationUpdate } from "./article-citation";
import { submittedBody } from "./article-writer-intake";
import {
  outlineSupport,
  planArticle as reviewPlan,
} from "./article-writer-plan";
export { outlineSignature } from "./article-writer-plan";

export async function planArticle(
  input: ArticleInput,
  sheet: EvidenceSheet,
  runtime: ArticleRuntime,
) {
  if (input.citationOriginal) return citationPlan(input);
  if (input.submission) submittedBody(input.submission, sheet);
  return reviewPlan(input, sheet, runtime);
}

export async function writeArticle(
  input: ArticleInput,
  sheet: EvidenceSheet,
  plan: ArticlePlan,
  runtime: ArticleRuntime,
): Promise<ArticleDraft> {
  if (
    plan.targetUrl !== input.target ||
    plan.mode !== (input.target ? "edit" : "new")
  )
    throw new ArticlePark(
      "Replan this article for the selected destination before writing.",
    );
  if (input.citationOriginal)
    return writeCitationUpdate(input, sheet, runtime, [], 0);
  const { issues, unsupported } = outlineSupport(plan, sheet);
  if (unsupported) throw new ArticlePark(issues.join(" "));
  const shared = visualContext(input, plan, runtime.settings);
  const draw = () => illustrateCover(input, sheet, plan, runtime, shared);
  const write = async () => {
    const text = input.submission
      ? submittedBody(input.submission, sheet)
      : ((
          await runtime.model(
            "draft",
            "writer",
            articleRequest(input, sheet, plan),
          )
        ).text ?? "");
    return formatArticle(text, input, sheet, plan);
  };
  const prepare = async () => {
    if (input.submission || runtime.settings?.mode === "agent")
      return { draft: await write(), cover: await draw() };
    const [draft, cover] = await Promise.allSettled([write(), draw()]);
    if (draft.status === "rejected") throw draft.reason;
    if (cover.status === "rejected") throw cover.reason;
    return { draft: draft.value, cover: cover.value };
  };
  const { draft, cover } = await prepare();
  const figures = await illustrateFigures(
    input,
    sheet,
    plan,
    draft,
    runtime,
    shared,
  );
  if (cover?.kind === "fallback")
    draft.warnings.push(
      "The illustration was unavailable. A title card is shown.",
    );
  return { ...draft, cover, figures };
}
