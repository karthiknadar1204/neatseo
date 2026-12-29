import {
  contextRoutes,
  selectContext,
  type Selection,
} from "./context-selection";
import { hasDestination } from "./native-plan";
import { researchSite } from "./research-site";
import { availableIdea, readIdeas } from "./content-store";
import { deployments } from "./action-schema";
import { pageKey } from "./search-history";
import { searchContext } from "./search-dashboard";
import { createHash } from "node:crypto";
import { and, eq, desc, inArray, gte, lte, sql } from "drizzle-orm";
import {
  keywordLocations,
  type ResearchDashboard,
  type ResearchSchedule,
} from "@repo/contracts";
import { prompts, revisions } from "./library-schema";
import { executionPlan } from "./automation";
import { searchDaily } from "./google-schema";
import { day, type Market } from "./keyword-rules";
import { keywordTasks } from "./keyword-schema";
import { keywordAccount, inMarket } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { researchRuns, type ResearchRun } from "./research-schema";
import { projects } from "./workspace-schema";
import { WorkspaceError, type Tx } from "./tenant";
import {
  backlogTarget,
  targetApprovedIdeas,
  normalizeKeyword,
  openCluster,
  type ResearchHistory,
  type ResearchProfile,
  type SearchDay,
} from "./research-choices";
import { type BackoffState, nextBackoffState } from "./research-engine-policy";

export type ResearchInput = {
  visibility?: import("@repo/contracts").VisibilityInsight[];
  business?: Selection;
  authorization: string;
  market: Market;
  profile: ResearchProfile;
  projectCreated: string;
  history: ResearchHistory;
  recent: { keyword: string; createdAt: string }[];
  open: string[];
  pillar: string | null;
  stats: {
    approved: number;
    total: number;
    searchTotal?: number;
    fromSearch: number;
  };
  articlesPerWeek: number;
  dead: string[];
  backoff: BackoffState;
  indexedCount: number;
  lastRating?: number | null;
};
export const initialResearch: ResearchSchedule = {
  enabled: false,
  policy: "default",
  articlesPerWeek: 1,
};

async function demand(tx: Tx, scope: ProviderScope, linkId: string, now: Date) {
  const rows = await tx
    .select({
      date: searchDaily.date,
      key: searchDaily.key,
      report: searchDaily.report,
      impressions: searchDaily.impressions,
      position: searchDaily.position,
    })
    .from(searchDaily)
    .where(
      and(
        matches(scope, searchDaily),
        eq(searchDaily.linkId, linkId),
        eq(searchDaily.published, true),
        inArray(searchDaily.report, ["queries", "totals"]),
        gte(
          searchDaily.date,
          new Date(+now - 28 * day).toISOString().slice(0, 10),
        ),
        lte(searchDaily.date, now.toISOString().slice(0, 10)),
      ),
    )
    .orderBy(
      desc(searchDaily.date),
      desc(searchDaily.impressions),
      searchDaily.key,
    );
  const byDay = new Map<string, SearchDay>();
  for (const row of rows) {
    const entry = byDay.get(row.date) ?? {
      date: row.date,
      queries: [] as SearchDay["queries"],
    };
    if (row.report === "queries" && row.key)
      entry.queries.push({
        query: row.key,
        impressions: row.impressions,
        position: row.position ?? 100,
      });
    byDay.set(row.date, entry);
  }
  return [...byDay.values()];
}

async function buyerQuestions(tx: Tx, scope: ProviderScope, market: Market) {
  const region = keywordLocations[market.country];
  const rows = await tx
    .select({ text: sql<string>`${revisions.data}->>'text'` })
    .from(prompts)
    .innerJoin(
      revisions,
      and(
        matches(scope, revisions),
        eq(prompts.id, revisions.promptId),
        eq(prompts.revision, revisions.revision),
      ),
    )
    .where(
      and(
        matches(scope, prompts),
        eq(prompts.status, "approved"),
        sql`lower(split_part(${revisions.data}->>'language','-',1))=${market.language}`,
        inArray(sql`lower(${revisions.data}->>'market')`, [
          market.country.toLowerCase(),
          region.country,
          region.label.toLowerCase(),
        ]),
      ),
    )
    .orderBy(desc(prompts.createdAt), prompts.id)
    .limit(10);
  return rows.map((r) => r.text);
}

