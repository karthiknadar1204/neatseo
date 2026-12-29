import { and, desc, eq, sql } from "drizzle-orm";
import type { NativePreview, SetupRepository } from "@repo/contracts";
import { articleRuns as runs } from "./article-schema";
import type { WebsiteSetup } from "./setup-types";
import type { Tx } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { sourceIdentity } from "./publication-policy";

export type LinkSource = {
  title: string;
  keyword: string;
  url: string;
  paths: string[];
  indexed: boolean;
  missing: boolean;
  publishedAt: string;
};

export async function linkSources(
  tx: Tx,
  scope: ProviderScope,
  site: { url: string; setup?: WebsiteSetup | null },
  repo: SetupRepository,
) {
  const source = sourceIdentity({ repo, site: site.url });
  const where = and(
    matches(scope, runs),
    eq(runs.status, "completed"),
    sql`${runs.context}#>>'{publication,source}'=${source}`,
  );
  const files = sql<
    NativePreview["files"]
  >`${runs.context}#>'{native,view,files}'`;
  const status = sql`${runs.context}#>>'{publication,view,status}'`;
  const busy = await tx
    .select({ files })
    .from(runs)
    .where(
      and(
        where,
        sql`${status} not in ('merged','rolled-back','empty','closed')`,
      ),
    );
  const unavailable = new Set(
    busy.flatMap((row) => row.files.map((f) => f.path)),
  );
  const managed = site.setup?.ownerPages;
  if (managed?.source === source)
    for (const page of managed.pages)
      if (page.change || page.removed) unavailable.add(page.path);
  const publishedAt = sql<string>`${runs.context}#>>'{publication,live,verifiedAt}'`;
  const published = await tx
    .select({
      title: sql<string>`${runs.plan}->>'title'`,
      keyword: sql<string>`${runs.input}->>'keyword'`,
      url: sql<string>`${runs.context}#>>'{publication,live,url}'`,
      indexing: sql<string>`${runs.context}#>>'{publication,live,indexing,status}'`,
      publishedAt,
      files,
    })
    .from(runs)
    .where(
      and(
        where,
        sql`${status}='merged' and ${publishedAt} is not null and ${runs.context}#>>'{publication,live,status}'='live'`,
      ),
    )
    .orderBy(desc(publishedAt))
    .limit(200);
  const recent = new Map<string, LinkSource>();
  for (const {
    title,
    keyword,
    url,
    indexing,
    publishedAt,
    files,
  } of published) {
    if (!title || !url || recent.has(url)) continue;
    recent.set(url, {
      title,
      keyword: keyword || title,
      url,
      publishedAt,
      paths: files
        .map((file) => file.path)
        .filter((path) => !unavailable.has(path)),
      indexed: indexing === "indexed",
      missing: indexing === "not-indexed",
    });
  }
  return [...recent.values()];
}
