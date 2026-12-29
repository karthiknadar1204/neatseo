import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  maxScheduledMerges,
  publicationLocked,
  type ArticleCommand,
  type PublishingSettings,
  type SetupRepository,
} from "@repo/contracts";
import { articleRuns as runs } from "./article-schema";
import { siteProfiles } from "./site-schema";
import { archiveWebsiteCharges, sourceFor } from "./native-plan";
import type { PublicationJob } from "./publication-plan";
import type { ContentState } from "./content-view";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";

type Site = Parameters<typeof sourceFor>[0];
type Policy = NonNullable<ReturnType<typeof consent>>;
type Merge = NonNullable<Policy["merges"]>[number];

export function sourceIdentity({
  repo,
  site,
}: {
  repo: SetupRepository;
  site: string;
}) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        site,
        repo.ownerId,
        repo.installationId,
        repo.repositoryId,
        repo.githubUserId,
        repo.fullName,
        repo.branch,
      ]),
    )
    .digest("hex");
}

export function consent(site: Site) {
  const setting = site.setup?.publishing;
  const repo = site.setup?.repository;
  return setting?.id &&
    (setting.mode === "request" || setting.mode === "merge") &&
    repo?.canPublish &&
    setting.source === sourceIdentity({ repo, site: site.url })
    ? setting
    : null;
}

export function publishingSettings(
  site: Site,
  ownerId: string,
): PublishingSettings | null {
  const source = sourceFor(site, ownerId);
  if (!source?.repo.canPublish) return null;
  const { repositoryId, installationId, branch, fullName } = source.repo;
  const policy = consent(site);
  const ids = remaining(policy);
  return {
    repositoryId,
    installationId,
    branch,
    fullName,
    mode: policy?.mode ?? "manual",
    ...(ids.length && { mergeIdeaIds: ids }),
  };
}

function remaining(policy: Policy | null) {
  return policy?.merges?.filter((m) => !m.spent).map((m) => m.ideaId) ?? [];
}

async function updateMerge(
  tx: Tx,
  scope: ProviderScope,
  policy: Policy,
  grant: Merge,
) {
  const merges = policy.merges!.map((m) =>
    m.ideaId === grant.ideaId ? grant : m,
  );
  const [updated] = await tx
    .update(siteProfiles)
    .set({
      setup: sql`jsonb_set(${siteProfiles.setup},'{publishing,merges}',${JSON.stringify(merges)}::jsonb)`,
    })
    .where(
      and(
        matches(scope, siteProfiles),
        sql`${siteProfiles.setup}->'publishing'=${JSON.stringify(policy)}::jsonb`,
      ),
    )
    .returning({ id: siteProfiles.projectId });
  if (!updated) throw new WorkspaceError(409, "CONTENT_CHANGED");
}

export async function bindScheduledMerge(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  ideaId: string,
  runId: string,
) {
  const policy = consent(site);
  const grant = policy?.merges?.find((m) => m.ideaId === ideaId);
  if (policy?.mode !== "request" || !grant || grant.runId || grant.spent)
    return;
  await updateMerge(tx, scope, policy, { ...grant, runId });
}

export async function reserveMerge(
  tx: Tx,
  scope: ProviderScope,
  policy: Policy,
  ideaId: string,
  runId: string,
  publicationId: string,
) {
  const grant = scheduledMerge(policy, ideaId, runId);
  if (!grant) return false;
  await updateMerge(tx, scope, policy, { ...grant, publicationId });
  return true;
}

export function scheduledMerge(
  policy: Policy | null,
  ideaId: string,
  runId: string,
) {
  if (policy?.mode !== "request") return;
  return policy.merges?.find(
    (m) =>
      m.ideaId === ideaId && m.runId === runId && !m.publicationId && !m.spent,
  );
}

export function scopedMerge(
  policy: Policy | null,
  job: PublicationJob,
  ideaId: string,
  runId: string,
) {
  if (
    policy?.mode !== "request" ||
    job.policy !== policy.id ||
    job.view.rollbackOf
  )
    return;
  return policy.merges?.find(
    (m) =>
      m.ideaId === ideaId &&
      m.runId === runId &&
      m.publicationId === job.view.id &&
      !m.spent,
  );
}

