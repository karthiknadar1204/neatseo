import {
  overviewPeriods,
  type ContentOverview,
  type OverviewPost,
  type OverviewSite,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { searchDaily } from "./google-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { researchRuns } from "./research-schema";
import { searchContext } from "./search-dashboard";
import { pageKey, earlier } from "./search-history";
import { searchTotals } from "./search-report";
import { overviewActivity } from "./content-activity";
import { setupSnapshot } from "./setup";
import { challenges, siteProfiles } from "./site-schema";
import type { Tx } from "./tenant";

export type OverviewServices = {
  githubConfigured: boolean;
  workflowsReady: boolean;
};

type Context = Awaited<ReturnType<typeof searchContext>>;

async function setupSummary(
  tx: Tx,
  scope: ProviderScope,
  owner: string,
  url: string,
  services: OverviewServices,
): Promise<OverviewSite | null> {
  const [profile] = await tx
    .select()
    .from(siteProfiles)
    .where(and(matches(scope, siteProfiles), eq(siteProfiles.url, url)));
  if (!profile) return null;
  const repository = profile.setup?.repository;
  const {
    verified,
    inspection,
    inventory,
    github,
    launch,
    active,
    providers,
    google,
  } = await setupSnapshot(
    tx,
    scope,
    profile,
    {
      github: !repository
        ? "missing"
        : !services.githubConfigured
          ? "disabled"
          : repository.canPublish
            ? "ready"
            : "read_only",
      available: services.workflowsReady,
    },
    owner,
  );
  const r = researchRuns;
  const [last] = await tx
    .select({
      status: r.status,
      step: r.step,
      reason: r.reason,
      nextAt: r.nextAt,
      createdAt: r.createdAt,
    })
    .from(r)
    .where(and(matches(scope, r), sql`${r.input}#>>'{profile,url}'=${url}`))
    .orderBy(desc(r.createdAt), desc(r.id))
    .limit(1);
  return {
    verified,
    inspection,
    inventory,
    github,
    launch,
    active,
    providers,
    google,
    research: last
      ? {
          ...last,
          createdAt: last.createdAt.toISOString(),
          nextAt:
            last.status === "queued"
              ? (last.nextAt?.toISOString() ?? null)
              : null,
        }
      : null,
  };
}

async function topPosts(
  tx: Tx,
  context: Context,
  through: string,
): Promise<ContentOverview["posts"]> {
  const { articles, releases, link } = context;
  if (!link || !articles.length) return {};
  const known = new Map(articles.map((a) => [pageKey(a.page), a]));
  const byPage = new Map(releases.map((r) => [pageKey(r.page), r.id]));
  const days = overviewPeriods.map((p) =>
    p === "all" ? null : earlier(through, p - 1),
  );
  const periods = sql.join(
    days.map((d, i) => sql`(${i}::int, ${d}::date)`),
    sql`,`,
  );
  const { rows } = await tx.execute<{
    period: number;
    page: string;
    clicks: number;
    impressions: number;
  }>(sql`
    select periods.period, split_part(split_part(s.key,'?',1),'#',1) as page,
      sum(s.clicks)::float8 as clicks, sum(s.impressions)::float8 as impressions
    from ${searchDaily} s join (values ${periods}) as periods(period, first_day)
      on periods.first_day is null or s.date >= periods.first_day
    where s.link_id=${link.id} and s.report='pages' and s.published and s.date<=${through}
    group by 1,2 having sum(s.impressions)>0 or sum(s.clicks)>0
  `);
  const posts: ContentOverview["posts"] = {};
  for (const [i, period] of overviewPeriods.entries()) {
    const totals = new Map<string, OverviewPost>();
    for (const row of rows) {
      if (row.period !== i) continue;
      const key = pageKey(row.page);
      if (!key) continue;
      const article = known.get(key);
      if (!article) continue;
      const entry = totals.get(key) ?? {
        id: byPage.get(key) ?? null,
        title: article.title || article.keyword || article.page,
        page: article.page,
        clicks: 0,
        impressions: 0,
      };
      entry.clicks += row.clicks;
      entry.impressions += row.impressions;
      totals.set(key, entry);
    }
    posts[period] = [...totals.values()]
      .sort(
        (a, b) =>
          b.clicks - a.clicks ||
          b.impressions - a.impressions ||
          a.page.localeCompare(b.page),
      )
      .slice(0, 20);
  }
  return posts;
}

export async function readOverview(
  tx: Tx,
  scope: ProviderScope,
  owner: string | null,
  services: OverviewServices,
): Promise<ContentOverview> {
  const context = await searchContext(tx, scope);
  const { url, verified, link, releases } = context;
  if (!url) return { site: null, seo: null, posts: {}, activity: [] };
  const site = owner
    ? await setupSummary(tx, scope, owner, url, services)
    : null;
  const [proof] = verified
    ? await tx
        .select({ at: challenges.verifiedAt })
        .from(challenges)
        .where(
          and(
            matches(scope, challenges),
            eq(challenges.hostname, new URL(url).hostname),
          ),
        )
    : [];
  const daily = link ? await searchTotals(tx, link.id) : [];
  const through = daily.at(-1)?.date;
  return {
    site,
    activity: await overviewActivity(tx, scope, context, owner),
    seo: {
      verified,
      connectedAt: proof?.at?.toISOString() ?? null,
      link: link
        ? {
            status: link.status,
            error: link.error,
            lastSyncedAt: link.lastSyncedAt,
          }
        : null,
      daily,
      releases: releases.map(({ page: _page, ...release }) => release),
    },
    posts: through ? await topPosts(tx, context, through) : {},
  };
}
