import { createHash, randomUUID } from "node:crypto";
import {
  or,
  and,
  desc,
  eq,
  gte,
  isNotNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { templateLanguage, formatDisabled } from "@repo/contracts";
import type {
  ArticleSubmission,
  PageFormat,
  WriterSettings,
} from "@repo/contracts";
import { selectContext, taskRoutes } from "./context-selection";
import { executionPlan } from "./automation";
import { sourceFor } from "./native-plan";
import { bindScheduledMerge } from "./publication-policy";
import { selectWriting, pageConstraints, profileVoice } from "./article-style";
import { visibilityInsights } from "./visibility-intelligence";
import { includesCitationFacts } from "./citation-evidence";
import { templateChoices } from "./format-selection";
import { resolvePageTemplate } from "./page-templates";
import { pageKey } from "./article-evidence-sources";
import { urlSegment } from "./article-writer-plan";
import type { ArticleInput } from "./article-runtime";
import type { ContentState } from "./content-view";
import type { Idea } from "./content-schema";
import { matchesBlockedTopic } from "./research-choices-math";
import { relevantPriority } from "./content-order";
import { researchSite } from "./research-site";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs } from "./article-schema";
import { day } from "./keyword-rules";
import { WorkspaceError, type Tx } from "./tenant";

export function strictMinimumFacts() {
  const raw = process.env.WRITER_MIN_FACTS;
  if (raw === undefined || raw.trim() === "") return 10;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 60)
    throw new Error("WRITER_MIN_FACTS must be an integer from 1 to 60.");
  return value;
}
export const defaultWriter: WriterSettings = {
  mode: "immediate",
  requireSources: true,
  latinSlugs: false,
  internalLinks: true,
  delegate: ["writer"],
};
export function ongoing(scope: ProviderScope) {
  return and(
    matches(scope, runs),
    notInArray(runs.status, ["completed", "cancelled", "parked"]),
  );
}
export async function articleAuthorization(
  tx: Tx,
  scope: ProviderScope,
  base: string,
) {
  const plans = [];
  for (const role of [
    "extractor",
    "planner",
    "writer",
    "illustrator",
    "patcher",
  ] as const)
    plans.push(await executionPlan(tx, scope, role));
  return createHash("sha256")
    .update(JSON.stringify([base, ...plans]))
    .digest("hex");
}
export async function articleSelection(
  tx: Tx,
  scope: ProviderScope,
  market: ArticleInput["market"],
  text: string,
  at: Date,
  publishAt: Date | null,
) {
  const routes = await taskRoutes(tx, scope, [
    "planner",
    "writer",
    "judge",
    "patcher",
    "illustrator",
    "extractor",
  ]);
  return selectContext(tx, scope, { market, text, at, publishAt }, routes);
}
export function draftOutline(markdown: string) {
  const body = markdown.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "");
  return {
    opening:
      body
        .split("\n")
        .find((line) => line.trim() && !line.startsWith("#"))
        ?.slice(0, 120) ?? "",
    headings: [...body.matchAll(/^##[ \t]+(.+)$/gm)].map((m) => m[1]!.trim()),
  };
}

export function articleFormat({
  selected,
  verified,
  known,
}: {
  selected?: PageFormat;
  verified?: PageFormat;
  known?: { format: PageFormat | null; archetype: string };
}): PageFormat | undefined {
  const required = [known?.format, known?.archetype, verified].find(
    (type) => type === "comparison" || type === "audience",
  );
  return required ?? selected ?? known?.format ?? verified;
}

export async function enqueueArticle(
  tx: Tx,
  state: ContentState,
  idea: Idea,
  destination: string | null | ArticleSubmission,
  requestedFormat?: PageFormat,
) {
  const submission =
    typeof destination === "object" && destination !== null
      ? destination
      : null;
  const target = typeof destination === "string" ? destination : null;
  const { scope, config, research, actor, now } = state;
  const { current, prefs, profile, site } = await researchSite(tx, scope);
  const { input } = research;
  if (
    !input ||
    !current?.snapshot ||
    !prefs ||
    !profile ||
    config.pause ||
    state.alarm ||
    matchesBlockedTopic(idea.keyword, input.profile.blockedTopics) ||
    !["approved", "scheduled", "review"].includes(idea.status) ||
    idea.site !== input.profile.url
  )
    throw new WorkspaceError(409, "CONTENT_NOT_READY");
  const pages = current.snapshot.pages;
  const improvement = idea.verification?.improvement;
  const citation = idea.verification?.citation;
  const diagnosis = citation?.diagnosis;
  const originalCopy =
    diagnosis?.outcome === "update"
      ? idea.verification?.citationOriginal
      : undefined;
  if (
    improvement?.focused &&
    (!originalCopy?.body.trim() || !improvement.originalDigest)
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  if (
    improvement?.linkOnly &&
    (!diagnosis ||
      !improvement.links.length ||
      improvement.links.some((link) =>
        [link.from, link.to].some(
          (url) => !pages.some((p) => p.url === url && p.exact),
        ),
      ))
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  if (
    diagnosis &&
    (submission ||
      diagnosis.url !== target ||
      !diagnosis.change ||
      !diagnosis.omission ||
      !["update", "create", "link"].includes(diagnosis.outcome) ||
      (diagnosis.outcome === "create"
        ? !!target || !!improvement
        : !target || !improvement) ||
      (diagnosis.outcome === "update" &&
        (!diagnosis.section || !improvement?.focused)) ||
      (diagnosis.outcome === "link" && !improvement?.linkOnly))
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  if (
    improvement &&
    (target !== improvement.url ||
      state.checks.has(idea.id) ||
      (idea.verification?.automatic !== false && !config.improvements))
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  if (
    (target !== null && !pages.some((p) => p.url === target)) ||
    (!target && !submission && idea.status === "approved")
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const [active] = await tx
    .select({ id: runs.id })
    .from(runs)
    .where(
      or(
        ongoing(scope),
        and(
          matches(scope, runs),
          eq(runs.ideaId, idea.id),
          sql`${runs.context}#>>'{publication,view,status}' not in ('closed','rolled-back','empty')`,
        ),
      ),
    );
  if (active) throw new WorkspaceError(409, "CONTENT_CHANGED");
  const same = and(
    matches(scope, runs),
    sql`${runs.input}#>>'{profile,url}'=${idea.site}`,
  );
  const recent = await tx
    .select({
      title: sql<string>`${runs.plan}->>'title'`,
      slug: sql<string>`${runs.plan}->>'slug'`,
      archetype: sql<string>`${runs.plan}->>'archetype'`,
      format: sql<PageFormat | null>`${runs.input}->>'format'`,
      live: sql<
        string | null
      >`case when ${runs.context}#>>'{publication,live,status}'='live' then ${runs.context}#>>'{publication,live,url}' end`,
      keyword: sql<string>`${runs.input}->>'keyword'`,
      markdown: sql<
        string | null
      >`case when row_number() over (order by ${runs.createdAt} desc) <= 20 then ${runs.draft}->>'markdown' end`,
      hue: sql<string>`${runs.draft}#>>'{cover,hue}'`,
    })
    .from(runs)
    .where(
      and(
        same,
        eq(runs.status, "completed"),
        sql`${runs.ideaId}<>${idea.id} and (${runs.editorial}->>'state') is distinct from 'discarded'`,
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(1000);
  const source = site && sourceFor(site, actor);
  const inspection = site?.setup?.repositoryReview?.inspection;
  const settings = config.writer ?? defaultWriter;
  const original = pages.find((page) => page.url === target);
  const priorPage = target
    ? recent.find((row) => row.live && pageKey(row.live) === pageKey(target))
    : undefined;
  const checked = config.check?.page;
  const explicit =
    requestedFormat ??
    submission?.format ??
    (checked?.ideaId === idea.id ? checked.format : undefined);
  const priority = relevantPriority(idea, prefs.priority, explicit);
  const verified = idea.verification?.format;
  const format = articleFormat({
    selected: explicit,
    verified,
    known: priorPage,
  });
  if (
    (format && formatDisabled(format, prefs.disabledTypes)) ||
    (idea.verification?.target && idea.verification.target !== target) ||
    (explicit && explicit !== format) ||
    ((verified === "audience" || verified === "comparison") &&
      verified !== format)
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const language =
    templateLanguage(original?.language ?? "") ?? input.market.language;
  const templateFor = (type: PageFormat) =>
    pageConstraints(
      resolvePageTemplate(
        site?.setup,
        type,
        language,
        prefs.disabledBlocks,
        target === null,
      ),
      original,
      settings.internalLinks,
      idea.site,
    );
  const focused = improvement?.linkOnly || originalCopy;
  const template = !focused && format ? templateFor(format) : undefined;
  const formatOptions =
    !focused && !format ? templateChoices(templateFor) : undefined;
  const { writing, recent: published } = selectWriting({
    template,
    site: idea.site,
    pages,
    keyword: idea.keyword,
    target,
    language,
    namedAuthor: !!prefs.author,
    repository:
      source && inspection?.preview?.status === "complete"
        ? {
            sha: source.repo.sha,
            routes: source.native.articleRoutes,
            writing: inspection.writing,
          }
        : undefined,
  });
  const voice = profileVoice(profile, current.snapshot.home?.url ?? idea.site);
  const prior: ArticleInput["prior"] = recent.map(
    ({ title, slug, keyword, archetype, markdown, hue }) => ({
      title,
      slug,
      keyword,
      archetype,
      hue: hue ?? "",
      ...draftOutline(markdown ?? ""),
    }),
  );
  const known = new Set(prior.map((p) => p.slug));
  for (const page of published) {
    const slug = urlSegment(page.url);
    if (!slug || known.has(slug)) continue;
    known.add(slug);
    prior.push({
      slug,
      title: page.h1 || page.title || slug,
      headings: page.headings,
      opening: page.text.slice(0, 120),
    });
  }
  const { rows } = await tx.execute<{ signature: string[] }>(
    sql`select * from neatseo.article_signatures(${scope.workspaceId},${scope.projectId},${idea.keyword},${input.market.country},${input.market.language})`,
  );
  const [cache] = await tx
    .select({ sheet: runs.evidence })
    .from(runs)
    .where(
      and(
        same,
        sql`${runs.input}->>'keyword'=${idea.keyword} and ${runs.input} ->'market'=${JSON.stringify(input.market)}::jsonb`,
        gte(runs.createdAt, new Date(+now - 45 * day)),
        isNotNull(runs.evidence),
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(1);
  const id = randomUUID();
  if (
    site &&
    site.setup?.repository?.ownerId === actor &&
    config.enabled &&
    config.check?.manual === false &&
    idea.status === "scheduled" &&
    state.first?.id === idea.id
  )
    await bindScheduledMerge(tx, scope, site, idea.id, id);
  const authorization = await articleAuthorization(
    tx,
    scope,
    input.authorization,
  );
  const business = await articleSelection(
    tx,
    scope,
    input.market,
    [
      idea.keyword,
      idea.title,
      idea.cluster,
      idea.rationale,
      priority?.text,
      citation?.question,
    ]
      .filter(Boolean)
      .join(" "),
    now,
    new Date(state.dates.get(idea.id) ?? now),
  );
  if (
    diagnosis &&
    diagnosis.outcome !== "link" &&
    !includesCitationFacts(business.facts, diagnosis.contextVersions)
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const visibility =
    !site ||
    citation ||
    submission ||
    improvement?.linkOnly ||
    improvement?.contextCorrection
      ? []
      : await visibilityInsights(
          tx,
          scope,
          site,
          input.market,
          input.profile.blockedTopics,
          idea.keyword,
        );
  await tx.insert(runs).values({
    ...scope,
    id,
    ideaId: idea.id,
    requesterId: actor,
    context: {
      ...(formatOptions && { formatOptions }),
      settings,
      ...(config.picture?.owner === actor && {
        pictureVersion: config.picture.version,
      }),
      authorization,
      check: config.check,
      previous: idea.status as "approved" | "scheduled" | "review",
      earliest: config.earliest,
    },
    input: {
      ...(visibility.length && { visibility }),
      ...(improvement && { improvement }),
      ...(citation && { citation }),
      ...(originalCopy && { citationOriginal: originalCopy }),
      runId: id,
      keyword: idea.keyword,
      intent: idea.intent ?? "",
      selection: {
        suggestedTitle: idea.title,
        ...(idea.verification?.trend && { trend: idea.verification.trend }),
        rationale: idea.rationale,
        cluster: idea.cluster,
      },
      profile: {
        ...input.profile,
        capabilities: [...profile.offerings, ...prefs.ownerFacts],
      },
      ...(business.facts.length && { business }),
      history: input.history,
      pages,
      market: input.market,
      ...(language !== input.market.language && { writingLanguage: language }),
      now: now.toISOString(),
      requireSources: settings.requireSources,
      minFacts: strictMinimumFacts(),
      target,
      instructions: prefs.houseRules,
      ...(priority && { priority }),
      format,
      ...(template && { template }),
      writing,
      style: voice,
      tone: voice,
      ownerFacts: [
        ...new Set([...prefs.ownerFacts, ...business.facts.map((f) => f.text)]),
      ],
      internalLinks: settings.internalLinks,
      colors: current.snapshot.design.colors,
      prior,
      crossSite: rows.map((r) => r.signature),
      disabledBlocks: [
        ...new Set([
          ...prefs.disabledBlocks,
          ...(template?.prohibitedBlocks ?? []),
        ]),
      ],
      disabledArchetypes: prefs.disabledTypes,
      latinSlugs: settings.latinSlugs,
      cachedSheet:
        submission || improvement || citation || idea.verification?.trend
          ? null
          : (cache?.sheet ?? null),
      ...(submission ? { submission } : {}),
    },
    status: "queued",
    stage: "research",
    step: formatOptions ? "Choosing a page template" : "Collecting evidence",
    nextAt: now,
    memo: {},
  });
  return id;
}
