import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { ManagedPage, PageInventory, PageSource } from "@repo/contracts";
import { readWithRetry } from "./database-read";
import {
  WorkspaceError,
  temporaryDatabaseError,
  type setupService,
} from "@repo/db";
import {
  pageSlug,
  pagePath,
  validateRewrittenBody,
  type Text,
} from "./native/owner-markdown";
import { reviewEdit, ownerBinding } from "./native/owner-review";
import { readDocument } from "./native/owner-document";
import { removeStoredArticle } from "./native/write-store";
import { verifyOwnerPage } from "./publication/live";
import { openGithub, type Github, type Pull } from "./publication/github";
import {
  ownerPaths,
  ownerListing,
  removeSitemapPage,
} from "./native/owner-native";
import { NativeWriteError } from "./native/write-content";
import {
  readiness,
  inspectChecks,
  failureKeys,
  matchedFailures,
  baselineFailure,
} from "./publication/checks";
import {
  Unverified,
  verifyDiff,
  changedPaths,
  websiteChanges,
  type Change,
  type Tree,
} from "./publication/changes";
import type { WorkflowControl } from "./workflows";

type Service = ReturnType<typeof setupService>;
type Source = NonNullable<Awaited<ReturnType<Service["trackedPages"]>>>;
type Page = Source["pages"][number];
type Pending = NonNullable<Page["change"]>;
type Env = Record<string, string | undefined>;
const address = z.url().max(2048);
const oid = z.string().regex(/^[0-9a-f]{40}$/);
const approved = { confirm: z.literal(true) };
const expected = { ...approved, url: address, head: oid, sha: oid };
export const readPage = z.strictObject({
  action: z.literal("read"),
  url: address,
});
export const changePage = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("destination"),
    directory: z.string().min(1).max(300).nullable(),
    planner: z.boolean().optional(),
    ...approved,
  }),
  z.strictObject({ action: z.literal("adopt"), ...expected }),
  z.strictObject({ action: z.literal("sync"), url: address, ...approved }),
  z.strictObject({ action: z.literal("remove"), ...expected }),
  z.strictObject({
    action: z.literal("rewrite"),
    ...expected,
    feedback: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({
    action: z.literal("approve-rewrite"),
    ...expected,
    revision: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("discard-rewrite"),
    ...approved,
    url: address,
    revision: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("edit"),
    ...expected,
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(320),
    body: z.string().trim().min(100).max(200000),
  }),
]);
function changed(): never {
  throw new WorkspaceError(409, "CONTENT_CHANGED");
}
function pull(change: Pending) {
  return {
    ...change,
    branch: "neatseo/page-" + change.id,
    revision: 1,
    rollbackOf: null,
  };
}
function summary(source: Source, page: Page, title: string): ManagedPage {
  const { url, path, change, removed } = page;
  const reviewing =
    change?.action === "edit" && !change.review && !page.verification;
  return {
    url,
    title,
    path,
    verification: page.rewrite ? undefined : page.verification,
    ...(page.rewrite?.proposal
      ? { proposalId: page.rewrite.id }
      : page.rewrite && { rewriting: true as const }),
    status: removed
      ? "removed"
      : page.rewrite
        ? "editing"
        : !change
          ? "tracked"
          : change.action === "edit"
            ? "editing"
            : "removing",
    pull:
      change?.number && !page.rewrite && !reviewing
        ? "https://github.com/" +
          source.repo.fullName +
          "/pull/" +
          change.number
        : null,
  };
}
async function inventory(service: Service, source: Source) {
  const [input, published] = await Promise.all([
    readWithRetry(() => service.repositoryInputs()),
    readWithRetry(() => service.publishedPages(source.source)),
  ]);
  if (!input.verified || input.site !== source.site) return changed();
  const pages = new Map<string, ManagedPage>();
  for (const { url, title } of [...input.pages, ...published]) {
    if (!pageSlug(source.site, source.native, url)) continue;
    pages.set(url, {
      url,
      title: title || new URL(url).pathname,
      path: null,
      status: "available",
      pull: null,
    });
  }
  for (const page of source.pages)
    pages.set(
      page.url,
      summary(
        source,
        page,
        page.title ?? pages.get(page.url)?.title ?? new URL(page.url).pathname,
      ),
    );
  return [...pages.values()].sort((a, b) => Number(!a.path) - Number(!b.path));
}
export async function ownerInventory(service: Service): Promise<PageInventory> {
  const source = await readWithRetry(() => service.trackedPages());
  if (!source) {
    const { setup, verified } = await service.current();
    return {
      repository: null,
      checking: !!setup.githubJob,
      writable: false,
      directory: null,
      override: null,
      pages: [],
      reason: !verified
        ? "Verify the site before managing pages."
        : setup.githubJob
          ? "Checking the selected repository and its public routes."
          : "Connect and verify the GitHub repository to manage live pages.",
    };
  }
  const { repo, native } = source;
  return {
    repository: repo.fullName,
    checking: false,
    writable: repo.canPublish,
    autoMerge: source.policy?.mode === "merge",
    directory: native.articles.directory,
    override: source.directory ?? null,
    reason: native.articles.reason,
    pages: await inventory(service, source),
  };
}

