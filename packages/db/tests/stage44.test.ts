import { expect, test } from "bun:test";
import { readDatabaseConfig } from "@repo/config";
import { contentReport, resourceId, setupRepository } from "@repo/contracts";
import { and, eq, gte } from "drizzle-orm";
import { openDatabase } from "../src";
import { articleSearchTerm } from "../src/keyword-rules";
import { approved } from "../src/native-plan";
import { consent } from "../src/publication-policy";
import { matches, type ProviderScope } from "../src/provider-targets";
import { readContentReport } from "../src/report-content";
import { reportDays } from "../src/report-records";
import { normalizeKeyword } from "../src/research-choices-math";
import { researchSite } from "../src/research-site";
import {
  account,
  alertEvents,
  articleRuns,
  auditEvents,
  contentIdeas,
  projects,
  reportEditions,
  researchRuns,
  user,
  workspaces,
} from "../src/schema";
import { pageKey } from "../src/search-history";
import { currentClaims } from "../src/website-profile";
import { firstArticle } from "../src/setup-automation";
import { required, setScope, type Tx } from "../src/tenant";

async function checkReport(
  tx: Tx,
  scope: ProviderScope,
  page: string,
  verified: Date,
) {
  const editions = await tx
    .select()
    .from(reportEditions)
    .where(
      and(
        matches(scope, reportEditions),
        gte(reportEditions.startedAt, verified),
      ),
    );
  expect(editions.length).toBeGreaterThan(0);
  const groups = editions.map((e) => e.groupId);
  const days = await reportDays(
    tx,
    scope,
    { groupIds: groups, timeZone: "UTC" },
    false,
  );
  const records = days
    .flatMap((d) => d.records)
    .filter(
      (r) =>
        r.track === "monitoring" &&
        r.answered &&
        r.answerId &&
        r.targetUrl &&
        pageKey(r.targetUrl) === page,
    );
  expect(records.length).toBeGreaterThan(0);
  expect(
    editions.some((e) =>
      e.data.targets.some(
        (t) =>
          t.mentioned !== null &&
          t.cited !== null &&
          records.some((r) => r.checkId === t.checkId),
      ),
    ),
  ).toBe(true);
}

async function onboarding(
  tx: Tx,
  scope: ProviderScope,
  owner: string,
  start: Date,
) {
  await setScope(tx, owner, scope.workspaceId, scope.projectId, "");
  const [signup] = await tx
    .select({
      created: user.createdAt,
      linked: account.createdAt,
      project: projects.createdAt,
    })
    .from(user)
    .innerJoin(account, eq(account.userId, user.id))
    .innerJoin(workspaces, eq(workspaces.ownerId, user.id))
    .innerJoin(projects, eq(projects.workspaceId, workspaces.id))
    .where(
      and(
        eq(user.id, owner),
        eq(user.emailVerified, true),
        eq(account.providerId, "google"),
        eq(workspaces.id, scope.workspaceId),
        eq(projects.id, scope.projectId),
      ),
    );
  const { created, linked, project } = required(signup);
  expect(+created).toBeGreaterThanOrEqual(+start);
  expect(+linked).toBeGreaterThanOrEqual(+created);
  expect(+project).toBeGreaterThanOrEqual(+linked);

  const { site, current, profile, stored } = await researchSite(tx, scope);
  const website = required(site);
  const { url, setup } = website;
  const business = required(profile);
  const snapshot = required(current?.snapshot);
  expect(business.name).toBeTruthy();
  expect(snapshot.pages.length).toBeGreaterThan(0);
  expect(currentClaims(business, snapshot).length).toBeGreaterThan(0);
  const repository = required(setup?.repository);
  expect(repository.ownerId).toBe(owner);
  const launch = required(setup?.launch);
  const automation = required(launch.automation);
  expect(automation).toMatchObject({
    recurring: true,
    review: false,
    publishing: "merge",
    ranking: true,
  });
  expect(launch.stage).toBe("research");
  expect(launch.error).toBeNull();
  expect(setup?.editorial?.review).toBe(false);
  const policy = required(consent(website));
  expect(policy.mode).toBe("merge");
  const schedule = required(website.content);
  expect(schedule.enabled).toBe(true);
  expect(schedule.site).toBe(url);
  expect(schedule.owner).toBe(owner);
  expect(schedule.pause).toBeNull();
  expect(
    schedule.authorization === required(launch.researchAuthorization),
  ).toBe(true);
  const market = required(stored);
  expect(market.enabled).toBe(true);
  expect(market.ownerId).toBe(owner);
  expect(market.nextAt).toBeTruthy();
  expect(market.research?.enabled).toBe(true);
  expect(market.research?.owner).toBe(owner);
  expect(market.research?.articlesPerWeek).toBe(automation.articlesPerWeek);
  expect(market.research?.authorization === schedule.authorization).toBe(true);
  expect(market.researchAt).toBeTruthy();
  expect(website.contentAt).toBeTruthy();
  return { project, url, repository, launch, policy };
}

