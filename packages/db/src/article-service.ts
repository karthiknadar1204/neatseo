import { isDeepStrictEqual } from "node:util";
import { approvedPageTemplate } from "./page-templates";
import { templateVersions } from "./template-library";
import { changeOutline } from "./article-outline-review";
import { evidenceMinimum, sufficient } from "./article-evidence";
import type { OutlineChange } from "@repo/contracts";
import { proofChanged } from "./context-dependencies";
import { articleRequestId, tracePreviews } from "./trace-previews";
import { articleTrace, reconcileArticleSearches } from "./provider-trace";
import { currentReview, recoverableReview } from "./article-review-state";
import { articleState } from "@repo/contracts";
import { retryArticle } from "./article-recovery";
import { sealPictureAccount } from "./article-picture";
import { editorialWeights } from "./editorial-checks";
import { readArticleListStats } from "./article-performance-list";
import { readArticlePerformance } from "./article-performance";
import { and, eq, desc, isNotNull, sql } from "drizzle-orm";
import type {
  ArticleDashboard,
  WriterSettings,
  PublishingSettings,
  ArticleInventory,
  ArticleCommand,
  ArticleDetail,
  ArticleSummary,
  CurrentUser,
  WriterAnswer,
  TraceQuery,
  WriterTask,
} from "@repo/contracts";
import {
  publicationRevision,
  publicationState,
  requestPublication,
  type PublicationJob,
} from "./publication-plan";
import {
  reviewChanged,
  disabledEditReason,
  disabledImprovement,
  nativeView,
  hasDestination,
  nativeDestination,
  sourceFor,
  requestNative,
  type NativeJob,
} from "./native-plan";
import {
  consent,
  publishingSettings,
  setPublishing,
  sourceIdentity,
} from "./publication-policy";
import { articlePreview, articleWordCount } from "./article-preview";
import { proseLines } from "./editorial-check-numbers";
import { changeEditorial } from "./editorial-service";
import type { Database } from "./index";
import { matches, type ProviderScope } from "./provider-targets";
import {
  articleRuns as runs,
  latestManuscript,
  type ArticleRun,
} from "./article-schema";
import {
  enqueueArticle,
  strictMinimumFacts,
  defaultWriter,
  ongoing,
} from "./article-input";
import { authorizeArticle } from "./article-provider";
import { cancelBatch } from "./article-batch";
import { articleTaskAnswer, writerTasks } from "./article-task";
import { contentState } from "./content-view";
import {
  changed,
  unavailable,
  saveContent,
  changeIdea,
  note,
} from "./content-service";
import { spendingAccess } from "./provider-access";
import { researchSite } from "./research-site";
import { pageKey, sitePage } from "./search-history";
import { verifiedSite } from "./inventory";
import type { SavedInventory } from "./inventory-schema";
import { required, WorkspaceError, type Tx } from "./tenant";