async function connect(
  service: Service,
  source: Source,
  expected: Page | null,
  env: Env,
) {
  if (!source.repo.canPublish) throw new WorkspaceError(409, "GITHUB_ACCESS");
  return openGithub(source.repo, env, async () => {
    const state = await readWithRetry(() => service.trackedPages());
    if (
      !state ||
      !isDeepStrictEqual(state.repo, source.repo) ||
      state.source !== source.source ||
      !isDeepStrictEqual(state.policy, source.policy) ||
      !isDeepStrictEqual(state.editorial, source.editorial) ||
      !isDeepStrictEqual(state.staleReviews, source.staleReviews) ||
      !isDeepStrictEqual(state.exclusions, source.exclusions) ||
      (expected &&
        !isDeepStrictEqual(
          state.pages.find((p) => p.url === expected.url),
          expected,
        ))
    )
      changed();
  });
}
function rejectedEdit(page: Page) {
  return (
    page.change?.action === "edit" &&
    !page.change.review &&
    page.verification?.status === "failed"
  );
}

export function recoverRejectedEdit(
  page: Page,
  revision: Pick<Pending, "baseSha" | "headSha" | "paths"> | null,
): Page {
  const { change, verification } = page;
  if (!change || page.rewrite || !verification || !rejectedEdit(page))
    changed();
  if (revision)
    return {
      ...page,
      change: { ...change, ...revision, policy: undefined },
    };
  const next = {
    ...page,
    verification: {
      ...verification,
      reason: change.number
        ? "The latest source conflicts with the rejected edit. Resolve or close the earlier pull request and sync again."
        : "The source changed. Review the current page before submitting a fresh edit.",
    },
  };
  if (!change.number) delete next.change;
  return next;
}

async function loadFile(
  git: Github,
  source: Source,
  url: string,
  page: Page | null,
) {
  const slug = pageSlug(source.site, source.native, url);
  if (!slug || page?.removed || page?.change?.action === "remove")
    throw new WorkspaceError(409, "NATIVE_ROUTE");
  const change = page?.change;
  if (change) {
    if (change.probe) changed();
    const existing = await git.find(pull(change));
    const rejected = rejectedEdit(page);
    const head = rejected ? change.prior : change.headSha;
    if (
      existing
        ? existing.state !== "open" ||
          existing.head.sha !== head ||
          existing.base.sha !== (rejected ? git.head.sha : change.baseSha)
        : head !== null
    )
      changed();
  }
  const head = change?.headSha ?? git.head.sha;
  const tree = await git.snapshot(head);
  const path = pagePath(source.native, slug, [...tree.keys()]);
  const blob = tree.get(path);
  if (
    (page && path !== page.path) ||
    !blob ||
    blob.type !== "blob" ||
    blob.mode !== "100644" ||
    (blob.size ?? Infinity) > 300000
  )
    changed();
  const file = readDocument(
    source.native,
    path,
    url,
    slug,
    await git.text(blob.sha),
  );
  const row: PageSource = {
    ...summary(source, page ?? { url, path }, file.current.title),
    ...file.current,
    path,
    head,
    sha: blob.sha,
  };
  const rewrite = page?.rewrite;
  if (rewrite?.proposal) {
    if (
      rewrite.head !== head ||
      rewrite.sha !== blob.sha ||
      rewrite.policy !== source.policy?.id ||
      (change && change.baseSha !== git.head.sha)
    ) changed();
    row.proposal = { ...rewrite.proposal, id: rewrite.id };
  }
  if (!page) row.status = "available";
  return { row, file, tree };
}

