import { createHash } from "node:crypto";
import {
  normalizeWebsite,
  websiteProfileLimits,
  type ContextInput,
  type ContextPassage,
  type ContextReference,
  type CrawlPage,
  type LocalContext,
  type WebsiteProfile,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { articleRuns } from "./article-schema";
import { localArticleReferences } from "./context-local-articles";
import type { Site } from "./inventory";
import { inventories, type SavedInventory } from "./inventory-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { preferences } from "./setup-rules";
import { products, siteProfiles, siteReads } from "./site-schema";
import type { Tx } from "./tenant";
import { currentClaims } from "./website-profile";

type Product = Pick<typeof products.$inferSelect, "id" | "name">;
type Claim = WebsiteProfile["claims"][number];

function ownerDocuments(site: Site, selected: Product[]) {
  const documents: ContextInput[] = [];
  function add(
    externalId: string,
    title: string,
    passages: ContextPassage[],
    modifiedAt: string | null,
  ) {
    if (!passages.length) return;
    documents.push({
      provider: "owner",
      externalId,
      title,
      url: null,
      author: null,
      modifiedAt,
      passages,
    });
  }
  if (site.editedAt && site.description.trim()) {
    add(
      "description",
      "Business profile",
      [
        {
          location: "Business description",
          text: site.description,
          kind: "fact",
        },
      ],
      site.editedAt.toISOString(),
    );
  }
  for (const { id, name } of selected) {
    add(
      id,
      name,
      [{ location: "Product name", text: name, kind: "fact", product: name }],
      null,
    );
  }
  const editorial = site.setup?.editorial;
  if (!editorial) return documents;
  add(
    "facts",
    "Owner facts",
    (editorial.ownerFacts ?? []).map((text, i) => ({
      location: `Owner fact ${i + 1}`,
      text,
      kind: "fact",
    })),
    null,
  );
  if (editorial.houseRules?.trim()) {
    add(
      "rules",
      "Writing guidelines",
      [
        {
          location: "House rules",
          text: editorial.houseRules,
          kind: "guidance",
        },
      ],
      null,
    );
  }
  return documents;
}

function profilePassages(claims: Claim[]) {
  const counts = new Map<string, number>();
  return claims.map(({ kind, value, quote }): ContextPassage => {
    const name = kind === "writingStyle" ? "writing style" : (kind ?? "fact");
    const n = (counts.get(name) ?? 0) + 1;
    counts.set(name, n);
    return {
      location: `Profile ${name} ${n}`,
      text: quote,
      claim: value || quote,
      kind: kind === "writingStyle" ? "guidance" : "fact",
      ...(kind === "offering" && value ? { product: value } : {}),
      ...(kind === "audience" && value ? { audience: value } : {}),
    };
  });
}

function pagePassages(
  page: CrawlPage,
  claims: Claim[],
  quotes: Set<string>,
  article: boolean,
) {
  if (article) {
    const text = page.text.trim() || page.description || page.h1;
    if (!text) return [];
    return [
      {
        location: "Article excerpt",
        text: text.slice(0, websiteProfileLimits.claims.length),
        kind: "example",
      },
      ...profilePassages(claims.filter((c) => c.kind === "writingStyle")),
    ] satisfies ContextPassage[];
  }
  const passages = profilePassages(claims);
  for (const quote of quotes) {
    if (!page.text.includes(quote) || passages.some((p) => p.text === quote))
      continue;
    passages.push({
      location: `Page text at character ${page.text.indexOf(quote) + 1}`,
      text: quote,
      kind: "fact",
    });
  }
  if (passages.length) return passages;
  const text = page.description || page.h1;
  if (!text) return [];
  return [
    {
      location: page.description ? "Page description" : "Main heading",
      text,
      kind: "fact",
    },
  ] satisfies ContextPassage[];
}

function websiteDocuments(
  site: Site,
  snapshot: SavedInventory,
  profile: WebsiteProfile | null,
  references: ContextReference[],
  published: string[],
) {
  const root = normalizeWebsite(snapshot.home?.url ?? snapshot.url);
  if (!root) return [];
  const routes = new Set(
    site.setup?.repositoryReview?.inspection?.implementation?.articleRoutes,
  );
  for (const url of published) {
    const path = normalizeWebsite(url)?.pathname;
    if (path) routes.add(path.replace(/\/$/, ""));
  }
  const claims = profile ? currentClaims(profile, snapshot) : [];
  const pages = new Map<string, CrawlPage>();
  if (snapshot.home) pages.set(snapshot.home.url, snapshot.home);
  for (const page of snapshot.pages)
    if (!pages.has(page.url)) pages.set(page.url, page);
  const quotesByUrl = new Map<string, Set<string>>();
  for (const { sourceUrl, quote } of references) {
    if (!sourceUrl) continue;
    const quotes = quotesByUrl.get(sourceUrl) ?? new Set<string>();
    quotes.add(quote);
    quotesByUrl.set(sourceUrl, quotes);
  }
  const documents: ContextInput[] = [];
  for (const page of pages.values()) {
    const target = normalizeWebsite(page.url);
    if (
      !page.exact ||
      !target ||
      target.origin !== root.origin ||
      (!target.pathname.startsWith(root.pathname.replace(/\/$/, "") + "/") &&
        target.pathname !== root.pathname)
    )
      continue;
    const article =
      page.purpose === "article" ||
      routes.has(target.pathname) ||
      routes.has(target.pathname.replace(/\/$/, ""));
    const passages = pagePassages(
      page,
      claims.filter((c) => c.url === page.url),
      quotesByUrl.get(page.url) ?? new Set(),
      article,
    );
    if (!passages.length) continue;
    const date = Date.parse(page.modified ?? page.published ?? "");
    documents.push({
      provider: article ? "example" : "website",
      externalId: page.url,
      title: page.title || page.h1 || page.url,
      url: page.url,
      author: null,
      modifiedAt: Number.isFinite(date)
        ? new Date(date).toISOString()
        : snapshot.at,
      passages: passages.map((p) =>
        page.language ? { ...p, language: page.language } : p,
      ),
    });
  }
  return documents;
}

export async function localContext(
  tx: Tx,
  scope: ProviderScope,
): Promise<LocalContext> {
  const [row] = await tx
    .select({
      site: siteProfiles,
      published: sql<string[]>`array(
        select distinct ${articleRuns.context} #>> '{publication,live,url}'
        from ${articleRuns} where ${matches(scope, articleRuns)}
          and ${articleRuns.context} #>> '{publication,live,status}' = 'live'
          and ${articleRuns.context} #>> '{publication,live,url}' is not null
      )`,
      verified: sql<boolean>`neatseo.host_verified(${siteProfiles.workspaceId},${siteProfiles.projectId},${siteProfiles.hostname})`,
      scan: {
        status: inventories.status,
        snapshot: inventories.snapshot,
        profile: inventories.profile,
        profileStatus: inventories.profileStatus,
      },
    })
    .from(siteProfiles)
    .leftJoin(
      inventories,
      and(
        matches(scope, inventories),
        eq(inventories.url, siteProfiles.url),
        eq(inventories.exclusions, siteProfiles.exclusions),
      ),
    )
    .where(matches(scope, siteProfiles));
  if (!row)
    return {
      verified: false,
      site: null,
      company: "",
      description: "",
      products: [],
      audiences: [],
      documents: [],
      references: [],
      complete: false,
    };
  const { site, verified } = row;
  const websiteScope = createHash("sha256")
    .update(JSON.stringify([site.url, site.exclusions]))
    .digest("base64url");
  const scan = verified ? row.scan : null;
  const [latest] = await tx
    .select({ data: siteReads.data, at: siteReads.readAt })
    .from(siteReads)
    .where(matches(scope, siteReads))
    .orderBy(desc(siteReads.readAt), desc(siteReads.taskId))
    .limit(1);
  const selected = await tx
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(matches(scope, products))
    .orderBy(products.position, products.id);
  const references = await localArticleReferences(tx, scope);
  const read =
    verified &&
    latest?.data.status === "ready" &&
    latest.data.originalUrl === site.url
      ? latest.data
      : null;
  const profile = scan?.profile ?? null;
  const { company, description } = preferences(site, read, profile);
  const documents = ownerDocuments(site, selected);
  const snapshot = scan?.snapshot;
  if (snapshot)
    documents.push(
      ...websiteDocuments(site, snapshot, profile, references, row.published),
    );
  else if (latest && read?.description)
    documents.push({
      provider: "website",
      externalId: site.url,
      url: site.url,
      title: read.name || site.url,
      author: null,
      modifiedAt: latest.at.toISOString(),
      passages: [
        { location: "Page description", text: read.description, kind: "fact" },
      ],
    });
  for (const document of documents) {
    if (document.provider !== "owner")
      document.externalId = websiteScope + ":" + document.externalId;
  }
  const complete =
    !!snapshot &&
    scan.status === "completed" &&
    !snapshot.truncated &&
    !snapshot.unavailable?.length &&
    (scan.profileStatus === "completed" ||
      scan.profileStatus === "unavailable" ||
      scan.profileStatus === "idle");
  return {
    verified,
    websiteScope,
    site: site.url,
    company,
    description,
    products: [
      ...new Set([
        ...selected.map((p) => p.name),
        ...(profile?.offerings ?? []),
      ]),
    ],
    audiences: profile?.audience ? [profile.audience] : [],
    documents,
    complete,
    references: verified
      ? references
      : references.filter((r) => r.sourceUrl === null),
  };
}