export async function completeMerge(
  tx: Tx,
  scope: ProviderScope,
  policy: Policy,
  grant: Merge,
) {
  await updateMerge(tx, scope, policy, { ...grant, spent: true });
}

export async function pausePublishing(
  tx: Tx,
  scope: ProviderScope,
  id: string,
  publications?: Set<string>,
) {
  if (publications && !publications.size) return;
  const active = await tx
    .select({
      id: runs.id,
      job: sql<PublicationJob>`${runs.context}->'publication'`,
    })
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        sql`${runs.context}#>>'{publication,policy}'=${id}`,
      ),
    )
    .for("update");
  for (const { id: runId, job } of active) {
    const { view } = job;
    if (publications && !publications.has(view.id)) continue;
    if (!publicationLocked(view.status) || view.status === "merged") continue;
    job.due = null;
    job.lease = null;
    job.action = "watch";
    view.status = "blocked";
    view.step = "Automatic publishing paused";
    view.reason =
      "The project settings changed. Refresh the pull request to review it manually.";
    view.autoMerge = false;
    const keep = job.sealed || view.number || view.headSha;
    const context = keep
      ? sql`jsonb_set(${runs.context},'{publication}',${JSON.stringify(job)}::jsonb)`
      : sql`${runs.context} - 'publication'`;
    await tx
      .update(runs)
      .set({
        context,
        memo: keep
          ? undefined
          : await archiveWebsiteCharges(tx, scope, { publication: job }),
        updatedAt: new Date(),
      })
      .where(and(matches(scope, runs), eq(runs.id, runId)));
  }
}

export async function setPublishing(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  ownerId: string,
  command: Extract<ArticleCommand, { action: "publishing" }>,
  state?: ContentState,
) {
  const source = sourceFor(site, ownerId);
  if (!source?.repo.canPublish)
    throw new WorkspaceError(409, "NATIVE_REPOSITORY");
  const { repo } = source;
  if (
    command.repositoryId !== repo.repositoryId ||
    command.installationId !== repo.installationId ||
    command.branch !== repo.branch
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const prior = site.setup?.publishing;
  const { mode, mergeIdeaIds } = command;
  const current = consent(site);
  const ids = mergeIdeaIds ?? [];
  if (
    mergeIdeaIds &&
    (mode !== "request" ||
      !ids.length ||
      ids.length > maxScheduledMerges ||
      new Set(ids).size !== ids.length)
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const active = remaining(current);
  if (
    (current?.mode ?? "manual") === mode &&
    active.length === ids.length &&
    ids.every((id) => active.includes(id))
  )
    return;
  if (
    ids.length &&
    (!state ||
      !state.config.enabled ||
      state.config.owner !== ownerId ||
      ids.some(
        (id) =>
          !active.includes(id) &&
          (!state.dates.get(id) ||
            current?.merges?.some((m) => m.ideaId === id && m.runId)),
      ))
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const retained =
    mode === "request" && current?.mode === "request" ? current : null;
  if (prior) {
    const revoked = retained?.merges?.flatMap((m) =>
      m.publicationId && !m.spent && !ids.includes(m.ideaId)
        ? [m.publicationId]
        : [],
    );
    await pausePublishing(
      tx,
      scope,
      prior.id,
      retained ? new Set(revoked) : undefined,
    );
  }
  const publishing =
    mode === "manual"
      ? undefined
      : {
          id: retained?.id ?? randomUUID(),
          mode,
          source: sourceIdentity(source),
          ...(ids.length && {
            merges: ids.map(
              (ideaId) =>
                retained?.merges?.find((m) => m.ideaId === ideaId) ?? {
                  ideaId,
                },
            ),
          }),
        };
  await tx
    .update(siteProfiles)
    .set({ setup: { ...site.setup, publishing } })
    .where(matches(scope, siteProfiles));
}