export async function ownerPageRevisions(
  service: Service,
  url: string,
  id: string | undefined,
  env: Env,
) {
  const source = await readWithRetry(() => service.trackedPages());
  const page = source?.pages.find((p) => p.url === url);
  if (!source || !page?.revisions) return [];
  const rows = page.revisions.map((r) => ({
    ...r,
    path: page.path,
    verifiedAt: r.origin === "edit" ? r.at : null,
  }));
  if (!id) return rows;
  const saved = rows.find((r) => r.id === id);
  if (!saved) return [];
  const git = await connect(service, source, page, env);
  const tree = await git.snapshot(saved.head);
  const slug = pageSlug(source.site, source.native, url);
  if (!slug || pagePath(source.native, slug, [...tree.keys()]) !== page.path)
    return changed();
  const doc = readDocument(
    source.native,
    page.path,
    url,
    slug,
    await readBlob(git, tree, page.path),
  ).current;
  return [{ ...saved, ...doc }];
}

async function readBlob(git: Github, tree: Tree, path: string) {
  const blob = tree.get(path);
  if (
    blob?.type !== "blob" ||
    blob.mode !== "100644" ||
    (blob.size ?? Infinity) > 300000
  )
    changed();
  return git.text(blob.sha);
}

async function patchPage(
  git: Github,
  source: Source,
  page: Page,
  tree: Tree,
  file: ReturnType<typeof readDocument>,
  next: Text | null,
) {
  const { path, url } = page;
  const files = new Map<string, string>();
  if (next) files.set(path, file.render(next));
  const store = source.native.articles.store;
  if (!next && store && store.format !== "file") {
    const slug = pageSlug(source.site, source.native, url);
    if (!slug || store.path !== path) changed();
    files.set(
      path,
      removeStoredArticle(store, await readBlob(git, tree, path), slug),
    );
  }
  if (source.native.articles.kind === "pages") {
    const { listing, sitemaps } = ownerPaths(source.native, [...tree.keys()]);
    files.set(
      listing,
      ownerListing(await readBlob(git, tree, listing), url, file.current, next),
    );
    if (!next)
      for (const map of sitemaps)
        files.set(map, removeSitemapPage(await readBlob(git, tree, map), url));
  }
  const changes = files.size ? websiteChanges(tree, files) : [];
  if (!next && !files.has(path))
    changes.push({ path, type: "blob", mode: "100644", sha: null });
  return changes;
}

export function reapplyEdit(original: Text, current: Text, proposed: Text) {
  const result = { ...current };
  for (const field of ["title", "description", "body"] as const) {
    if (proposed[field] === original[field]) continue;
    if (
      current[field] !== original[field] &&
      current[field] !== proposed[field]
    )
      return null;
    result[field] = proposed[field];
  }
  return result;
}

async function rebuild(
  git: Github,
  source: Source,
  page: Page,
  change: Pending,
) {
  const { path, url } = page;
  const slug = pageSlug(source.site, source.native, url);
  if (!slug) return null;
  const old = await git.snapshot(change.baseSha);
  const fresh = await git.snapshot(git.head.sha);
  if (
    !fresh.has(path) ||
    pagePath(source.native, slug, [...fresh.keys()]) !== path
  )
    return null;
  const file = readDocument(
    source.native,
    path,
    url,
    slug,
    await readBlob(git, fresh, path),
  );
  if (change.action === "remove") {
    if (old.get(path)?.sha !== fresh.get(path)?.sha) return null;
    return patchPage(git, source, page, fresh, file, null);
  }
  const head = await git.snapshot(change.headSha);
  const original = readDocument(
    source.native,
    path,
    url,
    slug,
    await readBlob(git, old, path),
  );
  const proposed = readDocument(
    source.native,
    path,
    url,
    slug,
    await readBlob(git, head, path),
  );
  const edit = reapplyEdit(original.current, file.current, proposed.current);
  return edit ? patchPage(git, source, page, fresh, file, edit) : null;
}

function deletesFile(source: Source, change: Pending) {
  const store = source.native.articles.store;
  return change.action === "remove" && (!store || store.format === "file");
}