async function articleTrace(tx: Tx, scope: ProviderScope, articleId: string) {
  const [selected] = await tx
    .select({ run: articleRuns, idea: contentIdeas, research: researchRuns })
    .from(articleRuns)
    .innerJoin(
      contentIdeas,
      and(
        matches(scope, contentIdeas),
        eq(contentIdeas.id, articleRuns.ideaId),
      ),
    )
    .innerJoin(
      researchRuns,
      and(
        matches(scope, researchRuns),
        eq(researchRuns.id, contentIdeas.runId),
      ),
    )
    .where(and(matches(scope, articleRuns), eq(articleRuns.id, articleId)));
  return required(selected);
}

type Trace = Awaited<ReturnType<typeof articleTrace>>;

function automatedDraft(run: Trace["run"]) {
  expect(run.input.submission).toBeUndefined();
  expect(["immediate", "batch"]).toContain(run.context.settings.mode);
  expect(run.context.previous).toBe("scheduled");
  expect(run.context.check?.manual).toBe(false);
  expect(run.context.verification?.manual).toBe(false);
  expect(run.context.verification?.start).toBe(1);
  const history = required(run.editorial);
  expect(history.revisions[0]?.origin).toBe("writer");
  expect(history.revisions.slice(1).every((r) => r.origin === "repair")).toBe(
    true,
  );
  const revision = required(approved(run));
  expect(
    history.decisions.map(({ action, revision }) => ({ action, revision })),
  ).toEqual([{ action: "automatic", revision }]);
  return revision;
}

function generation(
  { run, idea, research }: Trace,
  owner: string,
  url: string,
  project: Date,
) {
  expect(run.input.runId).toBe(run.id);
  expect(+research.createdAt).toBeGreaterThanOrEqual(+project);
  expect(+run.createdAt).toBeGreaterThanOrEqual(+required(research.finishedAt));
  expect(research.requesterId).toBe(owner);
  expect(research.input.profile.url).toBe(url);
  expect(research.status).toBe("completed");
  expect(research.request.shadow).toBe(false);
  expect(research.request.scheduled).toBe(false);
  expect(research.request.id).toBe(research.id);
  expect(["search", "discovery"]).toContain(idea.source);
  expect(
    research.result?.candidates.some(
      (c) => normalizeKeyword(c.keyword) === idea.keyword,
    ),
  ).toBe(true);
  expect(idea.site).toBe(url);
  expect(idea.status).toBe("published");
  expect(run.requesterId).toBe(owner);
  expect(run.input.keyword).toBe(idea.keyword);
  expect(run.input.profile.url).toBe(url);
  expect(run.status).toBe("completed");
  expect(run.evidence?.facts.length).toBeGreaterThan(0);
  expect(run.evidence?.sources.length).toBeGreaterThan(0);
  expect(run.draft?.cover || run.draft?.figures.length).toBeTruthy();
  const researchReceipts = Object.values(research.checkpoints).flatMap(
    (c) => c.receipts,
  );
  const receipts = Object.values(run.memo).flatMap((m) => m.receipts ?? []);
  expect(
    researchReceipts.some(
      (r) => r.provider === "DataForSEO" && r.status === "complete" && r.id,
    ),
  ).toBe(true);
  expect(
    receipts.some(
      (r) => r.provider !== "DataForSEO" && r.status === "complete" && r.id,
    ),
  ).toBe(true);

  return {
    researchCost: researchReceipts.reduce(
      (sum, r) => sum + (r.cached ? 0 : (r.costMicros ?? 0)),
      0,
    ),
    writingCost: receipts.reduce((sum, r) => sum + (r.costMicros ?? 0), 0),
  };
}