const summary = {
  id: runs.id,
  superseded: sql<boolean>`not (${latestManuscript})`,
  nativeStatus: sql<
    ArticleSummary["nativeStatus"]
  >`${runs.context}#>>'{native,view,status}'`,
  nativeReason: sql<string | null>`${runs.context}#>>'{native,view,reason}'`,
  nativeNextAt: sql<
    string | null
  >`case when ${runs.context}#>>'{native,view,status}'='queued' then ${runs.context}#>>'{native,due}' end`,
  publicationReason: sql<
    string | null
  >`${runs.context}#>>'{publication,view,reason}'`,
  publicationNextAt: sql<
    string | null
  >`case when ${runs.context}#>>'{publication,view,status}' not in ('running','merged') then ${runs.context}#>>'{publication,due}' end`,
  autoMerge: sql<
    boolean | null
  >`(${runs.context}#>>'{publication,view,autoMerge}')::boolean`,
  liveReason: sql<string | null>`${runs.context}#>>'{publication,live,reason}'`,
  liveNextAt: sql<
    string | null
  >`${runs.context}#>>'{publication,live,nextCheck}'`,
  deployment: sql<
    ArticleSummary["deployment"]
  >`${runs.context}#>>'{publication,live,deployment}'`,
  liveStatus: sql<
    ArticleSummary["liveStatus"]
  >`${runs.context}#>>'{publication,live,status}'`,
  publicationStatus: sql<
    ArticleSummary["publicationStatus"]
  >`${runs.context}#>>'{publication,view,status}'`,
  revision: sql<
    number | null
  >`(${runs.editorial}#>>'{revisions,-1,revision}')::int`,
  score: sql<
    number | null
  >`(${runs.editorial}#>>'{revisions,-1,report,score}')::int`,
  ideaId: runs.ideaId,
  stage: runs.stage,
  status: runs.status,
  step: runs.step,
  reason: runs.reason,
  createdAt: runs.createdAt,
  updatedAt: runs.updatedAt,
  nextAt: runs.nextAt,
  keyword: sql<string>`${runs.input}->>'keyword'`,
  target: sql<string | null>`${runs.input}->>'target'`,
  mode: sql<ArticleSummary["mode"]>`${runs.context}#>>'{settings,mode}'`,
  title: sql<
    string | null
  >`coalesce(${runs.context}#>>'{publication,live,editedTitle}',${runs.plan}->>'title')`,
  sources: sql<number>`coalesce(jsonb_array_length(${runs.evidence}->'sources'),0)`,
  facts: sql<number>`coalesce(jsonb_array_length(${runs.evidence}->'facts'),0)`,
  taskId: sql<string | null>`${runs.task}->>'id'`,
  costMicros: sql<number>`(select coalesce(sum((r->>'costMicros')::bigint),0)::int from jsonb_each(${runs.memo}) m, jsonb_array_elements(m.value->'receipts') r)`,
};
type Verified = NonNullable<Awaited<ReturnType<typeof verifiedSite>>>;
function destinationHelp(
  site: Verified,
  requester: string,
  plan: ArticleRun["plan"],
) {
  const source = sourceFor(site, requester);
  if (!source || !hasDestination(source.native))
    return (
      site.setup?.repositoryReview?.inspection?.proposal ||
      "Confirm an editable page route and listing in the connected repository. Recheck the site layout before requesting a preview."
    );
  if (!plan) return null;
  try {
    nativeDestination(source.site, source.native, plan, plan.slug);
    return null;
  } catch (error) {
    if (!(error instanceof WorkspaceError && error.code === "NATIVE_ROUTE"))
      throw error;
    return plan.targetUrl
      ? "The connected repository cannot update this page at its current address. Confirm its route and listing in website setup."
      : "The proposed page address or listing conflicts with the connected repository. Review the page slug and recheck the site layout.";
  }
}

export function currentSummary(site: Verified) {
  const { review, recheck } = currentReview(
    site.setup?.editorial?.ownerFacts ?? [],
  );
  return {
    ...summary,
    review,
    nativeStatus: sql<
      ArticleSummary["nativeStatus"]
    >`case when ${recheck} and ${summary.nativeStatus} is not null then 'stale' else ${summary.nativeStatus} end`,
    score: sql<
      number | null
    >`case when ${recheck} then null else ${summary.score} end`,
    reason: sql<string | null>`case when ${recheck} then coalesce(
      (select 'Business evidence changed in ' || string_agg(section, ', ') || '. Verify the draft again.'
        from jsonb_array_elements_text(${runs.editorial}#>'{revisions,-1,support,stale}') section),
      'Owner facts changed or article checks are incomplete. Verify the draft again.') else ${summary.reason} end`,
  };
}
function dates<
  T extends Pick<ArticleRun, "createdAt" | "updatedAt" | "nextAt">,
>(row: T) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    nextAt: row.nextAt?.toISOString() ?? null,
  };
}
function discoveredPages(
  snapshot: SavedInventory,
  site: string,
  articles: ArticleSummary[],
): ArticleInventory {
  const seen = new Set(
    articles.map(({ stats }) => stats?.url && pageKey(stats.url)),
  );
  const pages: ArticleInventory["pages"] = [];
  for (const page of snapshot.pages) {
    const key = pageKey(page.url);
    if (!key || seen.has(key) || !sitePage(page.url, site)) continue;
    seen.add(key);
    pages.push({
      url: page.url,
      title: page.title || page.h1 || page.url,
      kind: page.purpose,
      exact: page.exact,
      published:
        page.published && Number.isFinite(Date.parse(page.published))
          ? new Date(page.published).toISOString()
          : null,
    });
  }
  return {
    at: snapshot.at,
    source: snapshot.source,
    truncated: snapshot.truncated,
    pages,
  };
}

