import { analysisVersions } from "./analysis-schema";
import { citationDependencies } from "./citation-evidence";
import { passedTemplateReview } from "./editorial-template";
import { invalidSupport, proofChanged } from "./context-dependencies";
import { randomUUID, createHash } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { passedPageReview, publicationLocked } from "@repo/contracts";
import type {
  NativePreview,
  NativeImplementation,
  SetupRepository,
  SetupPreferences,
  ArticlePlan,
  EditorialHistory,
  ArticleCommand,
} from "@repo/contracts";
import {
  articleRuns as runs,
  latestManuscript,
  type ArticleRun,
} from "./article-schema";
import type { WebsiteSetup } from "./setup-types";
import { contentIdeas } from "./content-schema";
import { modelExecutions } from "./model-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

type Site = {
  url: string;
  setup?: WebsiteSetup | null;
  content?: {
    site?: string;
    pause?: { reason: string } | null;
    improvements?: boolean;
    writer?: { internalLinks: boolean };
  } | null;
};
export async function staleCitation(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  idea: string,
  brief: ArticleRun["input"]["citation"] | null,
) {
  if (!brief) return null;
  if (site.content?.pause) return site.content.pause.reason;
  if (brief.diagnosis.outcome === "link" && !canAddLinks(site))
    return "Permission to change internal links is off.";
  const review = analysisVersions.citationReview;
  const [accepted] = await tx
    .select({ id: analysisVersions.id })
    .from(analysisVersions)
    .where(
      and(
        matches(scope, analysisVersions),
        eq(analysisVersions.status, "ready"),
        sql`${review}->>'site'=${site.url} and ${review}->>'id'=${brief.id} and ${review}->>'version'=${brief.version}
      and ${review}->>'stage'='approved' and ${review}->>'ideaId'=${idea}
      and ${review}->'checks'=${JSON.stringify(brief.checks)}::jsonb and ${review}->'diagnosis'=${JSON.stringify(brief.diagnosis)}::jsonb`,
      ),
    )
    .limit(1);
  if (!accepted)
    return "The approved citation proposal changed. Review its evidence and destination again.";
  return citationDependencies(tx, scope, brief.diagnosis);
}

export const disabledEditReason =
  "Automatic edits to existing pages are turned off. Enable improvements before continuing this update.";
export async function disabledImprovement(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  ideaId: string,
  improvement: boolean,
) {
  if (
    !improvement ||
    (site.content?.improvements === true && site.content.site === site.url)
  )
    return false;
  const [idea] = await tx
    .select({ verification: contentIdeas.verification })
    .from(contentIdeas)
    .where(
      and(
        matches(scope, contentIdeas),
        eq(contentIdeas.id, ideaId),
        eq(contentIdeas.site, site.url),
      ),
    );
  return idea?.verification?.automatic !== false;
}
export function canAddLinks(site: Site) {
  return (
    site.content?.improvements === true &&
    site.content.site === site.url &&
    site.content.writer?.internalLinks !== false
  );
}
export function reviewChanged(
  history: EditorialHistory | null,
  initial: string[],
  site: Site,
) {
  const last = history?.revisions.at(-1);
  return (
    invalidSupport(
      last,
      initial,
      site.setup?.editorial?.ownerFacts ?? [],
      new Date(),
    ) || !!last?.report?.claims.some((c) => c.verdict === "unjudged")
  );
}
export type NativeJob = {
  previewOnly?: boolean;
  automatic?: boolean;
  interruptions?: number;
  pendingReview?: string;
  held?: boolean;
  view: NativePreview;
  binding: string;
  due: string | null;
  sealed: string | null;
  diagnostics: string[];
  charges: Record<string, number>;
};

