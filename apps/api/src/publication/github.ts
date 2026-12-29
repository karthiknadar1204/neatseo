import {
  setupRepository,
  type SetupRepository,
  type Publication,
} from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { z } from "zod/mini";
import {
  githubApp,
  githubFailure,
  publicationAccess,
} from "../setup-github-client";
import { Unverified, sourceText, type Change, type Tree } from "./changes";

type PagePull = Pick<
  Publication,
  "id" | "branch" | "number" | "headSha" | "baseSha" | "revision" | "rollbackOf"
>;
const sha = setupRepository.shape.sha;
const id = setupRepository.shape.repositoryId;
const ref = z.object({
  ref: z.string(),
  sha,
  repo: z.nullable(z.object({ id, full_name: z.string() })),
});
const pull = z.object({
  number: id,
  base: ref,
  head: ref,
  user: z.nullable(z.object({ login: z.string() })),
  body: z.nullable(z.string()),
  state: z.enum(["open", "closed"]),
  draft: z.optional(z.boolean()),
  created_at: z.optional(z.iso.datetime()),
  merged_at: z.nullable(z.string()),
  merged_by: z.nullish(z.object({ login: z.string() })),
  merge_commit_sha: z.nullable(sha),
  mergeable_state: z.nullish(z.string()),
  auto_merge: z.nullish(z.unknown()),
});
export type Pull = z.infer<typeof pull>;
export function ownedPull(
  data: unknown,
  repo: Pick<SetupRepository, "repositoryId" | "fullName" | "branch">,
  view: Pick<Publication, "id" | "branch" | "number">,
  bot: string,
) {
  const pr = pull.parse(data);
  const same = [pr.head.repo, pr.base.repo].every(
    (r) => r?.id === repo.repositoryId && r.full_name === repo.fullName,
  );
  if (
    !same ||
    pr.head.ref !== view.branch ||
    pr.base.ref !== repo.branch ||
    (view.number !== null && pr.number !== view.number) ||
    pr.user?.login.toLowerCase() !== bot.toLowerCase() ||
    (!view.number && !pr.body?.includes(marker(view)))
  )
    throw new Unverified(
      "The pull request was opened by another author or targets a different repository or branch.",
    );
  return pr;
}
function marker(view: Pick<Publication, "id">) {
  return "<!-- neatseo:" + view.id + " -->";
}
const gitTree = z.object({
  truncated: z.boolean(),
  tree: z
    .array(
      z.object({
        path: z.string(),
        sha,
        mode: z.string(),
        type: z.string(),
        size: z.optional(z.int()),
      }),
    )
    .check(z.maxLength(100000)),
});
const blob = z.object({
  sha,
  encoding: z.literal("base64"),
  size: z.int(),
  content: z.string(),
});
const fileList = z.array(
  z.object({
    filename: z.string(),
    sha: z.string(),
    status: z.string(),
    additions: z.int(),
    deletions: z.int(),
  }),
);
const commit = z.object({
  sha,
  tree: z.object({ sha }),
  parents: z.array(z.object({ sha })),
});
const reference = z.object({ object: z.object({ sha }) });
const objectId = z.object({ sha });
const urlRef = (branch: string) =>
  branch.split("/").map(encodeURIComponent).join("/");
const unavailable = () => new WorkspaceError(409, "GITHUB_UNAVAILABLE");
const changed = () =>
  new Unverified(
    "GitHub changed while processing this request. Refresh to reconcile its current state.",
  );

export function confirmBranches(
  view: Pick<PagePull, "headSha" | "baseSha">,
  head: string | null,
  base: string | null,
) {
  if (!view.headSha || head !== view.headSha || !base) throw changed();
  if (base !== view.baseSha) throw unavailable();
}

export function needsPush(
  current: string | null,
  previous: string | null,
  next: string,
) {
  if (current === next) return false;
  if (current !== previous)
    throw new Unverified(
      "The publication branch moved outside Neatseo. Its changes have been preserved.",
    );
  return true;
}

