import type { ResearchCandidate, TopicEvidence } from "@repo/contracts";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { articleRuns } from "./article-schema";
import { nearTitles } from "./content-order";
import { contentIdeas } from "./content-schema";
import { inventoryFor } from "./content-store";
import { matches, type ProviderScope } from "./provider-targets";
import { terms } from "./research-choices-math";
import { researchRuns } from "./research-schema";
import { researchSite } from "./research-site";
import { WorkspaceError, type Tx } from "./tenant";

export async function topicEvidence(
  tx: Tx,
  scope: ProviderScope,
  id: string,
): Promise<TopicEvidence> {
  const { site, shared, market, current, stored } = await researchSite(
    tx,
    scope,
  );
  const url = site?.url ?? shared?.url;
  if (!url) throw new WorkspaceError(404, "NOT_FOUND");
  const [idea] = await tx
    .select({
      keyword: contentIdeas.keyword,
      trend: sql<
        | NonNullable<typeof contentIdeas.$inferSelect.verification>["trend"]
        | null
      >`${contentIdeas.verification}->'trend'`,
      researchedAt: researchRuns.createdAt,
      country: sql<string | null>`${researchRuns.input}#>>'{market,country}'`,
      language: sql<string | null>`${researchRuns.input}#>>'{market,language}'`,
      candidate: sql<ResearchCandidate | null>`(select c from jsonb_array_elements(${researchRuns.result}->'candidates') c where lower(trim(c->>'keyword'))=${contentIdeas.keyword} limit 1)`,
      planAngle: sql<
        string | null
      >`(select ${articleRuns.plan}->>'angle' from ${articleRuns}
        where ${matches(scope, articleRuns)} and ${eq(articleRuns.ideaId, id)} and ${isNotNull(articleRuns.plan)}
        order by ${desc(articleRuns.createdAt)}, ${desc(articleRuns.id)} limit 1)`,
    })
    .from(contentIdeas)
    .leftJoin(
      researchRuns,
      and(
        matches(scope, researchRuns),
        eq(researchRuns.id, contentIdeas.runId),
      ),
    )
    .where(and(inventoryFor(scope, url), eq(contentIdeas.id, id)));
  if (!idea) throw new WorkspaceError(404, "NOT_FOUND");
  const { candidate, planAngle } = idea;
  const language = idea.language ?? market.language;
  const pages = current?.snapshot?.pages ?? [];
  const entries = new Map(
    pages.flatMap((p) => (p.title ? [[p.title, p.url] as const] : [])),
  );
  const related = nearTitles(idea.keyword, language, [...entries.keys()]).map(
    (title) => ({ title, url: entries.get(title)! }),
  );
  const topic = terms(idea.keyword);
  const needs = (current?.profile?.problems ?? [])
    .map((problem) => ({
      problem,
      matches: [...terms(problem)].filter((word) => topic.has(word)).length,
    }))
    .filter((row) => row.matches > 0)
    .sort((a, b) => b.matches - a.matches);
  const source = idea.trend;
  const take =
    source && stored?.discovery?.site === url
      ? stored.discovery.topics
          .flatMap((t) => t.takes)
          .find((t) => t.ideaId === id)
      : null;
  return {
    country: idea.country ?? market.country,
    language,
    researchedAt: idea.researchedAt?.toISOString() ?? null,
    pages: pages.length,
    related,
    planAngle,
    readerNeed: needs[0]?.problem ?? null,
    opportunity: candidate && {
      position: candidate.position,
      impressions: candidate.impressions,
      days: candidate.days,
      evergreen: candidate.evergreen,
      shortlist: candidate.shortlist,
      worth: candidate.worth,
      competition: candidate.competition,
    },
    trend:
      source && take
        ? {
            whyNow: source.whyNow,
            evidence: source.evidence,
            angle: take.angle,
            demand: take.demand,
            ranking: take.ranking,
            results: take.results,
          }
        : null,
  };
}
