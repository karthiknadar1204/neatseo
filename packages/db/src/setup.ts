import { staleOwnerReviews } from "./owner-context";
import { recheckContextArticles } from "./context-dependencies";
import { user } from "./auth-schema";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  setupProperty,
  scheduleInput,
  websiteIdentity,
  normalizeWebsite,
  type CurrentUser,
  type Qualification,
  type LaunchAutomation,
  type ScheduleInput,
  type SetupState,
  type SetupLaunch,
  type SetupSummary,
  type SetupPreferences,
  type SetupRepository,
  type RepositoryReview,
} from "@repo/contracts";
import type { Database } from "./index";
import { tenant, setScope, required, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";
import { siteProfiles, projectDomains, siteReads } from "./site-schema";
import { inventories, type Inventory } from "./inventory-schema";
import {
  recoveringReceipt,
  retryingProfile,
  type ProfileProgress,
} from "./inventory-profile";
import { scopeChanged, queueProfile, type Site } from "./inventory";
import { readGoogleLinks } from "./google-service";
import { googleGrants, searchDaily } from "./google-schema";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { setupModels } from "./automation";
import { enableScheduledAccess, workspaceService } from "./workspaces";
import { checkService } from "./checks";
import { schedules } from "./schedule-schema";
import {
  editorial,
  preferences,
  marketName,
  launchAge,
  inferredMarket,
} from "./setup-rules";
import { recoverNative, hasDestination, sourceFor } from "./native-plan";
import {
  pageSettings,
  updatePages,
  recordOwnerChange,
  rewriteOwnerPage,
  ownerReviewer,
  type TrackedPage,
  publishedOwnerPages,
  type PageMutation,
} from "./owner-pages";
import type { EditText } from "./owner-rewrite";
import type { WebsiteSetup } from "./setup-types";
import { applyLaunch, firstArticle } from "./setup-automation";
import { consent, pausePublishing, sourceIdentity } from "./publication-policy";
import { researchRuns } from "./research-schema";
import { researchService } from "./research-service";
import { changeResearchMarket } from "./content-store";
import { researchAuthorization } from "./research-input";

const summaryFields = {
  workspaceId: projects.workspaceId,
  projectId: projects.id,
  name: projects.name,
  url: siteProfiles.url,
  active: sql<boolean>`coalesce(${siteProfiles.setup}->'launch'->>'status' in ('queued','running','waiting','complete'),false)`,
};
function directory(tx: Tx, workspaceId: string) {
  return tx
    .select(summaryFields)
    .from(projects)
    .innerJoin(
      siteProfiles,
      and(
        eq(projects.id, siteProfiles.projectId),
        eq(projects.workspaceId, siteProfiles.workspaceId),
      ),
    )
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(desc(projects.createdAt));
}
function requireOwner(role: string) {
  if (role !== "owner") throw new WorkspaceError(403, "OWNER_ONLY");
}
export function setupDirectory(database: Database, actor: CurrentUser) {
  const service = workspaceService(database, actor);
  const { scoped, audit } = tenant(database, actor);
  const workspaces = async () =>
    (await service.listWorkspaces()).filter((w) => w.role === "owner");
  async function list() {
    const rows = await Promise.all(
      (await workspaces()).map((w) =>
        scoped(w.id, null, "read", (tx) => directory(tx, w.id)),
      ),
    );
    return rows.flat().sort((a, b) => Number(a.active) - Number(b.active));
  }
  async function open(
    q: Qualification,
    input: { workspaceId?: string; projectId?: string },
  ): Promise<SetupSummary> {
    if (!q.canContinue) throw new WorkspaceError(409, "QUALIFICATION_REQUIRED");
    const url = required(normalizeWebsite(q.url));
    const owned = await workspaces();
    const w = required(
      owned.find((w) =>
        input.workspaceId ? w.id === input.workspaceId : w.personal,
      ),
    ).id;
    return scoped(w, null, "write", async (tx, role) => {
      requireOwner(role);
      const sites = await directory(tx, w);
      const existing = sites.find(
        (s) => websiteIdentity(s.url) === websiteIdentity(q.url),
      );
      if (existing) return existing;
      if (input.projectId && sites.some((s) => s.projectId === input.projectId))
        throw new WorkspaceError(409, "PRIMARY_DOMAIN_SET");
      const fields = { id: projects.id, name: projects.name };
      const project = input.projectId
        ? required(
            (
              await tx
                .select(fields)
                .from(projects)
                .where(
                  and(
                    eq(projects.workspaceId, w),
                    eq(projects.id, input.projectId),
                  ),
                )
            )[0],
          )
        : required(
            (
              await tx
                .insert(projects)
                .values({
                  workspaceId: w,
                  name: (q.company || url.hostname).slice(0, 80),
                })
                .returning(fields)
            )[0],
          );
      const scope = { workspaceId: w, projectId: project.id };
      await setScope(tx, actor.id, w, project.id, "");
      if (!input.projectId)
        await audit(tx, w, project.id, "project.created", project.name);
      const locale = inferredMarket({ market: "", language: "" }, q, null);
      await tx.insert(siteProfiles).values({
        ...scope,
        url: url.href,
        hostname: url.hostname,
        market: marketName(locale.country),
        language: locale.language,
        setup: { qualification: q, inspection: randomUUID() },
      });
      await tx
        .insert(projectDomains)
        .values({ ...scope, hostname: url.hostname });
      const job = await tx.execute<{ status: string }>(
        sql`select neatseo.queue_site(${w},${project.id},null) as status`,
      );
      if (!["queued", "pending"].includes(required(job.rows[0]).status))
        throw new WorkspaceError(429, "WEBSITE_LIMIT");
      return { ...scope, url: url.href, name: project.name, active: false };
    });
  }
  return { list, open };
}

function inventoryState(
  current: (ProfileProgress & Pick<Inventory, "status" | "profile">) | null,
): SetupState["inventory"] {
  if (!current) return "missing";
  if (current.status === "running" || current.status === "queued")
    return "scanning";
  if (current.status === "failed" || current.status === "cancelled")
    return "failed";
  if (recoveringReceipt(current) || retryingProfile(current)) return "profile";
  if (
    current.profileStatus === "failed" ||
    current.profileStatus === "uncertain"
  )
    return "failed";
  if (!current.snapshot) return "missing";
  if (
    !current.profile ||
    current.profileStatus === "running" ||
    current.profileStatus === "queued"
  )
    return "profile";
  return "ready";
}

type SnapshotSummary = Pick<
  NonNullable<Inventory["snapshot"]>,
  "id" | "at" | "digest"
>;

async function facts(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  includePages: boolean,
) {
  const i = inventories;
  const [scan] = await tx
    .select({
      url: i.url,
      exclusions: i.exclusions,
      status: i.status,
      profile: i.profile,
      profileStatus: i.profileStatus,
      profileError: i.profileError,
      profileLocked: i.profileLocked,
      profileJob: i.profileJob,
      profileAttempts: i.profileAttempts,
      snapshot: includePages
        ? i.snapshot
        : sql<SnapshotSummary | null>`case when ${i.snapshot} is not null then
        jsonb_build_object('id', ${i.snapshot}->'id', 'at', ${i.snapshot}->'at', 'digest', ${i.snapshot}->'digest') end`,
    })
    .from(inventories)
    .where(matches(scope, inventories));
  const current = scan && !scopeChanged(site, scan) ? scan : null;
  const [latest] = await tx
    .select({ data: siteReads.data })
    .from(siteReads)
    .where(matches(scope, siteReads))
    .orderBy(desc(siteReads.readAt))
    .limit(1);
  return {
    preferences: preferences(
      site,
      latest?.data ?? null,
      current?.profile ?? null,
    ),
    inventory: inventoryState(current),
    snapshot: current?.snapshot,
    published: current?.snapshot?.digest.oldestDate ?? null,
  };
}
type Live = {
  github: SetupState["github"];
  google?: SetupState["google"];
  available: boolean;
};
async function siteProof(tx: Tx, scope: ProviderScope, site: Site) {
  const [proof] = await tx
    .select({
      verified: sql<boolean>`neatseo.host_verified(${scope.workspaceId},${scope.projectId},${site.hostname})`,
      name: projects.name,
    })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, scope.workspaceId),
        eq(projects.id, scope.projectId),
      ),
    );
  return required(proof);
}

