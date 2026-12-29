import { and, desc, eq, sql } from "drizzle-orm";
import type { ArticleSubmission, CurrentUser } from "@repo/contracts";
import type { Database } from "./index";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { articleRuns as runs } from "./article-schema";
import { articleFormat, enqueueArticle } from "./article-input";
import { resolvePageTemplate } from "./page-templates";
import { contentState } from "./content-view";
import { relevantPriority } from "./content-order";
import {
  changeIdea,
  note,
  saveContent,
  unavailable,
  changed,
} from "./content-service";
import { researchSite } from "./research-site";
import { normalizeKeyword, pageFormatOf } from "./research-choices-math";
import { urlSegment } from "./article-writer-plan";
import { checkSubmission } from "./article-writer-intake";

export async function submitArticle(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
  article: ArticleSubmission,
  confirm: boolean,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  return access(confirm ? "spend.write" : "spend.read", async (tx) => {
    const { site, current, prefs, market } = await researchSite(tx, scope);
    if (!site) unavailable();
    const same = and(
      matches(scope, runs),
      sql`${runs.input}#>>'{profile,url}'=${site.url}`,
    );
    const [prior] = await tx
      .select({ id: runs.id, status: runs.status })
      .from(runs)
      .where(
        and(
          same,
          sql`${runs.input}->'submission'=${JSON.stringify(article)}::jsonb`,
        ),
      )
      .limit(1);
    if (prior) return { ...prior, duplicate: true };
    const settings = site.content?.writer;
    if (
      !vault ||
      !current?.snapshot ||
      !prefs ||
      settings?.mode !== "agent" ||
      !settings.delegate.includes("writer")
    )
      unavailable();
    const state = await contentState(
      tx,
      scope,
      actor.id,
      vault,
      new Date(),
      null,
    );
    const candidates = state.queue.filter(
      (i) =>
        (!article.suggestion_id || i.id === article.suggestion_id) &&
        normalizeKeyword(i.keyword) ===
          normalizeKeyword(article.primary_keyword),
    );
    const idea = candidates[0];
    if (!idea || candidates.length !== 1 || state.active || state.config.check)
      changed();
    const duplicates = await tx
      .select({
        title: sql<string>`${runs.plan}->>'title'`,
        slug: sql<string>`${runs.plan}->>'slug'`,
      })
      .from(runs)
      .where(and(same, eq(runs.status, "completed")))
      .orderBy(desc(runs.createdAt))
      .limit(1000);
    const pages = [
      site.url,
      ...current.snapshot.pages.map((p) => p.url),
      ...(state.research.input?.history.pages ?? []).map((p) => p.url),
    ];
    const verified =
      idea.verification?.format ??
      pageFormatOf(idea.keyword, relevantPriority(idea, prefs.priority));
    const format = articleFormat({
      selected: article.format,
      verified,
      keyword: idea.keyword,
    });
    const template = resolvePageTemplate(
      site.setup,
      format,
      market.language,
      prefs.disabledBlocks,
      !!(article.format || verified),
    );
    const blocking = checkSubmission(article, {
      ...settings,
      template,
      language: market.language,
      domain: new URL(site.url).hostname,
      intent: idea.intent ?? "",
      pages,
      titles: [...state.titles, ...duplicates.map((p) => p.title)],
      slugs: [...pages.map(urlSegment), ...duplicates.map((p) => p.slug)],
      disabledBlocks: prefs.disabledBlocks,
    });
    if (
      (article.format && article.format !== format) ||
      prefs.disabledTypes.includes(format)
    )
      blocking.push({
        id: "format",
        fix: prefs.disabledTypes.includes(format)
          ? "This page type is disabled in publishing preferences."
          : `This topic requires the ${format} format. Use that format or omit the format field.`,
      });
    if (idea.verification?.target || idea.verification?.improvement)
      blocking.push({
        id: "destination",
        fix: "Update the existing page for this topic instead of creating another page.",
      });
    const reason = state.checks.get(idea.id);
    if (reason) blocking.push({ id: "idea", fix: reason });
    if (blocking.length) return { status: "rejected", blocking };
    if (
      !state.research.input ||
      state.research.readiness.blockers.length ||
      !state.timing.canStart ||
      state.alarm ||
      state.config.pause
    )
      unavailable();
    if (!confirm)
      return {
        status: "ready",
        suggestion_id: idea.id,
        message:
          "Repeat with confirm=true to start a scheduled article using this project's provider keys for research, planning, images and review. " +
          (state.research.site?.setup?.editorial?.review === true
            ? "Owner approval is required before implementation."
            : "A passing review can automatically approve and publish the article under the current GitHub permissions and publishing settings."),
      };
    const id = await enqueueArticle(tx, state, idea, article);
    await changeIdea(tx, state, idea, {
      status: "scheduled",
      startedAt: state.now,
      reason: null,
    });
    state.config.message = "Checking submitted article evidence";
    await saveContent(tx, state, state.config, site.contentAt);
    await note(
      actor,
      tx,
      scope,
      "Received an article for review · " + idea.keyword,
    );
    return { id, status: "queued", duplicate: false };
  });
}