async function confirmDeployment(
  git: Github,
  service: Service,
  source: Source,
  page: Page,
  change: Pending,
  pr: Pull,
  last: boolean,
) {
  const { url, path } = page;
  const { site, exclusions } = source;
  const base = { url, path, ...(page.title && { title: page.title }) };
  const [current, proposed] = await Promise.all([
    git.snapshot(git.head.sha),
    git.snapshot(pr.head.sha),
  ]);
  const candidate = proposed.get(path);
  if (
    current.get(path)?.sha !== candidate?.sha ||
    (deletesFile(source, change) ? !!candidate : !candidate)
  ) {
    await service.ownerPages(source.repo, {
      before: page,
      page: {
        ...base,
        verification: {
          action: change.action,
          status: "failed",
          checkedAt: new Date().toISOString(),
          reason:
            "The current repository file differs from the merged change. Review the latest version.",
        },
      },
    });
    return false;
  }
  let edit = null;
  if (change.action === "edit") {
    const slug = pageSlug(site, source.native, url);
    if (!slug) changed();
    const original = await git.snapshot(change.baseSha);
    const old = readDocument(
      source.native,
      path,
      url,
      slug,
      await readBlob(git, original, path),
    ).current;
    const next = readDocument(
      source.native,
      path,
      url,
      slug,
      await readBlob(git, proposed, path),
    ).current;
    edit = {
      title: next.title,
      body: next.body,
      ...(old.body !== next.body && { previousBody: old.body }),
      ...(old.description !== next.description && {
        description: next.description,
      }),
    };
  }
  const result = await verifyOwnerPage(site, url, exclusions, edit);
  if ((await git.tip(source.repo.branch)) !== git.head.sha) return true;
  const checkedAt = new Date().toISOString();
  const retry = !last && Date.now() - Date.parse(pr.merged_at!) < 48 * 3600000;
  const verification: NonNullable<Page["verification"]> = {
    action: change.action,
    status: result.ok ? "verified" : retry ? "waiting" : "failed",
    checkedAt,
    reason: !result.ok
      ? result.reason
      : pr.head.sha !== change.headSha
        ? "The previous edit is live. The pull request merged before the latest revision was applied. Submit that revision again."
        : "status" in result
          ? "Removal verified. The public URL returned HTTP " +
            result.status +
            "."
          : "The edited article and canonical URL are live.",
  };
  await service.ownerPages(source.repo, {
    before: page,
    page: result.ok
      ? {
          ...base,
          verification,
          ...("status" in result ? { removed: true } : { title: result.title }),
        }
      : { ...page, verification },
    verifiedHead:
      result.ok && change.action === "edit" ? pr.head.sha : undefined,
    ownerHash:
      result.ok && "ownerHash" in result ? result.ownerHash : undefined,
  });
  return !result.ok && retry;
}

async function validateEdit(
  service: Service,
  source: Source,
  page: Page,
  change: Pending,
  git: Github,
  env: Env,
  vault: string | undefined,
) {
  const { url, path } = page;
  const slug = pageSlug(source.site, source.native, url);
  if (!slug) changed();
  const [before, proposed] = await Promise.all([
    git.snapshot(change.baseSha),
    git.snapshot(change.headSha),
  ]);
  const files = new Map<string, string>();
  for (const name of changedPaths(before, proposed, change.paths ?? [path]))
    files.set(name, await readBlob(git, proposed, name));
  const text = files.get(path);
  if (!text)
    return {
      reason: "The page no longer contains the proposed edit.",
      support: undefined,
    };
  const original = readDocument(
    source.native,
    path,
    url,
    slug,
    await readBlob(git, before, path),
  ).current;
  const edit = readDocument(source.native, path, url, slug, text).current;
  const reviewer = service.ownerReview(
    vault,
    source.repo,
    page,
    source.editorial,
  );
  const reason = await reviewEdit(
    source,
    change,
    url,
    original,
    edit,
    files,
    reviewer,
    env,
  );
  return { reason, support: reason ? undefined : reviewer.support() };
}

