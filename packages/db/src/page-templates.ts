import {
  formatDisabled,
  canLockTemplate,
  pageFormats,
  pageTemplate,
  starterTemplate,
  templateConflicts,
  templateExample,
  templateHeadings,
  templateLanguage,
  templateLanguageIssue,
  templateLanguages,
  type CrawlPage,
  type CurrentUser,
  type PageFormat,
  type NamedTemplateCommand,
  type PageTemplate,
  type TemplateLibrary,
  type PageTemplateCommand,
  type PageTemplatePreview,
  type PageTemplates,
  type PinnedTemplate,
  type SetupPreferences,
} from "@repo/contracts";
import { updateLibrary, assertTemplateCompatible } from "./template-library";
import { and, eq, sql } from "drizzle-orm";
import { formatTask, completedFormat } from "./format-selection";
import { modelExecution } from "./model-execution";
import { requestId } from "./research-provider";
import { currentReview } from "./article-review-state";
import { articleRuns as runs, latestManuscript } from "./article-schema";
import { proofChanged } from "./context-dependencies";
import type { Database } from "./index";
import type { Site } from "./inventory";
import { approved } from "./native-plan";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { researchSite } from "./research-site";
import type { WebsiteSetup } from "./setup-types";
import { siteProfiles } from "./site-schema";
import { required, tenant, WorkspaceError, type Tx } from "./tenant";

function variantKey(format: PageFormat, language: string) {
  return `${format}:${language}` as const;
}

export function approvedPageTemplate(
  setup: WebsiteSetup | null | undefined,
  format: PageFormat,
  language: string,
) {
  const code = templateLanguage(language);
  if (!code) return;
  const saved = setup?.pageTemplates;
  const template = saved?.[variantKey(format, code)] ?? saved?.[format];
  return template?.language === code && template.format === format
    ? template
    : undefined;
}

export function resolvePageTemplate(
  setup: WebsiteSetup | null | undefined,
  format: PageFormat,
  language: string,
  disabledBlocks: string[],
  allowStarter: boolean,
  override?: PageTemplate,
): PinnedTemplate | undefined {
  const code = templateLanguage(language);
  if (!code) return;
  const template =
    override ??
    approvedPageTemplate(setup, format, code) ??
    (allowStarter ? starterTemplate(format, code) : undefined);
  if (!template) return;
  const conflicts = templateConflicts(template, disabledBlocks);
  const disabled = (block: string) => disabledBlocks.includes(block);
  return {
    ...template,
    requiredBlocks: template.requiredBlocks.filter((block) => !disabled(block)),
    optionalBlocks: template.optionalBlocks.filter((block) => !disabled(block)),
    prohibitedBlocks: [
      ...template.prohibitedBlocks,
      ...template.requiredBlocks.filter(disabled),
      ...template.optionalBlocks.filter(disabled),
    ],
    conflicts,
  };
}

const sentences = new Intl.Segmenter("und", { granularity: "sentence" });

function exampleExcerpt(page: CrawlPage) {
  const title = page.h1 || page.title;
  const start = title ? page.text.indexOf(title) : -1;
  let body =
    start >= 0 && title
      ? page.text.slice(start + title.length).trim()
      : page.text.trim();
  for (const heading of [
    ...page.navigation.map((link) => link.text),
    ...page.headings,
  ]) {
    if (body.startsWith(heading + " ") || body === heading)
      body = body.slice(heading.length).trim();
  }
  const first = sentences
    .segment(body)
    [Symbol.iterator]()
    .next()
    .value?.segment.trim();
  if (!first || !/\p{L}/u.test(first)) return;
  return first.length > 300 ? first.slice(0, 297).trimEnd() + "…" : first;
}

function forSite(scope: ProviderScope, url: string) {
  return and(matches(scope, runs), sql`${runs.input}#>>'{profile,url}'=${url}`);
}

async function usage(tx: Tx, scope: ProviderScope, url: string) {
  const format = sql<PageFormat>`${runs.input}#>>'{template,format}'`;
  const language = sql<string>`${runs.input}#>>'{template,language}'`;
  const rows = await tx
    .select({ format, language, count: sql<number>`count(*)::int` })
    .from(runs)
    .where(
      and(
        forSite(scope, url),
        latestManuscript,
        eq(runs.status, "completed"),
        sql`${format} is not null and (${runs.editorial}->>'state') is distinct from 'discarded'`,
      ),
    )
    .groupBy(format, language);
  return new Map(
    rows.map((row) => [variantKey(row.format, row.language), row.count]),
  );
}

