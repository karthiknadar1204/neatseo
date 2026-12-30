import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/mini";
import {
  launchAutomation,
  scheduleInput,
  deletionInput,
  normalizeWebsite,
  websiteIdentity,
  resourceId,
  setupAddress,
  setupProperty,
  setupEdit,
  setupRepositoryOption,
  type SetupState,
  type SetupRepository,
} from "@repo/contracts";
import {
  setupDirectory,
  setupService,
  WorkspaceError,
  googleService,
  type Database,
} from "@repo/db";
import { json, id } from "./validation";
import type { Identity, Reporting } from "./google-routes";
import { firstImpression, verifySearch } from "./setup-google";
import { websiteAge } from "worker/website";
import type { WorkflowControl } from "./workflows";
import type { SetupGithub } from "./setup-github";
import {
  pendingQualification,
  clearQualification,
} from "./qualification-routes";

const empty = z.strictObject({});
export const activate = z.strictObject({
  firstResearch: z.literal(true),
  automation: z.optional(launchAutomation),
  monitoring: z.optional(scheduleInput),
  revision: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
});
type Service = ReturnType<typeof setupService>;
type Variables = Identity & {
  service: Service;
  launch: (input: z.infer<typeof activate>) => Promise<SetupState>;
  scope: { workspaceId: string; projectId: string };
  view: (
    refresh?:
      boolean | "recheck" | "merge" | "github" | "repository" | "google",
    google?: SetupState["google"],
  ) => Promise<SetupState>;
  search: (connect: boolean) => Promise<SetupState["google"]>;
};
function deliver(workflows: WorkflowControl | undefined) {
  return async (projectId: string) =>
    workflows
      ?.setup?.(projectId)
      .catch(() =>
        console.warn(JSON.stringify({ event: "setup_dispatch_pending" })),
      );
}

export function setupActions(
  database: Database,
  actor: Identity["actor"],
  { workspaceId, projectId }: Variables["scope"],
  vault: string | undefined,
  google: Reporting,
  github: SetupGithub,
  workflows: WorkflowControl | undefined,
): Pick<Variables, "service" | "view" | "launch" | "search"> {
  const notify = deliver(workflows);
  async function refreshBinding(
    service: Service,
    repo: SetupRepository,
    projectId: string,
    review: "initial" | "recheck" | "status" | null,
    automaticMerge: boolean,
  ) {
    if (review === "status") return github.check(repo);
    const { status, repository, mergeBlocker } = await github.verify(repo);
    if (automaticMerge && status === "ready" && mergeBlocker)
      throw new WorkspaceError(409, mergeBlocker);
    if (status === "revoked") await service.revoke(repo);
    if (
      repository &&
      ((review === "recheck" && status === "changed") ||
        ((repository.fullName !== repo.fullName ||
          (repo.canPublish && !repository.canPublish)) &&
          repository.sha === repo.sha &&
          repository.branch === repo.branch))
    ) {
      await service.bind(repository, { expected: repo });
      await notify(projectId);
      return repository.canPublish
        ? ("ready" as const)
        : ("read_only" as const);
    }
    if (
      review &&
      (status === "ready" || status === "read_only") &&
      (await service.githubEvent(
        repo.installationId,
        { action: review, removed: [] },
        repo,
      ))
    )
      await notify(projectId);
    return status;
  }
  const service = setupService(database, actor, {
    workspaceId,
    projectId,
  });
  const search = async (connect: boolean, url?: string) =>
    verifySearch(
      googleService(database, actor, workspaceId, projectId, vault),
      service,
      google,
      url ?? (await service.current()).site,
      connect,
    );
  const view: Variables["view"] = async (refresh, googleStatus) => {
    if (!refresh)
      return service.state({
        github: github.configured ? "ready" : "disabled",
        google: googleStatus,
        available: !!workflows?.setup && (await workflows.health()) === "ready",
      });
    const { setup, site, verified } = await service.current();
    const repo = setup.repository;
    if (refresh === "recheck" && (!repo || repo.ownerId !== actor.id))
      throw new WorkspaceError(409, "GITHUB_ACCESS");
    const prior = setup.repositoryReview;
    const needsCheck = prior?.inspection
      ? prior.inspection.site !== site ||
        (verified && prior.inspection.preview?.status === "unverified")
      : prior?.verdict === "match" || prior?.verdict === "unknown";
    const review = setup.githubJob
      ? null
      : refresh === "recheck" || needsCheck
        ? "recheck"
        : prior
          ? null
          : "initial";
    const health = workflows?.setup ? workflows.health() : null;
    const git: SetupState["github"] | Promise<SetupState["github"]> =
      !github.configured
        ? "disabled"
        : !repo
          ? "missing"
          : repo.ownerId !== actor.id
            ? "revoked"
            : refresh !== "google" &&
                !(refresh === "repository" && setup.githubJob)
              ? refreshBinding(
                  service,
                  repo,
                  projectId,
                  refresh === "github" ? "status" : review,
                  refresh === "merge",
                )
              : repo.canPublish
                ? "ready"
                : "read_only";
    const [githubStatus, property, readiness] = await Promise.all([
      git,
      (refresh === true || refresh === "merge" || refresh === "google") &&
      google
        ? search(false, site)
        : googleStatus,
      health,
    ]);
    return service.state({
      github: githubStatus,
      google: property,
      available: readiness === "ready",
    });
  };
  async function launch(input: z.infer<typeof activate>) {
    const { revision, automation, monitoring } = input;
    if (monitoring && (!automation || !monitoring.startNow))
      throw new WorkspaceError(409, "APPROVAL_CHANGED");
    const state = await view(
      automation?.publishing === "merge" ? "merge" : true,
    );
    if (
      (!state.active && state.revision !== revision) ||
      state.github === "changed"
    )
      throw new WorkspaceError(409, "SETUP_CHANGED");
    if (!workflows?.setup || (await workflows.health()) !== "ready")
      throw new WorkspaceError(409, "SETUP_OFFLINE");
    if (!state.canActivate || !google)
      throw new WorkspaceError(409, "SETUP_INCOMPLETE");
    const queued = await service.activate(
      revision,
      {
        github: state.github,
        google: state.google,
        available: true,
      },
      vault,
      automation,
      monitoring,
    );
    if (queued) await notify(projectId);
    return view();
  }
  return { service, view, search, launch };
}