function publication(
  run: Trace["run"],
  setup: Awaited<ReturnType<typeof onboarding>>,
) {
  const {
    policy,
    repository: { fullName: repository },
    url,
  } = setup;
  const revision = automatedDraft(run);
  const preview = required(run.context.native);
  expect(preview.automatic).toBe(true);
  const build = preview.view;
  const job = required(run.context.publication);
  const { view: pr, live: result } = job;
  expect(job.policy).toBe(policy.id);
  expect(job.source).toBe(policy.source);
  expect(job.assisted).not.toBe(true);
  expect(build.repository).toBe(repository);
  expect(build.revision).toBe(revision);
  expect(build.status).toBe("ready");
  const views = build.captures.filter(
    (c) => !c.baseline && c.path === build.route,
  );
  expect(views.some((c) => c.width < 768)).toBe(true);
  expect(views.some((c) => c.width >= 1024)).toBe(true);
  expect(build.checks).toContain("Visual comparison");
  expect(build.files.length).toBeGreaterThan(0);
  expect(pr.build).toBe(build.id);
  expect(pr.revision).toBe(revision);
  expect(pr.status).toBe("merged");
  expect(pr.mergeOrigin).toBe("automatic");
  expect(setupRepository.shape.sha.safeParse(pr.baseSha).success).toBe(true);
  if (pr.baseSha !== build.sha) expect(pr.updates).toBeGreaterThan(0);
  expect(setupRepository.shape.sha.safeParse(pr.headSha).success).toBe(true);
  for (const check of pr.checks) {
    expect(check.status).not.toBe("pending");
    if (check.status !== "failed") continue;
    const baseline = required(check.baseline);
    expect(baseline.head).toBe(required(pr.headSha));
    expect(baseline.compared).not.toBe(baseline.head);
    expect(setupRepository.shape.sha.safeParse(baseline.compared).success).toBe(
      true,
    );
    expect(baseline.key).toMatch(/^[a-f0-9]{64}$/);
  }
  expect(pr.rollbackOf).toBeNull();
  expect(pr.number).toBeGreaterThan(0);
  expect(new URL(required(pr.url)).pathname).toBe(
    "/" + repository + "/pull/" + pr.number,
  );
  expect(setupRepository.shape.sha.safeParse(pr.mergeSha).success).toBe(true);
  const live = required(result);
  expect(job.liveStartedAt).toBe(required(pr.mergedAt));
  expect(live.mergedAt).toBe(required(pr.mergedAt));
  expect(job.liveAttempts).toBeGreaterThan(0);
  expect(live.first).toBe(true);
  const page = required(pageKey(new URL(build.route, url).href));
  expect(live.status).toBe("live");
  expect(pageKey(live.url)).toBe(page);
  expect(pageKey(required(live.canonical))).toBe(page);
  expect(["submitted", "verified"]).toContain(live.sitemap.status);
  expect(live.sitemap.url).toBeTruthy();
  expect(live.tracking).toBe("active");
  expect(live.indexing.checkedAt).toBeTruthy();
  expect(Date.parse(required(live.indexing.checkedAt))).toBeGreaterThanOrEqual(
    Date.parse(live.mergedAt),
  );
  expect(["indexed", "not-indexed", "unknown"]).toContain(live.indexing.status);
  const verified = new Date(required(live.verifiedAt));
  expect(+verified).toBeGreaterThanOrEqual(Date.parse(live.mergedAt));
  expect(Date.parse(live.mergedAt)).toBeGreaterThanOrEqual(+run.createdAt);
  return { live, pr, build };
}