async function lockOutline(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  prefs: SetupPreferences,
  command: Extract<PageTemplateCommand, { action: "lock" }>,
) {
  const [row] = await tx
    .select({
      status: runs.status,
      review: currentReview(prefs.ownerFacts).review,
      editorial: runs.editorial,
      draft: runs.draft,
      plan: runs.plan,
      template: sql<PinnedTemplate | null>`${runs.input}->'template'`,
      format: sql<PageFormat>`${runs.input}->>'format'`,
      language: sql<string>`coalesce(${runs.input}#>>'{template,language}',${runs.input}->>'writingLanguage',${runs.input}#>>'{market,language}')`,
    })
    .from(runs)
    .where(
      and(
        forSite(scope, site.url),
        eq(runs.id, command.articleId),
        latestManuscript,
      ),
    );
  const article = required(row);
  const { draft, template, plan, language } = article;
  const format = template?.format ?? article.format;
  if (
    !plan ||
    !draft ||
    !canLockTemplate(article) ||
    approved(article) !== command.revision ||
    (await proofChanged(
      tx,
      scope,
      article.editorial,
      prefs.ownerFacts,
      new Date(),
    ))
  )
    throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
  if ((template?.version ?? 0) !== command.version)
    throw new WorkspaceError(409, "TEMPLATE_CHANGED");
  const previous = approvedPageTemplate(site.setup, format, language);
  const base = previous ?? starterTemplate(format, language);
  return {
    ...base,
    locked: true,
    version: command.version,
    sections: templateHeadings(draft.markdown, draft.faqHeading),
    ...(!previous && {
      reader: plan.reader,
      sample: plan.introduction,
      requiredBlocks: base.requiredBlocks.filter((block) => block !== "cta"),
      optionalBlocks: [...base.optionalBlocks, "cta" as const],
    }),
  };
}

