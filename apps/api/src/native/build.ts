import { renderEvidence } from "../site-preview";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, posix } from "node:path";
import { NativeFailure, nativeDestination, type NativeBuild } from "@repo/db";
import { readEvidencePage } from "worker/article-evidence-fetch";
import {
  githubApp,
  repositoryArchive,
  repositoryHead,
} from "../setup-github-client";
import {
  extractRepository,
  safeSourceText,
  type SourceTree,
} from "../repository-archive";
import { publicSettings } from "../repository-preview";
import { buildPreview, sandboxAuthorized } from "../sandbox/provider";
import {
  PreviewError,
  forwardedUrls,
  type ArticleExpectation,
} from "../sandbox";
import { writeNative, nativeSlug, NativeWriteError } from "./write";
import { writeCustom } from "./write-custom";
import { design } from "./design";
import { addBacklinks } from "./backlinks";
import { coordinateImprovement } from "./improvement";
import { assess } from "./visual";
export { readNativeCapture } from "./visual";

type Env = Record<string, string | undefined>;
export const previewSizes = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const maxProposalRepairs = 2;
const maxPreviewRepairs = 2;
export const maxNativePasses = maxProposalRepairs + 2 * (1 + maxPreviewRepairs);

export function retryNative(
  {
    diagnostics,
    view,
  }: {
    diagnostics: string[];
    view: Pick<
      NativeBuild["view"],
      "repairs" | "proposalFailures" | "step" | "reason"
    >;
  },
  phase: "proposal" | "preview",
  problems: string[],
) {
  const proposalFailures = view.proposalFailures ?? 0;
  const proposal = phase === "proposal";
  const used = proposal ? proposalFailures : view.repairs - proposalFailures;
  const limit = proposal ? maxProposalRepairs : maxPreviewRepairs;
  const issues = [...new Set([...problems, ...diagnostics])]
    .slice(0, 12)
    .map((s) => s.slice(0, 440));
  if (used >= limit) throw new NativeFailure(issues.join(" ").slice(0, 770));
  diagnostics.splice(0, diagnostics.length, ...issues);
  if (proposal) view.proposalFailures = proposalFailures + 1;
  view.repairs++;
  const action = proposal
    ? "Correcting proposed files"
    : "Repairing the preview";
  view.step = action + " · " + (used + 1) + " of " + limit;
  view.reason = issues[0] ?? null;
  return "continue" as const;
}
function validate(input: NativeBuild, tree: SourceTree) {
  const { view, files, native } = input;
  if (!files.size || files.size > 32)
    throw new NativeFailure("No bounded website changes were produced.");
  let bytes = 0;
  view.files = [];
  for (const [path, text] of files) {
    const before = tree.files.get(path);
    if (
      !path ||
      posix.isAbsolute(path) ||
      posix.normalize(path) !== path ||
      /[\\\p{Cc}]/u.test(path) ||
      path.split("/").some((part) => !part || part.startsWith(".")) ||
      (native.root && !path.startsWith(native.root + "/")) ||
      (!before &&
        tree.paths.some((p) => p.toLowerCase() === path.toLowerCase())) ||
      !safeSourceText(text) ||
      !text.trim() ||
      before === text ||
      (before && text.length < before.length * 0.65)
    )
      throw new NativeFailure(
        "The website change would overwrite, clear or expose an unrelated file.",
      );
    bytes += Buffer.byteLength(text);
    view.files.push({ path, created: before === undefined });
  }
  if (bytes > 2200000)
    throw new NativeFailure(
      "The website changes are too large for an isolated preview.",
    );
}

async function propose(input: NativeBuild, tree: SourceTree) {
  const { article, native, view, files } = input;
  const kind = native.articles.kind;
  const stored =
    ["markdown", "mdx", "structured"].includes(kind) ||
    (kind === "pages" && !!article.target);
  if (article.improvement?.linkOnly) {
    await input.progress("Adding the approved link to existing text");
  } else if (article.improvement?.focused || (!files.size && stored)) {
    if (article.improvement?.focused) files.clear();
    const request = { article, native, files: tree.files, route: view.route };
    let changes = writeNative(request);
    if (!changes.size && kind === "structured" && !article.improvement?.focused)
      changes = await writeCustom(request, input.generate);
    if (!changes.size)
      throw new NativeFailure(
        "The article store has an unsupported schema. Check the collection before creating a page.",
      );
    for (const [path, text] of changes) files.set(path, text);
  } else {
    if (!stored && article.target && !files.size)
      throw new NativeFailure(
        "This update requires an existing writable article store at the exact approved URL.",
      );
    await input.progress(
      input.diagnostics.length
        ? "Repairing the affected website files"
        : "Designing pages from the repository’s components",
    );
    await design(input, tree, stored);
  }
  if (input.linkSources?.length && !article.improvement && !view.incoming) {
    view.incoming = addBacklinks(
      { article, native, files: tree.files, route: view.route },
      files,
      input.site,
      input.language,
      input.linkSources,
      new Date(),
    );
  }
  const approved = coordinateImprovement(
    { article, native, files: tree.files, route: view.route },
    files,
    input.site,
    input.language,
  );
  if (article.improvement?.linkOnly)
    view.incoming = approved.map(({ path, anchor }) => ({
      path,
      anchor,
      destination: view.route,
      consolidate: false,
    }));
  validate(input, tree);
  input.diagnostics.length = 0;
  view.reason = null;
  view.step = "Changes prepared for sandbox validation";
}

