import { searchFilters, setupMarkets, setupProperty } from "@repo/contracts";
import {
  googleService,
  searchService,
  setupService,
  WorkspaceError,
} from "@repo/db";
import { inspectPage, rolling24 } from "@repo/google";
import { z } from "zod";
import {
  operation,
  pagination,
  slice,
  mutation,
  none,
  scope,
  type AgentContext,
} from "./agent-definition";
import { projectLiveSearch } from "./google-routes";
import { discover, googleAccess } from "./setup-google";

const urls = z.array(z.string().min(1).max(2048)).max(500).optional();
const project = ({ workspaceId, projectId }: AgentContext) => ({
  workspaceId,
  projectId,
});

export const searchOperations = [
  operation(
    "get_project_traffic",
    "Read saved GA4 sessions and outcomes by source and landing page for the selected reporting period. This excludes realtime activity.",
    z.strictObject({
      from: searchFilters.shape.from,
      to: searchFilters.shape.to,
      range: searchFilters.shape.range,
    }),
    "read",
    async (c, args) => {
      const parsed = searchFilters.safeParse(args);
      if (!parsed.success || (args.from && args.to && args.from > args.to))
        throw new WorkspaceError(400, "INVALID_INPUT");
      const store = searchService(c.database, c.actor, project(c));
      const { report } = await store.dashboard(parsed.data, rolling24);
      const { from, to } = report;
      return { from, to, data: await store.traffic(from, to) };
    },
  ),
  operation(
    "get_indexing_status",
    "Review saved Google Search Console inspection results and manual request records separately.",
    z.strictObject({ url: z.url().optional(), ...pagination }),
    "read",
    async (c, { url, ...paging }) => {
      const { rows, ...status } = await searchService(
        c.database,
        c.actor,
        project(c),
      ).indexingStatus(url);
      return { ...status, ...slice(rows, paging) };
    },
  ),
  operation(
    "inspect_indexing",
    "Read the current Google URL Inspection verdict for one website URL. This uses inspection quota and does not submit a request for indexing.",
    z.strictObject({ url: z.url().max(2048) }),
    "search",
    async (c, { url }) => {
      const service = searchService(c.database, c.actor, project(c));
      const { link } = await service.active(url);
      const result = await googleAccess(
        googleService(...scope(c), c.vaultKey),
        c.reporting,
        link.grantId,
        "search",
        false,
        (token) => inspectPage(token, link.property, url),
      );
      if ((await service.active(url)).link.id !== link.id)
        throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
      return { property: link.property, result };
    },
  ),
  operation(
    "get_live_search_performance",
    "Read the latest Search Console rolling 24-hour comparison, or pass a project page URL for final daily results and queries since publication or a specified start date. Uses Google quota and the dashboard cache.",
    z
      .strictObject({
        country: searchFilters.shape.country,
        device: searchFilters.shape.device,
        page: z.url().max(2048).optional(),
        from: searchFilters.shape.from,
      })
      .refine(({ page, from }) => !from || !!page),
    "read",
    (c, { page, ...filters }) =>
      projectLiveSearch(
        ...scope(c),
        googleService(...scope(c), c.vaultKey),
        c.reporting,
        page ?? null,
        filters,
      ),
  ),
  operation(
    "get_search_performance",
    "Read saved Search Console metrics and comparisons for the dashboard period. Supply a range or ISO dates and optionally a three-letter lowercase country and device. Select a section for paginated detail. No refresh or new search purchase.",
    z.strictObject({
      ...searchFilters.shape,
      ...pagination,
      section: z
        .enum([
          "daily",
          "queries",
          "pages",
          "pairs",
          "opportunities",
          "ranks",
          "wins",
          "releases",
          "refresh",
          "hours",
          "articles",
        ])
        .optional(),
    }),
    "read",
    async (c, { section = "daily", offset, limit, ...filters }) => {
      const query = searchFilters.safeParse(filters);
      if (!query.success) throw new WorkspaceError(400, "INVALID_INPUT");
      const data = await searchService(
        c.database,
        c.actor,
        project(c),
      ).dashboard(query.data, rolling24);
      const { rolling, analytics, hours, articles } = data;
      const {
        link,
        daily,
        queries,
        pages,
        pairs,
        opportunities,
        ranks,
        wins,
        releases,
        refresh,
        ...summary
      } = data.report;
      const rows = {
        daily,
        queries,
        pages,
        pairs,
        opportunities,
        ranks,
        wins,
        releases,
        refresh,
        hours,
        articles,
      }[section];
      return {
        report: {
          ...summary,
          link: link && {
            property: link.property,
            status: link.status,
            lastSyncedAt: link.lastSyncedAt,
            limited: link.limited,
            error: link.error,
          },
        },
        rolling,
        analytics,
        section,
        ...slice<unknown>(rows, { offset, limit }),
      };
    },
  ),
  operation(
    "get_search_settings",
    "Read the search market, supported market pairs, current property and pages waiting for a manual indexing request.",
    none,
    "search",
    async (c) => {
      const s = project(c);
      const preferences = await setupService(
        c.database,
        c.actor,
        s,
      ).preferences();
      const { report, requests } = await searchService(
        c.database,
        c.actor,
        s,
      ).dashboard({}, rolling24);
      return {
        country: preferences.country,
        language_code: preferences.language,
        markets: setupMarkets,
        gsc_site_url: report.link?.property.id ?? null,
        requests,
      };
    },
  ),
  mutation(
    "set_market",
    "Change the project search market after confirmation. Use a location and language from get_search_settings.",
    z.strictObject({
      location_code: z.int(),
      language_code: z.string().min(2).max(5),
      confirm: z.literal(true),
    }),
    "search",
    async (c, { location_code, language_code }) => {
      const market = setupMarkets.find(
        (m) =>
          m.locationCode === location_code &&
          m.languages.includes(language_code),
      );
      if (!market) throw new WorkspaceError(400, "SETUP_MARKET");
      await setupService(c.database, c.actor, project(c)).edit({
        country: market.country,
        language: language_code,
      });
      return { project: c.projectId, location_code, language_code };
    },
  ),
  mutation(
    "set_gsc_property",
    "Switch this project's Search Console property on its connected Google account. Use the exact property URL or sc-domain identifier. Confirm the change with the owner first.",
    z.strictObject({
      site_url: z.string().min(1).max(2048),
      confirm: z.literal(true),
    }),
    "search",
    async (c, { site_url }) => {
      const store = googleService(...scope(c), c.vaultKey);
      const { site } = await setupService(
        c.database,
        c.actor,
        project(c),
      ).current();
      const { grants, links } = await store.status();
      const active = links.find((l) => l.property.service === "search");
      const usable = grants.filter(
        (g) =>
          g.services.includes("search") &&
          !g.reconnect &&
          (!active || g.id === active.grantId),
      );
      if (!usable.length) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      if (usable.length > 1)
        throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
      const grant = usable[0]!;
      const list = await discover(store, c.reporting, grant.id, "search", true);
      const property = list.find(
        (p) => p.id === site_url && setupProperty(site, p),
      );
      if (!property) throw new WorkspaceError(403, "GOOGLE_FORBIDDEN");
      if (active?.property.id !== site_url)
        await store.link(
          grant.id,
          property,
          active ? { confirmedLinkId: active.id } : undefined,
        );
      return { project: c.projectId, gsc_site_url: site_url };
    },
  ),
  mutation(
    "mark_indexing_requested",
    "Record completed manual Search Console requests and pages already seen on Google. This never submits URLs or changes Google's inspection verdict. Omit pages skipped because of quota.",
    z.strictObject({
      requested_urls: urls,
      already_indexed_urls: urls,
      confirm: z.literal(true),
    }),
    "search",
    async (c, args) => {
      const requested = [...new Set(args.requested_urls)];
      const indexed = [...new Set(args.already_indexed_urls)];
      const pages = [...requested, ...indexed];
      if (!pages.length || new Set(pages).size !== pages.length)
        throw new WorkspaceError(400, "INVALID_INPUT");
      const marked = await searchService(
        c.database,
        c.actor,
        project(c),
      ).markMany(pages);
      return {
        requested_marked: requested.filter((u) => marked.has(u)),
        already_indexed_marked: indexed.filter((u) => marked.has(u)),
        unknown_urls: pages.filter((u) => !marked.has(u)),
      };
    },
  ),
];