async function reconcile(
  service: Service,
  source: Source,
  page: Page,
  env: Env,
  automatic: boolean,
  last: boolean,
  vault: string | undefined,
) {
  const change = page.change;
  if (!change) return false;
  const rejected = rejectedEdit(page);
  if (rejected && automatic) return false;
  const git = await connect(service, source, page, env);
  const view = pull(change);
  let pr = await git.find(view);
  const age = Date.now() - Date.parse(change.started);
  const expired = !rejected && (last || age >= 30 * 86400000);
  if (
    expired &&
    pr?.state === "open" &&
    (pr.head.sha === change.headSha || pr.head.sha === change.prior)
  ) {
    pr = await git.close({ ...view, headSha: pr.head.sha }, pr.number);
    if (pr.state !== "closed") changed();
  }
  if (pr?.state === "closed" || (!pr && expired)) {
    if (pr && pr.head.sha !== view.headSha && pr.head.sha !== change.prior)
      changed();
    if (pr?.merged_at && !change.probe)
      return confirmDeployment(git, service, source, page, change, pr, last);
    await service.ownerPages(source.repo, {
      before: page,
      page: {
        url: page.url,
        path: page.path,
        ...(page.title && { title: page.title }),
      },
    });
    return false;
  }
  if (pr && pr.head.sha !== view.headSha && pr.head.sha !== change.prior)
    changed();
  if (rejected) {
    if ((pr?.head.sha ?? null) !== change.prior) changed();
    if (git.head.sha === change.baseSha) return false;
  }
  const stage = async (headSha: string, patch: Partial<Pending>) => {
    const pending = {
      ...change,
      prior: change.headSha,
      headSha,
      request: change.request ?? change.headSha,
      pushed: Date.now(),
      ...patch,
    };
    if (
      pending.review &&
      pending.baseSha === change.baseSha &&
      change.review === ownerBinding(source, change)
    )
      pending.review = ownerBinding(source, pending);
    await service.ownerPages(source.repo, {
      before: page,
      page: { ...page, change: pending },
    });
    return true;
  };
  if (
    !change.probe &&
    (git.head.sha !== view.baseSha || pr?.mergeable_state === "dirty")
  ) {
    if (!rejected && (change.updates ?? 0) >= 6) return true;
    const changes = await rebuild(git, source, page, change);
    if (!changes?.length) {
      if (!rejected) return true;
      await service.ownerPages(source.repo, {
        before: page,
        page: recoverRejectedEdit(page, null),
      });
      return false;
    }
    const parent = await git.tip(view.branch);
    if (parent !== change.headSha && parent !== change.prior) changed();
    const sha = await git.makeCommit(
      git.head.sha,
      [...new Set([change.headSha, git.head.sha])],
      changes,
      "Reapply the owner change to the current site",
    );
    const revision = {
      headSha: sha,
      baseSha: git.head.sha,
      paths: changes.map((c) => c.path),
    };
    if (rejected) {
      await service.ownerPages(source.repo, {
        before: page,
        page: recoverRejectedEdit(page, revision),
      });
      return false;
    }
    return stage(sha, {
      ...revision,
      prior: parent,
      updates: (change.updates ?? 0) + 1,
      rebuilds: 0,
      review: undefined,
      compared: undefined,
    });
  }
  if (
    change.action === "edit" &&
    !change.probe &&
    (source.staleReviews.includes(change.id) ||
      change.review !== ownerBinding(source, change))
  ) {
    if (!automatic) return true;
    const { reason, support } = await validateEdit(
      service,
      source,
      page,
      change,
      git,
      env,
      vault,
    );
    if ((await git.tip(source.repo.branch)) !== change.baseSha) return true;
    const next = {
      ...page,
      change: {
        ...change,
        support,
        review: reason
          ? undefined
          : ownerBinding(source, { ...change, support }),
      },
    };
    if (reason) {
      next.verification = {
        action: "edit",
        status: "failed",
        checkedAt: new Date().toISOString(),
        reason: reason.slice(0, 460),
      };
      next.change.prior = pr?.head.sha ?? null;
    } else delete next.verification;
    await service.ownerPages(source.repo, { before: page, page: next });
    return reason ? false : ("advance" as const);
  }
  if (pr?.head.sha !== view.headSha) {
    await git.push(view.branch, change.prior, view.headSha);
    if (pr) return true;
    pr = await git.open(
      view,
      (change.action === "remove" ? "Remove " : "Edit ") +
        new URL(page.url).pathname,
      new URL(page.url).pathname,
    );
  }
  if (!pr || pr.head.sha !== view.headSha || pr.state !== "open") changed();
  if (pr.number !== change.number) {
    await service.ownerPages(source.repo, {
      before: page,
      page: { ...page, change: { ...change, number: pr.number } },
    });
    return true;
  }
  const automaticMerge =
    automatic &&
    !!change.policy &&
    source.policy?.mode === "merge" &&
    source.policy.id === change.policy;
  if (change.probe) {
    const probe = change.probe;
    const checks = await inspectChecks(git, change.headSha);
    const same =
      checks.failed.length === probe.keys.length &&
      matchedFailures(checks, probe.keys);
    if (
      !same &&
      !checks.passed.length &&
      Date.now() - probe.started < (checks.pending ? 3600000 : 240000)
    )
      return true;
    const restored = await git.makeCommit(
      probe.with,
      [change.headSha],
      [],
      "Restore the owner change after comparing checks",
    );
    return stage(restored, {
      probe: undefined,
      compared: same ? probe.keys : [],
    });
  }
  if (!automaticMerge || pr.base.sha !== change.baseSha || pr.draft)
    return true;
  const checks = await inspectChecks(git, change.headSha);
  if (
    !checks.visible ||
    checks.pending ||
    checks.failed.some((f) => f.key.startsWith("suite:"))
  )
    return true;
  const preexisting =
    pr.mergeable_state === "unstable" &&
    checks.failed.length > 0 &&
    (matchedFailures(checks, change.compared ?? []) ||
      baselineFailure(checks, await inspectChecks(git, pr.base.sha)));
  const decision = readiness(pr, checks, preexisting);
  if (decision === "failed" && (change.rebuilds ?? 0) < 2) {
    const retry = await git.makeCommit(
      view.headSha,
      [view.headSha],
      [],
      "Retry the owner change checks",
    );
    return stage(retry, { rebuilds: (change.rebuilds ?? 0) + 1 });
  }
  if (
    decision === "failed" &&
    pr.mergeable_state === "unstable" &&
    !pr.auto_merge &&
    !change.compared
  ) {
    const without = await git.makeCommit(
      view.baseSha,
      [view.headSha],
      [],
      "Check the site without the owner change",
    );
    return stage(without, {
      probe: {
        with: view.headSha,
        keys: failureKeys(checks),
        started: Date.now(),
      },
    });
  }
  if (
    decision !== "ready" ||
    (!checks.passed.length &&
      Date.now() - (change.pushed ?? Date.parse(change.started)) < 600000)
  )
    return true;
  const tree = await git.snapshot(view.headSha);
  const paths = changedPaths(
    await git.snapshot(view.baseSha),
    tree,
    change.paths ?? [page.path],
  );
  if (!paths.includes(page.path)) changed();
  const expected: Change[] = paths.map((path) => {
    const file = tree.get(path);
    const removal = path === page.path && deletesFile(source, change);
    if (
      removal ? file : !file || file.type !== "blob" || file.mode !== "100644"
    )
      changed();
    return {
      path,
      type: "blob",
      mode: "100644",
      sha: removal ? null : file!.sha,
    };
  });
  verifyDiff(await git.diff(pr.number), expected);
  await git.merge(view, pr.number, preexisting);
  return true;
}

