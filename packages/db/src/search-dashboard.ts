import {
  can,
  googleMatch,
  setupProperty,
  type CurrentUser,
  type CrawlPage,
  type GoogleLink,
  type LivePublication,
  type OverviewSeo,
  type SearchFilters,
  type SearchEvidenceFilters,
  type SearchDashboard,
  type SearchArticle,
  type SearchRolling,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { propertyLinks } from "./google-schema";
import { readGoogleLinks } from "./google-service";
import { matches, type ProviderScope } from "./provider-targets";
import { projects } from "./workspace-schema";
import { siteProfiles } from "./site-schema";
import { inventories } from "./inventory-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { day, pageKey, sitePage } from "./search-history";
import { loadSearch } from "./search-report";
import { readSearchEvidence, type ReferralSource } from "./search-evidence";
import { analyticsRows, landingPage } from "./google-report";
import { organicTraffic } from "./organic-traffic";

type Hours = SearchDashboard["hours"];
type Connection = Awaited<ReturnType<typeof context>>;
function publicationDate(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : new Date(value).toISOString();
}

async function context(tx: Tx, scope: ProviderScope) {
  const managed = new Set<string>();
  const inspections = new Map<
    string,
    Pick<LivePublication["indexing"], "checkedAt" | "status">
  >();
  const releases: (OverviewSeo["releases"][number] & { page: string })[] = [];
  const [site] = await tx
    .select({
      url: siteProfiles.url,
      verified: sql<boolean>`neatseo.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
    })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  if (!site) {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, scope.workspaceId),
          eq(projects.id, scope.projectId),
        ),
      );
    required(project);
    return {
      managed,
      inspections,
      releases,
      link: null,
      analytics: undefined,
      verified: false,
      url: "",
      articles: [],
      indexing: null,
      requested: {},
    };
  }
  const { url, verified } = site;
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  const link =
    links.find(
      (l) => l.property.service === "search" && setupProperty(url, l.property),
    ) ?? null;
  const analytics = links.find(
    (l) => l.property.service === "analytics" && googleMatch(url, l.property),
  );
  const [record] = link
    ? await tx
        .select({ indexing: propertyLinks.indexing })
        .from(propertyLinks)
        .where(
          and(matches(scope, propertyLinks), eq(propertyLinks.id, link.id)),
        )
    : [];
  const indexing = record?.indexing?.state ?? null;
  for (const row of indexing?.pages ?? []) {
    const key = pageKey(row.page);
    if (key)
      inspections.set(key, {
        checkedAt: row.checkedAt,
        status: row.error
          ? "failed"
          : row.verdict === "PASS"
            ? "indexed"
            : row.verdict === "FAIL"
              ? "not-indexed"
              : "unknown",
      });
  }
  const requested = record?.indexing?.requested ?? {};
  const pages = verified
    ? await tx.execute<
        Pick<CrawlPage, "url" | "published" | "title" | "h1">
      >(sql`
    select p->>'url' as url,p->>'title' as title,p->>'h1' as h1,p->>'published' as published
    from ${inventories} i join site_profiles s using (workspace_id,project_id)
    cross join lateral jsonb_array_elements(i.snapshot->'pages') p
    where i.workspace_id=${scope.workspaceId} and i.project_id=${scope.projectId} and i.url=s.url and i.exclusions=s.exclusions
    and i.snapshot->>'source' is distinct from 'repo' and (p->>'exact')::boolean and p->>'purpose'='article'
  `)
    : null;
  const articles: SearchArticle[] = (pages?.rows ?? [])
    .filter((p) => sitePage(p.url, url))
    .map((p) => ({
      page: p.url,
      title: p.title ?? p.h1,
      keyword: null,
      publishedAt: publicationDate(p.published),
      indexedAt:
        indexing?.pages.find((s) => pageKey(s.page) === pageKey(p.url))
          ?.indexedAt ?? null,
    }));
  if (verified) {
    const { rows } = await tx.execute<
      SearchArticle & {
        id: string;
        checkedAt: string | null;
        status: LivePublication["indexing"]["status"] | null;
      }
    >(sql`
      select id,context#>>'{publication,live,url}' as page, plan->>'title' as title,input->>'keyword' as keyword,
        coalesce(context#>>'{publication,live,publishedAt}',context#>>'{publication,live,verifiedAt}') as "publishedAt",
        context#>>'{publication,live,indexing,status}' as status, context#>>'{publication,live,indexing,checkedAt}' as "checkedAt",
        case when context#>>'{publication,live,indexing,status}'='indexed' then context#>>'{publication,live,indexing,checkedAt}' end as "indexedAt"
      from article_runs where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
        and input#>>'{profile,url}'=${url} and context#>>'{publication,live,status}'='live'
        and context#>>'{publication,view,status}'='merged' and context#>>'{publication,live,verifiedAt}' is not null
      order by context#>>'{publication,live,verifiedAt}' desc`);
    for (const row of rows) {
      const key = pageKey(row.page);
      if (!key || !sitePage(row.page, url)) continue;
      managed.add(key);
      if (
        row.checkedAt &&
        row.status &&
        row.checkedAt > (inspections.get(key)?.checkedAt ?? "")
      )
        inspections.set(key, { checkedAt: row.checkedAt, status: row.status });
      if (!row.publishedAt) continue;
      const indexedAt =
        row.indexedAt ??
        indexing?.pages.find((p) => pageKey(p.page) === key)?.indexedAt;
      releases.push({
        id: row.id,
        page: row.page,
        title: row.title || row.keyword || row.page,
        publishedAt: row.publishedAt,
        indexedAt:
          indexedAt && Date.parse(indexedAt) >= Date.parse(row.publishedAt)
            ? indexedAt
            : null,
      });
    }
    const found = new Map<string, SearchArticle>();
    for (const page of [...rows, ...articles]) {
      const key = pageKey(page.page);
      if (!key || !sitePage(page.page, url)) continue;
      const existing = found.get(key);
      if (existing) existing.indexedAt ??= page.indexedAt;
      else {
        const { page: url, title, keyword, publishedAt, indexedAt } = page;
        found.set(key, {
          ...(page.id && { id: page.id }),
          page: url,
          title,
          keyword,
          publishedAt,
          indexedAt,
        });
      }
    }
    articles.splice(0, articles.length, ...found.values());
  }
  return {
    link,
    analytics,
    verified,
    url,
    articles,
    indexing,
    requested,
    managed,
    inspections,
    releases,
  };
}

export function pendingRequests(
  {
    articles,
    link,
    requested,
  }: Pick<Connection, "articles" | "link" | "requested">,
  now: number,
) {
  if (!link || link.error === "forbidden" || link.error === "reconnect")
    return [];
  return articles.flatMap(({ page, indexedAt, publishedAt }) => {
    if (
      !publishedAt ||
      requested[page] ||
      indexedAt ||
      !googleMatch(page, link.property)
    )
      return [];
    const age = now - Date.parse(publishedAt);
    if (!Number.isFinite(age) || age < 0 || age > 7 * day) return [];
    const query = new URLSearchParams({
      resource_id: link.property.id,
      id: page,
    });
    return [
      {
        page,
        inspect: "https://search.google.com/search-console/inspect?" + query,
      },
    ];
  });
}

async function hoursFor(
  tx: Tx,
  link: GoogleLink,
  now: number,
  selectedDay: string | null,
) {
  const result = await tx.execute<Hours[number]>(sql`
  select key as at,clicks::float8 as clicks,impressions::float8 as impressions,provisional
  from search_daily where link_id=${link.id} and published and report='hours'
  and (date >= ${new Date(now - 14 * day).toISOString().slice(0, 10)} or date=${selectedDay}::date) order by key::timestamptz
 `);
  return result.rows;
}

export function searchService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { scoped } = tenant(database, actor);
  const { workspaceId, projectId } = scope;
  function dashboard(
    filters: SearchFilters,
    rolling24: (hours: Hours, now: number) => SearchRolling,
  ): Promise<SearchDashboard> {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const state = await context(tx, scope);
      const { link, url, indexing, requested, articles, analytics } = state;
      const now = Date.now();
      const hours =
        link && !filters.country && !filters.device
          ? await hoursFor(
              tx,
              link,
              now,
              filters.from && (!filters.to || filters.from === filters.to)
                ? filters.from
                : null,
            )
          : [];
      const rolling = hours.length ? rolling24(hours, now) : null;
      const report = await loadSearch(
        tx,
        scope,
        url,
        link,
        filters,
        articles,
        new Date(now).toISOString(),
        rolling?.current.impressions ?? 0,
        analytics,
      );
      const traffic = await organicTraffic(tx, scope, analytics, report, null);
      return {
        analytics: analytics
          ? {
              property: analytics.property,
              status: analytics.status,
              limited: analytics.limited,
              lastSyncedAt: analytics.lastSyncedAt,
              days: traffic.days,
              organicSessions: traffic.siteOrganicSessions,
            }
          : null,
        report: url ? report : { ...report, road: null },
        manage: can(role, "connections.manage"),
        rolling,
        hours,
        indexing,
        requested,
        articles,
        requests: pendingRequests(state, now),
      };
    });
  }
  function active(page: string | null) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "connections.manage");
      const { url, link, articles } = await context(tx, scope);
      if (!link || link.error === "forbidden" || link.error === "reconnect")
        throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      if (
        page !== null &&
        (!sitePage(page, url) || !googleMatch(page, link.property))
      )
        throw new WorkspaceError(400, "INVALID_INPUT");
      const article = articles.find(
        (a) => page && pageKey(a.page) === pageKey(page),
      );
      return { link, published: article?.publishedAt ?? null };
    });
  }
  function markMany(pages: string[], pendingLink?: string) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "connections.manage");
      const state = await context(tx, scope);
      if (
        !state.link ||
        !state.verified ||
        (pendingLink &&
          (pendingLink !== state.link.id ||
            !pendingRequests(state, Date.now()).some(
              (r) => r.page === pages[0],
            )))
      )
        throw new WorkspaceError(409, "INDEX_REQUEST_UNAVAILABLE");
      const recorded = new Set(state.articles.map((a) => a.page));
      const urls = pages.filter(
        (page) => recorded.has(page) && googleMatch(page, state.link!.property),
      );
      if (!urls.length) return new Set<string>();
      const { rows } = await tx.execute<{ marked: string[] | null }>(
        sql`select neatseo.note_index_requests(${state.link.id},${sql.param(urls)}::text[]) as marked`,
      );
      if (!rows[0]?.marked)
        throw new WorkspaceError(409, "INDEX_REQUEST_UNAVAILABLE");
      return new Set(rows[0].marked);
    });
  }
  async function mark(linkId: string, page: string) {
    if (!(await markMany([page], linkId)).has(page))
      throw new WorkspaceError(409, "INDEX_REQUEST_UNAVAILABLE");
  }
  function visibility(
    filters: SearchEvidenceFilters,
    referralSource: ReferralSource,
  ) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      return readSearchEvidence(tx, scope, filters, referralSource);
    });
  }

  function traffic(from: string, to: string) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const { analytics } = await context(tx, scope);
      if (!analytics) return null;
      const period = {
        from,
        to,
        days: 1 + (Date.parse(to) - Date.parse(from)) / day,
      };
      const organic = await organicTraffic(tx, scope, analytics, period, null);
      const rows = await analyticsRows(tx, scope, analytics, period);
      const totals = rows.find(
        (row) => row.source === null && row.key === null,
      );
      const byPage = rows.flatMap(
        ({ key, source, sessions, keyEvents, purchases, signups }) =>
          key !== null && source === null
            ? [
                {
                  page: landingPage(key, analytics.property.siteUrl),
                  sessions,
                  keyEvents,
                  purchases,
                  signups,
                },
              ]
            : [],
      );
      const bySource = rows.flatMap(
        ({ key, source, sessions, keyEvents, purchases, signups }) =>
          source !== null && key === null
            ? [
                {
                  source: source || "(not set)",
                  sessions,
                  keyEvents,
                  purchases,
                  signups,
                },
              ]
            : [],
      );
      return {
        property: analytics.property,
        status: analytics.status,
        lastSyncedAt: analytics.lastSyncedAt,
        limited: analytics.limited,
        period,
        organicSessions: organic.siteOrganicSessions,
        organicDays: organic.days,
        totals: totals
          ? {
              sessions: totals.sessions,
              keyEvents: totals.keyEvents,
              purchases: totals.purchases,
              signups: totals.signups,
            }
          : null,
        landingPages: byPage.slice(0, 500),
        referrals: bySource.slice(0, 500),
        truncated: byPage.length > 500 || bySource.length > 500,
      };
    });
  }
  function indexingStatus(page?: string) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const state = await context(tx, scope);
      const { link, url, articles, requested, inspections, indexing } = state;
      if (page && !sitePage(page, url))
        throw new WorkspaceError(400, "INVALID_INPUT");
      const pending = pendingRequests(state, Date.now());
      const rows = articles
        .filter((item) => !page || pageKey(item.page) === pageKey(page))
        .map((item) => ({
          ...item,
          manualRecordAt: requested[item.page] ?? null,
          latestCheck: inspections.get(pageKey(item.page) ?? "") ?? null,
          inspect: pending.find((p) => p.page === item.page)?.inspect ?? null,
        }));
      return {
        property: link?.property ?? null,
        lastSyncedAt: link?.lastSyncedAt ?? null,
        verified: state.verified,
        observed: indexing?.pages.length ?? 0,
        rows,
      };
    });
  }
  return {
    dashboard,
    active,
    mark,
    markMany,
    visibility,
    traffic,
    indexingStatus,
  };
}
export { context as searchContext };
