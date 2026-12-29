import { randomUUID } from "node:crypto";
import { setupRepository } from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { articleRuns, type ArticleRun } from "./article-schema";
import { marketFor } from "./keyword-store";
import { binding, sourceFor } from "./native-plan";
import { matches, type ProviderScope } from "./provider-targets";
import { samePublicationSource, type PublicationJob } from "./publication-plan";
import { siteProfiles } from "./site-schema";
import type { Tx } from "./tenant";

export async function queueReinspection(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
  job: PublicationJob,
) {
  const { view, live } = job;
  const { native, publication } = run.context;
  const merge = setupRepository.shape.sha.safeParse(view.mergeSha);
  if (
    !merge.success ||
    view.status !== "merged" ||
    view.rollbackOf ||
    !view.headSha ||
    !view.number ||
    !native ||
    native.view.id !== view.build ||
    publication?.view.id !== view.id ||
    publication.view.mergeSha !== view.mergeSha ||
    (publication.live?.verifiedAt &&
      publication.live.verifiedAt !== live?.verifiedAt) ||
    live?.status !== "live" ||
    !live.verifiedAt ||
    !live.canonical
  )
    return false;

  const where = and(
    matches(scope, siteProfiles),
    eq(siteProfiles.url, run.input.profile.url),
    sql`neatseo.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
  );
  const [site] = await tx
    .select()
    .from(siteProfiles)
    .where(where)
    .for("update");
  if (!site?.setup || site.content?.pause) return false;
  const source = sourceFor(site, run.requesterId);
  if (
    !source ||
    !samePublicationSource(source, job, native) ||
    (source.repo.sha !== view.baseSha &&
      !(
        view.mergeOrigin === "automatic" &&
        view.updates > 0 &&
        source.repo.sha === native.view.sha &&
        native.binding === binding(source)
      )) ||
    source.repo.sha === merge.data
  )
    return false;
  const writing =
    site.content?.enabled &&
    site.content.owner === run.requesterId &&
    site.content.site === site.url;
  if (!writing) {
    const market = await marketFor(tx, scope, run.input.market);
    if (!market?.research?.enabled || market.research.owner !== run.requesterId)
      return false;
  }

  await tx
    .update(siteProfiles)
    .set({
      setup: {
        ...site.setup,
        repository: { ...source.repo, sha: merge.data },
        repositoryReview: undefined,
        githubJob: randomUUID(),
      },
    })
    .where(where);
  return true;
}

export async function resumeReinspection(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  pausedAt: string,
) {
  const context = articleRuns.context;
  const [run] = await tx
    .select()
    .from(articleRuns)
    .where(
      and(
        matches(scope, articleRuns),
        sql`${articleRuns.input}#>>'{profile,url}'=${site}`,
        sql`${context}#>>'{publication,view,status}'='merged'`,
        sql`${context}#>>'{publication,live,status}'='live'`,
        sql`${context}#>>'{publication,live,verifiedAt}' >= ${pausedAt}`,
      ),
    )
    .orderBy(sql`${context}#>>'{publication,live,verifiedAt}' desc`)
    .limit(1);
  if (run?.context.publication)
    await queueReinspection(tx, scope, run, run.context.publication);
}
