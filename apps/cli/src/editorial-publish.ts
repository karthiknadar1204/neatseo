import type {
  ArticleDetail,
  ContextFact,
  PageSource,
  PublishingSettings,
  PublicationAction,
  PageInventory,
} from "@repo/contracts";
import { marked } from "marked";
import { CliError } from "./session";
import {
  type Fields,
  type Client,
  diff,
  readText,
  requireValue,
  version,
  integer,
  watch,
  select,
} from "./editorial-common";

const lifecycle: Record<string, PublicationAction> = {
  request: "publish",
  pr: "publish",
  merge: "merge-pr",
  rollback: "rollback-pr",
  verify: "verify-live",
  refresh: "refresh-pr",
  close: "close-pr",
  retry: "retry-pr",
  "stop-auto-merge": "stop-auto-merge",
};
export function publicationStopped({
  publication, implementation, live,
}: Pick<ArticleDetail, "publication" | "implementation" | "live">) {
  if (publication && publication.status !== "merged") {
    if (["checking", "running", "queued"].includes(publication.status))
      return false;
    if (["ready", "open"].includes(publication.status))
      return !publication.autoMerge;
    return true;
  }
  if (live) return !["pending", "checking"].includes(live.status);
  if (publication) return false;
  return !implementation || !["running", "queued"].includes(implementation.status);
}

export async function publish(
  api: Client,
  action: string,
  arg: string | undefined,
  v: Fields,
) {
  if (action === "screenshot") {
    select(v, ["id", "refresh"]);
    if (arg && v.id) throw new CliError("Supply the article ID only once.");
    return api.get("get_article_live_screenshot", {
      id: requireValue(arg ?? v.id, "an article ID"),
      refresh: v.refresh,
    });
  }
  select(v, [
    "id",
    "watch",
    "timeout",
    "index",
    "updatedAt",
    "policy",
    "confirm",
    "dryRun",
    "build",
    "head",
  ]);
  const id = requireValue(arg ?? v.id, "an article ID");
  const read = () => api.get<ArticleDetail>("get_publication", { id });
  if (action === "status") return watch(read, publicationStopped, v.watch, v.timeout);
  const detail = await read();
  const { implementation, publication, publicationActions } = detail;
  if (action === "checks")
    return {
      id,
      build: implementation,
      pr: publication,
      available: publicationActions,
      live: detail.live,
    };
  if (action === "preview" && detail.live?.status === "live")
    return { existing: true, live: detail.live, build: implementation };
  if (action === "capture") {
    if (!implementation)
      throw new CliError("The article has no build preview.");
    if (!["ready", "failed"].includes(implementation.status))
      throw new CliError(
        implementation.reason ||
          "Preview screenshots are unavailable. Run neatseo publish status " +
            id +
            ".",
        6,
        "PREVIEW_UNAVAILABLE",
      );
    if (
      !implementation.expiresAt ||
      !(Date.parse(implementation.expiresAt) > Date.now())
    )
      throw new CliError(
        "The preview has expired. Run neatseo publish status " + id + ".",
        6,
        "PREVIEW_EXPIRED",
      );
    const index = integer(v.index, "capture index");
    if (!implementation.captures[index])
      throw new CliError(
        "Choose an available screenshot index from neatseo publish checks " +
          id +
          ".",
      );
    return api.get("get_article_capture", {
      id,
      build: implementation.id,
      index,
    });
  }
  if (action === "preview" && implementation?.status === "ready")
    return implementation;
  const { publishing } = await api.get<{
    publishing: PublishingSettings | null;
  }>("get_publication");
  if (!publishing)
    throw new CliError(
      "Connect a publishing repository before requesting an article release.",
    );
  const build = action === "preview" || action === "build";
  const verb = lifecycle[action];
  if (!build && !verb) throw new CliError("Unknown publication action.");
  if (
    verb === "publish" &&
    publication &&
    !["closed", "empty", "rolled-back"].includes(publication.status)
  )
    return v.watch && api.confirmed
      ? watch(read, publicationStopped, true, v.timeout)
      : { existing: true, ...detail };
  if (action === "request" && publishing.mode === "manual")
    return {
      held: true,
      holdReason:
        "Manual publication is selected. Inspect the preview. An owner can use publish pr to open a pull request and review the merge separately.",
      ...detail,
    };
  if (
    !build &&
    (!implementation || !verb || !publicationActions?.includes(verb))
  )
    throw new CliError(
      "Release action unavailable. Inspect publish status " +
        id +
        " before continuing.",
    );
  const updatedAt = version(
    detail.updatedAt,
    v.updatedAt,
    "updated-at",
    api.confirmed,
  );
  if (verb === "publish")
    version(publishing.mode, v.policy, "policy", api.confirmed);
  const change = build
    ? { action: "implement", id, updatedAt, previewOnly: true }
    : {
        action: verb,
        id,
        updatedAt,
        build: version(implementation?.id, v.build, "build", api.confirmed),
        ...(verb === "publish"
          ? {
              expectedMode: publishing.mode,
              autoMerge: action === "request" && publishing.mode === "merge",
            }
          : {
              publication: publication?.id,
              head: publication?.headSha
                ? version(publication.headSha, v.head, "head", api.confirmed)
                : null,
            }),
      };
  const result = await api.mutate(
    "change_publication",
    { change, confirm: true },
    build
      ? "Build a native preview using the project providers."
      : "This can change GitHub and the live website.",
    { publishing, current: detail },
  );
  if (!api.confirmed || !v.watch) return result;
  return watch(read, publicationStopped, true, v.timeout);
}
type Stored = { title: string; description: string; body: string; id: string };
type Copy = Omit<Stored, "id">;

