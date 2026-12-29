import { createHash } from "node:crypto";
import { pageReviewCriteria } from "@repo/contracts";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NativeFailure,
  temporaryDatabaseError,
  WorkspaceError,
  type setupService,
} from "@repo/db";
import { githubApp, repositoryArchive } from "../setup-github-client";
import { extractRepository } from "../repository-archive";
import { publicSettings } from "../repository-preview";
import { buildPreview, sandboxAuthorized } from "../sandbox/provider";
import { PreviewError } from "../sandbox";
import { verifyOwnerPage } from "../publication/live";
import { assess } from "./visual";
import { previewSizes } from "./build";
import type { Text } from "./owner-markdown";

type Service = ReturnType<typeof setupService>;
type Source = NonNullable<Awaited<ReturnType<Service["trackedPages"]>>>;
type Pending = NonNullable<Source["pages"][number]["change"]>;
type Env = Record<string, string | undefined>;

export function ownerBinding(source: Source, change: Pending) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        change.baseSha,
        change.headSha,
        source.source,
        source.native.root,
        source.native.articles,
        source.exclusions,
        change.support?.uses.map(({ fact, quote, section, owner }) => [
          section,
          quote,
          owner,
          fact?.key,
        ]) ?? source.editorial?.ownerFacts,
        source.editorial?.houseRules,
        pageReviewCriteria,
      ]),
    )
    .digest("hex");
}

export async function reviewEdit(
  source: Source,
  change: Pending,
  url: string,
  original: Text,
  proposed: Text,
  files: Map<string, string>,
  reviewer: ReturnType<Service["ownerReview"]>,
  env: Env,
) {
  const { site, repo, native, exclusions } = source;
  const app = githubApp(env);
  if (!app || !env.REDIS_URL)
    return "Connect GitHub and the preview cache before resubmitting the edit.";
  if (!sandboxAuthorized(reviewer.projectId, env))
    return "Authorize the project for the selected sandbox or use local Docker.";
  const live = await verifyOwnerPage(site, url, exclusions, original);
  if (!live.ok)
    return (
      "The current source could not be matched to the live page. " + live.reason
    );
  const directory = await mkdtemp(join(tmpdir(), "neatseo-owner-"));
  try {
    const problem = await reviewer.review(original, proposed);
    if (problem) return problem;
    const tree = await extractRepository(
      await repositoryArchive(app, { ...repo, sha: change.baseSha }),
      directory,
    );
    for (const [path, text] of files) {
      if (!tree.paths.includes(path))
        return "Refresh the source before reviewing this change.";
      await writeFile(join(directory, path), text, { flag: "w", mode: 0o600 });
    }
    const route = new URL(url).pathname;
    const home = new URL(site).pathname;
    const path = route.replace(/\/+$/, "");
    const listing = native.articles.listing
      ? home.replace(/\/+$/, "") + native.articles.listing
      : path.slice(0, path.lastIndexOf("/")) || "/";
    const article = {
      route,
      home,
      listing,
      url,
      title: proposed.title,
      description: proposed.description,
      markdown: proposed.body,
      images: 0,
      faq: [],
      forwarded: native.forwarded,
    };
    const shots = await buildPreview(
      {
        id: reviewer.id,
        directory,
        root: native.root,
        article,
        viewports: previewSizes,
        routes: [...new Set([route, listing, home])],
        publicConfig: await publicSettings(
          site,
          native.root,
          tree.files,
          exclusions,
        ),
      },
      env,
      reviewer.projectId,
    );
    const findings = await assess(
      {
        native,
        site,
        exclusions,
        article: { target: url },
        generate: reviewer.generate,
        view: {
          id: reviewer.id,
          route,
          listing,
          status: "running",
          revision: 1,
          step: "Checking owner edit",
          sha: change.headSha,
          repository: repo.fullName,
          files: [],
          checks: [],
          warnings: [],
          reason: null,
          costMicros: 0,
          repairs: 0,
          captures: [],
          expiresAt: null,
        },
      },
      shots,
      home,
      env.REDIS_URL,
      [],
    );
    return findings[0] ?? null;
  } catch (error) {
    if (temporaryDatabaseError(error)) throw error;
    if (error instanceof PreviewError)
      return (
        "The isolated preview failed. " +
        error.code.replaceAll("_", " ").toLowerCase() +
        "."
      );
    if (error instanceof WorkspaceError) {
      if (
        ["GITHUB_CHANGED", "GITHUB_UNAVAILABLE", "CONTENT_CHANGED"].includes(
          error.code,
        )
      )
        throw error;
      return "The model review could not finish. Check the project's provider and review settings.";
    }
    if (error instanceof NativeFailure) return error.message;
    console.error(
      "Owner review failed",
      reviewer.id,
      error instanceof Error ? error.name : "UnknownError",
    );
    return "The edit could not be verified. Check the project’s model and sandbox before resubmitting.";
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