async function launchProgress(
  tx: Tx,
  scope: ProviderScope,
  launch: WebsiteSetup["launch"],
  inventory: SetupState["inventory"],
): Promise<SetupLaunch | null> {
  if (!launch) return null;
  const { id, status, stage, error } = launch;
  if (launch.researchAuthorization && stage === "research") {
    const initial = alias(researchRuns, "initial_research");
    const [research] = await tx
      .select({
        status: researchRuns.status,
        step: researchRuns.step,
        reason: researchRuns.reason,
        measured: sql<number>`coalesce((${researchRuns.result}->>'measured')::int,0)`,
        passed: sql<number>`coalesce((${researchRuns.result}->>'passed')::int,0)`,
      })
      .from(researchRuns)
      .innerJoin(initial, and(eq(initial.id, id), matches(scope, initial)))
      .where(
        and(
          matches(scope, researchRuns),
          or(
            eq(researchRuns.id, id),
            launch.automation
              ? and(
                  eq(initial.status, "failed"),
                  sql`${researchRuns.createdAt} > ${initial.createdAt}`,
                  sql`${researchRuns.request}->>'shadow' = 'false'`,
                  sql`${researchRuns.input}#>>'{profile,url}' = ${initial.input}#>>'{profile,url}'`,
                  sql`${researchRuns.input}->'market' = ${initial.input}->'market'`,
                )
              : undefined,
          ),
        ),
      )
      .orderBy(desc(researchRuns.createdAt), desc(researchRuns.id))
      .limit(1);
    if (research && launch.automation) {
      const progress = await firstArticle(tx, scope, id);
      if (progress)
        return {
          ...progress,
          id,
          error: null,
          recurring: true,
          ...(research.status === "completed" && { research }),
        };
    }
    if (
      research &&
      launch.automation &&
      ["completed", "skipped"].includes(research.status)
    ) {
      return {
        id,
        error,
        recurring: true,
        research,
        stage: "writing",
        status: "waiting",
      };
    }
    if (research)
      return {
        ...(launch.automation && { recurring: true }),
        id,
        stage,
        error,
        research,
        status:
          research.status === "completed" || research.status === "skipped"
            ? "complete"
            : research.status,
      };
  }
  const pending =
    status === "waiting" ||
    (status === "queued" && launch.researchAuthorization);
  if (!pending || !["website", "profile", "repository"].includes(stage))
    return { id, status, stage, error };
  if (status === "waiting" && inventory === "failed")
    return { id, status: "failed", stage, error: "INVENTORY_FAILED" };
  const next =
    inventory === "ready"
      ? launch.researchAuthorization
        ? "research"
        : "repository"
      : inventory === "profile"
        ? "profile"
        : "website";
  return { id, status, stage: next, error };
}