export async function openGithub(
  repo: SetupRepository,
  env: Record<string, string | undefined>,
  guard: () => Promise<void>,
) {
  const app = githubApp(env);
  if (!app) throw new WorkspaceError(403, "GITHUB_ACCESS");
  const access = await publicationAccess(app, repo).catch((e) => {
    if (e instanceof WorkspaceError) throw e;
    throw unavailable();
  });
  const { head, bot, methods, publicRepo } = access;
  const base = "/repos/" + head.fullName;
  async function api(
    method: "GET" | "POST" | "PATCH" | "PUT",
    path: string,
    body?: object,
    anonymous?: boolean,
  ) {
    if (!path.startsWith("/") || path.includes("..")) throw changed();
    if (method !== "GET") await guard();
    const response = await fetch("https://api.github.com" + base + path, {
      method,
      headers: {
        ...(!anonymous && { Authorization: "Bearer " + access.token }),
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "Neatseo",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw unavailable();
    });
    const status = response.status;
    if (status >= 500 || status === 429 || status === 401) throw unavailable();
    if (status >= 300 && status < 400) throw changed();
    const value: unknown = await response.json().catch(() => {
      throw unavailable();
    });
    const message =
      z.object({ message: z.string() }).safeParse(value).data?.message ?? "";
    if (
      status === 403 &&
      githubFailure(status, response.headers, message) === "GITHUB_UNAVAILABLE"
    )
      throw unavailable();
    return {
      status,
      value,
      message,
      next: response.headers.get("link")?.includes('rel="next"') === true,
    };
  }
  async function required(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: object,
  ) {
    const { status, value } = await api(method, path, body);
    if (status === 404 || status === 403)
      throw new WorkspaceError(409, "GITHUB_ACCESS");
    if (status < 200 || status >= 300) throw changed();
    return value;
  }
  const snapshots = new Map<string, Tree>();
  async function snapshot(oid: string) {
    const known = snapshots.get(oid);
    if (known) return known;
    const raw = gitTree.parse(
      await required("GET", "/git/trees/" + sha.parse(oid) + "?recursive=1"),
    );
    if (raw.truncated)
      throw new Unverified(
        "GitHub returned an incomplete file tree. No files were changed.",
      );
    const tree = new Map(raw.tree.map((entry) => [entry.path, entry]));
    snapshots.set(oid, tree);
    return tree;
  }
  async function text(oid: string) {
    const data = blob.parse(
      await required("GET", "/git/blobs/" + sha.parse(oid)),
    );
    if (data.sha !== oid) throw changed();
    return sourceText(oid, data.size, data.content);
  }
  async function tip(branch: string) {
    const res = await api("GET", "/git/ref/heads/" + urlRef(branch));
    if (res.status === 404) return null;
    if (res.status !== 200) throw unavailable();
    return reference.parse(res.value).object.sha;
  }
  const readCommit = async (oid: string) =>
    commit.parse(await required("GET", "/git/commits/" + sha.parse(oid)));
  async function makeCommit(
    baseSha: string,
    parents: string[],
    changes: Change[],
    message: string,
  ) {
    const source = await readCommit(baseSha);
    const tree = changes.length
      ? objectId.parse(
          await required("POST", "/git/trees", {
            base_tree: source.tree.sha,
            tree: changes,
          }),
        ).sha
      : source.tree.sha;
    const result = commit.parse(
      await required("POST", "/git/commits", { tree, parents, message }),
    );
    if (
      result.tree.sha !== tree ||
      result.parents.map((p) => p.sha).join() !== parents.join()
    )
      throw changed();
    return result.sha;
  }
  async function push(branch: string, previous: string | null, oid: string) {
    if (!needsPush(await tip(branch), previous, oid)) return;
    const result = previous
      ? await api("PATCH", "/git/refs/heads/" + urlRef(branch), {
          sha: oid,
          force: false,
        })
      : await api("POST", "/git/refs", {
          ref: "refs/heads/" + branch,
          sha: oid,
        });
    if (result.status === 403) throw new WorkspaceError(403, "GITHUB_ACCESS");
    if (
      result.status >= 300 ||
      reference.parse(result.value).object.sha !== oid
    ) {
      if ((await tip(branch)) !== oid) throw changed();
    }
  }
  async function read(view: PagePull, number: number) {
    return ownedPull(
      await required("GET", "/pulls/" + number),
      repo,
      view,
      bot,
    );
  }
  async function find(view: PagePull) {
    if (view.number) return read(view, view.number);
    const query = encodeURIComponent(
      repo.fullName.split("/")[0] + ":" + view.branch,
    );
    const items = z
      .array(z.object({ number: id }))
      .parse(
        await required("GET", "/pulls?head=" + query + "&state=all&per_page=2"),
      );
    if (items.length > 1)
      throw new Unverified(
        "More than one pull request uses this branch. No changes were made.",
      );
    return items[0] ? read(view, items[0].number) : null;
  }
  async function open(view: PagePull, title: string, route: string) {
    confirmBranches(view, await tip(view.branch), await tip(repo.branch));
    const caption =
      (view.rollbackOf ? "Undo #" + view.rollbackOf.number + " · " : "") +
      title;
    const description = view.rollbackOf
      ? "Restore the files changed by #" + view.rollbackOf.number + "."
      : "Reviewed website change for `" +
        route +
        "`, revision " +
        view.revision +
        ".";
    const res = await api("POST", "/pulls", {
      title: caption.slice(0, 240),
      body: description + "\n\n" + marker(view),
      head: view.branch,
      base: repo.branch,
    });
    if (res.status === 201) return ownedPull(res.value, repo, view, bot);
    if (res.status === 422) {
      const prior = await find(view);
      if (prior) return prior;
    }
    if (res.status === 403) throw new WorkspaceError(403, "GITHUB_ACCESS");
    throw changed();
  }
  async function diff(number: number) {
    return fileList.parse(
      await required("GET", "/pulls/" + number + "/files?per_page=100"),
    );
  }
  async function close(view: PagePull, number: number) {
    const pr = await read(view, number);
    if (pr.state !== "open") return pr;
    if (pr.head.sha !== view.headSha) throw changed();
    return ownedPull(
      await required("PATCH", "/pulls/" + number, { state: "closed" }),
      repo,
      view,
      bot,
    );
  }
  async function merge(view: PagePull, number: number, preexisting: boolean) {
    const current = await read(view, number);
    confirmBranches(view, current.head.sha, current.base.sha);
    if (current.draft || current.state !== "open") return false;
    if (
      current.mergeable_state !== "clean" &&
      current.mergeable_state !== "has_hooks" &&
      !(preexisting && current.mergeable_state === "unstable")
    )
      return false;
    for (const method of methods) {
      const res = await api("PUT", "/pulls/" + number + "/merge", {
        sha: view.headSha,
        merge_method: method,
      });
      if (
        res.status === 405 &&
        /not allowed on this repository/i.test(res.message)
      )
        continue;
      if (
        res.status === 200 &&
        z.object({ merged: z.boolean() }).parse(res.value).merged
      )
        return true;
      if (res.status === 409) {
        const latest = await read(view, number);
        confirmBranches(view, latest.head.sha, latest.base.sha);
        throw unavailable();
      }
      return false;
    }
    return false;
  }
  async function signals(path: string, type: "checks" | "statuses") {
    if (!access[type] && !publicRepo) return null;
    const r = await api("GET", path, undefined, !access[type]);
    if (r.status !== 200 || r.next) return null;
    return r.value;
  }
  return {
    head,
    find,
    read,
    tip,
    snapshot,
    text,
    readCommit,
    makeCommit,
    push,
    open,
    diff,
    merge,
    close,
    signals,
  };
}
export type Github = Awaited<ReturnType<typeof openGithub>>;