async function prepareChange(
  service: Service,
  source: Source,
  page: Page,
  git: Github,
  { row, file, tree }: Awaited<ReturnType<typeof loadFile>>,
  edit: Text | null,
) {
  const changes = await patchPage(git, source, page, tree, file, edit);
  if (!changes.length) changed();
  const headSha = await git.makeCommit(
    row.head,
    [row.head],
    changes,
    (edit ? "Edit " : "Remove ") + new URL(page.url).pathname,
  );
  const pending: Pending = {
    id: page.change?.id ?? page.rewrite?.id ?? randomUUID(),
    action: edit ? "edit" : "remove",
    paths: [
      ...new Set([
        ...(page.change?.paths ?? []),
        ...changes.map((c) => c.path),
      ]),
    ],
    headSha,
    prior:
      page.verification?.status === "failed" && !page.change?.review
        ? (page.change?.prior ?? null)
        : (page.change?.headSha ?? null),
    baseSha: git.head.sha,
    number: page.change?.number ?? null,
    ...(source.policy?.mode === "merge" && { policy: source.policy.id }),
    started: new Date().toISOString(),
  };
  const next = { ...page, change: pending };
  delete next.verification;
  delete next.rewrite;
  await service.ownerPages(source.repo, { before: page, page: next });
  return next;
}

