import { randomBytes } from "node:crypto";
import { setupRepository, type RepositoryReview } from "@repo/contracts";
import type { ProviderScope } from "../src/provider-targets";
import type { NativeJob } from "../src/native-plan";
import { nativeIdentity } from "../src/native-jobs";
import { sealSecret } from "../src/vault";

export function articleRepository(
  ownerId: string,
  site: string,
  repositoryId: number,
  pattern: string,
  canPublish: boolean,
) {
  const repo = setupRepository.parse({
    ownerId,
    installationId: 38,
    repositoryId,
    fullName: "studio/content-" + repositoryId,
    sha: randomBytes(20).toString("hex"),
    branch: "main",
    login: "studio",
    githubUserId: 7,
    canPublish,
  });
  const repositoryReview: RepositoryReview = {
    verdict: "match",
    previous: null,
    named: 3,
    found: 3,
    matches: 0,
    inspection: {
      site,
      sha: repo.sha,
      inspectedAt: new Date().toISOString(),
      identity: {
        root: "",
        verdict: "match",
        signals: [],
        candidates: [""],
        assets: { named: 3, found: 3 },
      },
      files: 3,
      excluded: 0,
      pages: 1,
      deployments: 0,
      proposal: null,
      preview: null,
      implementation: {
        root: "",
        framework: "next",
        packageManager: "npm",
        buildCommand: "npm run build",
        routing: "app",
        articleRoutes: [],
        exampleRoutes: ["/"],
        articles: {
          kind: "markdown",
          directory: "content",
          pattern,
          template: null,
          frontmatter: ["title"],
          dated: false,
          bodyHeading: false,
          store: null,
          reason: "Markdown articles",
        },
        occupied: [],
        suggestedRoute: null,
        forwarded: ["/blog"],
        layouts: [],
        components: [],
        styles: [],
        fonts: [],
        colors: [],
        metadata: [],
        openGraph: [],
        sitemaps: [],
        images: [],
        internalLinks: [],
      },
    },
  };
  return { repository: repo, repositoryReview };
}

export function savePreview(
  scope: ProviderScope,
  id: string,
  native: NativeJob,
  path: string,
  markdown: string,
  vault: string,
) {
  native.due = null;
  native.view.status = "ready";
  native.view.step = "Preview ready";
  native.view.expiresAt = new Date(Date.now() - 10000).toISOString();
  native.view.files = [{ path, created: true }];
  native.sealed = sealSecret(
    nativeIdentity(scope, id, native.view),
    JSON.stringify([[path, markdown]]),
    vault,
  );
}