function repositoryStatus(
  site: Site,
  ownerId: string,
  verified: boolean,
  live: Live,
): SetupState["github"] {
  const setup = site.setup;
  const repository = setup?.repository;
  if (!repository && setup?.reconnect) return "revoked";
  if (live.github !== "ready" && live.github !== "read_only")
    return live.github;
  if (!repository) return "missing";
  if (repository.ownerId !== ownerId) return "revoked";
  if (setup.githubJob) return live.available ? "checking" : "queued";
  if (!repository.canPublish || live.github === "read_only") return "read_only";
  const inspection = setup.repositoryReview?.inspection;
  if (
    inspection &&
    (inspection.sha !== repository.sha || inspection.site !== site.url)
  )
    return "changed";
  if (setup.repositoryReview?.verdict === "mismatch") return "mismatch";
  if (!verified || inspection?.preview?.status !== "complete") return "unknown";
  const source = sourceFor(site, ownerId);
  return source && hasDestination(source.native) ? "ready" : "unknown";
}

async function firstSearchDate(tx: Tx, setup: WebsiteSetup, linkId: string) {
  const [row] = await tx
    .select({ first: sql<string | null>`min(${searchDaily.date})::text` })
    .from(searchDaily)
    .where(
      and(
        eq(searchDaily.linkId, linkId),
        eq(searchDaily.published, true),
        sql`${searchDaily.impressions}>0`,
      ),
    );
  return (
    [setup.search?.linkId === linkId ? setup.search.date : null, row?.first]
      .filter((s): s is string => !!s)
      .sort()[0] ?? null
  );
}