function rewriteProblem(error: unknown) {
  if (error instanceof NativeWriteError || error instanceof Unverified)
    return "The revision could not be safely applied to this page. Check the GitHub source.";
  if (!(error instanceof WorkspaceError)) throw error;
  switch (error.code) {
    case "REWRITE_PENDING":
    case "GITHUB_UNAVAILABLE":
      return null;
    case "GITHUB_ACCESS":
      return "GitHub could not access the article. Check the repository and app permissions.";
    case "REQUEST_CONFLICT":
      return "This model request conflicts with a saved request. Refresh and check the latest revision.";
    case "VAULT_UNAVAILABLE":
    case "CONNECTION_UNAVAILABLE":
      return "The project’s writing model is unavailable. Check the connection in Settings before retrying.";
    case "REWRITE_UNCERTAIN":
      return "The provider did not confirm the result. Check its usage before requesting another revision.";
    case "REWRITE_INVALID":
    case "NATIVE_ROUTE":
      return "The AI response could not be applied safely. Try a narrower edit or change the page manually.";
    case "REWRITE_UNCHANGED":
      return "The model returned no changes. Describe a specific passage and what should change.";
    case "CONTENT_CHANGED":
    case "GITHUB_CHANGED":
    case "SETUP_CHANGED":
      return "The source or publishing settings changed. Review the latest version before trying again.";
    default:
      console.error("Published revision failed", error.code);
      return "Revision stopped. Refresh the article and check project access before trying again.";
  }
}

async function revisePage(
  service: Service,
  source: Source,
  page: Page,
  env: Env,
  vault: string | undefined,
) {
  const rewrite = page.rewrite!;
  if (source.policy?.id !== rewrite.policy) changed();
  const git = await connect(service, source, page, env);
  const loaded = await loadFile(git, source, page.url, page);
  const base = page.change?.baseSha ?? rewrite.head;
  if (
    git.head.sha !== base ||
    loaded.row.head !== rewrite.head ||
    loaded.row.sha !== rewrite.sha
  )
    changed();
  const original = loaded.file.current;
  const edit = await service.ownerRewrite(
    vault,
    source.repo,
    page,
    source.editorial,
    original,
  );
  validateRewrittenBody(original.body, edit);
  if ((await git.tip(source.repo.branch)) !== base) changed();
  await service.ownerPages(source.repo, {
    before: page,
    page: { ...page, rewrite: { ...rewrite, proposal: edit } },
  });
}

export async function watchOwnerChange(
  service: Service,
  id: string,
  head: string,
  env: Env,
  last: boolean,
  vault: string | undefined,
) {
  const source = await readWithRetry(() => service.trackedPages());
  if (!source) return !!(await service.current()).setup.githubJob;
  const page = source.pages.find((p) =>
    p.rewrite
      ? (p.change?.id ?? p.rewrite.id) === id && p.rewrite.head === head
      : p.change?.id === id && (p.change.request ?? p.change.headSha) === head,
  );
  if (!page || page.rewrite?.proposal) return false;
  if (page.rewrite) {
    let reason: string | null =
      "The revision timed out. Check the page before starting another.";
    if (!last && Date.now() - Date.parse(page.rewrite.started) < 3600000) {
      try {
        await revisePage(service, source, page, env, vault);
        return false;
      } catch (error) {
        if (
          error instanceof WorkspaceError &&
          [
            "REQUEST_CONFLICT",
            "CONNECTION_UNAVAILABLE",
            "GITHUB_ACCESS",
          ].includes(error.code) &&
          Date.now() - Date.parse(page.rewrite.started) < 60000
        )
          return true;
        reason = rewriteProblem(error);
        if (!reason) return true;
      }
    }
    const next = { ...page };
    delete next.rewrite;
    if (next.change) next.change = { ...next.change, policy: undefined };
    next.verification = {
      action: "edit",
      status: "failed",
      checkedAt: new Date().toISOString(),
      reason,
    };
    await service.ownerPages(source.repo, { before: page, page: next });
    return false;
  }
  try {
    return await reconcile(service, source, page, env, true, last, vault);
  } catch (error) {
    if (
      !last &&
      (error instanceof NativeWriteError ||
        (error instanceof WorkspaceError &&
          ["GITHUB_UNAVAILABLE", "NATIVE_ROUTE"].includes(error.code)))
    )
      return true;
    throw error;
  }
}