async function indexedPublications(
  tx: Tx,
  scope: ProviderScope,
  context: Awaited<ReturnType<typeof searchContext>> | null,
) {
  const indexed = new Map<string, number>();
  let managed = 0;
  for (const article of context?.articles ?? []) {
    const key = pageKey(article.page);
    if (key && context?.managed.has(key)) {
      if (
        article.publishedAt &&
        article.indexedAt &&
        Date.parse(article.indexedAt) >= Date.parse(article.publishedAt)
      )
        managed++;
      continue;
    }
    if (key && article.indexedAt)
      indexed.set(key, Date.parse(article.indexedAt));
  }
  if (!indexed.size) return managed;
  const verified = await tx
    .select({
      url: deployments.url,
      publishedAt: deployments.publishedAt,
      proof: deployments.proof,
    })
    .from(deployments)
    .where(
      and(
        matches(scope, deployments),
        sql`(${deployments.proof}->>'newPage'='true' OR ${deployments.proof}->>'rollback'='true')`,
      ),
    )
    .orderBy(desc(deployments.verifiedAt), desc(deployments.id));
  return managed + countIndexedPublications(indexed, verified);
}

export function countIndexedPublications(
  indexed: Map<string, number>,
  newestFirst: {
    url: string;
    publishedAt: Date;
    proof: { newPage: boolean; rollback: boolean; afterHash: string };
  }[],
) {
  const seen = new Set<string>();
  let count = 0;
  for (const row of newestFirst) {
    const key = pageKey(row.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const indexedAt = indexed.get(key);
    if (
      row.proof.newPage &&
      !row.proof.rollback &&
      row.proof.afterHash &&
      indexedAt !== undefined &&
      indexedAt >= +row.publishedAt
    )
      count++;
  }
  return count;
}

async function keywordMetrics(
  tx: Tx,
  scope: ProviderScope,
  market: Market,
  domain: string,
  now: Date,
) {
  const rows = await tx.execute<{
    keyword: string;
    volume: number | null;
    difficulty: number | null;
    intent: string | null;
  }>(sql`
    select metric->>'keyword' as keyword,
      (array_agg((metric->>'volume')::int order by ${keywordTasks.settledAt} desc, ${keywordTasks.id}) filter (where metric->>'volume' is not null))[1] as volume,
      (array_agg((metric->>'difficulty')::float order by ${keywordTasks.settledAt} desc, ${keywordTasks.id}) filter (where metric->>'difficulty' is not null))[1] as difficulty,
      (array_agg(trim(metric->>'intent') order by ${keywordTasks.settledAt} desc, ${keywordTasks.id}) filter (where trim(metric->>'intent') <> ''))[1] as intent
    from ${keywordTasks} cross join lateral jsonb_array_elements(${keywordTasks.response}->'metrics') as metric
    where ${inMarket(scope, market, domain)} and ${keywordTasks.status}='complete'
    and ${keywordTasks.settledAt}>=${new Date(+now - 30 * day)}
    group by metric->>'keyword'`);
  return new Map(rows.rows.map((row) => [row.keyword, row]));
}

export async function researchAuthorization(
  tx: Tx,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const account = await keywordAccount(tx, scope, vault);
  const plan = async (role: "researcher" | "judge") =>
    executionPlan(tx, scope, role).catch((error) => {
      if (error instanceof WorkspaceError) return null;
      throw error;
    });
  const researcher = await plan("researcher"),
    judge = await plan("judge");
  const authorization = createHash("sha256")
    .update(JSON.stringify([account?.id, account?.version, researcher, judge]))
    .digest("hex");
  return {
    data: !!account,
    models: !!researcher && !!judge,
    authorization,
    routes: contextRoutes([researcher, judge]),
  };
}
async function previous(
  tx: Tx,
  scope: ProviderScope,
  url: string,
  market: Market,
  now: Date,
) {
  const rows = await tx
    .select({
      createdAt: researchRuns.createdAt,
      id: researchRuns.id,
      request: researchRuns.request,
      candidates: sql<
        string[]
      >`(select coalesce(jsonb_agg(c->>'keyword'),'[]'::jsonb) from jsonb_array_elements(${researchRuns.result}->'candidates') c where c->>'source'='discovery' and c->>'status' in ('approved','pending'))`,
      dead: sql<string[]>`${researchRuns.result}->'deadSeeds'`,
      ran: sql<boolean>`${researchRuns.status}='completed' and ${researchRuns.result}->>'engine' is not null`,
    })
    .from(researchRuns)
    .where(
      and(
        matches(scope, researchRuns),
        sql`(${researchRuns.request}->>'scheduled'='true' or (${researchRuns.status} in ('completed','skipped') and ${researchRuns.result} is not null))`,
        sql`${researchRuns.input}->'market'->>'country'=${market.country} and ${researchRuns.input}->'market'->>'language'=${market.language}`,
        sql`${researchRuns.request}->>'shadow'='false' and ${researchRuns.input}->'profile'->>'url'=${url}`,
      ),
    )
    .orderBy(desc(researchRuns.createdAt), desc(researchRuns.id));
  let backoff: BackoffState = {
    recent_added: [],
    research_backoff_until: null,
  };
  const ideas = await readIdeas(tx, scope, url);
  const saved = new Set(
    ideas
      .filter((i) => i.source === "discovery" && i.runId)
      .map((i) => i.runId + i.keyword),
  );
  let emptyDefaults = 0;
  const dead = new Set<string>();
  for (const row of [...rows].reverse()) {
    if (row.request.policy === "v2" && row.request.scheduled) emptyDefaults = 0;
    if (!row.ran) continue;
    const admitted = new Set(
      row.candidates
        .map(normalizeKeyword)
        .filter((keyword) => saved.has(row.id + keyword)),
    );
    backoff = nextBackoffState(backoff, admitted.size, row.createdAt);
    if (row.request.policy === "default")
      emptyDefaults = admitted.size ? 0 : emptyDefaults + 1;
    if (+now - +row.createdAt <= 30 * day)
      for (const seed of row.dead ?? []) dead.add(seed);
  }
  return {
    ideas,
    backoff,
    dead: [...dead],
    latest: rows[0]?.createdAt,
    exhausted: emptyDefaults >= 2,
  };
}
export async function researchInput(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  vault: string | undefined,
  now: Date,
) {
  const { site, shared, current, market, profile, prefs, stored } =
    await researchSite(tx, scope);
  const [project] = await tx
    .select({ createdAt: projects.createdAt })
    .from(projects)
    .where(
      and(
        eq(projects.id, scope.projectId),
        eq(projects.workspaceId, scope.workspaceId),
      ),
    );
  const domain = (site ?? shared)?.hostname.replace(/^www\./, "") ?? "";
  const settings = stored?.research ?? initialResearch;
  const keys = await researchAuthorization(tx, scope, vault);
  const { ideas, backoff, dead, latest, exhausted } = await previous(
    tx,
    scope,
    site?.url ?? shared?.url ?? "",
    market,
    now,
  );
  const live = ideas.filter((i) =>
    availableIdea(i, settings.blockedTopics ?? []),
  );
  const approved = live.filter((i) => i.status === "approved");
  const escalate = settings.policy === "default" && exhausted && !live.length;
  const drained =
    !live.length &&
    !!latest &&
    ideas.some((i) => i.status === "published" && i.changedAt > latest);
  const refillPolicy = {
    policy: escalate ? "v2" : settings.policy,
    immediate: drained || escalate,
  } satisfies { policy: ResearchSchedule["policy"]; immediate: boolean };
  const history = ideas.filter(
    (i) => !["rejected", "checking", "failed"].includes(i.status),
  );
  const classified = history.filter((i) => i.status !== "parked");
  const established = classified.filter((i) => i.status !== "pending");
  const searchHistory = history.slice(0, 1000);
  const context = site ? await searchContext(tx, scope) : null;
  const search = context?.link
    ? await demand(tx, scope, context.link.id, now)
    : [];
  const [strength] = await tx
    .select({
      rating: sql<number>`(${keywordTasks.response}->'strength'->>'rating')::float`,
    })
    .from(keywordTasks)
    .where(
      and(
        inMarket(scope, market, domain),
        eq(keywordTasks.status, "complete"),
        sql`${keywordTasks.input}->>'operation'='domain' and ${keywordTasks.response}->'strength'->>'rating' is not null`,
      ),
    )
    .orderBy(desc(keywordTasks.settledAt))
    .limit(1);
  const known = await keywordMetrics(tx, scope, market, domain, now);
  const measurements = (stored?.tracked ?? []).map((t) => {
    const metric = known.get(t.keyword);
    return {
      keyword: t.keyword,
      volume: metric?.volume ?? t.reported?.volume ?? null,
      difficulty: metric?.difficulty ?? t.reported?.kd ?? null,
      intent: metric?.intent ?? t.reported?.intent ?? null,
    };
  });
  const tracked = measurements
    .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1))
    .map((t) => t.keyword);
  const pages =
    current?.snapshot?.pages.map((p) => ({
      url: p.url,
      title: p.title,
      keywords: p.headings,
    })) ?? [];
  const scanned = new Set(pages.map((p) => pageKey(p.url)));
  for (const article of context?.articles ?? []) {
    const key = pageKey(article.page);
    if (key && context?.managed.has(key) && !scanned.has(key))
      pages.push({
        url: article.page,
        title: article.title ?? null,
        keywords: article.keyword ? [article.keyword] : [],
      });
  }
  const common: string[] = [];
  if (!site) common.push("Verify the project website.");
  if (!profile || !prefs?.description)
    common.push("Complete the website profile.");
  if (!pages.length)
    common.push("Scan the website to identify existing topics.");
  if (
    prefs &&
    (prefs.country !== market.country || prefs.language !== market.language)
  )
    common.push("Select a supported research market.");
  if (!keys.data) common.push("Connect a verified DataForSEO account.");
  if (!keys.models)
    common.push("Connect models for research and qualification.");
  const repo = site?.setup?.repository;
  const review = site?.setup?.repositoryReview;
  const inspection = review?.inspection;
  const blockers = [...common];
  if (!repo?.canPublish || repo.ownerId !== actorId)
    blockers.push("Connect a writable GitHub repository.");
  else if (
    site?.setup?.githubJob ||
    review?.verdict !== "match" ||
    !inspection ||
    inspection.identity.verdict !== "match" ||
    inspection.site !== site?.url ||
    inspection.sha !== repo.sha ||
    inspection.proposal ||
    inspection.preview?.status !== "complete"
  )
    blockers.push("Verify that the GitHub repository builds this website.");
  else if (
    inspection.implementation &&
    !hasDestination(inspection.implementation)
  )
    blockers.push(
      "Choose a verified article folder and route in website setup.",
    );
  const { articlesPerWeek } = settings;
  const readiness: ResearchDashboard["readiness"] = {
    ...market,
    blockers,
    comparisonBlockers: common,
    pages: pages.length,
    tracked: tracked.length,
    rejected: ideas.filter((i) => i.status === "rejected").length,
    measured: known.size,
    approved: approved.length,
    target: targetApprovedIdeas(articlesPerWeek),
    inventory: live.length,
    backlog: backlogTarget(articlesPerWeek),
    searchDays: search.length,
    backoffUntil: backoff.research_backoff_until,
  };
  const business =
    profile && prefs && keys.routes.length
      ? await selectContext(
          tx,
          scope,
          {
            text: [
              prefs.company,
              prefs.priority?.text,
              ...profile.offerings,
              profile.audience,
              ...profile.categories,
              ...profile.tags,
              prefs.description,
            ].join(" "),
            market,
            at: now,
          },
          keys.routes,
        )
      : undefined;
  const input: ResearchInput | null =
    !site || !profile || !prefs || !project
      ? null
      : {
          authorization: keys.authorization,
          ...(business?.facts.length && { business }),
          lastRating: strength?.rating ?? null,
          market,
          projectCreated: project.createdAt.toISOString(),
          profile: {
            ...(prefs.priority && { priority: prefs.priority }),
            disabledTypes: prefs.disabledTypes,
            buyerQuestions: await buyerQuestions(tx, scope, market),
            name: prefs.company,
            domain,
            url: site.url,
            about: prefs.description,
            tagline: profile.tagline,
            details: [
              profile.long,
              profile.audience,
              ...profile.problems,
              ...profile.differentiators,
            ]
              .filter(Boolean)
              .join("\n"),
            categories: profile.categories,
            tags: profile.tags,
            capabilities: [
              ...new Set([
                ...profile.offerings,
                ...prefs.ownerFacts,
                ...(business?.facts.map((f) => f.text) ?? []),
              ]),
            ],
            market: market.country,
            language: market.language,
            blockedTopics: settings.blockedTopics ?? [],
          },
          history: {
            pages,
            tracked,
            search,
            topics: ideas
              .filter((i) => i.status !== "failed" && i.status !== "checking")
              .slice(0, 2000)
              .map((i) => ({
                keyword: i.keyword,
                title: i.title,
                ...(i.status === "published" && { published: true }),
                ...(i.status !== "published" &&
                  i.status !== "rejected" && {
                    target:
                      i.verification?.target ??
                      i.verification?.improvement?.url,
                  }),
              })),
            approved: [...established]
              .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1))
              .map((i) => i.keyword),
            rejected: ideas
              .filter((i) => i.status === "rejected")
              .slice(0, 25)
              .map(({ keyword, reason, rationale }) => ({
                keyword,
                reason: reason ?? rationale ?? "Rejected",
              })),
          },
          recent: history.slice(0, 10).map(({ keyword, createdAt }) => ({
            keyword,
            createdAt: createdAt.toISOString(),
          })),
          open: [
            ...new Set(
              classified
                .slice(0, 500)
                .flatMap((r) => (r.cluster ? [r.cluster] : [])),
            ),
          ],
          pillar: openCluster(established.map((r) => r.cluster)),
          stats: {
            approved: approved.length,
            total: live.length,
            searchTotal: searchHistory.length,
            fromSearch: searchHistory.filter((i) => i.source === "search")
              .length,
          },
          articlesPerWeek,
          backoff,
          dead,
          indexedCount: await indexedPublications(tx, scope, context),
        };
  return {
    input,
    site,
    shared,
    current,
    authorization: keys,
    measurements,
    ideas,
    readiness,
    settings,
    stored,
    latest,
    refillPolicy,
    market,
  };
}

export function researchSettingsChanged(
  row: ResearchRun,
  current: Awaited<ReturnType<typeof researchInput>>,
  actorId: string,
) {
  const { input, readiness, settings } = current;
  const blocked = row.request.shadow
    ? readiness.comparisonBlockers
    : readiness.blockers;
  return (
    !input ||
    blocked.length > 0 ||
    actorId !== row.requesterId ||
    input.profile.url !== row.input.profile.url ||
    input.profile.priority?.kind !== row.input.profile.priority?.kind ||
    input.profile.priority?.text !== row.input.profile.priority?.text ||
    JSON.stringify(input.profile.disabledTypes ?? []) !==
      JSON.stringify(row.input.profile.disabledTypes ?? []) ||
    input.authorization !== row.input.authorization ||
    JSON.stringify(input.profile.blockedTopics) !==
      JSON.stringify(row.input.profile.blockedTopics) ||
    input.market.country !== row.input.market.country ||
    input.market.language !== row.input.market.language ||
    (row.request.scheduled && !settings.enabled)
  );
}