export async function setupSnapshot(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  live: Live,
  ownerId: string,
) {
  const setup = site.setup ?? {};
  const { name, verified } = await siteProof(tx, scope, site);
  const { profile, plans, missingRoles } = await setupModels(tx, scope);
  const [dfs] = await tx
    .select({ id: connections.id, version: connections.version })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.supplier, "dataforseo"),
        eq(connections.status, "verified"),
        sql`neatseo.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt), desc(connections.id))
    .limit(1);
  const grants = await tx
    .select({
      id: googleGrants.id,
      services: googleGrants.services,
      reconnect: googleGrants.reconnect,
    })
    .from(googleGrants)
    .where(
      and(
        eq(googleGrants.workspaceId, scope.workspaceId),
        sql`${googleGrants.sealed} is not null`,
      ),
    );
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  const link = links.find((l) => l.property.service === "search");
  const authorized = grants.filter((g) => g.services.includes("search"));
  const stored: SetupState["google"] = link
    ? !setupProperty(site.url, link.property)
      ? "mismatch"
      : link.error === "reconnect" ||
          link.error === "forbidden" ||
          !authorized.some((g) => g.id === link.grantId && !g.reconnect)
        ? "revoked"
        : "ready"
    : authorized.some((g) => !g.reconnect)
      ? "connected"
      : authorized.length
        ? "revoked"
        : "missing";
  const google = live.google && live.google !== "ready" ? live.google : stored;
  const {
    preferences: pref,
    inventory,
    published,
  } = await facts(tx, scope, site, false);
  const earliest =
    link && google === "ready"
      ? await firstSearchDate(tx, setup, link.id)
      : null;
  const age = launchAge(setup, earliest, published);
  const repository = setup.repository ?? null;
  const github = repositoryStatus(site, ownerId, verified, live);
  const providers = {
    model: !missingRoles.length,
    research: !!dfs,
    missingRoles,
  };
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.projectId,
        site.url,
        repository,
        link?.id,
        profile,
        plans,
        dfs,
        ...(pref.review ? ["review"] : []),
        ...(setup.publishing ? [setup.publishing.id] : []),
      ]),
    )
    .digest("hex");
  const step = !verified
    ? "website"
    : github !== "ready"
      ? "github"
      : google !== "ready"
        ? "google"
        : !providers.model || !providers.research
          ? "providers"
          : "activate";
  const canActivate = step === "activate" && live.available;
  const launch = setup.launch;
  const progress = await launchProgress(tx, scope, launch, inventory);
  const active =
    (progress?.status !== "failed" || !!progress.research) &&
    !!launch &&
    (launch.revision === revision ||
      !!(launch.automation && launch.stage === "research")) &&
    step === "activate" &&
    launch.status !== "failed";
  const review = github === "changed" ? null : (setup.repositoryReview ?? null);
  const state: SetupState = {
    ...scope,
    name,
    active,
    activationPublishing:
      consent(site)?.mode ??
      (site.content?.enabledAt || setup.publishing
        ? "manual"
        : (launch?.automation?.publishing ?? "merge")),
    url: site.url,
    verified,
    qualification: setup.qualification ?? null,
    inspection: setup.inspection
      ? "pending"
      : setup.inspectionFailed
        ? "failed"
        : setup.qualification && setup.age
          ? "complete"
          : "missing",
    preferences: pref,
    age,
    github,
    repository,
    reconnect: setup.reconnect ?? null,
    repositoryReview: review?.inspection?.writing
      ? { ...review, inspection: { ...review.inspection, writing: undefined } }
      : review,
    google,
    providers,
    inventory,
    revision,
    step,
    canActivate,
    launch: progress,
  };
  return state;
}
export function setupService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { scoped, audit } = tenant(database, actor);
  const { workspaceId, projectId } = scope;
  function access<T>(
    mode: "read" | "write",
    fn: (tx: Tx, site: Site, setup: WebsiteSetup) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      requireOwner(role);
      const [site] = await tx
        .select()
        .from(siteProfiles)
        .where(matches(scope, siteProfiles));
      return fn(tx, required(site), site?.setup ?? {});
    });
  }
  async function save(tx: Tx, setup: WebsiteSetup) {
    await tx
      .update(siteProfiles)
      .set({ setup })
      .where(matches(scope, siteProfiles));
  }
  function edit(
    changes: Partial<SetupPreferences>,
    expected?: Partial<SetupPreferences>,
  ) {
    return access("write", async (tx, site, setup) => {
      const old = (await facts(tx, scope, site, false)).preferences;
      if (
        expected &&
        Object.entries(expected).some(
          ([key, value]) =>
            !isDeepStrictEqual(
              old[key as keyof SetupPreferences] ?? null,
              value ?? null,
            ),
        )
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const pref = { ...old, ...changes };
      await changeResearchMarket(tx, scope, site.url, old, pref);
      const business =
        changes.company !== undefined || changes.description !== undefined;
      await tx
        .update(siteProfiles)
        .set({
          ...(business
            ? {
                company: pref.company,
                description: pref.description,
                editedAt: new Date(),
              }
            : {}),
          timeZone: changes.timeZone,
          market: marketName(pref.country),
          language: pref.language,
          setup: { ...setup, editorial: editorial(pref) },
        })
        .where(matches(scope, siteProfiles));
      if (changes.ownerFacts) await recheckContextArticles(tx, scope);
    });
  }
  function inspect() {
    return access("write", async (tx, _site, setup) => {
      if (setup.inspection) return setup.inspection;
      if (setup.qualification && setup.age) return;
      const inspection = randomUUID();
      await save(tx, { ...setup, inspection, inspectionFailed: undefined });
      return inspection;
    });
  }
  function inspected(
    id: string,
    q: Qualification,
    age: Required<WebsiteSetup>["age"],
  ) {
    return access("write", async (tx, site, setup) => {
      if (
        id !== setup.inspection ||
        websiteIdentity(site.url) !== websiteIdentity(q.url)
      )
        return;
      const { inspection, ...prior } = setup;
      await save(tx, { ...prior, qualification: q, age });
    });
  }
  function repositoryInputs() {
    return access("read", async (tx, site) => {
      const { preferences: pref, snapshot } = await facts(
        tx,
        scope,
        site,
        true,
      );
      const { name, verified } = await siteProof(tx, scope, site);
      const pages =
        snapshot && "pages" in snapshot && snapshot.source !== "repo"
          ? snapshot.pages
          : [];
      return {
        site: site.url,
        exclusions: site.exclusions,
        ...(site.setup?.repository && {
          destination: {
            repositoryId: site.setup.repository.repositoryId,
            directory: pageSettings(site.setup, site.url, site.setup.repository)
              .directory,
          },
        }),
        brand: pref.company || name,
        verified,
        pages: pages.map(
          ({
            url,
            title,
            h1,
            purpose,
            published,
            headings,
            links,
            navigation,
          }) => ({
            url,
            title,
            h1,
            purpose,
            published,
            headings,
            links,
            navigation,
          }),
        ),
      };
    });
  }
  async function previous() {
    const selected = await access("read", async (_tx, _site, setup) =>
      setup.repository?.ownerId === actor.id ? setup.repository : null,
    );
    const spaces = await workspaceService(database, actor).listWorkspaces();
    const groups = await Promise.all(
      spaces
        .filter((w) => w.role === "owner")
        .map((w) =>
          scoped(w.id, null, "read", async (tx, role) => {
            requireOwner(role);
            return tx
              .select({
                repository: sql<SetupRepository>`${siteProfiles.setup}->'repository'`,
              })
              .from(siteProfiles)
              .where(
                and(
                  eq(siteProfiles.workspaceId, w.id),
                  w.id === workspaceId
                    ? sql`${siteProfiles.projectId} <> ${projectId}`
                    : undefined,
                  sql`${siteProfiles.setup}->'repository'->>'ownerId' = ${actor.id}`,
                ),
              );
          }),
        ),
    );
    const others = groups.flat();
    return {
      prior: selected ?? others[0]?.repository ?? null,
      used: others.map((row) => row.repository.repositoryId),
    };
  }
  function bind(
    value: SetupRepository | null,
    change: {
      expected: SetupRepository | null;
      completed?: { job: string; review: RepositoryReview };
    } | null,
  ) {
    const expected = change?.expected;
    const { job, review } = change?.completed ?? {};
    return access("write", async (tx, site, setup) => {
      if (value && value.ownerId !== actor.id)
        throw new WorkspaceError(403, "GITHUB_ACCESS");
      if (
        expected !== undefined &&
        !isDeepStrictEqual(expected, setup.repository ?? null)
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      if (job && job !== setup.githubJob) return;
      const inspection = review?.inspection;
      if (
        inspection &&
        (inspection.sha !== value?.sha || inspection.site !== site.url)
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const same = isDeepStrictEqual(value, setup.repository ?? null);
      if (same && !review && value) return;
      const {
        launch,
        repository,
        githubJob,
        reconnect,
        repositoryReview,
        publishing,
        ...rest
      } = setup;
      const retainPublishing =
        value?.canPublish &&
        publishing &&
        publishing.source === sourceIdentity({ repo: value, site: site.url }) &&
        review?.verdict !== "mismatch";
      if (publishing && !retainPublishing)
        await pausePublishing(tx, scope, publishing.id);
      if (!value) return save(tx, rest);
      const result = retainMismatch(
        value.repositoryId === repository?.repositoryId
          ? repositoryReview
          : undefined,
        review,
      );
      const launched =
        launch?.stage === "research" &&
        launch.automation &&
        repository &&
        value.canPublish &&
        sourceIdentity({ repo: repository, site: site.url }) ===
          sourceIdentity({ repo: value, site: site.url });
      const keep =
        (same || launched) &&
        (!result || result.verdict === "match") &&
        (!result?.inspection ||
          result.inspection.preview?.status === "pending" ||
          result.inspection.preview?.status === "complete");
      const next: WebsiteSetup = {
        ...rest,
        repository: value,
        publishing: retainPublishing ? publishing : undefined,
        githubJob:
          review?.inspection?.preview?.status === "pending"
            ? job
            : review || expected === undefined
              ? undefined
              : randomUUID(),
        repositoryReview: result,
        launch: keep ? launch : undefined,
      };
      const [saved] = await tx
        .update(siteProfiles)
        .set({ setup: next })
        .where(matches(scope, siteProfiles))
        .returning({ setup: siteProfiles.setup });
      if (
        inspection &&
        !next.githubJob &&
        (await siteProof(tx, scope, site)).verified
      ) {
        const inspected = { url: site.url, setup: required(saved).setup };
        const now = new Date();
        await recoverNative(tx, scope, actor.id, inspected, now);
        if (
          job &&
          sourceFor(inspected, actor.id) &&
          inspection.preview?.status === "complete"
        )
          await tx
            .update(siteProfiles)
            .set({ contentAt: now })
            .where(
              and(
                matches(scope, siteProfiles),
                sql`${siteProfiles.content}->>'site'=${siteProfiles.url}
                  and ${siteProfiles.content}->>'enabled'='true'
                  and ${siteProfiles.content}->>'pause' is null
                  and ${siteProfiles.content}->>'check' is null`,
              ),
            );
      }
    }).catch((error) => {
      if ((error.cause ?? error).constraint === "setup_owner_repository")
        throw new WorkspaceError(409, "GITHUB_IN_USE");
      throw error;
    });
  }
  function githubEvent(
    installationId: number,
    event:
      GithubInstallationChange | { action: "initial" | "recheck"; removed: [] },
    expected?: SetupRepository,
    job?: string,
  ) {
    return access("write", async (tx, _site, setup) => {
      const repo = setup.repository;
      if (
        !repo ||
        repo.ownerId !== actor.id ||
        repo.installationId !== installationId ||
        (job !== undefined && setup.githubJob !== job) ||
        (expected && !isDeepStrictEqual(expected, repo))
      )
        return false;
      if (
        event.action === "added" ||
        event.action === "initial" ||
        event.action === "recheck"
      ) {
        if (
          setup.githubJob ||
          (event.action === "initial" && setup.repositoryReview) ||
          (event.action === "added" &&
            setup.repositoryReview?.verdict !== "mismatch")
        )
          return false;
        await save(tx, { ...setup, githubJob: randomUUID() });
        return true;
      }
      if (
        event.action === "removed" &&
        !event.removed.some((r) =>
          r.id !== undefined
            ? r.id === repo.repositoryId
            : r.fullName.toLowerCase() === repo.fullName.toLowerCase(),
        )
      )
        return false;
      const {
        repository,
        repositoryReview,
        launch,
        githubJob,
        publishing,
        ...rest
      } = setup;
      if (publishing) await pausePublishing(tx, scope, publishing.id);
      await save(tx, { ...rest, reconnect: repo.fullName });
      return false;
    });
  }
  function revoke(expected: SetupRepository, job?: string) {
    return githubEvent(
      expected.installationId,
      {
        action: "removed",
        removed: [{ id: expected.repositoryId, fullName: expected.fullName }],
      },
      expected,
      job,
    );
  }
  function repository(value: SetupRepository | null) {
    return bind(value, null);
  }
  function searched(linkId: string, date: string) {
    return access("write", async (tx, _site, setup) => {
      if (setup.search?.linkId === linkId && setup.search.date <= date) return;
      await save(tx, { ...setup, search: { linkId, date } });
    });
  }
  function activate(
    revision: string,
    live: Live,
    vault: string | undefined,
    automation?: LaunchAutomation,
    monitoring?: ScheduleInput,
  ) {
    return access("write", async (tx, site, setup) => {
      if (monitoring && (!automation?.recurring || !monitoring.startNow))
        throw new WorkspaceError(409, "APPROVAL_CHANGED");
      const monitoringDigest =
        monitoring &&
        createHash("sha256")
          .update(JSON.stringify(scheduleInput.parse(monitoring)))
          .digest("hex");
      const state = await setupSnapshot(tx, scope, site, live, actor.id);
      if (
        state.active &&
        (!isDeepStrictEqual(setup.launch?.automation, automation) ||
          setup.launch?.monitoringDigest !== monitoringDigest)
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const replay = state.active && setup.launch?.revision === revision;
      if (!replay && state.revision !== revision)
        throw new WorkspaceError(409, "SETUP_CHANGED");
      if (!state.canActivate || live.google !== "ready")
        throw new WorkspaceError(409, "SETUP_INCOMPLETE");
      if (state.active) return false;
      if (automation && site.content?.pause)
        throw new WorkspaceError(409, "NATIVE_REPOSITORY");
      const keys = await researchAuthorization(tx, scope, vault);
      if (!keys.data || !keys.models)
        throw new WorkspaceError(409, "RESEARCH_NOT_READY");
      if (monitoring) {
        const [existing] = await tx
          .select({ status: schedules.status })
          .from(schedules)
          .where(
            and(
              matches(scope, schedules),
              or(
                eq(schedules.status, "active"),
                eq(schedules.requestKey, monitoring.requestKey),
              ),
            ),
          )
          .limit(1);
        if (existing)
          throw new WorkspaceError(
            409,
            existing.status === "active"
              ? "MONITORING_ACTIVE"
              : "REQUEST_CONFLICT",
          );
        await enableScheduledAccess(
          tx,
          audit,
          workspaceId,
          projectId,
          state.name,
        );
        await checkService(
          database,
          actor,
          workspaceId,
          projectId,
          vault,
        ).createScheduleIn(tx, monitoring);
      }
      await save(tx, {
        ...setup,
        launch: {
          id: randomUUID(),
          revision,
          automation,
          monitoringDigest,
          researchAuthorization: keys.authorization,
          status: "queued",
          stage: "website",
          error: null,
        },
      });
      return true;
    });
  }
  async function authorizedLaunch(
    tx: Tx,
    site: Site,
    id: string,
    live: Live,
    vault: string | undefined,
  ) {
    const launch = site.setup?.launch;
    if (
      !launch?.researchAuthorization ||
      launch.id !== id ||
      launch.status !== "queued" ||
      live.google !== "ready"
    )
      return null;
    const state = await setupSnapshot(tx, scope, site, live, actor.id);
    if (!state.canActivate || state.revision !== launch.revision) return null;
    const keys = await researchAuthorization(tx, scope, vault);
    return keys.authorization === launch.researchAuthorization
      ? { state, launch }
      : null;
  }
  function prepareResearch(id: string, live: Live, vault: string | undefined) {
    return access("write", async (tx, site, setup) => {
      const consent = await authorizedLaunch(tx, site, id, live, vault);
      if (!consent) throw new WorkspaceError(409, "SETUP_CHANGED");
      const { state, launch } = consent;
      if (state.inventory === "failed")
        throw new WorkspaceError(409, "INVENTORY_FAILED");
      if (state.inventory === "ready") return true;
      if (state.inventory !== "profile") return false;
      const [scan] = await tx
        .select({
          status: inventories.profileStatus,
          locked: inventories.profileLocked,
        })
        .from(inventories)
        .where(matches(scope, inventories));
      if (
        scan &&
        ["queued", "running", "failed", "uncertain"].includes(scan.status)
      )
        return false;
      if (!scan || scan.locked || launch.stage === "profile")
        throw new WorkspaceError(409, "INVENTORY_FAILED");
      await tx
        .update(inventories)
        .set(queueProfile())
        .where(matches(scope, inventories));
      await save(tx, { ...setup, launch: { ...launch, stage: "profile" } });
      return false;
    });
  }
  function firstResearch(id: string, live: Live, vault: string | undefined) {
    return researchService(database, actor, scope, vault).firstRun(
      id,
      async (tx) => {
        const [site] = await tx
          .select()
          .from(siteProfiles)
          .where(matches(scope, siteProfiles));
        if (!site) return false;
        const consent = await authorizedLaunch(tx, site, id, live, vault);
        if (consent?.state.inventory !== "ready") return false;
        const updated = {
          ...site.setup,
          launch: {
            ...consent.launch,
            status: "waiting" as const,
            stage: "research" as const,
          },
        };
        const policy = consent.launch.automation;
        if (policy)
          updated.editorial = editorial({
            ...consent.state.preferences,
            review: policy.review,
          });
        await save(tx, updated);
        if (policy)
          await applyLaunch(
            tx,
            database,
            scope,
            actor,
            { ...site, setup: updated },
            vault,
            policy,
            consent.launch.researchAuthorization!,
          );
        return true;
      },
    );
  }
  function failed(id: string, error?: string) {
    return access("write", async (tx, _site, setup) => {
      if (setup.githubJob === id) {
        const review = setup.repositoryReview;
        if (review?.inspection?.preview?.status === "pending") {
          return save(tx, {
            ...setup,
            githubJob: undefined,
            launch: undefined,
            repositoryReview: {
              ...review,
              inspection: {
                ...review.inspection,
                preview: {
                  status: "failed",
                  reason: "The build could not finish. Recheck the repository.",
                },
              },
            },
          });
        }
        return save(tx, {
          ...setup,
          githubJob: undefined,
          launch: undefined,
          repositoryReview: retainMismatch(setup.repositoryReview, {
            verdict: "failed",
            named: 0,
            found: 0,
            matches: 0,
            previous: null,
          }),
        });
      }
      if (setup.inspection === id)
        return save(tx, {
          ...setup,
          inspection: undefined,
          inspectionFailed: true,
        });
      const { launch } = setup;
      if (launch?.id !== id || launch.status !== "queued") return;
      await save(tx, {
        ...setup,
        launch: {
          ...launch,
          status: "failed",
          error: error ?? "SETUP_INTERRUPTED",
        },
      });
    });
  }
  function advance(id: string, live: Live) {
    return access("write", async (tx, site, setup) => {
      const launch = setup.launch;
      if (
        launch?.id !== id ||
        launch.status !== "queued" ||
        launch.researchAuthorization
      )
        return;
      const state = await setupSnapshot(tx, scope, site, live, actor.id);
      const stale = state.revision !== launch.revision || !state.canActivate;
      const stage =
        state.inventory === "ready"
          ? "repository"
          : state.inventory === "profile"
            ? "profile"
            : "website";
      const error = stale
        ? "SETUP_CHANGED"
        : state.inventory === "failed"
          ? "INVENTORY_FAILED"
          : null;
      await save(tx, {
        ...setup,
        launch: {
          ...launch,
          status: error ? "failed" : "waiting",
          stage,
          error,
        },
      });
    });
  }
  return {
    edit,
    repository,
    bind,
    revoke,
    githubEvent,
    repositoryInputs,
    ownerPages: (repo: SetupRepository, mutation: PageMutation) =>
      access("write", async (tx, site, setup) => {
        if (!(await siteProof(tx, scope, site)).verified)
          throw new WorkspaceError(403, "GITHUB_ACCESS");
        const next = updatePages(setup, site.url, actor.id, repo, mutation);
        if (
          "page" in mutation &&
          mutation.page.verification?.status === "verified"
        )
          await recordOwnerChange(
            tx,
            scope,
            site.url,
            next.ownerPages!.source,
            mutation.page,
            mutation.ownerHash,
            mutation.before?.change?.support,
          );
        await save(tx, next);
      }),
    publishedPages: (source: string) =>
      access("read", async (tx, site) => {
        const current = sourceFor(site, actor.id);
        if (
          !current ||
          sourceIdentity(current) !== source ||
          !(await siteProof(tx, scope, site)).verified
        )
          throw new WorkspaceError(409, "SETUP_CHANGED");
        return publishedOwnerPages(tx, scope, site.url, source);
      }),
    ownerRewrite: (
      vault: string | undefined,
      repo: SetupRepository,
      page: TrackedPage,
      editorial: WebsiteSetup["editorial"],
      original: EditText,
    ) =>
      rewriteOwnerPage(
        database,
        actor,
        scope,
        vault,
        repo,
        page,
        editorial,
        original,
      ),
    ownerReview: (
      vault: string | undefined,
      repo: SetupRepository,
      page: TrackedPage,
      editorial: WebsiteSetup["editorial"],
    ) => ownerReviewer(database, actor, scope, vault, repo, page, editorial),
    trackedPages: () =>
      access("read", async (tx, site, setup) => {
        const source = sourceFor(site, actor.id);
        if (!source || !(await siteProof(tx, scope, site)).verified)
          return null;
        const settings = pageSettings(setup, site.url, source.repo);
        return {
          ...source,
          ...settings,
          staleReviews: await staleOwnerReviews(
            tx,
            scope,
            settings.pages,
            setup.editorial?.ownerFacts ?? [],
          ),
          editorial: setup.editorial,
          exclusions: site.exclusions,
          policy: consent(site),
        };
      }),
    previous,
    inspect,
    inspected,
    detectLaunch: (
      url: string,
      archivedAt: string | null,
      history: WebsiteSetup["search"] | null,
    ) =>
      access("read", async (tx, site, setup) => {
        if (site.url !== url || !(await siteProof(tx, scope, site)).verified)
          throw new WorkspaceError(409, "SETUP_CHANGED");
        const links = await readGoogleLinks(
          tx,
          scope.workspaceId,
          scope.projectId,
        );
        const link = links.find(
          (l) =>
            l.property.service === "search" && setupProperty(url, l.property),
        );
        let search: string | null = null;
        if (link) {
          const prior = await firstSearchDate(tx, setup, link.id);
          search =
            history &&
            history.linkId === link.id &&
            (!prior || history.date < prior)
              ? history.date
              : prior;
        }
        const prior = setup.age?.archivedAt;
        return launchAge(
          {
            age: {
              registeredAt: null,
              archivedAt:
                prior && (!archivedAt || prior < archivedAt)
                  ? prior
                  : archivedAt,
            },
          },
          search,
          null,
        );
      }),
    searched,
    activate,
    prepareResearch,
    firstResearch,
    advance,
    failed,
    current: () =>
      access("read", async (tx, site) => ({
        site: site.url,
        verified: (await siteProof(tx, scope, site)).verified,
        setup: site.setup ?? {},
      })),
    preferences: () =>
      access(
        "read",
        async (tx, site) => (await facts(tx, scope, site, false)).preferences,
      ),
    state: (live: Live) =>
      access("read", (tx, site) =>
        setupSnapshot(tx, scope, site, live, actor.id),
      ),
  };
}
function retainMismatch(
  previous: RepositoryReview | undefined,
  current: RepositoryReview | undefined,
) {
  if (
    previous?.verdict === "mismatch" &&
    (!current || current.verdict === "unknown" || current.verdict === "failed")
  )
    return previous;
  return current;
}
type GithubInstallationChange = {
  action: "added" | "removed" | "deleted" | "suspend";
  removed: { id?: number; fullName: string }[];
};
export async function githubInstallationEvent(
  database: Database,
  installationId: number,
  event: GithubInstallationChange,
) {
  const { rows } = await database.db.execute<
    ProviderScope & { ownerId: string }
  >(
    sql`select "workspaceId","projectId","ownerId" from neatseo.github_projects(${installationId})`,
  );
  const queued: string[] = [];
  for (const { workspaceId, projectId, ownerId } of rows) {
    const actor = await setupActor(database, ownerId);
    if (!actor) continue;
    const service = setupService(database, actor, { workspaceId, projectId });
    if (await service.githubEvent(installationId, event))
      queued.push(projectId);
  }
  return queued;
}
export type PendingSetup = ProviderScope & {
  ownerId: string;
  inspection: string | null;
  activation: string | null;
  review: string | null;
};
export async function retryParkedPublications(database: Database) {
  const { rows } = await database.db.execute<{ queued: number }>(
    sql`select neatseo.retry_parked_publications() as queued`,
  );
  return required(rows[0]).queued;
}
export async function pendingSetups(database: Database) {
  const { rows } = await database.db.execute<PendingSetup>(
    sql`select *,null::text as review from neatseo.setup_pending()
    union all select "workspaceId","projectId","ownerId",null,null,review from neatseo.github_projects(null)`,
  );
  return rows;
}

export async function setupActor(database: Database, ownerId: string) {
  const [actor] = await database.db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(and(eq(user.id, ownerId), eq(user.emailVerified, true)));
  return actor;
}