export function sourceFor(site: Site, ownerId: string) {
  const setup = site.setup;
  const repo = setup?.repository;
  const review = setup?.repositoryReview;
  const inspection = review?.inspection;
  const native = inspection?.implementation;
  if (
    !native ||
    !repo ||
    repo.ownerId !== ownerId ||
    setup?.githubJob ||
    setup?.reconnect ||
    review?.verdict !== "match" ||
    inspection.identity.verdict !== "match" ||
    inspection.proposal ||
    inspection.site !== site.url ||
    inspection.sha !== repo.sha ||
    native.root !== inspection.identity.root
  )
    return null;
  return { repo, native, author: setup?.editorial?.author, site: site.url };
}
export function binding(source: {
  repo: SetupRepository;
  native: NativeImplementation;
  author?: SetupPreferences["author"];
  site: string;
}) {
  const { repo, native, author, site } = source;
  return createHash("sha256")
    .update(
      JSON.stringify([
        repo.ownerId,
        repo.repositoryId,
        repo.installationId,
        repo.fullName,
        repo.branch,
        repo.sha,
        native.root,
        native.articles,
        native.suggestedRoute,
        native.forwarded,
        author?.name,
        author?.url,
        site,
      ]),
    )
    .digest("hex");
}
export function hasDestination(native: NativeImplementation) {
  const { articles, suggestedRoute } = native;
  const pattern =
    articles.pattern ?? (suggestedRoute ? suggestedRoute + "/{slug}" : null);
  return (
    !!pattern &&
    articles.kind !== "uncertain" &&
    pattern.startsWith("/") &&
    !pattern.startsWith("//") &&
    pattern.split("{slug}").length === 2 &&
    !/[\\?#]/.test(pattern) &&
    !native.forwarded.some(
      (p) => p === "/" || pattern === p || pattern.startsWith(p + "/"),
    )
  );
}

export function nativeDestination(
  site: string,
  native: NativeImplementation,
  plan: ArticlePlan,
  slug: string,
) {
  const { articles } = native;
  const origin = new URL(site);
  const base = origin.pathname.replace(/\/+$/, "");
  const pattern =
    articles.pattern ??
    (native.suggestedRoute ? native.suggestedRoute + "/{slug}" : null);
  const bad = () => {
    throw new WorkspaceError(409, "NATIVE_ROUTE");
  };
  if (
    !hasDestination(native) ||
    !pattern ||
    !pattern.includes("{slug}") ||
    articles.kind === "uncertain" ||
    !slug ||
    /[\\/?#\p{Cc}]/u.test(slug) ||
    /^(?:\.|\.\.)$/.test(slug)
  )
    return bad();
  const path = pattern.replace("{slug}", encodeURIComponent(slug));
  const full = base && !path.startsWith(base + "/") ? base + path : path;
  const leaf = full.replace(/\/+$/, "");
  const index = articles.listing;
  if (
    index !== undefined &&
    (articles.kind !== "pages" ||
      !index.startsWith("/") ||
      index.length > 300 ||
      (index !== "/" &&
        !index
          .slice(1)
          .split("/")
          .every((segment) =>
            /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.~-]*$/u.test(segment),
          )))
  )
    return bad();
  const listing = index
    ? base + index
    : leaf.slice(0, leaf.lastIndexOf("/")) || "/";
  const route = new URL(full, origin);
  const target = plan.targetUrl ? new URL(plan.targetUrl) : null;
  if (
    target &&
    (target.hostname.replace(/^www\./, "") !==
      origin.hostname.replace(/^www\./, "") ||
      target.pathname.replace(/\/$/, "") !== route.pathname.replace(/\/$/, ""))
  )
    return bad();
  if (
    route.origin !== origin.origin ||
    (index &&
      (listing === leaf ||
        native.forwarded.some((p) =>
          [listing, index].some((u) => p === u || u.startsWith(p + "/")),
        ))) ||
    !full.startsWith("/") ||
    full.startsWith("//") ||
    /[\\?#]/.test(full) ||
    native.forwarded.some((p) =>
      [full, full.slice(base.length)].some(
        (u) => p === "/" || p === u || u.startsWith(p + "/"),
      ),
    )
  )
    return bad();
  return {
    route: target?.pathname ?? route.pathname,
    listing: new URL(listing, origin).pathname,
  };
}
export function reviewedRevision(
  run: Pick<ArticleRun, "plan" | "editorial" | "draft"> &
    (
      | { input: Pick<ArticleRun["input"], "template"> }
      | { template: ArticleRun["input"]["template"] | null }
    ),
) {
  const { plan, editorial, draft } = run;
  const last = editorial?.revisions.at(-1);
  return plan &&
    draft &&
    editorial?.state === "approved" &&
    last?.report &&
    passedTemplateReview(
      "input" in run ? run.input.template : (run.template ?? undefined),
      last.report.scores,
      draft,
    ) &&
    !last.report.issues.some((i) => i.severity === "block") &&
    last.revision === editorial.decisions.at(-1)?.revision &&
    last.title === plan.title &&
    last.description === plan.description &&
    (!last.slug || last.slug === plan.slug) &&
    last.markdown === draft.markdown
    ? last.revision
    : null;
}
export function approved(run: Parameters<typeof reviewedRevision>[0]) {
  const report = run.editorial?.revisions.at(-1)?.report;
  return run.plan &&
    report &&
    passedPageReview(run.plan.archetype, report.scores)
    ? reviewedRevision(run)
    : null;
}
export function queueNative(
  site: Site | undefined | null,
  ownerId: string,
  plan: ArticlePlan | undefined | null,
  history: EditorialHistory,
  now: Date,
  manual: boolean,
): NativeJob | undefined {
  const source = site && sourceFor(site, ownerId);
  if (!plan || !source) {
    if (manual) throw new WorkspaceError(409, "NATIVE_REPOSITORY");
    return;
  }
  const { repo, native } = source;
  let destination;
  try {
    destination = nativeDestination(source.site, native, plan, plan.slug);
  } catch (error) {
    if (manual) throw error;
    return;
  }
  return {
    automatic: !manual,
    binding: binding(source),
    due: now.toISOString(),
    sealed: null,
    diagnostics: [],
    charges: {},
    view: {
      id: randomUUID(),
      status: "queued",
      revision: required(history.revisions.at(-1)).revision,
      step: "Waiting for an isolated build",
      ...destination,
      sha: repo.sha,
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
  };
}
export function nativeView(
  job: NativeJob | null,
  site: Site,
  ownerId: string,
  history: EditorialHistory | null,
  superseded: boolean,
  initial?: string[],
) {
  if (!job) return null;
  const facts = initial ?? site.setup?.editorial?.ownerFacts ?? [];
  const changed = reviewChanged(history, facts, site);
  const links = !!job.view.incoming?.length && !canAddLinks(site);
  if (changed || links)
    return {
      ...job.view,
      status: "stale" as const,
      captures: [],
      reason: changed
        ? "Recheck the article against the current owner facts and finish all claim checks."
        : "Existing pages may no longer be edited. Rebuild the preview without incoming links.",
    };
  const source = sourceFor(site, ownerId);
  if (
    !source ||
    binding(source) !== job.binding ||
    history?.state !== "approved" ||
    history.revisions.at(-1)?.revision !== job.view.revision ||
    superseded
  ) {
    return {
      ...job.view,
      status: "stale" as const,
      captures: [],
      reason:
        "The approved revision or repository settings changed. Check the connection and build a new preview.",
    };
  }
  return job.view;
}
export async function archiveWebsiteCharges(
  tx: Tx,
  scope: ProviderScope,
  {
    native,
    publication,
  }: Pick<ArticleRun["context"], "native" | "publication">,
) {
  const charges = [
    ["Website preview", native],
    ["Publication repair", publication],
  ] as const;
  const prior = charges.flatMap(([step, job]) =>
    Object.entries(job?.charges ?? {}).flatMap(([id, costMicros]) =>
      costMicros > 0 ? [{ id, step, costMicros }] : [],
    ),
  );
  if (!prior.length) return;
  const names = await tx
    .select({
      id: modelExecutions.requestKey,
      name: sql<string>`(select string_agg(distinct coalesce(a->>'actualModel',a#>>'{route,model}'),', ')
        from jsonb_array_elements(${modelExecutions.attempts}) a where (a#>>'{usage,costMicros}')::bigint>0)`,
    })
    .from(modelExecutions)
    .where(
      and(
        matches(scope, modelExecutions),
        inArray(
          modelExecutions.requestKey,
          prior.map((p) => p.id),
        ),
      ),
    );
  const providers = new Map(names.map(({ id, name }) => [id, name]));
  const archive: ArticleRun["memo"] = {};
  for (const charge of prior) {
    archive["previous-" + charge.id] = {
      receipts: [
        {
          ...charge,
          status: "recorded",
          provider: providers.get(charge.id) ?? "Unknown",
        },
      ],
    };
  }
  return sql`${runs.memo} || ${JSON.stringify(archive)}::jsonb`;
}

export async function requestNative(
  tx: Tx,
  scope: ProviderScope,
  actor: string,
  site: Site,
  command: Extract<ArticleCommand, { action: "implement" }>,
  now: Date,
) {
  const where = and(
    matches(scope, runs),
    eq(runs.id, command.id),
    latestManuscript,
  );
  const [run] = await tx.select().from(runs).where(where).for("update");
  if (
    !run ||
    run.status !== "completed" ||
    publicationLocked(run.context.publication?.view.status) ||
    run.requesterId !== actor ||
    site.url !== run.input.profile.url ||
    run.updatedAt.toISOString() !== command.updatedAt ||
    (await staleCitation(tx, scope, site, run.ideaId, run.input.citation)) ||
    (await disabledImprovement(
      tx,
      scope,
      site,
      run.ideaId,
      !!run.input.improvement,
    )) ||
    (await proofChanged(
      tx,
      scope,
      run.editorial,
      site.setup?.editorial?.ownerFacts ?? [],
      now,
    )) ||
    reviewChanged(run.editorial, run.input.ownerFacts, site) ||
    !approved(run)
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const view = nativeView(
    run.context.native ?? null,
    site,
    actor,
    run.editorial,
    false,
  );
  if (
    view &&
    (["queued", "running"].includes(view.status) ||
      (!run.context.publication &&
        view.status === "ready" &&
        view.expiresAt &&
        Date.parse(view.expiresAt) > +now))
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const native = queueNative(
    site,
    actor,
    run.plan,
    required(run.editorial),
    now,
    true,
  );
  if (native && command.previewOnly) native.previewOnly = true;
  await tx
    .update(runs)
    .set({
      memo: await archiveWebsiteCharges(tx, scope, run.context),
      context: { ...run.context, native, publication: undefined },
      updatedAt: now,
    })
    .where(where);
}

export async function recoverNative(
  tx: Tx,
  scope: ProviderScope,
  actor: string,
  site: Site,
  now: Date,
) {
  const source = sourceFor(site, actor);
  if (!source || !hasDestination(source.native)) return;
  const waiting = await tx
    .select()
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        latestManuscript,
        eq(runs.requesterId, actor),
        eq(runs.status, "completed"),
        gte(runs.createdAt, new Date(+now - 7 * 24 * 3600000)),
        sql`${runs.editorial}->>'state'='approved' and ${runs.context}->'native' is null and ${runs.context}->'publication' is null`,
      ),
    )
    .for("update");
  for (const run of waiting) {
    if (
      site.url !== run.input.profile.url ||
      (await staleCitation(tx, scope, site, run.ideaId, run.input.citation)) ||
      (await disabledImprovement(
        tx,
        scope,
        site,
        run.ideaId,
        !!run.input.improvement,
      )) ||
      (await proofChanged(
        tx,
        scope,
        run.editorial,
        site.setup?.editorial?.ownerFacts ?? [],
        now,
      )) ||
      reviewChanged(run.editorial, run.input.ownerFacts, site) ||
      !approved(run)
    )
      continue;
    const native = queueNative(
      site,
      actor,
      run.plan,
      required(run.editorial),
      now,
      false,
    );
    if (!native) continue;
    await tx
      .update(runs)
      .set({ context: { ...run.context, native }, updatedAt: now })
      .where(and(matches(scope, runs), eq(runs.id, run.id)));
  }
}