function internalLinks(url: string, body: string) {
  const base = new URL(url);
  const host = (target: URL) => target.hostname.replace(/^www\./, "");
  const links = new Set<string>();
  new HTMLRewriter()
    .on("a[href]", {
      element(element) {
        const href = element.getAttribute("href")?.trim();
        if (!href) return;
        const link = URL.parse(href.replaceAll("&amp;", "&"), base);
        if (
          link &&
          ["https:", "http:"].includes(link.protocol) &&
          !link.username &&
          !link.password &&
          link.port === base.port &&
          host(link) === host(base)
        )
          links.add(link.href);
      },
    })
    .transform(marked.parse(body, { async: false }));
  return links;
}

export function pageDifference(url: string, current: Copy, proposed: Copy) {
  const before = internalLinks(url, current.body);
  const after = internalLinks(url, proposed.body);
  const metadata: Fields = {};
  for (const key of ["title", "description"] as const)
    if (current[key] !== proposed[key])
      metadata[key] = { before: current[key], after: proposed[key] };
  return {
    patch: diff(current.body, proposed.body),
    metadata,
    internalLinks: {
      added: [...after].filter((link) => !before.has(link)),
      removed: [...before].filter((link) => !after.has(link)),
    },
  };
}

async function affectedPages(api: Client, id: string, selected?: string) {
  const fact = await api.get<ContextFact>("get_context_fact", { id });
  const groups = new Map<
    string,
    { sections: Set<string>; articles: Set<string> }
  >();
  const withheld: { articleId: string; reason: string }[] = [];
  const unchanged: { url: string; reason: string }[] = [];
  const articles = new Map<string, ContextFact["articles"]>();
  for (const ref of fact.articles) {
    const refs = articles.get(ref.articleId) ?? [];
    refs.push(ref);
    articles.set(ref.articleId, refs);
  }
  for (const [articleId, refs] of articles) {
    let article: Pick<ArticleDetail, "revision" | "live">;
    try {
      article = await api.get("get_publication", { id: articleId });
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      if (error.code === "INSUFFICIENT_SCOPE") {
        withheld.push({ articleId, reason: "Publication access required." });
        continue;
      }
      if (error.code !== "NOT_FOUND") throw error;
      withheld.push({ articleId, reason: "Article unavailable." });
      continue;
    }
    const { live, revision } = article;
    const current = refs.filter((r) => r.revision === revision);
    if (live?.status !== "live" || !live.verifiedAt || !current.length) {
      withheld.push({
        articleId,
        reason: current.length
          ? "No verified live publication."
          : "The reference belongs to an earlier revision.",
      });
      continue;
    }
    const group = groups.get(live.url) ?? {
      sections: new Set<string>(),
      articles: new Set<string>(),
    };
    group.articles.add(articleId);
    for (const ref of current) group.sections.add(ref.section);
    groups.set(live.url, group);
  }
  if (selected && !groups.has(selected))
    throw new CliError(
      "Select an exact verified URL from pages affected --fact " + id + ".",
    );
  const pages = [];
  for (const [url, group] of groups) {
    if (selected && selected !== url) {
      unchanged.push({ url, reason: "Outside the selected URL." });
      continue;
    }
    const approved = fact.status === "approved" || fact.status === "provided";
    pages.push({
      url,
      articleIds: [...group.articles],
      sections: [...group.sections],
      next:
        id !== fact.id
          ? "Review the latest fact version."
          : approved
            ? "Review the linked sections before requesting a revision."
            : "Review the business fact before revising.",
    });
  }
  return {
    factId: fact.id,
    selectedVersion: id,
    status: fact.status,
    pages,
    unchanged,
    withheld,
  };
}
function requireInventory(inventory: PageInventory) {
  if (inventory.checking || !inventory.repository)
    throw new CliError(
      inventory.reason + " Run neatseo github inspect, then retry pages list.",
      6,
      "NATIVE_REPOSITORY",
    );
}
async function pageSource(api: Client, url: string) {
  try {
    return await api.get<PageSource>("get_live_pages", { url });
  } catch (error) {
    if (error instanceof CliError && error.code === "NATIVE_REPOSITORY")
      requireInventory(await api.get<PageInventory>("get_live_pages"));
    throw error;
  }
}
function revisionPreview(current: PageSource) {
  const { proposal, url, path, head, sha } = current;
  if (!proposal) throw new CliError("No proposed revision is ready. Check pages list.");
  return {
    url, path, head, sha, revision: proposal.id,
    ...pageDifference(url, current, proposal),
    next: "Review these changes. Use pages approve with --revision, --head, --sha and --confirm to continue, or pages discard with --revision and --confirm.",
  };
}

