import { readGoogleConfig } from "@repo/config";
import {
  googleMatch,
  setupProperty,
  type LivePublication,
} from "@repo/contracts";
import {
  googleService,
  NativeFailure,
  type Database,
  type PublicationBuild,
} from "@repo/db";
import { checkSetupScopes, inspectPage, submitSitemap } from "@repo/google";
import { googleAccess } from "../setup-google";
import { deploymentStatus, githubApp } from "../setup-github-client";
import { verifyLive, verifySitemap } from "./live";

type Env = Record<string, string | undefined>;

async function searchConsole(
  input: PublicationBuild,
  database: Database,
  vault: string,
  env: Env,
  live: LivePublication,
) {
  const { actor, scope } = input.verification!;
  const store = googleService(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
    vault,
  );
  const config = readGoogleConfig(env);
  const state = await store.status();
  const site = input.native.site;
  const link = state.links.find(
    (l) =>
      l.property.service === "search" &&
      setupProperty(site, l.property) &&
      googleMatch(live.url, l.property),
  );
  const grant = state.grants.find(
    (g) =>
      g.id === link?.grantId && g.services.includes("search") && !g.reconnect,
  );
  if (!config || !grant || !link) {
    live.indexing = {
      status: "unavailable",
      checkedAt: null,
      reason: "Connect Search Console for this site to inspect the URL.",
    };
    return;
  }
  const sitemap = live.sitemap;
  await googleAccess(
    store,
    config,
    grant.id,
    "search",
    false,
    async (token) => {
      if (
        sitemap.status === "verified" &&
        sitemap.url &&
        grant.setupAccess &&
        env.GOOGLE_SETUP_SCOPES === "1" &&
        googleMatch(sitemap.url, link.property)
      ) {
        try {
          await checkSetupScopes(token);
          await input.guard();
          const latest = await store.status();
          if (
            latest.links.some(
              (l) =>
                l.id === link.id &&
                l.grantId === grant.id &&
                l.property.id === link.property.id,
            ) &&
            latest.grants.some(
              (g) => g.id === grant.id && g.setupAccess && !g.reconnect,
            ) &&
            (await store.isOwner())
          ) {
            await submitSitemap(token, link.property.id, sitemap.url);
            sitemap.status = "submitted";
          }
        } catch {
          sitemap.status = "failed";
        }
      }
      const inspection = await inspectPage(token, link.property, live.url);
      const { verdict, error, checkedAt, coverage } = inspection;
      live.indexing = {
        status: error
          ? "failed"
          : verdict === "PASS"
            ? "indexed"
            : verdict === "FAIL" || verdict === "NEUTRAL"
              ? "not-indexed"
              : "unknown",
        checkedAt,
        reason: error
          ? "Google could not inspect the page. Check the Search Console connection."
          : coverage,
      };
    },
  );
}

export async function verifyPublication(
  input: PublicationBuild,
  database: Database,
  vault: string,
  env: Env,
) {
  const { view, verification, native, memo } = input;
  const { draft, plan } = native.article;
  if (
    !verification ||
    !draft ||
    !plan ||
    !view.mergeSha ||
    view.status !== "merged"
  )
    throw new NativeFailure("Verification requires a merged revision.");
  const { live } = verification;
  const app = githubApp(env);
  const url = new URL(input.route, native.site).href;
  const [observed, deployment] = await Promise.all([
    verifyLive({
      site: native.site,
      url,
      title: live.editedTitle ?? plan.title,
      ownerHash: verification.ownerHash,
      markdown: draft.markdown,
      faq: draft.faq,
      improvement: native.article.improvement,
      description:
        native.article.improvement?.linkOnly ||
        native.article.improvement?.focused
          ? plan.description
          : undefined,
      incoming: native.view.incoming,
      previousHash: typeof memo.priorHash === "string" ? memo.priorHash : null,
    }),
    app
      ? deploymentStatus(app, input.repo, view.mergeSha).catch(
          () => "unknown" as const,
        )
      : ("unknown" as const),
  ]);
  live.deployment = deployment;
  if (!observed.ok) {
    verification.absent = "absent" in observed && observed.absent === true;
    live.status = "failed";
    live.reason = observed.reason;
    return "done" as const;
  }
  if (!live.verifiedAt && plan.mode === "new" && observed.publishedAt) {
    const date = Date.parse(observed.publishedAt);
    if (date >= Date.parse(live.mergedAt) && date <= Date.now())
      live.publishedAt = new Date(date).toISOString();
  }
  live.url = observed.url;
  live.canonical = observed.canonical;
  live.reason = null;
  live.status = "live";
  const map = await verifySitemap(native.site, live.url).catch(() => null);
  const submitted =
    map?.ok &&
    map.url === live.sitemap.url &&
    live.sitemap.status === "submitted";
  live.sitemap = map?.ok
    ? { url: map.url, status: submitted ? "submitted" : "verified" }
    : { url: null, status: map ? "invalid" : "failed" };
  await searchConsole(input, database, vault, env, live).catch(() => {
    live.indexing = {
      status: "failed",
      checkedAt: new Date().toISOString(),
      reason: "Search Console is unavailable. Check the connected property.",
    };
  });
  return "done" as const;
}