async function checkActivity(tx: Tx, scope: ProviderScope, selected: Trace) {
  const { run, research, idea } = selected;
  const { view, live } = required(run.context.publication);
  const events = await tx
    .select({ subject: auditEvents.subject })
    .from(auditEvents)
    .where(
      and(
        matches(scope, auditEvents),
        eq(auditEvents.action, "content.update"),
        gte(auditEvents.createdAt, research.createdAt),
      ),
    )
    .orderBy(auditEvents.createdAt);
  const log = events.map((e) => e.subject);
  const verified = log.indexOf("Verified publication · " + required(live).url);
  expect(verified).toBeGreaterThan(-1);
  const journey = log.slice(0, verified + 1);
  expect(journey).toContain(
    "Scheduled for evidence collection · " + idea.keyword,
  );
  expect(journey).toContain("Approved for implementation · " + idea.keyword);
  expect(journey).toContain(
    "Verified website preview · " + required(run.context.native).view.route,
  );
  expect(journey).toContain(
    "GitHub · automatic · " + view.branch.replace(/-retry$/, ""),
  );
  expect(journey).toContain("GitHub · #" + view.number + " · merged");
  const interventions = [
    /^(Requested |Resumed |Stopped |Started writing|Changed |Updated automation settings)/,
    /^(Draft discarded|Verifying the draft|Verification required|Ready for review|Received an article)/,
    /^(Agent proposed|Queued a page update|Paused content automation$)/,
    /^(Approved|Restored|Released and paused scheduling for|Dismissed|Retried|Parked|Moved to front) “/,
    /^GitHub publishing|^GitHub · (?!automatic · |#|branch · )/,
  ];
  expect(
    journey.filter((event) =>
      interventions.some((pattern) => pattern.test(event)),
    ),
  ).toEqual([]);
  const notices = await tx
    .select({ id: alertEvents.id })
    .from(alertEvents)
    .where(
      and(
        matches(scope, alertEvents),
        eq(alertEvents.kind, "publication"),
        eq(alertEvents.key, "first-publication"),
        gte(alertEvents.createdAt, run.createdAt),
      ),
    );
  expect(notices).toHaveLength(1);
}

async function trace(
  tx: Tx,
  scope: ProviderScope,
  owner: string,
  articleId: string,
  start: Date,
) {
  const setup = await onboarding(tx, scope, owner, start);
  const { project, url, launch } = setup;
  const selected = await articleTrace(tx, scope, articleId);
  const { run, idea, research } = selected;
  expect(launch.id).toBe(research.id);
  expect(launch.researchAuthorization === research.input.authorization).toBe(
    true,
  );
  const { researchCost, writingCost } = generation(
    selected,
    owner,
    url,
    project,
  );
  const { live, pr, build } = publication(run, setup);
  await checkActivity(tx, scope, selected);
  const progress = await firstArticle(tx, scope, launch.id);
  expect(progress?.stage).toBe("live");
  expect(progress?.article?.id).toBe(articleId);

  const report = contentReport.parse(
    await readContentReport(tx, scope, new Date()),
  );
  expect(report.enabled).toBe(true);
  expect(report.refill).toBe(true);
  expect(report.paused).toBeNull();
  expect(report.verified).toBeGreaterThan(0);
  expect(report.pendingReview).toBe(0);
  expect(report.setup.search).toBe(true);
  const activity = required(
    report.activity.find(
      (a) => a.section === "research" && a.id === research.id,
    ),
  );
  expect(activity.costMicros).toBe(researchCost);
  expect(
    report.rankings.some(
      (r) =>
        r.keyword === articleSearchTerm(idea.keyword) &&
        r.country === run.input.market.country &&
        r.language === run.input.market.language,
    ),
  ).toBe(true);
  const article = required(report.articles.find((r) => r.id === articleId));
  expect(article.page).toBe(live.url);
  expect(article.pr).toBe(pr.url);
  expect(article.live).toBe(live.status);
  expect(article.indexing).toBe(live.indexing.status);
  expect(article.costMicros).toBe(
    build.costMicros + pr.costMicros + writingCost,
  );
}

async function readTrace(check: typeof trace) {
  const config = readDatabaseConfig(process.env);
  if (
    !["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname)
  )
    throw Error("Stage 44 requires a local database");
  const scope = {
    workspaceId: resourceId.parse(process.env.STAGE44_WORKSPACE_ID),
    projectId: resourceId.parse(process.env.STAGE44_PROJECT_ID),
  };
  const articleId = resourceId.parse(process.env.STAGE44_ARTICLE_ID);
  const owner = required(process.env.STAGE44_OWNER_ID);
  const start = new Date(required(process.env.STAGE44_STARTED_AT));
  const database = openDatabase(config);
  try {
    await database.db.transaction(
      (tx) => check(tx, scope, owner, articleId, start),
      { accessMode: "read only", isolationLevel: "repeatable read" },
    );
  } finally {
    await database.close();
  }
}

test.if(!!process.env.STAGE44_ARTICLE_ID)(
  "44G · A fresh owner reaches the first live publication without assistance",
  () => readTrace(trace),
);

test.if(process.env.STAGE44_MONITORING === "1")(
  "44 · Independent AI monitoring after the article goes live",
  () =>
    readTrace(async (tx, scope, owner, articleId) => {
      await setScope(tx, owner, scope.workspaceId, scope.projectId, "");
      const { run } = await articleTrace(tx, scope, articleId);
      const live = required(run.context.publication?.live);
      expect(live.status).toBe("live");
      const page = required(pageKey(live.url));
      await checkReport(tx, scope, page, new Date(required(live.verifiedAt)));
    }),
);
