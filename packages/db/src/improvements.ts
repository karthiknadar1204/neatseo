import { changedLiveSections } from "./context-dependencies";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import {
  contentKeyword,
  type CitationBrief,
  type Improvement,
  type ImprovementReport,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { readIdeas } from "./content-store";
import {
  competition,
  contextualLink,
  describe,
  linkSources,
  reference,
  type Article,
} from "./improvement-links";
import { improvementSearch } from "./improvement-search";
import { articleSearchTerm } from "./keyword-rules";
import { binding, sourceFor, canAddLinks } from "./native-plan";
import type { ProviderScope } from "./provider-targets";
import { matchesBlockedTopic, normalizeKeyword } from "./research-choices-math";
import { researchSite } from "./research-site";
import { day, metrics, pageKey, sitePage } from "./search-history";
import { refreshCandidates } from "./search-opportunities";
import type { Tx } from "./tenant";

const hash = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
function identifier(data: unknown) {
  const key = hash(data);
  return [
    key.slice(0, 8),
    key.slice(8, 12),
    "4" + key.slice(13, 16),
    "a" + key.slice(17, 20),
    key.slice(20, 32),
  ].join("-");
}
function writable(source: ReturnType<typeof sourceFor>, url: string) {
  if (!source?.repo.canPublish)
    return "Connect the writable GitHub repository for this site.";
  const { native, site } = source;
  const path = new URL(url).pathname.replace(/\/$/, "");
  const base = new URL(site).pathname.replace(/\/$/, "");
  const relative = path.slice(base.length);
  if (
    native.forwarded.some((p) =>
      [path, relative].some(
        (v) => p === "/" || v === p || v.startsWith(p + "/"),
      ),
    )
  )
    return "This route is served outside the connected repository.";
  const route = native.articles.pattern;
  const slug = path.split("/").at(-1);
  if (
    !route?.includes("{slug}") ||
    !slug ||
    /%(?:2f|5c|00)/i.test(slug) ||
    !["markdown", "mdx", "pages", "structured"].includes(
      native.articles.kind,
    ) ||
    ![path, relative].includes(route.replace("{slug}", slug).replace(/\/$/, ""))
  )
    return "This URL is outside the repository’s editable article routes.";
  return null;
}

async function decisions(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  now: Date,
  exclude: string | null,
) {
  const ideas = await readIdeas(tx, scope, site);
  const records = await tx.execute<{
    idea: string;
    url: string | null;
    target: string | null;
    published: string | null;
    keyword: string;
  }>(sql`
    select idea_id as idea,input->>'keyword' as keyword,input->>'target' as target,
      case when context#>>'{publication,live,status}'='live' then context#>>'{publication,live,url}' end as url,
      coalesce(context#>>'{publication,live,publishedAt}',context#>>'{publication,live,verifiedAt}') as published
      from article_runs where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
      and input#>>'{profile,url}'=${site}
      order by created_at,id`);
  const live = new Map(
    records.rows.filter((r) => r.url).map((row) => [pageKey(row.url!), row]),
  );
  const runs = new Map(records.rows.map((row) => [row.idea, row]));
  const busy = new Map<string, string>();
  const keywords = new Set<string>();
  let active = 0;
  for (const idea of ideas) {
    if (idea.id === exclude) continue;
    const plan = idea.verification?.improvement;
    const run = runs.get(idea.id);
    if (idea.status === "rejected" && idea.verification?.citation && !run)
      continue;
    const target = plan?.url ?? run?.target;
    const pending = [
      "pending",
      "approved",
      "scheduled",
      "review",
      "checking",
    ].includes(idea.status);
    if (!["published", "failed", "rejected"].includes(idea.status))
      keywords.add(normalizeKeyword(idea.keyword));
    if (!target) continue;
    if (pending) active++;
    const last =
      run?.published && run.url ? Date.parse(run.published) : +idea.changedAt;
    if (!pending && +now - last >= 45 * day) continue;
    for (const url of [target, ...(plan?.related.map((r) => r.url) ?? [])]) {
      const key = pageKey(url);
      if (key && (pending || !busy.has(key)))
        busy.set(
          key,
          pending
            ? "An update for this page is already in the queue."
            : "Wait 45 days after the last decision or publication to reassess this page.",
        );
    }
  }
  return { live, busy, keywords, active };
}

export function readImprovements(tx: Tx, scope: ProviderScope, now: Date) {
  return analyze(tx, scope, now, null, null);
}

export async function refreshForRanking(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  ideaId: string,
  query: string,
) {
  const { slots, items } = await analyze(
    tx,
    scope,
    now,
    ideaId,
    normalizeKeyword(query),
  );
  return slots
    ? items.find((item) => item.kind === "refresh" && !item.blocked)
    : undefined;
}

export async function existingPageUpdate(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  ideaId: string,
  keyword: string,
  url: string,
  citation?: CitationBrief,
) {
  const report = await analyze(
    tx,
    scope,
    now,
    ideaId,
    normalizeKeyword(keyword),
    url,
    citation,
  );
  return report.items.find((item) => item.url === url && item.matchedTopic);
}

export async function revalidateImprovement(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  ideaId: string,
  plan: Improvement,
  citation?: CitationBrief,
): Promise<boolean> {
  const matchesPlan = (candidate: Improvement) =>
    !candidate.blocked &&
    candidate.id === plan.id &&
    isDeepStrictEqual(candidate, plan);
  if (plan.matchedTopic) {
    const update = await existingPageUpdate(
      tx,
      scope,
      now,
      ideaId,
      plan.keyword,
      plan.url,
      citation,
    );
    return !!update && matchesPlan(update);
  }
  const { items } = await analyze(tx, scope, now, ideaId, null);
  if (items.some(matchesPlan)) return true;
  if (plan.kind !== "refresh") return false;
  const focused = await analyze(
    tx,
    scope,
    now,
    ideaId,
    normalizeKeyword(plan.keyword),
  );
  return focused.items.some(matchesPlan);
}

async function analyze(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  exclude: string | null,
  query: string | null,
  destination?: string,
  citation?: CitationBrief,
): Promise<ImprovementReport> {
  const { site, current, stored } = await researchSite(tx, scope);
  const snapshot = current?.snapshot;
  const report: ImprovementReport = {
    scannedAt: snapshot?.at ?? null,
    pages: 0,
    articles: 0,
    searchDays: 0,
    active: 0,
    slots: 0,
    notes: [],
    items: [],
  };
  const corrections =
    site && !query
      ? await changedLiveSections(
          tx,
          scope,
          site.url,
          site.setup?.editorial?.ownerFacts ?? [],
          now,
        )
      : new Map<string, never>();
  const reason =
    "A business fact changed or lost its last approved source. Recheck the affected sections.";
  const canonical = new Set(
    snapshot?.source === "repo"
      ? []
      : snapshot?.pages.filter((p) => p.exact).map((p) => pageKey(p.url)),
  );
  for (const [key, page] of corrections) {
    if (canonical.has(key)) continue;
    report.items.push({
      id: identifier([scope.workspaceId, scope.projectId, "refresh", key]),
      ...page,
      kind: "refresh",
      contextCorrection: true,
      reason,
      links: [],
      related: [],
      blocked: "Run a live website scan before updating this page.",
      fingerprint: hash(page),
    });
  }
  if (!site || !snapshot || snapshot.source === "repo") {
    report.notes.push(
      site
        ? "Run a live website scan to check existing pages."
        : "Verify your website to check existing pages.",
    );
    return report;
  }
  const { live, busy, keywords, active } = await decisions(
    tx,
    scope,
    site.url,
    now,
    exclude,
  );
  report.active = active;
  report.slots = Math.max(0, 2 - active);
  const owner = site.setup?.repository?.ownerId;
  const source = owner ? sourceFor(site, owner) : null;
  const revision = source && binding(source);
  const pages = snapshot.pages.filter(
    (p) => p.exact && sitePage(p.url, site.url),
  );
  const inbound = new Set<string>();
  for (const page of [...pages, ...(snapshot.home ? [snapshot.home] : [])]) {
    for (const url of [...page.links, ...page.navigation.map((n) => n.url)]) {
      const target = pageKey(url);
      if (target && target !== pageKey(page.url)) inbound.add(target);
    }
  }
  const titles = new Map(
    pages.map((p) => [pageKey(p.url), normalizeKeyword(p.h1 || p.title || "")]),
  );
  const seen = new Set<string>();
  const articles = pages.filter((p) => {
    const key = pageKey(p.url);
    const url = new URL(p.url);
    if (
      !key ||
      seen.has(key) ||
      key === pageKey(site.url) ||
      url.search ||
      url.hash ||
      (p.canonical && pageKey(p.canonical) !== key) ||
      (!p.h1 && !p.title) ||
      (p.purpose !== "article" && !live.has(key))
    )
      return false;
    if (
      !live.has(key) &&
      !p.structuredTypes.some((type) =>
        /Article$|^(BlogPosting|Report|LiveBlogPosting)$/.test(type),
      ) &&
      p.headings.length
    ) {
      const children = new Set(
        p.links
          .map(pageKey)
          .filter((child) => child?.startsWith(key + "/"))
          .map((child) => titles.get(child)),
      );
      if (
        p.headings.every((heading) => children.has(normalizeKeyword(heading)))
      )
        return false;
    }
    seen.add(key);
    return true;
  });
  report.pages = pages.length;
  report.articles = articles.length;
  if (!articles.length) {
    report.notes.push("No canonical articles were found in the latest scan.");
    return report;
  }
  const { traffic, dates, notice } = await improvementSearch(
    tx,
    scope,
    site.url,
    articles.map((p) => p.url),
    now,
  );
  report.searchDays = dates.length;
  if (notice) report.notes.push(notice);
  if (source?.native.articles.kind === "forwarded")
    report.notes.push(source.native.articles.reason);
  if (snapshot.truncated)
    report.notes.push(
      "The scan is incomplete. Missing inbound links need a full scan.",
    );
  if (!report.slots) report.notes.push("Two updates are already in progress.");
  const entries = articles
    .map((page) => {
      const key = pageKey(page.url)!;
      const publication = live.get(key);
      const data = traffic.get(key);
      const title = (page.h1 || page.title)!.trim();
      const keyword = articleSearchTerm(
        publication?.keyword || data?.queries[0]?.query || title,
      );
      const blocked =
        busy.get(key) ??
        writable(source, page.url) ??
        (matchesBlockedTopic(keyword, stored?.research?.blockedTopics ?? [])
          ? "This topic is excluded from research."
          : null);
      const article = describe(
        page,
        title,
        keyword,
        page.published ?? publication?.published ?? null,
        data,
        blocked,
      );
      const recent = metrics(
        data?.history.filter((row) => dates.slice(-14).includes(row.date)) ??
          [],
      );
      return { article, data, recent };
    })
    .sort(
      (a, b) =>
        b.recent.clicks - a.recent.clicks ||
        b.recent.impressions - a.recent.impressions ||
        b.article.alignment - a.article.alignment ||
        a.article.page.url.localeCompare(b.article.page.url),
    );
  const list = entries.map((e) => e.article);
  type Suggestion = Pick<
    Improvement,
    | "kind"
    | "reason"
    | "evidence"
    | "links"
    | "keyword"
    | "contextCorrection"
    | "matchedTopic"
    | "contextSections"
    | "focused"
    | "linkOnly"
  >;
  function add(target: Article, related: Article[], suggestion: Suggestion) {
    const affected = [target, ...related];
    const id = identifier([
      scope.workspaceId,
      scope.projectId,
      suggestion.kind,
      ...affected.map((a) => pageKey(a.page.url)),
    ]);
    let blocked = affected.find((a) => a.blocked)?.blocked ?? null;
    if (!blocked && !report.slots && !exclude)
      blocked = "Finish a queued update first.";
    if (!blocked && !contentKeyword.safeParse(suggestion.keyword).success)
      blocked = "The target needs a valid primary keyword.";
    if (!blocked && keywords.has(normalizeKeyword(suggestion.keyword)))
      blocked = "This keyword is already in the queue.";
    if (
      !blocked &&
      matchesBlockedTopic(
        suggestion.keyword,
        stored?.research?.blockedTopics ?? [],
      )
    )
      blocked = "This topic is excluded from research.";
    const item = {
      id,
      ...reference(target),
      ...suggestion,
      related: related.map(reference),
      blocked,
    };
    report.items.push({
      ...item,
      fingerprint: hash([
        item,
        revision,
        affected.map(({ page }) =>
          page.articleLinks || page.linkedSections
            ? [page.fingerprint, page.articleLinks, page.linkedSections]
            : page.fingerprint,
        ),
      ]),
    });
  }
  if (destination && query) {
    const page = list.find((a) => pageKey(a.page.url) === pageKey(destination));
    if (page && citation) {
      const d = citation.diagnosis;
      const link = d.links[0];
      const source =
        link && list.find((a) => pageKey(a.page.url) === pageKey(link.from));
      if (d.url !== destination || !d.change || !d.omission) return report;
      if (
        d.outcome === "link" &&
        (!canAddLinks(site) ||
          !link ||
          !source ||
          source === page ||
          link.from !== source.page.url ||
          link.to !== page.page.url ||
          !link.anchor ||
          source.links.has(pageKey(page.page.url)) ||
          d.links.length !== 1)
      )
        return report;
      if (
        d.outcome !== "link" &&
        (d.outcome !== "update" || !d.section || d.links.length)
      )
        return report;
      add(page, source ? [source] : [], {
        kind: link ? "link" : "refresh",
        matchedTopic: true,
        ...(link ? { linkOnly: true } : { focused: true }),
        keyword: query,
        reason: d.change,
        evidence: [citation.question, d.omission, ...d.proof],
        links: d.links,
      });
      if (!report.slots && report.items[0])
        report.items[0].blocked = "Finish a queued update first.";
      return report;
    }
    if (page)
      add(page, [], {
        kind: "refresh",
        matchedTopic: true,
        keyword: query,
        reason:
          "Update the existing page that addresses this buyer question. Keep its URL and linked sections.",
        evidence: [page.title, query],
        links: [],
      });
    if (!report.slots && report.items[0])
      report.items[0].blocked = "Finish a queued update first.";
    return report;
  }
  if (!query) {
    for (const { article } of entries) {
      const correction = corrections.get(pageKey(article.page.url) ?? "");
      if (!correction) continue;
      const { evidence, contextSections } = correction;
      add(article, [], {
        kind: "refresh",
        contextCorrection: true,
        contextSections,
        keyword: article.keyword,
        reason,
        evidence,
        links: [],
      });
    }
  }
  const refreshes: {
    article: Article;
    impressions: number;
    suggestion: Suggestion;
  }[] = [];
  for (const { article, data, recent } of entries) {
    if (
      !data ||
      !article.published ||
      !(Date.parse(article.published) <= +now - 21 * day)
    )
      continue;
    const { keyword, title, page, published } = article;
    const previous = metrics(
      data.history.filter((row) => dates.slice(0, -14).includes(row.date)),
    );
    if (
      !notice &&
      previous.days >= 5 &&
      previous.impressions >= 30 &&
      previous.clicks >= 5 &&
      recent.days >= 5 &&
      recent.clicks <= previous.clicks * 0.75
    ) {
      add(article, [], {
        kind: "decay",
        keyword,
        reason:
          "Review the sections losing search traffic and update outdated answers.",
        evidence: [
          `Search Console clicks fell from ${previous.clicks} to ${recent.clicks} across consecutive 14-day periods ending ${dates.at(-1)}.`,
          `Impressions changed from ${previous.impressions} to ${recent.impressions}.`,
        ],
        links: [],
      });
    }
    const observed = query
      ? data.queries.filter((q) => normalizeKeyword(q.query) === query)
      : data.queries;
    if (!observed.length) continue;
    const [win] = refreshCandidates(
      [
        {
          page: page.url,
          title,
          keyword,
          publishedAt: published,
          indexedAt: null,
        },
      ],
      [],
      observed,
      dates,
      now.toISOString(),
    );
    if (win && (query || !corrections.has(pageKey(article.page.url) ?? "")))
      refreshes.push({
        article,
        impressions: win.impressions,
        suggestion: {
          kind: "refresh",
          keyword: articleSearchTerm(win.query),
          reason: query
            ? "Update the existing page that already ranks for this topic."
            : "Refresh the existing article for its strongest ranking query.",
          evidence: [
            `“${win.query}”${query ? "" : " and close variants"} earned ${win.impressions} impressions at average position ${win.position} over ${win.days} reported days ending ${dates.at(-1)}.`,
          ],
          links: [],
        },
      });
  }
  for (const { article, suggestion } of refreshes.sort(
    (a, b) => b.impressions - a.impressions,
  ))
    add(article, [], suggestion);
  if (query) return report;
  const incoming = linkSources(list);
  for (const [index, target] of list.entries()) {
    for (const peer of list.slice(index + 1)) {
      const overlap = competition(target, peer);
      if (!overlap) continue;
      const duplicate = overlap.duplicate;
      const linked = peer.links.has(pageKey(target.page.url));
      add(target, [peer], {
        kind: duplicate ? "consolidate" : "differentiate",
        keyword: target.keyword,
        reason: duplicate
          ? "Consolidate identical content under the primary URL and retain the other page."
          : "Clarify each article’s scope and preserve both URLs.",
        evidence: overlap.evidence,
        links:
          linked && !duplicate
            ? []
            : [
                {
                  from: peer.page.url,
                  to: target.page.url,
                  anchor: duplicate ? "" : contextualLink(peer, target),
                },
              ],
      });
    }
    const orphan = !inbound.has(pageKey(target.page.url)!);
    const sources = incoming(target);
    if (!orphan && !sources.length) continue;
    const missing = orphan && (snapshot.truncated || !sources.length);
    const blocked =
      missing && !target.blocked
        ? snapshot.truncated
          ? "Complete the scan to verify missing inbound links."
          : "No suitable source article was found."
        : target.blocked;
    add(
      { ...target, blocked },
      sources.map((s) => s.source),
      {
        kind: orphan ? "orphan" : "link",
        keyword: target.keyword,
        reason: orphan
          ? "Give readers a way to reach this article from related pages."
          : "Link to this article from related pages.",
        evidence: [
          ...(orphan
            ? [`No inbound link was found among ${pages.length} scanned pages.`]
            : []),
          ...sources.map(({ source, link }) =>
            link.anchor
              ? `“${link.anchor}” appears in ${source.title}.`
              : `${source.title} covers a related topic and has no direct link.`,
          ),
        ],
        links: sources.map((s) => s.link),
      },
    );
  }
  return report;
}
