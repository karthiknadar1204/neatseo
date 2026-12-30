import {
  setupRepositoryOption,
  googleDiscovery,
  googlePropertyFit,
  googleSitemapSubmission,
  googleServiceName,
  googlePropertySetup,
} from "@repo/contracts";
import { googleService, setupService, WorkspaceError } from "@repo/db";
import { z } from "zod";
import {
  none,
  operation,
  mutation,
  destructiveMutation,
  scope,
  type AgentContext,
} from "./agent-definition";
import { discover } from "./setup-google";
import { sitemapForProject } from "./google-sitemap";
import { setupSearchProperty } from "./setup-verification";

const project = ({ workspaceId, projectId }: AgentContext) => ({
  workspaceId,
  projectId,
});
const setup = (c: AgentContext) =>
  setupService(c.database, c.actor, project(c));
const google = (c: AgentContext) => googleService(...scope(c), c.vaultKey);
const googleSetup = () => process.env.GOOGLE_SETUP_SCOPES === "1";
async function bound(c: AgentContext) {
  const { setup: current, site, verified } = await setup(c).current();
  const repo = current.repository;
  if (!repo || repo.ownerId !== c.actor.id || !c.github || !c.grantId)
    throw new WorkspaceError(409, "GITHUB_ACCESS");
  return {
    current,
    site,
    verified,
    repo,
    github: c.github,
    session: "agent:" + c.grantId,
  };
}
async function sitemap(
  c: AgentContext,
  submission: { linkId: string; sitemap: string } | null,
) {
  const { site, verified } = await setup(c).current();
  return sitemapForProject(
    google(c),
    c.reporting,
    { url: site, monitoringAllowed: verified },
    googleSetup(),
    submission,
  );
}
export const integrationOperations = [
  operation(
    "get_setup_repository",
    "Read the bound repository, identity signals, branch, commit and baseline comparison. Use live=true to recheck GitHub permissions without changing the binding.",
    z.strictObject({ live: z.boolean().optional() }),
    "publication",
    async (c, { live }) => {
      const service = setup(c);
      const { setup: current } = await service.current();
      if (!current.repository || current.repository.ownerId !== c.actor.id)
        return { status: current.repository ? "revoked" : "missing" };
      const { github, repo, site, verified } = await bound(c);
      const { githubJob, repositoryReview } = current;
      const inspection = repositoryReview?.inspection;
      const checked = live ? await github.verify(repo) : null;
      const preview = inspection?.preview;
      const captures =
        verified &&
        !githubJob &&
        inspection?.site === site &&
        inspection.sha === repo.sha &&
        preview?.status === "complete" &&
        Date.parse(preview.expiresAt) > Date.now()
          ? preview.captures.map((item, index) => {
              const prefix =
                "/api/v1/workspaces/" +
                c.workspaceId +
                "/projects/" +
                c.projectId +
                "/setup/github/preview/" +
                preview.id +
                "/" +
                index;
              return {
                ...item,
                buildUrl: prefix + "/build",
                liveUrl: item.live ? prefix + "/live" : null,
              };
            })
          : [];
      return {
        status:
          checked?.status ??
          (githubJob ? "checking" : (repositoryReview?.verdict ?? "unknown")),
        repository: repo,
        mergeBlocker: checked?.mergeBlocker,
        review: repositoryReview && {
          ...repositoryReview,
          inspection: inspection && { ...inspection, writing: undefined },
        },
        captures,
      };
    },
  ),
  operation(
    "list_setup_repositories",
    "Inspect repositories allowed by this site's installation. Authorize the initial GitHub binding in the browser.",
    none,
    "publication",
    async (c) => {
      const { repo, github, session } = await bound(c);
      const { used } = await setup(c).previous();
      const choices = await github.choices(
        session,
        c.actor.id,
        project(c),
        repo,
        true,
      );
      return {
        ...choices,
        options: choices.options.filter(
          (option) => !used.includes(option.repositoryId),
        ),
      };
    },
  ),
  destructiveMutation(
    "select_setup_repository",
    "Change repository within the approved installation. Use the exact selected option and current branch SHA. A new binding triggers an isolated inspection.",
    z.strictObject({
      ...setupRepositoryOption.shape,
      expectedSha: z.string(),
      confirm: z.literal(true),
    }),
    "publication",
    async (c, { expectedSha, repositoryId, installationId, fullName }) => {
      const { repo, github, session, verified } = await bound(c);
      const service = setup(c);
      if (
        !verified ||
        repo.sha !== expectedSha ||
        repo.installationId !== installationId
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const { used } = await service.previous();
      if (used.includes(repositoryId))
        throw new WorkspaceError(409, "GITHUB_IN_USE");
      const next = await github.select(session, c.actor.id, project(c), repo, {
        installationId,
        repositoryId,
        fullName,
      });
      await service.bind(next, { expected: repo });
      await c.workflows?.setup?.(c.projectId).catch(() => undefined);
      return { repository: next };
    },
  ),
  operation(
    "get_google_status",
    "Inspect current Google reporting links and grants for this project. No authorization changes.",
    none,
    "setup",
    async (c) => {
      const { links, grants } = await google(c).status();
      return {
        configured: !!c.reporting,
        links,
        grants: grants.map(
          ({ id, email, services, reconnect, setupAccess }) => ({
            id,
            email,
            services,
            reconnect,
            setupAccess,
          }),
        ),
      };
    },
  ),
  operation(
    "list_google_properties",
    "Find reporting properties for a selected grant. Only matching properties can be connected from an agent.",
    z.strictObject(googleDiscovery.shape),
    "setup",
    async (c, { grantId, service }) => {
      const { site } = await setup(c).current();
      const properties = await discover(
        google(c),
        c.reporting,
        grantId,
        service,
        false,
      );
      const matching = properties.filter(
        (p) => googlePropertyFit(site, p) === "matched",
      );
      return {
        site,
        service,
        grantId,
        matching,
        unmatched: properties.length - matching.length,
      };
    },
  ),
  mutation(
    "select_google_property",
    "Link a confirmed matching Search Console property or GA4 stream. This can start an import.",
    z.strictObject({
      grantId: z.uuid(),
      service: googleServiceName,
      id: z.string().min(1),
      streamId: z.string().min(1).optional(),
      confirm: z.literal(true),
    }),
    "setup",
    async (c, { grantId, service, id, streamId }) => {
      const store = google(c);
      const properties = await discover(
        store,
        c.reporting,
        grantId,
        service,
        true,
      );
      const { site } = await setup(c).current();
      const matches = properties.filter(
        (property) =>
          property.id === id &&
          property.streamId === (streamId ?? null) &&
          googlePropertyFit(site, property) === "matched",
      );
      if (matches.length !== 1)
        throw new WorkspaceError(409, "GOOGLE_PROPERTY_MISMATCH");
      const property = matches[0]!;
      const { links } = await store.status();
      const existing = links.find((link) => link.property.service === service);
      if (existing) {
        if (
          existing.grantId !== grantId ||
          existing.property.id !== property.id ||
          existing.property.streamId !== property.streamId
        )
          throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
        return {
          linked: existing.property,
          linkId: existing.id,
          existing: true,
        };
      }
      const linkId = await store.link(grantId, property);
      return { linked: property, linkId, existing: false };
    },
  ),
  mutation(
    "sync_google_property",
    "Request an import of the selected linked property.",
    z.strictObject({ linkId: z.uuid(), confirm: z.literal(true) }),
    "setup",
    async (c, { linkId }) => {
      await google(c).requestSync(linkId);
      return { requested: true, linkId };
    },
  ),
  operation(
    "get_sitemap",
    "Inspect public sitemap and current Search Console submission and permissions.",
    none,
    "setup",
    (c) => sitemap(c, null),
  ),
  mutation(
    "submit_sitemap",
    "Submit the exact current sitemap to the selected Search Console property with owner and Google setup access.",
    z.strictObject({
      ...googleSitemapSubmission.shape,
      confirm: z.literal(true),
    }),
    "setup",
    async (c, { sitemap: url, linkId }) => sitemap(c, { sitemap: url, linkId }),
  ),
  destructiveMutation(
    "setup_google_property",
    "Request site ownership setup in Google. Writing a verification file additionally requires explicit destination confirmation and publication access.",
    z.strictObject({ request: googlePropertySetup, confirm: z.literal(true) }),
    "setup",
    async (c, { request }) => {
      if (request.confirmation && !c.grantedScopes?.includes("publication"))
        throw new WorkspaceError(403, "INSUFFICIENT_SCOPE");
      return setupSearchProperty(
        google(c),
        setup(c),
        c.reporting,
        c.actor.id,
        request,
        googleSetup(),
      );
    },
  ),
];