async function reviewProposal(api: Client, url: string, v: Fields) {
  const read = async () => {
    const state = await api.get<PageInventory>("get_live_pages");
    requireInventory(state);
    const page = state.pages.find((p) => p.url === url);
    if (!page) throw new CliError("Choose an exact URL from pages list.");
    return page;
  };
  const page = await watch(read, (p) => !p.rewriting, v.watch, v.timeout);
  if ("timedOut" in page)
    return { ...page, next: "Run pages diff on the same URL with --watch." };
  if (page.rewriting) return { page, next: "Run pages diff on the same URL with --watch." };
  if (!page.proposalId)
    throw new CliError(page.verification?.reason ?? "No proposed revision is ready.", 6, "NO_PROPOSAL");
  return revisionPreview(await pageSource(api, url));
}

export async function pages(
  api: Client,
  action: string,
  arg: string | undefined,
  v: Fields,
) {
  select(v, [
    "url",
    "page",
    "fact",
    "article",
    "title",
    "description",
    "body",
    "file",
    "feedback",
    "confirm",
    "dryRun",
    "head",
    "sha",
    ...(action === "approve" || action === "discard" ? ["revision"] : []),
    ...(action === "revise" || action === "diff" ? ["watch", "timeout"] : []),
  ]);
  if (action === "list") return api.get<PageInventory>("get_live_pages");
  if ([arg, v.url, v.page].filter((value) => value !== undefined).length > 1)
    throw new CliError("Choose one published URL.");
  const selected = arg ?? v.page ?? v.url;
  if (action === "affected") {
    select(v, ["fact", "url", "page"]);
    return affectedPages(
      api,
      requireValue(v.fact, "--fact"),
      selected === undefined ? undefined : requireValue(selected, "--page"),
    );
  }
  const url = requireValue(selected, "the published URL");
  if (action === "show") return pageSource(api, url);
  if (action === "history") return api.get("get_page_history", { url });
  if (action === "diff" && ![v.article, v.file, v.body, v.title, v.description].some(value => value !== undefined)) {
    select(v, ["url", "page", "watch", "timeout"]);
    return reviewProposal(api, url, v);
  }
  if (action === "discard") {
    select(v, ["url", "page", "revision", "confirm", "dryRun"]);
    const page = (await api.get<PageInventory>("get_live_pages")).pages.find((p) => p.url === url);
    const revision = version(page?.proposalId, v.revision, "revision", api.confirmed);
    return api.mutate("change_live_page", {
      change: { action: "discard-rewrite", url, revision, confirm: true },
    }, "Discard the proposed revision. The GitHub article stays unchanged.");
  }
  if (action === "verify") {
    const inventory = await api.get<PageInventory>("get_live_pages");
    requireInventory(inventory);
    const page = inventory.pages.find((p) => p.url === url);
    if (!page) throw new CliError("Choose an exact URL from pages list.");
    if (
      !page.pull &&
      !page.rewriting &&
      page.verification?.status !== "waiting"
    )
      return { page, releases: await api.get("get_page_history", { url }) };
    return api.mutate(
      "change_live_page",
      { change: { action: "sync", url, confirm: true } },
      "Reconcile the pending update under the site's merge policy.",
      { page },
    );
  }
  if (action === "adopt")
    select(v, ["url", "page", "confirm", "dryRun", "head", "sha"]);
  const current = await pageSource(api, url);
  if (action === "approve") {
    select(v, ["url", "page", "revision", "head", "sha", "confirm", "dryRun"]);
    const preview = revisionPreview(current);
    const change = {
      action: "approve-rewrite",
      url,
      revision: version(preview.revision, v.revision, "revision", api.confirmed),
      head: version(current.head, v.head, "head", api.confirmed),
      sha: version(current.sha, v.sha, "sha", api.confirmed),
      confirm: true,
    };
    return api.mutate("change_live_page", { change },
      "Send this exact revision through editorial and GitHub checks. Automatic merge follows the project policy.",
      preview,
    );
  }
  if (current.proposalId || current.rewriting)
    throw new CliError("A revision is pending. Use pages diff to review it, then approve or discard it.");
  if (action === "adopt") {
    if (current.status !== "available")
      return {
        existing: true,
        url,
        path: current.path,
        status: current.status,
      };
    const change = {
      action,
      url,
      head: version(current.head, v.head, "head", api.confirmed),
      sha: version(current.sha, v.sha, "sha", api.confirmed),
      confirm: true,
    };
    return api.mutate(
      "change_live_page",
      { change },
      "Track this page in Neatseo. The website and repository stay unchanged.",
      { path: current.path, title: current.title },
      `Review the page and repeat with --head ${current.head} --sha ${current.sha} --confirm.`,
    );
  }
  const trackFirst =
    current.status === "available" &&
    (action === "edit" || action === "restore")
      ? "Track this page first. Run neatseo pages adopt with the same URL, then retry."
      : undefined;
  if (trackFirst && api.confirmed)
    throw new CliError(trackFirst, 6, "PAGE_NOT_TRACKED");
  let patch: Fields;
  let preview;
  if (action === "revise") {
    select(v, ["url", "page", "feedback", "file", "head", "sha", "confirm", "dryRun", "watch", "timeout"]);
    if (v.feedback && v.file) throw new CliError("Use --feedback or --file, not both.");
    const feedback = v.file
      ? await readText(v.file)
      : requireValue(v.feedback, "--feedback");
    patch = { action: "rewrite", feedback };
  } else {
    let next: Stored | undefined;
    if (action === "restore" || v.article) {
      const id = requireValue(
        v.article,
        "--article with a release ID from pages history",
      );
      next = (
        await api.get<{ rows: Stored[] }>("get_page_history", { url, id })
      ).rows.find((r) => r.id === id);
      if (!next?.body)
        throw new CliError(
          "No approved release source exists for that URL and article.",
        );
    }
    const body =
      next?.body ??
      (v.file
        ? await readText(v.file)
        : v.body === undefined &&
            (v.title !== undefined || v.description !== undefined)
          ? current.body
          : requireValue(v.body, "--file or --article"));
    const proposed = {
      body,
      title:
        next?.title ??
        (v.title === undefined
          ? current.title
          : requireValue(v.title, "--title")),
      description:
        next?.description ??
        (v.description === undefined
          ? current.description
          : requireValue(v.description, "--description")),
    };
    patch = { action: "edit", ...proposed };
    preview = pageDifference(url, current, proposed);
    if (action === "diff")
      return {
        url,
        head: current.head,
        sha: current.sha,
        ...preview,
      };
  }
  const change = {
    ...patch,
    url,
    head: version(current.head, v.head, "head", api.confirmed),
    sha: version(current.sha, v.sha, "sha", api.confirmed),
    confirm: true,
  };
  const result = await api.mutate(
    "change_live_page",
    { change },
    action === "revise"
      ? "Generate a proposed revision with the paid model. GitHub stays unchanged until you approve the diff."
      : "Start a controlled update of this URL. Review may incur costs and GitHub can merge automatically under existing policy.",
    {
      path: current.path,
      ...preview,
    },
    action === "revise"
      ? "Review the feedback, then repeat with --head, --sha, --confirm and --watch to see the proposed diff."
      : trackFirst,
  );
  if (action === "revise" && api.confirmed && v.watch)
    return reviewProposal(api, url, v);
  return result;
}