export function pageTemplateService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { workspaceId, projectId } = scope;
  const { audit } = tenant(database, actor);
  const access = spendingAccess(database, actor, workspaceId, projectId);
  async function open(
    tx: Tx,
    command: PageTemplateCommand | null,
    named?: NamedTemplateCommand,
  ): Promise<PageTemplates> {
    const { site, prefs, current } = await researchSite(tx, scope);
    if (!site || !prefs) throw new WorkspaceError(409, "SITE_UNVERIFIED");
    const { language, disabledBlocks } = prefs;
    const templates = { ...site.setup?.pageTemplates };
    const registry = { pageTemplates: templates };
    const examples = (current?.snapshot?.pages ?? []).flatMap((page) => {
      const code = page.language?.split(/[-_]/)[0]?.toLowerCase();
      if (!code || !templateExample(page, site.url, code)) return [];
      return [
        {
          url: page.url,
          title: page.h1 || page.title || page.url,
          excerpt: exampleExcerpt(page),
          language: code,
          reason: `Published ${page.purpose} page from this site.`,
        },
      ];
    });
    const library: TemplateLibrary = site.setup?.templateLibrary ?? {
      entries: [],
      defaults: {},
    };
    if (named) {
      updateLibrary(library, named, new Date().toISOString(), (t) => {
        const current = approvedPageTemplate(site.setup, t.format, t.language);
        assertTemplateCompatible(
          t,
          current,
          disabledBlocks,
          prefs.disabledTypes,
        );
        if (
          t.examples.some(
            (url) =>
              !examples.some((e) => e.url === url && e.language === t.language),
          )
        )
          throw new WorkspaceError(409, "TEMPLATE_EXAMPLE");
      });
      await tx
        .update(siteProfiles)
        .set({
          setup: sql`jsonb_set(coalesce(${siteProfiles.setup},'{}'::jsonb),'{templateLibrary}',${JSON.stringify(library)}::jsonb)`,
        })
        .where(matches(scope, siteProfiles));
      await audit(
        tx,
        workspaceId,
        projectId,
        "content.update",
        "Template " + named.action + " · " + (named.name ?? "Automatic"),
      );
    }
    if (command) {
      const input =
        command.action === "approve"
          ? command.template
          : await lockOutline(tx, scope, site, prefs, command);
      const { format, version } = input;
      const previous = approvedPageTemplate(registry, format, input.language);
      if ((previous?.version ?? 0) !== version)
        throw new WorkspaceError(409, "TEMPLATE_CHANGED");
      if (
        previous?.locked &&
        input.locked &&
        JSON.stringify(previous.sections) !== JSON.stringify(input.sections)
      )
        throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
      if (input.archetype && prefs.disabledTypes.includes(input.archetype))
        throw new WorkspaceError(409, "TOPIC_FORMAT_DISABLED");
      if (templateConflicts(input, disabledBlocks).length)
        throw new WorkspaceError(409, "TEMPLATE_CONFLICT");
      if (templateLanguageIssue(input))
        throw new WorkspaceError(409, "TEMPLATE_OUTLINE");
      if (
        input.examples.some(
          (url) =>
            !examples.some(
              (example) =>
                example.url === url && example.language === input.language,
            ),
        )
      )
        throw new WorkspaceError(409, "TEMPLATE_EXAMPLE");
      const saved = pageTemplate.safeParse({
        ...input,
        version: version + 1,
        approvedAt: new Date().toISOString(),
      });
      if (!saved.success) throw new WorkspaceError(400, "INVALID_INPUT");
      if (templates[format]?.language === input.language)
        delete templates[format];
      templates[variantKey(format, input.language)] = saved.data;
      await tx
        .update(siteProfiles)
        .set({
          setup: sql`jsonb_set(coalesce(${siteProfiles.setup},'{}'::jsonb),'{pageTemplates}',${JSON.stringify(templates)}::jsonb)`,
        })
        .where(matches(scope, siteProfiles));
      await audit(
        tx,
        workspaceId,
        projectId,
        "content.update",
        `Approved ${format} template version ${saved.data.version} (${input.language})`,
      );
    }
    const counts = await usage(tx, scope, site.url);
    const entry = (format: PageFormat, code: string) => {
      const template =
        approvedPageTemplate(registry, format, code) ??
        starterTemplate(format, code);
      return {
        template,
        articles: counts.get(variantKey(format, code)) ?? 0,
        conflicts: templateConflicts(template, disabledBlocks),
      };
    };
    return {
      language,
      disabledBlocks,
      disabledTypes: prefs.disabledTypes,
      canEdit: true,
      library,
      examples,
      templates: pageFormats.map((format) => entry(format, language)),
      variants: templateLanguages
        .filter((code) => code !== language)
        .flatMap((code) =>
          pageFormats
            .filter(
              (format) =>
                counts.has(variantKey(format, code)) ||
                approvedPageTemplate(registry, format, code),
            )
            .map((format) => entry(format, code)),
        ),
    };
  }
  async function preview(
    { topic, language, request, target, audience, intent }: PageTemplatePreview,
    vault: string | undefined,
  ) {
    async function source(tx: Tx) {
      const { site, prefs, profile, market, current } = await researchSite(
        tx,
        scope,
      );
      const original =
        target &&
        current?.snapshot?.pages.find(
          (page) => page.url === target && page.exact,
        );
      if (target && !original) throw new WorkspaceError(409, "CONTENT_CHANGED");
      if (!site || !prefs || !profile)
        throw new WorkspaceError(409, "SITE_UNVERIFIED");
      return {
        site,
        prefs,
        task: formatTask({
          keyword: topic,
          ...(audience && { audience }),
          ...(intent && { intent }),
          ...(original && {
            existingPage: {
              title: original.h1 || original.title,
              headings: original.headings,
              linkedSections: original.linkedSections ?? [],
              excerpt: original.text.slice(0, 1200),
            },
          }),
          language,
          market: market.country,
          site: {
            name: prefs.company,
            about: prefs.description,
            categories: profile.categories,
            capabilities: profile.offerings,
          },
        }),
      };
    }
    const { task } = await access("spend.read", source);
    async function current(tx: Tx) {
      const data = await source(tx);
      if (JSON.stringify(data.task) !== JSON.stringify(task))
        throw new WorkspaceError(409, "CONTENT_CHANGED");
      return data;
    }
    const result = await modelExecution(
      database,
      actor,
      scope,
      vault,
    ).guardedRun(
      "judge",
      task,
      requestId(request, "template-preview"),
      async (tx) => {
        await current(tx);
      },
    );
    const format = completedFormat(result);
    const { site, prefs } = await access("spend.read", current);
    if (formatDisabled(format, prefs.disabledTypes))
      throw new WorkspaceError(409, "TOPIC_FORMAT_DISABLED");
    const template = resolvePageTemplate(
      site.setup,
      format,
      language,
      prefs.disabledBlocks,
      true,
    );
    return { format, language, version: required(template).version };
  }
  return {
    preview,
    list: () => access("spend.read", (tx) => open(tx, null)),
    named: (command: NamedTemplateCommand) =>
      access("spend.write", (tx) => open(tx, null, command)),
    change: (command: PageTemplateCommand) =>
      access("spend.write", (tx) => open(tx, command)),
  };
}