export async function buildNative(
  input: NativeBuild,
  env: Env,
): Promise<"ready" | "continue"> {
  const { repo, article, native, view, files, site, exclusions } = input;
  view.phase = "prepare";
  if (!sandboxAuthorized(input.projectId, env))
    throw new NativeFailure(
      "Authorize this project for Agent37 before sending repository files, or use local Docker.",
    );
  const app = githubApp(env);
  if (!app || !env.REDIS_URL)
    throw new NativeFailure(
      "Connect the GitHub App and preview cache before building.",
    );
  if (
    !article.plan ||
    !article.draft ||
    !article.preview ||
    article.review !== "approved" ||
    article.superseded ||
    article.revision !== view.revision
  )
    throw new NativeFailure("Approve the current revision before building.");
  const confirm = async () => {
    const head = await repositoryHead(app, repo, repo);
    if (
      head.sha !== repo.sha ||
      head.branch !== repo.branch ||
      head.fullName !== repo.fullName
    )
      throw new NativeFailure(
        "The repository changed. Reinspect its current branch before previewing.",
      );
  };
  await confirm();
  const dir = await mkdtemp(join(tmpdir(), "neatseo-build-"));
  try {
    const tree = await extractRepository(
      await repositoryArchive(app, repo),
      dir,
    );
    const slug = article.target
      ? article.plan.slug
      : nativeSlug(native, tree.files, article.plan.slug);
    Object.assign(view, nativeDestination(site, native, article.plan, slug));
    const { route, listing } = view;
    const url = new URL(route, site).href;
    const home = new URL(site).pathname;
    const preview = article.preview;
    preview.url = url;
    const graph = preview.schema["@graph"];
    const main = Array.isArray(graph) ? graph[0] : preview.schema;
    main.mainEntityOfPage = { "@type": "WebPage", "@id": url };
    view.phase = "implement";
    if (!files.size || input.diagnostics.length) {
      try {
        await propose(input, tree);
      } catch (error) {
        if (error instanceof NativeWriteError)
          throw new NativeFailure(error.message);
        if (error instanceof NativeFailure || error instanceof SyntaxError)
          return retryNative(input, "proposal", [
            error instanceof SyntaxError
              ? "Return valid proposal JSON."
              : error.message,
          ]);
        throw error;
      }
      return "continue";
    }
    const linkOnly = article.improvement?.linkOnly;
    const preserveMetadata = linkOnly || article.improvement?.focused;
    const incoming =
      (linkOnly ? undefined : view.incoming) ??
      coordinateImprovement(
        { article, native, files: tree.files, route },
        files,
        site,
        input.language,
      );
    validate(input, tree);
    for (const [path, text] of files) {
      const dest = join(dir, path);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, text, {
        mode: 0o600,
        flag: tree.files.has(path) ? "w" : "wx",
      });
    }
    view.phase = "build";
    await input.progress("Building the website in isolation");
    const expected: ArticleExpectation = {
      route,
      listing,
      home,
      url,
      title: article.plan.title,
      linkOnly,
      description: preserveMetadata
        ? article.plan.description
        : preview.excerpt,
      author: preserveMetadata ? undefined : preview.author,
      markdown: article.draft.markdown,
      faq: article.draft.faq,
      newSection:
        !article.target && ["none", "forwarded"].includes(native.articles.kind),
      images: article.draft.figures.length + Number(!!article.draft.cover),
      forwarded: native.forwarded,
      incoming,
    };
    const shots = await buildPreview(
      {
        id: view.id,
        root: native.root,
        directory: dir,
        article: expected,
        viewports: previewSizes,
        routes: [
          ...new Set([
            route,
            listing,
            home,
            ...incoming.map((link) => link.path),
          ]),
        ],
        publicConfig: await publicSettings(
          site,
          native.root,
          tree.files,
          exclusions,
        ),
      },
      env,
      input.projectId,
    );
    view.phase = "visual";
    await input.progress("Checking navigation, links and metadata");
    const problems: string[] = [];
    if (
      linkOnly &&
      (incoming.length !== 1 ||
        !previewSizes.every(({ width }) =>
          shots.some(
            (s) =>
              s.path === incoming[0]?.path &&
              s.width === width &&
              s.checks?.includes("Incoming link"),
          ),
        ))
    )
      problems.push(
        "Confirm the approved link in both desktop and mobile previews of the source page.",
      );
    for (const link of forwardedUrls(expected)) {
      const result = await readEvidencePage(
        link,
        input.language,
        renderEvidence,
      );
      if (!result.ok)
        problems.push(
          "The external route could not be confirmed at " +
            new URL(link).pathname +
            ".",
        );
    }
    const findings = await assess(input, shots, home, env.REDIS_URL, problems);
    if (linkOnly && findings.length)
      throw new NativeFailure(findings.join(" ").slice(0, 770));
    if (findings.length) return retryNative(input, "preview", findings);
    await confirm();
    view.reason = null;
    return "ready";
  } catch (error) {
    if (error instanceof NativeWriteError)
      throw new NativeFailure(error.message);
    if (error instanceof PreviewError) {
      if (
        [
          "SANDBOX_TIMEOUT",
          "SANDBOX_BUSY",
          "SANDBOX_UNAVAILABLE",
          "CAPTURE_FAILED",
          "FONT_UNAVAILABLE",
          "BUILD_FAILED",
          "CLEANUP_FAILED",
        ].includes(error.code) &&
        !error.diagnostics
      )
        throw NativeFailure.interrupted(
          "The isolated build was interrupted. " +
            error.code.replaceAll("_", " ").toLowerCase() +
            ".",
        );
      if (
        error.diagnostics &&
        !article.improvement?.linkOnly &&
        !article.improvement?.focused
      )
        return retryNative(input, "preview", [error.diagnostics]);
      throw new NativeFailure(
        "The isolated build stopped. " +
          error.code.replaceAll("_", " ").toLowerCase() +
          ".",
      );
    }
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