export async function ownerCommand(
  service: Service,
  scope: { workspaceId: string; projectId: string; ownerId: string },
  control: WorkflowControl | undefined,
  command: z.output<typeof changePage> | z.output<typeof readPage>,
  env: Env,
) {
  try {
    const source = await readWithRetry(() => service.trackedPages());
    if (!source) throw new WorkspaceError(409, "NATIVE_REPOSITORY");
    if (command.action === "destination") {
      if (!control?.setup)
        throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
      await service.ownerPages(source.repo, {
        directory: command.directory,
        planner: command.planner,
      });
      await control.setup(scope.projectId);
      return ownerInventory(service);
    }
    const { url } = command;
    const page = source.pages.find((p) => p.url === url) ?? null;
    if (!page && !(await inventory(service, source)).some((p) => p.url === url))
      return changed();
    if (command.action === "discard-rewrite") {
      if (!page?.rewrite?.proposal || command.revision !== page.rewrite.id) changed();
      const next = { ...page };
      delete next.rewrite;
      await service.ownerPages(source.repo, { before: page, page: next });
      return ownerInventory(service);
    }
    if (command.action === "sync") {
      if (page?.rewrite?.proposal) return ownerInventory(service);
      if (page?.rewrite) {
        if (!control?.owner)
          throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
        await control.owner({
          ...scope,
          id: page.change?.id ?? page.rewrite.id,
          head: page.rewrite.head,
        });
        return ownerInventory(service);
      }
      if (!page?.change) return changed();
      if (await reconcile(service, source, page, env, false, false, undefined))
        await control?.owner?.({
          ...scope,
          id: page.change.id,
          head: page.change.request ?? page.change.headSha,
        });
      return ownerInventory(service);
    }
    const git = await connect(service, source, page, env);
    const { row, file, tree } = await loadFile(git, source, url, page);
    if (command.action === "read") return row;
    if (row.head !== command.head || row.sha !== command.sha) changed();
    if (command.action === "adopt") {
      if (!page)
        await service.ownerPages(source.repo, {
          before: null,
          page: { url, path: row.path },
        });
      return ownerInventory(service);
    }
    if (command.action === "approve-rewrite") {
      if (!row.proposal || row.proposal.id !== command.revision) changed();
    } else if (page?.rewrite || (command.action === "remove" && page?.change))
      return changed();
    if (!control?.owner) throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
    if (
      (page?.change && git.head.sha !== page.change.baseSha) ||
      (await git.tip(source.repo.branch)) !== git.head.sha
    )
      changed();
    if (command.action === "rewrite") {
      const rewrite = {
        id: randomUUID(),
        head: row.head,
        sha: row.sha,
        feedback: command.feedback,
        started: new Date().toISOString(),
        policy: source.policy?.id,
      };
      const next: Page = { ...page, url, path: row.path, rewrite };
      if (!page?.change) delete next.verification;
      const claim = () =>
        service.ownerPages(source.repo, { before: page, page: next });
      try {
        await claim();
      } catch (error) {
        if (!temporaryDatabaseError(error)) throw error;
        const current = await readWithRetry(() => service.trackedPages());
        const saved = current?.pages.find((p) => p.url === url);
        if (saved?.rewrite?.id !== rewrite.id) await claim();
      }
      await control.owner({
        ...scope,
        id: page?.change?.id ?? rewrite.id,
        head: row.head,
      });
      return ownerInventory(service);
    }
    if (!page) return changed();
    const next = await prepareChange(
      service,
      source,
      page,
      git,
      { row, file, tree },
      command.action === "edit" ? command : row.proposal ?? null,
    );
    const pending = next.change;
    try {
      if (command.action === "remove")
        await reconcile(service, source, next, env, false, false, undefined);
    } finally {
      await control.owner({ ...scope, id: pending.id, head: pending.headSha });
    }
    return ownerInventory(service);
  } catch (error) {
    if (error instanceof NativeWriteError || error instanceof SyntaxError)
      throw new WorkspaceError(409, "NATIVE_ROUTE");
    if (error instanceof Unverified) changed();
    throw error;
  }
}