export function setupRoutes(
  database: Database,
  secret: string,
  vault: string | undefined,
  google: Reporting,
  github: SetupGithub,
  workflows: WorkflowControl | undefined,
) {
  const api = new Hono<{ Variables: Variables }>();
  api.onError((e, c) => {
    if (e instanceof WorkspaceError) return c.json({ code: e.code }, e.status);
    if (e instanceof HTTPException && e.status === 400)
      return c.json({ code: "INVALID_INPUT" }, 400);
    if (e instanceof HTTPException && e.status === 404) return c.notFound();
    throw e;
  });
  const notify = deliver(workflows);
  const limit = bodyLimit({ maxSize: 32768 });
  api.get("/setup", async (c) =>
    c.json({ projects: await setupDirectory(database, c.var.actor).list() }),
  );
  api.post("/setup", limit, json(setupAddress), async (c) => {
    const data = c.req.valid("json");
    const pending = await pendingQualification(c, secret);
    const directory = setupDirectory(database, c.var.actor);
    if (!pending) {
      const identity = websiteIdentity(data.url);
      const existing = (await directory.list()).filter(
        (s) =>
          identity &&
          (!data.workspaceId || s.workspaceId === data.workspaceId) &&
          (!data.projectId || s.projectId === data.projectId) &&
          websiteIdentity(s.url) === identity,
      );
      if (existing.length === 1) return c.json(existing[0]!);
      throw new WorkspaceError(409, "QUALIFICATION_REQUIRED");
    }
    if (
      !pending.canContinue ||
      normalizeWebsite(data.url)?.href !== pending.url
    )
      throw new WorkspaceError(409, "QUALIFICATION_REQUIRED");
    const current = await directory.open(pending, data);
    await notify(current.projectId);
    clearQualification(c);
    return c.json(current);
  });
  const project = api.basePath(
    "/workspaces/:workspaceId/projects/:projectId/setup",
  );
  project.use("*", limit, async (c, next) => {
    const workspaceId = id(c.req.param("workspaceId") ?? "", resourceId),
      projectId = id(c.req.param("projectId") ?? "", resourceId);
    const scope = { workspaceId, projectId };
    const actions = setupActions(
      database,
      c.var.actor,
      scope,
      vault,
      google,
      github,
      workflows,
    );
    c.set("scope", scope);
    c.set("service", actions.service);
    c.set("search", actions.search);
    c.set("view", actions.view);
    c.set("launch", actions.launch);
    await next();
  });
  project.get("/", async (c) => {
    const refresh = c.req.query("refresh");
    return c.json(
      await c.var.view(
        refresh === "github" || refresh === "repository" || refresh === "google"
          ? refresh
          : refresh === "1",
      ),
    );
  });
  project.post("/inspect", json(empty), async (c) => {
    if (await c.var.service.inspect()) await notify(c.req.param("projectId"));
    return c.json({ ok: true }, 202);
  });
  project.post("/launch-date", json(empty), async (c) => {
    const { site, verified } = await c.var.service.current();
    if (!verified) throw new WorkspaceError(409, "SITE_UNVERIFIED");
    const store = googleService(
      database,
      c.var.actor,
      c.var.scope.workspaceId,
      c.var.scope.projectId,
      vault,
    );
    async function search() {
      if (!google) return null;
      const { links } = await store.status();
      const link = links.find(
        (l) =>
          l.property.service === "search" && setupProperty(site, l.property),
      );
      if (!link) return null;
      const date = await firstImpression(
        store,
        google,
        link.grantId,
        link.property,
      );
      return date ? { linkId: link.id, date } : null;
    }
    const [age, history] = await Promise.all([
      websiteAge(site),
      search().catch(() => null),
    ]);
    return c.json(
      await c.var.service.detectLaunch(site, age.archivedAt, history),
    );
  });
  project.patch("/", json(setupEdit), async (c) => {
    await c.var.service.edit(c.req.valid("json"));
    return c.json(await c.var.view());
  });
  project.post("/google", json(empty), async (c) => {
    const result = await c.var.search(true);
    return c.json(await c.var.view(false, result));
  });
  project.post(
    "/github/begin",
    json(
      z.strictObject({
        install: z.boolean(),
        settings: z.optional(z.boolean()),
        handoff: z.optional(z.string().check(z.regex(/^[\w-]{43}$/))),
      }),
    ),
    async (c) => {
      await c.var.service.current();
      return c.json({
        url: await github.begin(
          c.var.sessionId,
          c.req.param("workspaceId"),
          c.req.param("projectId"),
          c.req.valid("json").install,
          c.req.valid("json").handoff,
          c.req.valid("json").settings,
        ),
      });
    },
  );
  project.get("/github/preview/:id/:index/:side", async (c) => {
    const { id, index, side } = c.req.param();
    const { setup, site, verified } = await c.var.service.current();
    const inspection = setup.repositoryReview?.inspection,
      preview = inspection?.preview;
    if (
      !setup.repository ||
      setup.repository.ownerId !== c.var.actor.id ||
      !verified ||
      setup.githubJob ||
      inspection?.site !== site ||
      inspection.sha !== setup.repository.sha ||
      preview?.status !== "complete" ||
      preview.id !== id ||
      Date.parse(preview.expiresAt) <= Date.now() ||
      !/^\d$/.test(index) ||
      !["live", "build"].includes(side)
    )
      return c.notFound();
    const capture = preview.captures[Number(index)];
    if (!capture || (side === "live" && !capture.live)) return c.notFound();
    const data = await github.preview(id, Number(index), side);
    if (!data) return c.notFound();
    return c.body(new Uint8Array(Buffer.from(data, "base64")), 200, {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });
  project.get("/github", async (c) => {
    const { prior, used } = await c.var.service.previous();
    const match =
      c.req.query("match") === "1"
        ? await c.var.service.repositoryInputs()
        : undefined;
    const result = await github.choices(
      c.var.sessionId,
      c.var.actor.id,
      c.var.scope,
      prior,
      c.req.query("refresh") === "1",
      match?.verified && !match.destination
        ? { site: match.site, exclusions: match.exclusions, used }
        : undefined,
    );
    return c.json({
      ...result,
      options: result.options.filter((o) => !used.includes(o.repositoryId)),
    });
  });
  project.post("/github", json(setupRepositoryOption), async (c) => {
    const { prior, used } = await c.var.service.previous();
    const selected = c.req.valid("json");
    if (used.includes(selected.repositoryId))
      throw new WorkspaceError(409, "GITHUB_IN_USE");
    const { site, setup, verified } = await c.var.service.current();
    if (
      c.req.query("automatic") === "1" &&
      (!verified || setup.repository || setup.reconnect)
    )
      throw new WorkspaceError(409, "SETUP_CHANGED");
    const args = [
      c.var.sessionId,
      c.var.actor.id,
      c.var.scope,
      prior,
      selected,
    ] as const;
    let repo: SetupRepository;
    try {
      repo = await github.select(...args);
    } catch (error) {
      if (!(error instanceof WorkspaceError) || error.code !== "GITHUB_EMPTY")
        throw error;
      const candidate = await github.candidate(...args);
      const recovery = await github.alternative(site, candidate, used);
      if (!recovery.replacement) throw error;
      repo = recovery.replacement;
    }
    await c.var.service.bind(repo, { expected: setup.repository ?? null });
    await notify(c.var.scope.projectId);
    return c.json(await c.var.view());
  });
  project.post("/github/recheck", json(empty), async (c) =>
    c.json(await c.var.view("recheck")),
  );
  project.delete(
    "/github",
    json(
      z.strictObject({
        ...deletionInput.shape,
        repositoryId: setupRepositoryOption.shape.repositoryId,
      }),
    ),
    async (c) => {
      const { confirm, repositoryId } = c.req.valid("json");
      const { setup } = await c.var.service.current();
      const expected = setup.repository;
      if (
        !expected ||
        expected.repositoryId !== repositoryId ||
        expected.fullName.toLowerCase() !== confirm.toLowerCase()
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      await c.var.service.bind(null, { expected });
      await github.clear(c.var.sessionId, c.var.actor.id, c.var.scope);
      return c.json(await c.var.view());
    },
  );
  project.post("/activate", json(activate), async (c) => {
    return c.json(await c.var.launch(c.req.valid("json")), 202);
  });
  return api;
}