export function articleService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const match = matches(scope, runs);
  const active = ongoing(scope);
  const forSite = (url: string) =>
    and(match, sql`${runs.input}#>>'{profile,url}'=${url}`);
  async function waiting(tx: Tx, site: Verified) {
    const projection = currentSummary(site);
    return tx
      .select(projection)
      .from(runs)
      .where(
        and(
          forSite(site.url),
          eq(runs.status, "completed"),
          latestManuscript,
          sql`${projection.review} in ('blocked','ready')`,
        ),
      )
      .orderBy(runs.createdAt, runs.id);
  }
  async function list(tx: Tx, site: Verified, library: boolean) {
    const projection = currentSummary(site);
    const preview = library
      ? sql<{
          markdown: string;
          language: string | null;
          svg: string | null;
          readyAt: string;
        } | null>`case
        when ${runs.status}='completed' and ${projection.review}='ready' and ${runs.draft}->>'markdown' is not null and ${latestManuscript}
        then jsonb_build_object(
          'markdown', ${runs.draft}->>'markdown',
          'language', coalesce(${runs.input}->>'writingLanguage',${runs.input}#>>'{template,language}',${runs.input}#>>'{market,language}'),
          'readyAt', coalesce(${runs.editorial}#>>'{revisions,-1,report,at}', ${runs.editorial}#>>'{revisions,-1,at}'),
          'svg', case when octet_length(${runs.draft}#>>'{cover,svg}') <= ${64 * 1024}
            then ${runs.draft}#>>'{cover,svg}' end
        ) end`
      : sql<null>`null`;
    const query = tx
      .select({ ...projection, preview })
      .from(runs)
      .where(forSite(site.url))
      .orderBy(desc(runs.createdAt), desc(runs.id));
    if (library) return query;
    const rows = await query.limit(100);
    if (rows.length < 100) return rows;
    const older = await waiting(tx, site);
    const listed = new Set(rows.map((r) => r.id));
    for (const row of older)
      if (!listed.has(row.id)) rows.push({ ...row, preview: null });
    return rows;
  }
  function withWorkflow<T extends ArticleSummary>(article: T, manual: boolean) {
    return { ...article, workflow: articleState(article, manual) };
  }
  async function readDashboard(library: boolean): Promise<ArticleDashboard> {
    return access("reports.read", async (tx, role) => {
      const { site, current, prefs } = await researchSite(tx, scope);
      const rows = site ? await list(tx, site, library) : [];
      const stats = await readArticleListStats(tx, scope, rows, new Date());
      const manualPublishing = !site || !consent(site);
      const articles = rows.map(({ preview, ...row }) =>
        withWorkflow(
          {
            ...dates(row),
            ...(preview &&
              prefs && {
                reviewPreview: {
                  words: articleWordCount(
                    proseLines(preview.markdown).lines,
                    preview.language || prefs.language,
                  ),
                  svg: preview.svg,
                  readyAt: preview.readyAt ?? row.updatedAt.toISOString(),
                },
              }),
            stats: stats.get(row.id) ?? null,
          },
          manualPublishing,
        ),
      );
      const snapshot = current?.snapshot;
      return {
        editable: role === "owner",
        review: role === "owner" && prefs ? prefs.review : null,
        publishing:
          site && role === "owner" ? publishingSettings(site, actor.id) : null,
        articles,
        ...(library && {
          manualPublishing,
          inventory:
            snapshot && site
              ? discoveredPages(snapshot, site.url, articles)
              : null,
        }),
        writerDispatch:
          role === "owner" &&
          !!site?.setup?.repository &&
          site.setup.repository.ownerId === actor.id &&
          site.content?.writerDispatch ===
            sourceIdentity({ repo: site.setup.repository, site: site.url }),
        pictureCovers:
          role === "owner" &&
          site?.content?.picture?.owner === actor.id &&
          site.content.site === site.url,
        strictMinimumFacts: strictMinimumFacts(),
        settings: site?.content?.writer ?? defaultWriter,
        pages:
          library || !snapshot
            ? []
            : snapshot.pages.map((p) => ({
                url: p.url,
                title: p.title || p.url,
              })),
      };
    });
  }
  const dashboard = () => readDashboard(false);
  const library = () => readDashboard(true);
  function history({
    limit = 25,
    offset = 0,
    ideaId,
  }: {
    limit?: number;
    offset?: number;
    ideaId?: string;
  }) {
    return access("reports.read", async (tx) => {
      const { site } = await researchSite(tx, scope);
      if (!site) return { rows: [], offset, total: 0 };
      const condition = and(
        forSite(site.url),
        ideaId ? eq(runs.ideaId, ideaId) : undefined,
      );
      const total = await tx.$count(runs, condition);
      const rows = await tx
        .select(currentSummary(site))
        .from(runs)
        .where(condition)
        .orderBy(desc(runs.createdAt), desc(runs.id))
        .limit(limit)
        .offset(offset);
      const stats = await readArticleListStats(tx, scope, rows, new Date());
      const manual = !consent(site);
      return {
        rows: rows.map((row) =>
          withWorkflow(
            { ...dates(row), stats: stats.get(row.id) ?? null },
            manual,
          ),
        ),
        offset,
        total,
      };
    });
  }
  async function pending() {
    return access("spend.read", async (tx) => {
      const { site, prefs } = await researchSite(tx, scope);
      const rows = site ? await waiting(tx, site) : [];
      return {
        articles: rows.map((r) =>
          withWorkflow(dates(r), !site || !consent(site)),
        ),
        preferences: prefs
          ? {
              review: prefs.review,
              author: prefs.author ?? null,
              houseRules: prefs.houseRules,
              disabledTypes: prefs.disabledTypes,
              disabledBlocks: prefs.disabledBlocks,
            }
          : null,
      };
    });
  }
  async function detail(id: string): Promise<ArticleDetail> {
    return access("reports.read", async (tx, role) => {
      const { site, prefs } = await researchSite(tx, scope);
      const [row] = await tx
        .select({
          ...currentSummary(required(site)),
          recoverable: recoverableReview,
          outlineReview: sql<
            ArticleDetail["outlineReview"]
          >`${runs.context}->'outlineReview'`,
          draftOnly: sql<boolean>`coalesce((${runs.context}->>'draftOnly')::boolean,false)`,
          format: sql<ArticleDetail["format"] | null>`${runs.input}->>'format'`,
          template: sql<ArticleDetail["template"]>`${runs.input}->'template'`,
          writing:
            role === "owner"
              ? sql<
                  ArticleDetail["writing"]
                >`coalesce(${runs.input}->'writing','{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('houseRules',${runs.input}->>'instructions','voice',coalesce(nullif(${runs.input}->>'style',''),${runs.input}->>'tone')))`
              : sql<null>`null`,
          focus: sql<NonNullable<ArticleDetail["focus"]>>`jsonb_build_object(
            'intent',${runs.input}->>'intent','topic',${runs.input}#>>'{selection,suggestedTitle}',
            'rationale',${runs.input}#>>'{selection,rationale}', 'country',${runs.input}#>>'{market,country}',
            'language',coalesce(${runs.input}->>'writingLanguage',${runs.input}#>>'{template,language}',${runs.input}#>>'{market,language}')) || jsonb_strip_nulls(jsonb_build_object('visibility',${runs.input}->'visibility'))`,
          improvement: sql<
            ArticleDetail["improvement"]
          >`${runs.input}->'improvement'`,
          requester: runs.requesterId,
          reviewedFacts: sql<string[]>`${runs.input}->'ownerFacts'`,
          job: sql<NativeJob | null>`${runs.context}->'native'`,
          publicationJob: sql<PublicationJob | null>`${runs.context}->'publication'`,
          pinnedBrief:
            role === "owner"
              ? sql<
                  ArticleDetail["pinnedBrief"]
                >`${runs.input}#>'{selection,brief}'`
              : sql<null>`null`,
          requireSources: sql<boolean>`(${runs.input}->>'requireSources')::boolean`,
          minFacts: sql<number>`(${runs.input}->>'minFacts')::integer`,
          evidence: runs.evidence,
          plan: runs.plan,
          draft: runs.draft,
          editorial: runs.editorial,
          unread: runs.unread,
          receipts: sql<
            Array<{
              receipt: ArticleDetail["receipts"][number];
              key: string;
              retry: number | null;
            }>
          >`(select coalesce(jsonb_agg(jsonb_build_object('receipt', r, 'key',m.key,'retry',m.value->'retry')),'[]'::jsonb) from jsonb_each(${runs.memo}) m,jsonb_array_elements(m.value->'receipts') r)`,
        })
        .from(runs)
        .where(and(forSite(required(site).url), eq(runs.id, id)));
      const data = required(row);
      const {
        format,
        requester,
        job,
        publicationJob,
        reviewedFacts,
        recoverable,
        requireSources,
        minFacts,
        ...rowData
      } = data;
      const disabled =
        !publicationJob?.live &&
        (await disabledImprovement(
          tx,
          scope,
          required(site),
          data.ideaId,
          !!data.improvement,
        ));
      if (
        role === "owner" &&
        !publicationJob?.live &&
        (await proofChanged(
          tx,
          scope,
          data.editorial,
          site?.setup?.editorial?.ownerFacts ?? [],
          new Date(),
        ))
      ) {
        rowData.review = "blocked";
        rowData.score = null;
        rowData.reason =
          "Business evidence changed in " +
          data.editorial?.revisions.at(-1)?.support?.stale?.join(", ") +
          ". Verify the draft again.";
      }
      const publication = publicationState(
        required(site),
        requester,
        job,
        publicationJob,
        data.superseded || data.status !== "completed"
          ? null
          : publicationRevision(data, publicationJob),
        role === "owner" && requester === actor.id,
        disabled ||
          reviewChanged(data.editorial, reviewedFacts, required(site)),
      );
      const implementation = nativeView(
        job,
        required(site),
        requester,
        data.editorial,
        data.superseded,
        reviewedFacts,
      );
      if (disabled && implementation)
        Object.assign(implementation, {
          status: "stale",
          captures: [],
          reason: disabledEditReason,
        });
      if (data.status !== "uncertain")
        await reconcileArticleSearches(
          { tx, scope, requester },
          data.receipts.map(({ receipt }) => receipt),
        );
      const keys = data.receipts.map(({ key, receipt, retry }) =>
        receipt.provider === "DataForSEO"
          ? receipt.id
          : articleRequestId(id, receipt.step, key, retry),
      );
      const summaries =
        role === "owner" && requester === actor.id
          ? await tracePreviews(tx, scope, requester, keys)
          : null;
      if (role !== "owner") {
        rowData.template = null;
        rowData.outlineReview = null;
        if (rowData.plan) delete rowData.plan.avoidTerms;
        for (const revision of rowData.editorial?.revisions ?? [])
          delete revision.support;
      }
      const minimum = evidenceMinimum({ requireSources, minFacts });
      const article = dates({
        ...rowData,
        evidencePolicy: {
          minimum,
          strict: requireSources,
          sufficient: rowData.evidence
            ? sufficient(rowData.evidence.facts, minimum)
            : null,
        },
        ...(format && { format }),
        ...(role === "owner" &&
          format && {
            currentTemplateVersion: rowData.template?.name
              ? (templateVersions(
                  site?.setup?.templateLibrary,
                  rowData.template.name,
                  rowData.template.language,
                )
                  ?.versions.filter((t) => t.approvedAt)
                  .at(-1)?.version ?? 0)
              : (approvedPageTemplate(
                  site?.setup,
                  format,
                  rowData.template?.language ?? rowData.focus.language,
                )?.version ?? 0),
          }),
        receipts: data.receipts.map(({ receipt }, i) => ({
          ...receipt,
          ...summaries?.get(keys[i]!),
        })),
      });
      const preview = articlePreview(article, required(prefs));
      const live = publicationJob?.live;
      const published =
        live?.status === "live" &&
        live.verifiedAt &&
        publicationJob?.view.revision === article.revision &&
        sitePage(live.url, required(site).url);
      const builtRoute =
        implementation?.status === "stale" ? null : implementation?.route;
      const pageType = format ?? data.plan?.archetype;
      const destinationProposal =
        role === "owner" &&
        !published &&
        !builtRoute &&
        (pageType === "audience" || pageType === "comparison")
          ? destinationHelp(required(site), requester, data.plan)
          : null;
      const route = published ? live.url : builtRoute;
      if (published && implementation?.status === "stale")
        implementation.reason =
          "The article is live. This build preview is no longer current.";
      if (preview && route) {
        const url = new URL(route, preview.url).href;
        preview.url = url;
        const graph = preview.schema["@graph"];
        const main = Array.isArray(graph) ? graph[0] : preview.schema;
        main.mainEntityOfPage = { "@type": "WebPage", "@id": url };
      }
      const report = article.editorial?.revisions.at(-1)?.report;
      const weights = report && editorialWeights(report.issues);
      const stats = await readArticleListStats(
        tx,
        scope,
        [article],
        new Date(),
      );
      return withWorkflow(
        {
          ...article,
          ...publication,
          canRecover:
            role === "owner" &&
            requester === actor.id &&
            !disabled &&
            recoverable,
          timeZone: required(site).timeZone || "UTC",
          stats: stats.get(id) ?? null,
          reviewWeights:
            weights && weights.score === report?.score ? weights : null,
          live: live ?? null,
          publicationStatus: publication.publication?.status ?? null,
          preview,
          implementation,
          destinationProposal,
          unread: data.unread ?? data.evidence?.unread ?? [],
        },
        !consent(required(site)),
      );
    });
  }
  function livePreview(id: string) {
    return access("reports.read", async (tx) => {
      const site = required(await verifiedSite(tx, scope));
      const [row] = await tx
        .select({
          live: sql<
            ArticleDetail["live"]
          >`${runs.context}#>'{publication,live}'`,
        })
        .from(runs)
        .where(and(forSite(site.url), eq(runs.id, id)));
      const live = row?.live;
      if (
        live?.status !== "live" ||
        !live.verifiedAt ||
        !sitePage(live.url, site.url)
      )
        throw new WorkspaceError(404, "NOT_FOUND");
      return {
        site: site.url,
        exclusions: site.exclusions,
        url: live.url,
        verifiedAt: live.verifiedAt,
        editedAt: live.editedAt,
      };
    });
  }
  function pageHistory(url: string, id?: string) {
    return access("spend.read", async (tx) => {
      const site = required(await verifiedSite(tx, scope));
      if (!sitePage(url, site.url)) throw new WorkspaceError(404, "NOT_FOUND");
      const rows = await tx
        .select({
          id: runs.id,
          revision: summary.revision,
          title: sql<string>`${runs.plan}->>'title'`,
          description: sql<string>`${runs.plan}->>'description'`,
          mergeSha: sql<string>`${runs.context}#>>'{publication,view,mergeSha}'`,
          verifiedAt: sql<string>`${runs.context}#>>'{publication,live,verifiedAt}'`,
          history: sql<unknown>`${runs.context}#>'{publication,live,history}'`,
          ...(id ? { body: sql<string>`${runs.draft}->>'markdown'` } : {}),
        })
        .from(runs)
        .where(
          and(
            forSite(site.url),
            id ? eq(runs.id, id) : undefined,
            sql`${runs.context}#>>'{publication,live,url}'=${url} and ${runs.context}#>>'{publication,live,verifiedAt}' is not null`,
          ),
        )
        .orderBy(desc(runs.createdAt))
        .limit(100);
      return { url, rows };
    });
  }
  function performanceState(id: string) {
    return access("reports.read", async (tx) => {
      const { site } = await researchSite(tx, scope);
      const [data] = await tx
        .select()
        .from(runs)
        .where(and(forSite(required(site).url), eq(runs.id, id)));
      const run = required(data);
      const live = run.context.publication?.live;
      if (!live?.verifiedAt)
        return {
          id,
          available: false as const,
          verifiedAt: null,
          status: live?.status ?? "unpublished",
          nextCheck: live?.nextCheck ?? null,
          reason: live?.reason ?? "Tracking begins after live verification.",
        };
      const report = await readArticlePerformance(
        tx,
        scope,
        run,
        {
          url: live.url,
          publishedAt: live.publishedAt ?? live.verifiedAt,
          verifiedAt: live.verifiedAt,
        },
        new Date(),
      );
      const view = run.context.publication?.view;
      return {
        ...report,
        release: {
          id,
          commit: view?.mergeSha ?? null,
          pr: view?.url ?? null,
          mergedAt: live.mergedAt,
          deployment: live.deployment,
          sitemap: live.sitemap,
          indexing: live.indexing,
          nextCheck: live.nextCheck,
          tracking: live.tracking,
        },
      };
    });
  }
  async function performance(id: string) {
    const state = await performanceState(id);
    if ("available" in state) throw new WorkspaceError(404, "NOT_FOUND");
    return state;
  }
  async function currentRun(tx: Tx, id: string) {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(active, eq(runs.id, id)));
    return required(row);
  }
  async function stopBatch(id: string, secret: string) {
    const run = await access("spend.read", (tx) => currentRun(tx, id));
    for (const [key, item] of Object.entries(run.memo)) {
      const batch = item.batch;
      if (!batch || batch.status !== "pending") continue;
      if (run.status === "running") changed();
      await cancelBatch(
        database,
        actor,
        scope,
        secret,
        batch,
        async (result) => {
          await access("spend.write", async (tx) => {
            const saved = await currentRun(tx, id);
            if (saved.memo[key]?.batch?.id !== batch.id) changed();
            saved.memo[key] = { ...saved.memo[key], batch: result };
            await tx
              .update(runs)
              .set({ memo: saved.memo })
              .where(and(active, eq(runs.id, id)));
          });
        },
      ).catch(() => {
        throw new WorkspaceError(409, "BATCH_CANCELLATION_PENDING");
      });
    }
  }
  async function outline(id: string, updatedAt: string, change: OutlineChange) {
    if (!vault) unavailable();
    await access("spend.write", async (tx) => {
      const run = await currentRun(tx, id);
      const state = await contentState(
        tx,
        scope,
        actor.id,
        vault,
        new Date(),
        null,
      );
      if (
        state.active?.id !== run.ideaId ||
        run.requesterId !== actor.id ||
        state.research.site?.url !== run.input.profile.url
      )
        changed();
      if (change.action === "generate")
        await authorizeArticle(tx, scope, run, vault, actor.id).catch(() =>
          unavailable(),
        );
      const step = await changeOutline(tx, scope, run, change, updatedAt);
      await note(actor, tx, scope, step + " · " + run.input.keyword);
    });
    return detail(id);
  }
  async function change(
    command: ArticleCommand,
    expected?: WriterSettings | PublishingSettings,
  ) {
    if (!vault) unavailable();
    if (
      command.action === "approve-outline" ||
      command.action === "generate-draft"
    ) {
      await outline(command.id, command.updatedAt, {
        action:
          command.action === "approve-outline" ? "approve-outline" : "generate",
      });
      return dashboard();
    }
    if (command.action === "cancel") await stopBatch(command.id, vault);
    await access("spend.write", async (tx, role) => {
      if (command.action === "publishing") {
        if (role !== "owner") throw new WorkspaceError(403, "OWNER_ONLY");
        const state = command.mergeIdeaIds
          ? await contentState(tx, scope, actor.id, vault, new Date(), null)
          : undefined;
        const { site } = state?.research ?? (await researchSite(tx, scope));
        if (
          expected &&
          !isDeepStrictEqual(
            expected,
            publishingSettings(required(site), actor.id),
          )
        )
          changed();
        await setPublishing(
          tx,
          scope,
          required(site),
          actor.id,
          command,
          state,
        );
        return note(
          actor,
          tx,
          scope,
          "GitHub publishing · " +
            command.mode +
            " · " +
            command.branch +
            (command.mergeIdeaIds
              ? " · Allow one merge per topic · " +
                command.mergeIdeaIds.join(", ")
              : ""),
        );
      }
      const now = new Date();
      const state = await contentState(tx, scope, actor.id, vault, now, null);
      const { research, config } = state;
      const { site } = research;
      if (!site) unavailable();
      if ("build" in command) {
        const view = await requestPublication(
          tx,
          scope,
          actor.id,
          site,
          command,
          now,
        );
        return note(
          actor,
          tx,
          scope,
          "GitHub · " + command.action + " · " + required(view).branch,
        );
      }
      if (command.action === "implement") {
        await requestNative(tx, scope, actor.id, site, command, now);
        return note(actor, tx, scope, "Requested native preview");
      }
      if ("updatedAt" in command)
        return changeEditorial(tx, actor, state, vault, command);
      const record = (text: string) => note(actor, tx, scope, text);
      if (command.action === "settings") {
        if (
          expected &&
          !isDeepStrictEqual(expected, site.content?.writer ?? defaultWriter)
        )
          changed();
        if (
          command.settings.mode === "agent" &&
          !command.settings.delegate.length
        )
          throw new WorkspaceError(400, "INVALID_INPUT");
        if (
          "notifyRepository" in command &&
          command.notifyRepository !== undefined
        ) {
          if (role !== "owner") throw new WorkspaceError(403, "OWNER_ONLY");
          const requested = command.notifyRepository;
          if (requested) {
            const repo = site.setup?.repository;
            if (
              command.settings.mode !== "agent" ||
              !repo ||
              !publishingSettings(site, actor.id) ||
              repo.repositoryId !== requested.repositoryId ||
              repo.installationId !== requested.installationId ||
              repo.fullName !== requested.fullName
            )
              changed();
            config.writerDispatch = sourceIdentity({ repo, site: site.url });
          } else delete config.writerDispatch;
        }
        if (command.settings.mode !== "agent") delete config.writerDispatch;
        if ("cloudflare" in command && command.cloudflare !== undefined) {
          if (role !== "owner") throw new WorkspaceError(403, "OWNER_ONLY");
          if (command.cloudflare)
            config.picture = sealPictureAccount(
              scope,
              site.url,
              actor.id,
              command.cloudflare,
              vault,
            );
          else delete config.picture;
        }
        const [waiting] = await tx
          .select({ id: runs.id, task: runs.task })
          .from(runs)
          .where(and(active, isNotNull(runs.task), eq(runs.status, "waiting")))
          .for("update");
        if (waiting?.task) {
          const role =
            waiting.task.role === "extractor"
              ? "researcher"
              : waiting.task.role;
          if (
            command.settings.mode !== "agent" ||
            !command.settings.delegate.some((r) => r === role)
          )
            await tx
              .update(runs)
              .set({
                task: { ...waiting.task, expiresAt: now.toISOString() },
                nextAt: now,
              })
              .where(and(active, eq(runs.id, waiting.id)));
        }
        config.writer = command.settings;
        await saveContent(tx, state, config, site.contentAt);
        return record("Changed writing settings");
      }
      if (command.action === "start") {
        const idea = required(
          state.displayed.find((r) => r.id === command.ideaId),
        );
        if (config.check || (state.active && state.active.id !== idea.id))
          changed();
        if (
          research.readiness.blockers.length ||
          (idea.status === "approved" && !state.timing.canStart)
        )
          unavailable();
        await enqueueArticle(
          tx,
          state,
          idea,
          command.target,
          command.format,
          command.direction,
        );
        if (idea.status !== "scheduled")
          await changeIdea(tx, state, idea, {
            status: "scheduled",
            startedAt: idea.startedAt ?? now,
            reason: null,
          });
        config.message = "Collecting article evidence";
        await saveContent(tx, state, config, site.contentAt);
        return record("Started writing · " + idea.keyword);
      }
      const run = await currentRun(tx, command.id);
      const idea = required(state.active);
      if (run.ideaId !== idea.id) changed();
      const where = and(active, eq(runs.id, run.id));
      if (command.action === "cancel") {
        const verifying = run.stage === "verify" && !!run.editorial;
        await tx
          .update(runs)
          .set({
            status: verifying ? "completed" : "cancelled",
            ...(verifying && run.editorial
              ? {
                  editorial: { ...run.editorial, state: "blocked" as const },
                  step: "Verification stopped",
                }
              : {}),
            nextAt: null,
            task: null,
            updatedAt: now,
            reason: "Stopped by the owner.",
          })
          .where(where);
        const revision = verifying || run.context.previous === "review";
        await changeIdea(tx, state, idea, {
          status: revision ? "review" : "approved",
          startedAt: revision ? idea.startedAt : null,
          reason: null,
        });
        config.earliest = run.context.earliest;
        config.message = verifying ? "Stopped verification" : "Stopped writing";
        config.check = null;
        if (!verifying)
          config.pause = {
            rule: "manual",
            at: now.toISOString(),
            reason: "Stopped by the owner.",
          };
        await saveContent(
          tx,
          state,
          config,
          verifying && config.enabled && !config.pause ? now : null,
        );
        return record(config.message + " · " + idea.keyword);
      }
      if (
        run.context.outlineReview &&
        !run.context.outlineReview.releasedAt &&
        run.plan
      )
        changed();
      const reconcile =
        run.status === "uncertain" &&
        Object.values(run.memo).some(
          (step) =>
            step.receipts?.at(-1)?.status === "uncertain" &&
            ((run.stage === "verify" &&
              !!run.draft &&
              run.editorial?.state === "checking") ||
              (run.stage === "research" &&
                !!step.search &&
                step.receipts.at(-1)?.provider === "DataForSEO")),
        );
      if (!reconcile && !["paused", "failed"].includes(run.status)) changed();
      await authorizeArticle(tx, scope, run, vault, actor.id).catch(() =>
        unavailable(),
      );
      const memo = reconcile ? run.memo : retryArticle(run, true);
      await tx
        .update(runs)
        .set({
          memo,
          context: sql`${runs.context}-'held'-'recovery'`,
          status: "queued",
          nextAt: now,
          reason: null,
          task: null,
          updatedAt: now,
        })
        .where(where);
      return record(
        (run.stage === "verify"
          ? "Resumed verification · "
          : "Resumed writing · ") + idea.keyword,
      );
    });
    return dashboard();
  }
  async function tasks(): Promise<WriterTask[]> {
    return access("spend.read", async (tx) => {
      const [row] = await tx
        .select()
        .from(runs)
        .where(and(active, isNotNull(runs.task), eq(runs.status, "waiting")));
      if (!row?.task || !vault || Date.parse(row.task.expiresAt) <= Date.now())
        return [];
      const valid = await authorizeArticle(
        tx,
        scope,
        row,
        vault,
        actor.id,
      ).then(
        () => true,
        () => false,
      );
      return valid ? writerTasks(row.task) : [];
    });
  }
  async function submit(input: WriterAnswer) {
    if (!vault) unavailable();
    return access("spend.write", async (tx) => {
      const [row] = await tx
        .select()
        .from(runs)
        .where(and(active, eq(runs.status, "waiting"), isNotNull(runs.task)))
        .for("update");
      if (!row?.task || Date.parse(row.task.expiresAt) <= Date.now()) changed();
      const pending = writerTasks(row.task).find((t) => t.id === input.id);
      if (!pending || Date.parse(pending.expiresAt) <= Date.now()) changed();
      await authorizeArticle(tx, scope, row, vault, actor.id).catch(() =>
        unavailable(),
      );
      return articleTaskAnswer(tx, scope, row, pending, input.text);
    });
  }
  return {
    dashboard,
    library,
    history,
    detail,
    trace: (id: string, query: TraceQuery) =>
      access("spend.read", async (tx) => {
        const { site } = await researchSite(tx, scope);
        return articleTrace(
          { tx, scope, requester: actor.id },
          id,
          query,
          required(site).url,
        );
      }),
    livePreview,
    pageHistory,
    outline,
    performance,
    performanceState,
    change,
    tasks,
    submit,
    pending,
  };
}
