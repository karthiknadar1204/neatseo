import { saveReceipt } from "../src/checkpoint";
import { reviewContext } from "../src/editorial-workflow";
import { sourceReadKey } from "../src/editorial-live";
import {
  claimEvidence,
  claimQuestions,
  reviewableClaims,
  reviewClaims,
} from "../src/editorial-judge-claims";
import { ownerBinding } from "../../../apps/api/src/native/owner-review";
import { storePlanner, editChecks, editFailure } from "../src/owner-pages";
import {
  articleArchetypes,
  pageReviewCriteria,
  defaultAutomationModel,
  type ModelTask,
} from "@repo/contracts";
import { keywordMarkets, keywordTasks } from "../src/keyword-schema";
import { modelExecutions } from "../src/model-schema";
import { unconfirmed } from "../src/model-provider";
import { requestId } from "../src/research-provider";
import {
  applyEditorialDecision,
  claimArticle,
  runArticleJob,
  dueArticleProjects,
} from "../src/article-jobs";
import { articleAuthorization, enqueueArticle } from "../src/article-input";
import { researchAuthorization } from "../src/research-input";
import { tenant } from "../src/tenant";
import {
  articleDatabaseFailure,
  cheapUnreadable,
  providerFailure,
  retryArticle,
} from "../src/article-recovery";
import { contentSource } from "../../../apps/api/src/content-workflows";
import * as keywords from "../../../apps/worker/src/keyword-provider";
import { readEvidencePage } from "../../../apps/worker/src/article-evidence-fetch";
import { defaultNotifications } from "@repo/contracts";
import { notificationService } from "../src/notifications";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type {
  ArticleDraft,
  ArticlePlan,
  EditorialHistory,
  EvidenceSheet,
} from "@repo/contracts";
import {
  articleService,
  authSchema,
  contentService,
  discoveryService,
  runDiscoveryJob,
  keywordService,
  dueNativeProjects,
  NativeFailure,
  runNativeJob,
  type NativeBuild,
  duePublicationProjects,
  WorkspaceError,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import {
  articleRuns,
  challenges,
  contentIdeas,
  inventories,
  siteProfiles,
} from "../src/schema";
import { writeNative } from "../../../apps/api/src/native/write";
import { acquirePublication } from "../src/publication-jobs";
import { retryParkedPublications, setupService } from "../src/setup";
import { articlePreview } from "../src/article-preview";
import { newHistory } from "../src/editorial-service";
import { defaultWriter } from "../src/article-input";
import { articleProvider, leaseFor } from "../src/article-provider";
import {
  ArticleUncertain,
  ArticleWait,
  JudgmentUnavailable,
} from "../src/article-runtime";
import { contentState, initialContent } from "../src/content-view";
import type { ProviderScope } from "../src/provider-targets";
import { articleRepository, savePreview } from "./article-fixture";
import { projectCredential } from "./project-credential";
import { inventory, profile } from "./inventory-fixture";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const connection of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(connection).hostname))
    throw new Error("Editorial tests require isolated local PostgreSQL");
}
const api = openDatabase(config);
const admin = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const vault = randomBytes(32).toString("base64");
const owner = {
  id: randomUUID(),
  name: "Editor",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const workspaces = workspaceService(api, owner);
let workspaceId: string;
const website = (scope: ProviderScope) =>
  "https://" + scope.projectId + ".example.org/";
const conflict = { code: "CONTENT_CHANGED", status: 409 };
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
  workspaceId = (await workspaces.createWorkspace("Editorial")).id;
});
afterAll(async () => {
  await admin.db
    .delete(authSchema.user)
    .where(eq(authSchema.user.id, owner.id));
  await Promise.all([api.close(), admin.close()]);
});
function snapshotFor(url: string) {
  const snapshot = inventory();
  snapshot.url = url;
  if (snapshot.home) snapshot.home.url = url;
  for (const page of snapshot.pages) page.url = url;
  return snapshot;
}
async function project(name: string) {
  const projectId = (await workspaces.createProject(workspaceId, name)).id;
  const scope = { workspaceId, projectId };
  const url = website(scope),
    domain = new URL(url).hostname;
  const site = siteService(api, owner, workspaceId, projectId);
  await site.add({ url });
  await site.issue({ hostname: domain, method: "dns" });
  await admin.db
    .update(challenges)
    .set({ verifiedAt: new Date() })
    .where(eq(challenges.projectId, projectId));
  const snapshot = snapshotFor(url);
  await admin.db.insert(inventories).values({
    ...scope,
    url,
    snapshot,
    exclusions: [],
    profile,
    profileLocked: true,
    nextAt: null,
  });
  const setup = setupService(api, owner, scope);
  await setup.edit({ review: true, country: "US", language: "en" });
  return {
    scope,
    setup,
    service: articleService(api, owner, scope, vault),
    content: contentService(api, owner, scope, vault),
  };
}

async function manuscript(scope: ProviderScope, keyword: string) {
  const url = website(scope),
    domain = new URL(url).hostname;
  const id = randomUUID(),
    ideaId = randomUUID();
  const heading = "Compare the schedules";
  const title = keyword + " for working adults";
  const inputDate = new Date().toISOString();
  const plan: ArticlePlan = {
    mode: "new",
    targetUrl: null,
    title,
    slug: keyword.replaceAll(" ", "-"),
    description: "Choose classes around a shift.",
    introduction: "Check your calendar.",
    targetWords: 900,
    reader: "Students",
    angle: "Schedule conflicts",
    intent: ["Choose a class"],
    archetype: "reference",
    sections: [
      { heading, outcome: "Check timing", format: "prose", factIds: [] },
    ],
    gain: { type: "decision_rule", where: heading, backedBy: [] },
    layout: { summary: false, table: false, faq: false },
    reviews: [],
    faq: [],
  };
  const evidence: EvidenceSheet = {
    keyword,
    intent: "informational",
    grounding: "serp",
    medianWords: 900,
    retrievedAt: inputDate,
    site: {
      name: profile.name,
      url,
      about: profile.short,
      tone: "",
      ownerFacts: [],
      rivals: [],
      pages: [],
      queries: [],
      alreadyRanks: null,
    },
    sources: [],
    facts: [],
    peopleAlsoAsk: [],
    relatedSearches: [],
    coverage: [],
    organic: [],
    unread: [],
  };
  const draft: ArticleDraft = {
    markdown: `# ${title}\n\nOpen the school's public calendar before selecting a class.\n\n## ${heading}\n\nCompare each class with your scheduled hours. Ask about alternative sessions when shifts overlap.`,
    citations: [],
    faq: [],
    faqHeading: null,
    cover: null,
    figures: [],
    warnings: [],
  };
  const history: EditorialHistory = newHistory(plan, draft, new Date());
  history.state = "ready";
  history.revisions[0]!.report = {
    at: inputDate,
    score: 100,
    claims: [],
    issues: [],
    scores: {},
    fixes: [],
  };
  await admin.db.insert(contentIdeas).values({
    ...scope,
    id: ideaId,
    site: url,
    title,
    keyword,
    source: "owner",
    status: "review",
  });
  const [saved] = await admin.db
    .insert(articleRuns)
    .values({
      ...scope,
      id,
      ideaId,
      requesterId: owner.id,
      context: {
        settings: defaultWriter,
        authorization: randomUUID(),
        previous: "approved",
        earliest: null,
        check: null,
      },
      status: "completed",
      stage: "verify",
      step: "Ready for review",
      memo: {},
      plan,
      draft,
      evidence,
      editorial: history,
      input: {
        keyword,
        runId: id,
        intent: evidence.intent,
        profile: {
          domain,
          name: profile.name,
          url,
          about: profile.short,
          details: profile.long,
          categories: profile.categories,
          tags: [],
          market: "US",
          language: "en",
          blockedTopics: [],
        },
        pages: snapshotFor(url).pages,
        history: {
          pages: [],
          topics: [],
          approved: [],
          tracked: [],
          rejected: [],
          search: [],
        },
        market: { language: "en", country: "US" },
        now: inputDate,
        requireSources: true,
        minFacts: 10,
        target: null,
        instructions: "",
        style: "",
        tone: "",
        ownerFacts: [],
        internalLinks: true,
        colors: [],
        prior: [],
        crossSite: [],
        disabledBlocks: [],
        disabledArchetypes: [],
        latinSlugs: false,
        cachedSheet: null,
      },
    })
    .returning();
  return saved!;
}
function cursor(row: { id: string; updatedAt: string | Date }) {
  return { id: row.id, updatedAt: new Date(row.updatedAt).toISOString() };
}

test("approval requires the latest reviewed text, an unchanged report and the exact project", async () => {
  const { scope, service, content } = await project("Approval");
  const sibling = await project("Sibling");
  const row = await manuscript(scope, "online classes");
  const approval = { ...cursor(row), action: "approve" as const };
  await expect(sibling.service.detail(row.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(sibling.service.change(approval)).rejects.toMatchObject({
    status: 404,
  });
  const altered = {
    ...row.draft!,
    markdown: row.draft!.markdown + " Changed after review.",
  };
  await admin.db
    .update(articleRuns)
    .set({ draft: altered })
    .where(eq(articleRuns.id, row.id));
  await expect(service.change(approval)).rejects.toMatchObject(conflict);
  for (const patch of [
    { slug: "another-route" },
    { title: "A different heading" },
    { description: "A different summary" },
  ]) {
    await admin.db
      .update(articleRuns)
      .set({ draft: row.draft, plan: { ...row.plan!, ...patch } })
      .where(eq(articleRuns.id, row.id));
    await expect(service.change(approval)).rejects.toMatchObject(conflict);
  }
  const record = structuredClone(row.editorial!);
  record.revisions[0]!.report!.issues.push({
    severity: "block",
    message: "Unsupported fact",
    code: "unsupported_claim",
  });
  await admin.db
    .update(articleRuns)
    .set({ plan: row.plan, draft: row.draft, editorial: record })
    .where(eq(articleRuns.id, row.id));
  await expect(service.change(approval)).rejects.toMatchObject(conflict);
  await admin.db
    .update(articleRuns)
    .set({ editorial: row.editorial })
    .where(eq(articleRuns.id, row.id));
  const incomplete = structuredClone(row.editorial!);
  incomplete.revisions[0]!.report!.claims.push({
    text: "The schedule applies to all classes.",
    factIds: [],
    verdict: "unjudged",
    reason: "No provider result",
    confidence: 0,
  });
  await admin.db
    .update(articleRuns)
    .set({ editorial: incomplete })
    .where(eq(articleRuns.id, row.id));
  expect((await content.dashboard()).schedule.cycle).toMatchObject({
    articleId: row.id,
    stage: "blocked",
  });
  expect((await service.detail(row.id)).review).toBe("blocked");
  await expect(service.change(approval)).rejects.toMatchObject(conflict);
  await admin.db
    .update(articleRuns)
    .set({ editorial: row.editorial })
    .where(eq(articleRuns.id, row.id));
  const race = await Promise.allSettled([
    service.change(approval),
    service.change(approval),
  ]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race.find((r) => r.status === "rejected")?.reason).toMatchObject(
    conflict,
  );
  const approved = await service.detail(row.id);
  expect(approved.editorial?.decisions).toHaveLength(1);
  expect(approved.review).toBe("approved");
  await expect(
    service.change({ ...cursor(approved), action: "approve" }),
  ).rejects.toMatchObject(conflict);
});

test("approval and the content queue require the full page review even for saved reports without a template", async () => {
  for (const archetype of ["comparison", "audience"] as const) {
    const { scope, service, content } = await project("Page " + archetype);
    const row = await manuscript(scope, "online classes");
    const approval = { ...cursor(row), action: "approve" as const };
    const plan = { ...row.plan!, archetype };
    const editorial = structuredClone(row.editorial!);
    const scores = editorial.revisions[0]!.report!.scores;
    for (const key of Object.keys(pageReviewCriteria[archetype])) {
      await admin.db
        .update(articleRuns)
        .set({ plan, editorial })
        .where(eq(articleRuns.id, row.id));
      expect((await service.detail(row.id)).review).toBe("blocked");
      expect((await content.dashboard()).schedule.cycle?.stage).toBe("blocked");
      await expect(service.change(approval)).rejects.toMatchObject(conflict);
      scores[key] = 0.98;
    }
    await admin.db
      .update(articleRuns)
      .set({ editorial })
      .where(eq(articleRuns.id, row.id));
    expect((await service.detail(row.id)).review).toBe("ready");
    await service.change(approval);
    expect((await service.detail(row.id)).review).toBe("approved");
  }
});

test("editing or restoring an approved draft invalidates its approval and rejects stale decisions", async () => {
  const { scope, service } = await project("Editing");
  const row = await manuscript(scope, "evening classes");
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  const edit = {
    action: "edit" as const,
    ...cursor(approved),
    title: row.plan!.title,
    description: row.plan!.description,
    markdown: row.draft!.markdown + "\n\nCheck the time zone too.",
    faq: [],
  };
  await expect(
    service.change({ ...edit, markdown: edit.markdown + "<script>" }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await service.change(edit);
  const edited = await service.detail(row.id);
  expect(edited.review).toBe("blocked");
  expect(edited.revision).toEqual(2);
  await expect(
    service.change({ ...cursor(approved), action: "discard" }),
  ).rejects.toMatchObject(conflict);
  await expect(
    service.change({ ...cursor(edited), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  await service.change({ ...cursor(edited), action: "restore", revision: 1 });
  const restored = await service.detail(row.id);
  expect(restored.draft).toEqual(row.draft!);
  expect(restored.editorial?.revisions.map((r) => r.origin)).toEqual([
    "writer",
    "edit",
    "restore",
  ]);
  expect(restored.editorial?.revisions.at(-1)?.report).toBeNull();
  await expect(
    service.change({ ...cursor(restored), action: "approve" }),
  ).rejects.toMatchObject(conflict);
});

test("feedback uses the delegated editor, preserves the approved version, and queues a fresh review", async () => {
  const { scope, service } = await project("Draft feedback");
  const row = await manuscript(scope, "flexible classes");
  await projectCredential(
    api,
    owner,
    scope.workspaceId,
    scope.projectId,
    "openai",
    vault,
  );
  const settings: typeof defaultWriter = {
    ...defaultWriter,
    mode: "agent",
    delegate: ["patcher"],
  };
  await admin.db
    .update(siteProfiles)
    .set({
      content: {
        ...initialContent(website(scope), owner.id),
        writer: settings,
      },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  await admin.db
    .update(articleRuns)
    .set({
      context: { ...row.context, settings },
      input: {
        ...row.input,
        tone: "Plain and practical",
        instructions: "Use active verbs.",
      },
    })
    .where(eq(articleRuns.id, row.id));
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  expect(approved.writing).toMatchObject({
    voice: "Plain and practical",
    houseRules: "Use active verbs.",
  });
  const feedback = "Start with an example of a weekly shift.";
  const command = { ...cursor(approved), action: "rewrite" as const, feedback };
  await service.change(command);
  await expect(service.change(command)).rejects.toMatchObject(conflict);
  const pending = await service.detail(row.id);
  expect(pending).toMatchObject({
    status: "queued",
    review: "checking",
    revision: 1,
  });
  await advance(scope);
  const [task] = await service.tasks();
  expect(task).toMatchObject({
    role: "patcher",
    task: { kind: "generate", state: { feedback, writing: approved.writing } },
  });
  const intro =
    "If you work weekends, compare your weekly shift with the school calendar before choosing a class.";
  await service.submit({
    id: task!.id,
    text:
      "@@section_0\n" +
      intro +
      "\n@@slug\nunsafe-route\n@@section_1\n<script>alert(1)</script>",
  });
  await advance(scope);
  const revised = await service.detail(row.id);
  expect(revised).toMatchObject({
    status: "queued",
    stage: "verify",
    review: "checking",
    revision: 2,
    plan: { slug: row.plan!.slug },
  });
  expect(revised.editorial?.revisions[0]).toEqual(
    approved.editorial!.revisions[0]!,
  );
  expect(revised.editorial?.revisions[1]).toMatchObject({
    origin: "feedback",
    feedback,
    requestedBy: owner.id,
    report: null,
  });
  expect(revised.draft?.markdown).toBe(
    row.draft!.markdown.replace(
      "Open the school's public calendar before selecting a class.",
      intro,
    ),
  );
  await expect(
    service.change({ ...cursor(revised), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  await service.change({ id: row.id, action: "cancel" });
  expect((await service.detail(row.id)).review).toBe("blocked");
});

test("re-verifying an exact approval keeps the original verdict and cancels a leased review without losing its paid receipt", async () => {
  const { scope, service, content } = await project("Cancellation");
  const row = await manuscript(scope, "weekend classes");
  await projectCredential(
    api,
    owner,
    scope.workspaceId,
    scope.projectId,
    "openai",
    vault,
  );
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(website(scope), owner.id), enabled: true },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  await service.change({ ...cursor(approved), action: "verify" });
  const queued = await service.detail(row.id);
  expect(queued).toMatchObject({
    stage: "verify",
    status: "queued",
    review: "checking",
    revision: 2,
  });
  expect(queued.editorial?.revisions[0]?.report?.score).toBe(100);
  expect(queued.editorial?.revisions[1]?.report).toBeNull();
  await expect(
    service.change({ ...cursor(queued), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  const receipt = {
    step: "claim",
    provider: "judge",
    status: "complete",
    costMicros: 216,
    id: randomUUID(),
  };
  const [leased] = await admin.db
    .update(articleRuns)
    .set({
      status: "running",
      nextAt: new Date(Date.now() + 300000),
      memo: { claim: { receipts: [receipt] } },
    })
    .where(eq(articleRuns.id, row.id))
    .returning();
  await service.change({ id: row.id, action: "cancel" });
  const stale = await admin.db
    .update(articleRuns)
    .set({ editorial: row.editorial })
    .where(leaseFor(scope, leased!))
    .returning();
  expect(stale).toHaveLength(0);
  const stopped = await service.detail(row.id);
  expect(stopped).toMatchObject({
    status: "completed",
    review: "blocked",
    costMicros: 216,
    receipts: [receipt],
  });
  expect(stopped.draft).toEqual(row.draft!);
  await expect(
    service.change({ ...cursor(stopped), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  expect((await content.dashboard()).schedule.nextCheck).not.toBeNull();
});

test("a third pending draft holds review mode, policy changes preserve decisions and discard only releases a review slot", async () => {
  const { scope, service, setup, content } = await project("Review queue");
  const first = await manuscript(scope, "morning class");
  await manuscript(scope, "evening class");
  await manuscript(scope, "summer class");
  const reason = async () => (await content.dashboard()).schedule.reason;
  expect(await reason()).toContain("3 waiting articles");
  await setup.edit({ review: false });
  expect(await reason()).not.toContain("3 waiting articles");
  expect((await service.detail(first.id)).review).toEqual("ready");
  await setup.edit({ review: true });
  expect(await reason()).toContain("3 waiting articles");
  await service.change({ ...cursor(first), action: "discard" });
  const discarded = await service.detail(first.id);
  expect(discarded.review).toBe("discarded");
  expect((await content.dashboard()).schedule.usedThisWeek).toBe(1);
  await expect(
    service.change({ ...cursor(discarded), action: "restore", revision: 1 }),
  ).rejects.toMatchObject(conflict);
  await expect(
    service.change({ ...cursor(discarded), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  expect(await reason()).not.toContain("3 waiting articles");
});

test("a new completed run for the same idea supersedes a previously open review", async () => {
  const { scope, service } = await project("Revisions");
  const earlier = await manuscript(scope, "school term");
  const later = {
    ...earlier,
    id: randomUUID(),
    createdAt: new Date(+earlier.createdAt + 1000),
  };
  await admin.db.insert(articleRuns).values(later);
  expect((await service.detail(earlier.id)).superseded).toBe(true);
  expect((await service.detail(later.id)).superseded).toBe(false);
  expect((await service.pending()).articles.map((a) => a.id)).toEqual([
    later.id,
  ]);
  await expect(
    service.change({ ...cursor(earlier), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  await service.change({ ...cursor(later), action: "approve" });
  expect((await service.detail(later.id)).review).toBe("approved");
});

test("a waiting review stays visible after the hundred most recent attempts", async () => {
  const { scope, service } = await project("Review backlog");
  const draft = await manuscript(scope, "fall semester");
  await admin.db.insert(articleRuns).values(
    Array.from({ length: 100 }, (_, index) => ({
      ...draft,
      id: randomUUID(),
      createdAt: new Date(+draft.createdAt + (index + 1) * 1000),
      status: "parked" as const,
      draft: null,
      editorial: null,
    })),
  );
  const dashboard = await service.dashboard();
  expect(dashboard.articles).toHaveLength(101);
  expect(dashboard.articles.at(-1)?.id).toBe(draft.id);
  expect((await service.pending()).articles.map((a) => a.id)).toEqual([
    draft.id,
  ]);
  await service.change({ ...cursor(draft), action: "approve" });
  expect((await service.pending()).articles).toHaveLength(0);
  expect((await service.dashboard()).articles).toHaveLength(100);
});

test("search metadata follows the article, visible answers, site and owner byline without inventing a publication", async () => {
  const { scope, service, setup } = await project("Article preview");
  const saved = await manuscript(scope, "registration period");
  const first = await service.detail(saved.id);
  const preview = first.preview!;
  expect(preview.author).toMatchObject({
    "@type": "Organization",
    name: profile.name,
  });
  expect(preview.schema).not.toHaveProperty("@graph");
  expect(preview.published).toBe(first.editorial!.revisions[0]!.at);
  const author = {
    name: "Alex Lee",
    url: "https://school.example.org/team/alex",
  };
  await setup.edit({ author });
  await service.change({ ...cursor(saved), action: "approve" });
  const approved = await service.detail(saved.id);
  expect(approved.preview!.schema).toMatchObject({
    author: { "@type": "Person", ...author },
    publisher: preview.author,
    dateModified: preview.modified,
    datePublished: preview.published,
  });
  const draft = {
    ...first.draft!,
    markdown:
      "# Guide\n\n~~~\n" +
      "code ".repeat(600) +
      "\n~~~\n\n- Unrelated list\n\nVisit the [registration page](https://school.example.org/enroll). Later dates differ.\n\n## Questions\n\n### Where?\n\n**Online** [here](https://school.example.org).",
    faqHeading: "Questions",
    faq: [
      {
        question: "Where?",
        answer: "**Online** [here](https://school.example.org).",
      },
    ],
  };
  const target = website(scope) + "classes/how-to-register";
  const metadata = articlePreview(
    { ...first, target, draft, plan: { ...first.plan!, description: "" } },
    { language: "en" },
  )!;
  expect(metadata.excerpt).toBe("Visit the registration page.");
  expect(metadata.minutes).toBe(1);
  expect(metadata.words).toBeLessThan(20);
  expect(metadata.schema["@graph"]).toMatchObject([
    { mainEntityOfPage: { "@id": target } },
    {
      "@type": "FAQPage",
      mainEntity: [
        { name: "Where?", acceptedAnswer: { text: "Online here." } },
      ],
    },
  ]);
  const long = articlePreview(
    {
      ...first,
      plan: { ...first.plan!, description: "Evening classes ".repeat(20) },
    },
    { language: "en" },
  )!;
  expect(long.excerpt.length).toBeLessThanOrEqual(155);
  expect(long.excerpt).toMatch(/(?:Evening|classes)\.\.\.$/);
});

async function inspect(
  { scope, setup }: Awaited<ReturnType<typeof project>>,
  repositoryId: number,
  pattern: string,
  canPublish: boolean,
) {
  const { repository: repo, repositoryReview } = articleRepository(
    owner.id,
    website(scope),
    repositoryId,
    pattern,
    canPublish,
  );
  repositoryReview.inspection!.implementation!.articles.template =
    "content/sample.md";
  await setup.bind(repo, { expected: null });
  const job = (await setup.current()).setup.githubJob!;
  await setup.bind(repo, {
    expected: repo,
    completed: { job, review: repositoryReview },
  });
  return repo;
}

test("43E · A missing route retries once per hour for a week without rewriting, charging or waking agent projects", async () => {
  const site = await project("Parked publication");
  const { scope, service, setup } = site;
  const repo = await inspect(
    site,
    randomInt(1000000, 2 ** 32),
    "/blog/{slug}",
    true,
  );
  const row = await manuscript(scope, "museum tours");
  await service.change({ ...cursor(row), action: "approve" });
  expect((await service.detail(row.id)).implementation).toBeNull();
  const pending = async () => (await setup.current()).setup.githubJob;
  const tick = () => retryParkedPublications(api);
  await tick();
  expect(await pending()).toBeUndefined();

  const age = async (hours: number, mode: "immediate" | "agent") => {
    await admin.db
      .update(articleRuns)
      .set({
        createdAt: new Date(Date.now() - hours * 3600000),
        updatedAt: new Date(Date.now() - 3601000),
        context: sql`jsonb_set(${articleRuns.context},'{settings,mode}',to_jsonb(${mode}::text))`,
      })
      .where(eq(articleRuns.id, row.id));
  };
  await age(169, "immediate");
  await tick();
  expect(await pending()).toBeUndefined();
  await age(2, "agent");
  await tick();
  expect(await pending()).toBeUndefined();
  await age(2, "immediate");
  await site.content.change({ action: "pause" });
  await tick();
  expect(await pending()).toBeUndefined();
  await site.content.change({ action: "resume" });
  await Promise.all([tick(), tick()]);
  const job = (await pending())!;
  expect(job).toBeString();
  const { repositoryReview: review } = articleRepository(
    owner.id,
    website(scope),
    repo.repositoryId,
    "/blog/{slug}",
    true,
  );
  review.inspection!.sha = repo.sha;
  await setup.bind(repo, { expected: repo, completed: { job, review } });
  await tick();
  expect(await pending()).toBeUndefined();
  await admin.db
    .update(siteProfiles)
    .set({
      setup: sql`${siteProfiles.setup}-'retryPublicationAfter'`,
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  await tick();
  const retry = (await pending())!;
  expect(retry).toBeString();
  expect(retry).not.toBe(job);
  review.inspection!.implementation!.articles.pattern = "/guides/{slug}";
  await setup.bind(repo, { expected: repo, completed: { job: retry, review } });
  const draft = await service.detail(row.id);
  expect(draft.implementation).toMatchObject({
    status: "queued",
    revision: 1,
    route: "/guides/museum-tours",
    costMicros: 0,
  });
  expect(draft.draft?.markdown).toBe(row.draft!.markdown);
  expect(await pending()).toBeUndefined();
});
test("43E · A late repository connection automatically queues one build of the approved revision in the owning project", async () => {
  const site = await project("Late connection");
  const sibling = await project("Sibling repository");
  const { scope, service } = site;
  const row = await manuscript(scope, "evening workshops");
  const early = { ...cursor(row), action: "implement" as const };
  await expect(service.change(early)).rejects.toMatchObject(conflict);
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  expect(approved.implementation).toBeNull();
  const request = { ...cursor(approved), action: "implement" as const };
  await expect(service.change(request)).rejects.toMatchObject({
    status: 409,
    code: "NATIVE_REPOSITORY",
  });
  await inspect(site, 551, "/guides/{slug}", false);
  await expect(service.change(early)).rejects.toMatchObject(conflict);
  await expect(sibling.service.change(request)).rejects.toMatchObject(conflict);
  await expect(sibling.service.detail(row.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  expect(await dueNativeProjects(api, scope.projectId)).toEqual([
    scope.projectId,
  ]);
  expect(await dueNativeProjects(api, sibling.scope.projectId)).toEqual([]);
  expect(await dueNativeProjects(api, null)).toContain(scope.projectId);
  expect(await dueNativeProjects(api, null)).not.toContain(
    sibling.scope.projectId,
  );
  const queued = await service.detail(row.id);
  expect(queued).not.toHaveProperty("job");
  expect(queued.implementation).toMatchObject({
    revision: 1,
    status: "queued",
    route: "/guides/evening-workshops",
  });
  await expect(
    service.change({ ...cursor(queued), action: "implement" }),
  ).rejects.toMatchObject(conflict);
  expect((await service.detail(row.id)).implementation?.id).toBe(
    queued.implementation!.id,
  );
});

test("35 · Approval queues a read-only build, locks its text and drops stale access on disconnect", async () => {
  const site = await project("Preview lifecycle");
  const { scope, service, setup } = site;
  const repo = await inspect(site, 552, "/learn/{slug}", false);
  const row = await manuscript(scope, "speaking practice");
  await service.change({ ...cursor(row), action: "approve" });
  const queued = await service.detail(row.id);
  expect(queued.implementation).toMatchObject({
    revision: 1,
    status: "queued",
    route: "/learn/speaking-practice",
    listing: "/learn",
    repository: repo.fullName,
    sha: repo.sha,
  });
  const canonical = website(scope) + "learn/speaking-practice";
  expect(queued.preview).toMatchObject({
    url: canonical,
    schema: { mainEntityOfPage: { "@id": canonical } },
  });
  expect(await dueNativeProjects(api, null)).toContain(scope.projectId);
  const edit = {
    action: "edit" as const,
    ...cursor(queued),
    title: row.plan!.title,
    description: row.plan!.description,
    markdown: row.draft!.markdown + "\n\nReview your class schedule.",
    faq: [],
  };
  await expect(service.change(edit)).rejects.toMatchObject(conflict);
  await expect(
    service.change({ ...cursor(queued), action: "discard" }),
  ).rejects.toMatchObject(conflict);
  await setup.repository(null);
  const stale = await service.detail(row.id);
  expect(stale.review).toBe("approved");
  expect(stale.implementation).toMatchObject({ status: "stale", captures: [] });
  await expect(
    service.change({ ...cursor(stale), action: "implement" }),
  ).rejects.toMatchObject({ code: "NATIVE_REPOSITORY" });
  await service.change({ ...edit, ...cursor(stale) });
  const revised = await service.detail(row.id);
  expect(revised).toMatchObject({
    revision: 2,
    review: "blocked",
    implementation: null,
  });
  expect(await dueNativeProjects(api, null)).not.toContain(scope.projectId);
  await inspect(site, 552, "/learn/{slug}", false);
  await expect(
    service.change({ ...cursor(revised), action: "implement" }),
  ).rejects.toMatchObject(conflict);
});

test("35 · An externally routed collection cannot queue a native build or reserve a route", async () => {
  const site = await project("External articles");
  const { scope, service } = site;
  await inspect(site, 553, "/blog/{slug}", false);
  const row = await manuscript(scope, "admission rules");
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  expect(approved).toMatchObject({ review: "approved", implementation: null });
  await expect(
    service.change({ ...cursor(approved), action: "implement" }),
  ).rejects.toMatchObject({ code: "NATIVE_ROUTE", status: 409 });
  expect(await dueNativeProjects(api, null)).not.toContain(scope.projectId);
});

test("35 · Stored approval cannot authorize a changed manuscript, superseded run or stale byline", async () => {
  const site = await project("Bound preview");
  const { scope, service, setup } = site;
  const row = await manuscript(scope, "pronunciation practice");
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  const request = { ...cursor(approved), action: "implement" as const };
  const changed = {
    ...row.draft!,
    markdown: row.draft!.markdown + "\n\nNew details.",
  };
  await admin.db
    .update(articleRuns)
    .set({ draft: changed })
    .where(eq(articleRuns.id, row.id));
  await inspect(site, 554, "/resources/{slug}", false);
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  expect(await dueNativeProjects(api, null)).not.toContain(scope.projectId);
  await admin.db
    .update(articleRuns)
    .set({ draft: row.draft })
    .where(eq(articleRuns.id, row.id));
  await service.change(request);
  const first = (await service.detail(row.id)).implementation!;
  await setup.edit({ author: { name: "Robin Smith" } });
  const stale = await service.detail(row.id);
  expect(stale.implementation).toMatchObject({ id: first.id, status: "stale" });
  await service.change({ ...cursor(stale), action: "implement" });
  const rebuilt = await service.detail(row.id);
  expect(rebuilt.implementation!.id).not.toBe(first.id);
  expect(rebuilt.implementation!.status).toBe("queued");
  await admin.db.insert(articleRuns).values({
    ...row,
    id: randomUUID(),
    createdAt: new Date(+row.createdAt + 1000),
  });
  const older = await service.detail(row.id);
  expect(older.superseded).toBe(true);
  expect(older.implementation).toMatchObject({ status: "stale", captures: [] });
  await expect(
    service.change({ ...cursor(older), action: "implement" }),
  ).rejects.toMatchObject(conflict);
});

async function replayVisualCheck(
  scope: ProviderScope,
  input: NativeBuild,
  costMicros: number,
  key: string,
) {
  const primary = {
    ...defaultAutomationModel,
    version: 1,
    connectionId: randomUUID(),
  };
  const task: ModelTask = {
    kind: "generate",
    instructions: "Review layout.",
    state: {},
    format: "text",
    search: false,
    maxOutputTokens: 100,
  };
  const requestKey = requestId(input.view.id, key);
  await admin.db.insert(modelExecutions).values({
    ...scope,
    requestKey,
    requesterId: owner.id,
    role: "patcher",
    task,
    plan: { primary, fallback: null, effort: "low" },
    status: "completed",
    attempts: [
      {
        ...unconfirmed(primary, 25, 200),
        failure: null,
        text: "Reviewed",
        actualModel: primary.model,
        responseId: randomUUID(),
        usage: {
          inputTokens: 100,
          outputTokens: 10,
          cachedTokens: 0,
          searchCalls: 0,
          costMicros,
        },
      },
    ],
  });
  await input.generate(key, task);
  await input.generate(key, task);
  return requestKey;
}

async function uncertainVisual(scope: ProviderScope, requestKey: string) {
  const primary = {
    ...defaultAutomationModel,
    version: 1,
    connectionId: randomUUID(),
  };
  const task: ModelTask = {
    kind: "generate",
    instructions: "Compare screenshots.",
    images: ["YQ=="],
    state: {},
    format: "json",
    search: false,
    maxOutputTokens: 100,
  };
  await admin.db.insert(modelExecutions).values({
    ...scope,
    requestKey,
    requesterId: owner.id,
    role: "patcher",
    task,
    plan: { primary, fallback: null, effort: "low" },
    status: "uncertain",
    attempts: [unconfirmed(primary, 500, null)],
  });
  return task;
}

async function resumeVisualCheck(changed: boolean) {
  const site = await project("Preview recovery");
  const { scope, service } = site;
  await inspect(site, randomInt(1000000, 2 ** 32), "/guides/{slug}", true);
  const row = await manuscript(scope, "evening classes");
  await service.change({ ...cursor(row), action: "approve" });
  const detail = () => service.detail(row.id);
  const id = (await detail()).implementation!.id;
  const run = (step: Parameters<typeof runNativeJob>[3]) =>
    runNativeJob(api, vault, scope.projectId, step);
  await run(async (input) => {
    await buildMarkdown(input);
    return "continue";
  });
  const requestKey = requestId(id, "visual-0");
  const task = await uncertainVisual(scope, requestKey);
  await run(async (input) => {
    await input.generate(
      "visual-0",
      changed ? { ...task, images: ["Yg=="] } : task,
    );
    return "ready";
  });
  expect((await detail()).implementation).toMatchObject({
    id,
    status: "queued",
    repairs: 0,
  });
  expect(await dueNativeProjects(api, null)).not.toContain(scope.projectId);
  await admin.db
    .update(articleRuns)
    .set({
      context: sql`jsonb_set(${articleRuns.context}, '{native,due}', to_jsonb(now() - interval '1 second'))`,
    })
    .where(eq(articleRuns.id, row.id));
  await run(async () => {
    throw new Error("A second paid visual review was started.");
  });
  expect((await detail()).implementation).toMatchObject({
    status: "failed",
    reason: expect.stringContaining("confirmed receipt"),
    costMicros: 0,
  });
  expect((await detail()).publication).toBeNull();
  const ledger = await admin.db
    .select({
      requestKey: modelExecutions.requestKey,
      status: modelExecutions.status,
    })
    .from(modelExecutions)
    .where(eq(modelExecutions.projectId, scope.projectId));
  expect(ledger).toEqual([{ requestKey, status: "uncertain" }]);
}
test("57C · Lost visual responses stop before a second paid review", () =>
  resumeVisualCheck(false));
test("57C · New captures cannot bypass a missing visual receipt", () =>
  resumeVisualCheck(true));

test("44 · Retrying a failed preview keeps spent requests in article and project reports exactly once", async () => {
  const site = await project("Preview accounting");
  const { scope, service, content } = site;
  await inspect(site, randomInt(1000000, 2 ** 32), "/guides/{slug}", true);
  const row = await manuscript(scope, "evening classes");
  await service.change({ ...cursor(row), action: "approve" });
  const detail = () => service.detail(row.id);
  const reports = notificationService(
    api,
    owner,
    workspaceId,
    scope.projectId,
    {
      email: false,
      slack: false,
    },
  );
  async function check(total: number) {
    const report = await reports.content();
    expect(report.articles.find((item) => item.id === row.id)?.costMicros).toBe(
      total,
    );
    expect(report.costMicros).toBe(total);
    expect((await content.dashboard()).schedule.cycle.costMicros).toBe(total);
  }
  async function preview(costMicros: number, fail: boolean) {
    let requestKey = "";
    await runNativeJob(api, vault, scope.projectId, async (input) => {
      requestKey = await replayVisualCheck(
        scope,
        input,
        costMicros,
        "visual-0",
      );
      if (fail) throw new Error("Build failed");
      return buildMarkdown(input);
    });
    expect((await detail()).implementation).toMatchObject({
      costMicros,
      status: fail ? "failed" : "ready",
    });
    return requestKey;
  }
  const failed = await preview(1300, true);
  await check(1300);
  const retry = { ...cursor(await detail()), action: "implement" as const };
  await service.change(retry);
  await expect(service.change(retry)).rejects.toMatchObject(conflict);
  await check(1300);
  await preview(480, false);
  await check(1780);
  expect((await detail()).receipts).toMatchObject([
    { id: failed, provider: defaultAutomationModel.model, costMicros: 1300 },
  ]);
  const trace = await service.trace(row.id, {
    step: "Website preview",
    receipt: failed,
  });
  expect(trace).toMatchObject({
    inputTokens: 100,
    outputTokens: 10,
    searchCalls: 0,
    costMicros: 1300,
    unavailable: null,
  });
  expect(trace.sections).toEqual([
    {
      title: "Attempts",
      kind: "attempts",
      items: [
        {
          label: "Attempt 1",
          value: defaultAutomationModel.model,
          detail: "Complete",
          durationMs: 25,
        },
      ],
    },
  ]);
  await service.change({ ...cursor(await detail()), action: "discard" });
  await check(1780);
  expect((await detail()).receipts).toHaveLength(2);
});

async function verifiedPatch(repositoryId: number, canPublish: boolean) {
  const site = await project("GitHub " + repositoryId);
  const { scope, service } = site;
  const repo = await inspect(site, repositoryId, "/guides/{slug}", canPublish);
  const row = await manuscript(scope, "evening courses");
  await service.change({ ...cursor(row), action: "approve" });
  const [saved] = await admin.db
    .select({ context: articleRuns.context })
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  const context = saved!.context;
  const native = context.native!;
  const path = "content/" + row.plan!.slug + ".md";
  savePreview(scope, row.id, native, path, row.draft!.markdown, vault);
  await admin.db
    .update(articleRuns)
    .set({ context })
    .where(eq(articleRuns.id, row.id));
  const detail = () => service.detail(row.id);
  const request = {
    action: "publish" as const,
    ...cursor(await detail()),
    build: native.view.id,
    autoMerge: false,
  };
  const claim = async () => {
    const lease = await acquirePublication(api, vault, scope.projectId);
    expect(lease).not.toBeNull();
    return lease!;
  };
  const command = async () => {
    const article = await detail();
    const publication = article.publication!;
    return {
      ...cursor(article),
      build: article.implementation!.id,
      publication: publication.id,
      head: publication.headSha,
    };
  };
  async function expire() {
    await admin.db
      .update(articleRuns)
      .set({
        context: sql`jsonb_set(${articleRuns.context},'{publication,due}',to_jsonb(now()-interval '1 second'))`,
      })
      .where(eq(articleRuns.id, row.id));
  }
  return { ...site, repo, row, path, request, claim, command, detail, expire };
}

test("36 · Approval and verified files are necessary, screenshots may expire, and only one owner request wins", async () => {
  const readonly = await verifiedPatch(561, false);
  expect((await readonly.detail()).publicationActions).toEqual([]);
  await expect(readonly.service.change(readonly.request)).rejects.toMatchObject(
    { code: "NATIVE_REPOSITORY" },
  );
  const { service, scope, detail, request, row } = await verifiedPatch(
    562,
    true,
  );
  expect((await detail()).publicationActions).toEqual(["publish"]);
  await expect(readonly.service.change(request)).rejects.toMatchObject(
    conflict,
  );
  await expect(
    service.change({ ...request, build: randomUUID() }),
  ).rejects.toMatchObject(conflict);
  const attempts = await Promise.allSettled([
    service.change(request),
    service.change(request),
  ]);
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  const queued = await detail();
  expect(queued.publication).toMatchObject({
    build: request.build,
    autoMerge: false,
    status: "queued",
    revision: 1,
  });
  expect(queued.publicationActions).toEqual([]);
  expect(queued.publicationStatus).toBe("queued");
  expect(JSON.stringify(queued)).not.toContain('"sealed"');
  expect(JSON.stringify(queued)).not.toContain('"publicationJob"');
  expect(await duePublicationProjects(api, scope.projectId)).toEqual([
    scope.projectId,
  ]);
  expect(await duePublicationProjects(api, readonly.scope.projectId)).toEqual(
    [],
  );
  expect(await duePublicationProjects(api, null)).toContain(scope.projectId);
  expect(await duePublicationProjects(api, null)).not.toContain(
    readonly.scope.projectId,
  );
  for (const action of ["discard", "implement", "approve"] as const)
    await expect(
      service.change({ ...cursor(queued), action }),
    ).rejects.toMatchObject(conflict);
  await admin.db
    .update(articleRuns)
    .set({
      draft: { ...row.draft!, markdown: row.draft!.markdown + " New text" },
    })
    .where(eq(articleRuns.id, row.id));
  expect(await acquirePublication(api, vault, scope.projectId)).toBeNull();
  expect((await detail()).publicationStatus).toBe("stale");
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
});

test("36 · Worker leases survive lost responses and preserve the exact verified commit, files and operation without revealing source", async () => {
  const { scope, service, row, path, request, claim, detail, expire } =
    await verifiedPatch(563, true);
  await service.change(request);
  const attempts = await Promise.all([
    acquirePublication(api, vault, scope.projectId),
    acquirePublication(api, vault, scope.projectId),
  ]);
  expect(attempts.filter(Boolean)).toHaveLength(1);
  const lease = attempts.find(Boolean)!;
  const { build } = lease;
  expect(build.files.get(path)).toBe(row.draft!.markdown);
  expect(build.action).toBe("publish");
  const sha = randomBytes(20).toString("hex");
  build.view.headSha = sha;
  build.memo.pending = { head: sha, privateValue: "conflict diagnostics" };
  build.files.set(path, "updated private entry");
  await build.checkpoint();
  const [saved] = await admin.db
    .select({ context: articleRuns.context })
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  expect(JSON.stringify(saved!.context)).not.toContain("conflict diagnostics");
  expect(JSON.stringify(saved!.context)).not.toContain("updated private entry");
  expect(JSON.stringify(await detail())).not.toContain("conflict diagnostics");
  await expire();
  const recovered = await claim();
  expect(recovered.build.memo.pending).toEqual(build.memo.pending);
  expect(recovered.build.view.id).toBe(build.view.id);
  expect(recovered.build.files.get(path)).toBe("updated private entry");
  expect(recovered.build.view.headSha).toBe(sha);
  await expect(build.guard()).rejects.toMatchObject({ code: "GITHUB_CHANGED" });
  await expect(build.checkpoint()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  await recovered.fail(new WorkspaceError(409, "GITHUB_UNAVAILABLE"));
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await expire();
  const retried = await claim();
  expect(retried.build.view.headSha).toBe(sha);
  expect(retried.build.view.branch).toBe(build.view.branch);
  retried.build.view.status = "closed";
  await retried.finish("done");
  expect((await detail()).publicationStatus).toBe("closed");
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await service.change({ ...cursor(await detail()), action: "implement" });
  expect((await detail()).publication).toBeNull();
});

test("36 · Stopping automatic merges invalidates workers immediately, and authorizing a head once never carries over to its replacement", async () => {
  const { scope, service, request, command, claim, detail, expire } =
    await verifiedPatch(564, true);
  await service.change({ ...request, autoMerge: true });
  const active = await claim();
  expect(active.build.view.autoMerge).toBe(true);
  expect((await detail()).publicationActions).toEqual(["stop-auto-merge"]);
  await service.change({ ...(await command()), action: "stop-auto-merge" });
  await expect(active.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  const resumed = await claim();
  expect(resumed.build.view.autoMerge).toBe(false);
  const sha = randomBytes(20).toString("hex");
  Object.assign(resumed.build.view, {
    number: 18,
    url: "https://github.com/" + resumed.build.repo.fullName + "/pull/18",
    headSha: sha,
    status: "ready",
  });
  await resumed.finish("poll");
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  const approved = await command();
  await expect(
    service.change({
      ...approved,
      action: "merge-pr",
      head: randomBytes(20).toString("hex"),
    }),
  ).rejects.toMatchObject(conflict);
  await expect(
    service.change({
      ...approved,
      action: "close-pr",
      publication: randomUUID(),
    }),
  ).rejects.toMatchObject(conflict);
  await service.change({ ...approved, action: "merge-pr" });
  const once = await claim();
  expect(once.build.action).toBe("merge-pr");
  expect(once.build.view.headSha).toBe(sha);
  await expire();
  const replay = await claim();
  expect(replay.build.action).toBe("watch");
  expect(replay.build.view.autoMerge).toBe(false);
  await expect(once.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  replay.build.view.headSha = randomBytes(20).toString("hex");
  replay.build.view.status = "ready";
  await replay.finish("poll");
  await expect(
    service.change({ ...approved, action: "merge-pr" }),
  ).rejects.toMatchObject(conflict);
});

test("36 · Rollback requires the same repository and installation, preserves repaired files after reinspection and restores the merge after a rejected rollback", async () => {
  const site = await verifiedPatch(565, true);
  const { service, setup, repo, path, request, claim, command, detail } = site;
  await service.change(request);
  const first = await claim();
  const view = first.build.view;
  await replayVisualCheck(site.scope, first.build.native, 230, "visual-0");
  const originalHead = randomBytes(20).toString("hex");
  const mergeSha = randomBytes(20).toString("hex");
  first.build.files.set(path, "verified revision");
  Object.assign(view, {
    status: "merged",
    mergeSha,
    headSha: originalHead,
    number: 5,
    url: "https://github.com/" + repo.fullName + "/pull/5",
  });
  await first.finish("done");
  expect((await detail()).publicationActions).toEqual([
    "rollback-pr",
    "verify-live",
  ]);
  const prior = await command();
  await setup.repository(null);
  expect((await detail()).publicationActions).toEqual([]);
  await expect(
    service.change({ ...prior, action: "rollback-pr" }),
  ).rejects.toMatchObject({ code: "NATIVE_REPOSITORY" });
  await inspect(site, 566, "/guides/{slug}", true);
  await expect(
    service.change({ ...prior, action: "rollback-pr" }),
  ).rejects.toMatchObject(conflict);
  await setup.repository(null);
  const latest = await inspect(site, 565, "/guides/{slug}", true);
  expect(latest.sha).not.toBe(repo.sha);
  await service.change({ ...prior, action: "rollback-pr" });
  const undo = await claim();
  expect(undo.build.view).toMatchObject({
    baseSha: latest.sha,
    costMicros: 230,
    number: null,
    headSha: null,
    autoMerge: false,
    rollbackOf: { number: 5, url: view.url, mergeSha },
  });
  expect(undo.build.memo).toMatchObject({
    originalHead,
    originalBase: repo.sha,
  });
  expect(undo.build.files.get(path)).toBe("verified revision");
  undo.build.view.status = "closed";
  await undo.finish("done");
  expect((await detail()).publication).toMatchObject({
    status: "merged",
    id: view.id,
    costMicros: 230,
    number: 5,
    mergeSha,
  });
  await service.change({ ...(await command()), action: "rollback-pr" });
  const repeat = await claim();
  expect(repeat.build.view.id).not.toBe(undo.build.view.id);
  expect(repeat.build.files.get(path)).toBe("verified revision");
  repeat.build.view.status = "rolled-back";
  await repeat.finish("done");
  expect((await detail()).publicationStatus).toBe("rolled-back");
  expect((await site.content.dashboard()).schedule.cycle.costMicros).toBe(230);
  expect((await detail()).publicationActions).toEqual([]);
});

test("59F · Older merged comparisons allow verification and rollback, while edits and new publications still require the page checks", async () => {
  const {
    row,
    scope,
    service,
    setup,
    repo,
    path,
    request,
    claim,
    command,
    detail,
  } = await verifiedPatch(randomInt(1000000, 2 ** 32), true);
  async function setFormat(archetype: ArticlePlan["archetype"]) {
    await admin.db
      .update(articleRuns)
      .set({ plan: { ...row.plan!, archetype } })
      .where(eq(articleRuns.id, row.id));
  }
  await setFormat("comparison");
  expect((await detail()).publicationActions).not.toContain("publish");
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  await setFormat(row.plan!.archetype);
  await service.change(request);
  const merge = await claim();
  const mergeSha = randomBytes(20).toString("hex");
  Object.assign(merge.build.view, {
    status: "merged",
    mergeSha,
    headSha: randomBytes(20).toString("hex"),
    number: 10,
    url: "https://github.com/" + repo.fullName + "/pull/10",
  });
  await merge.finish("done");
  await setFormat("comparison");
  expect((await detail()).publicationActions).toEqual([
    "rollback-pr",
    "verify-live",
  ]);
  await service.change({ ...(await command()), action: "verify-live" });
  const probe = await claim();
  expect(probe.build.action).toBe("verify-live");
  await probe.build.guard();
  const live = probe.build.verification!.live;
  live.status = "live";
  live.reason = null;
  live.canonical = live.url;
  await probe.finish("done");
  const page = { url: live.url, path };
  const pending = {
    ...page,
    change: {
      action: "edit" as const,
      baseSha: repo.sha,
      headSha: randomBytes(20).toString("hex"),
      id: randomUUID(),
      number: null,
      started: new Date().toISOString(),
      prior: null,
    },
  };
  await setup.ownerPages(repo, { before: null, page: pending });
  const original = {
    title: row.plan!.title,
    description: row.plan!.description,
    body: row.draft!.markdown,
  };
  const reviewer = setup.ownerReview(
    undefined,
    repo,
    pending,
    (await setup.trackedPages())!.editorial,
  );
  expect(
    await reviewer.review(original, {
      ...original,
      body: original.body + " A lower price is guaranteed.",
    }),
  ).toContain("two distinct verified pages");
  await setFormat("audience");
  const existing = await manuscript(scope, "weekend courses");
  expect(
    await reviewer.review(original, {
      ...original,
      body: existing.draft!.markdown,
    }),
  ).toContain("repeats");
  await setFormat("comparison");
  await setup.ownerPages(repo, { before: pending, page });
  await service.change({ ...(await command()), action: "rollback-pr" });
  const rollback = await claim();
  expect(rollback.build.view.rollbackOf?.mergeSha).toBe(mergeSha);
  await rollback.build.guard();
  rollback.build.view.status = "closed";
  await rollback.finish("done");
  await admin.db
    .update(articleRuns)
    .set({
      editorial: sql`jsonb_set(${articleRuns.editorial},'{revisions,0,report,scores,comparison_terms}','0.4'::jsonb)`,
    })
    .where(eq(articleRuns.id, row.id));
  expect((await detail()).publicationActions).toEqual([]);
});

test("36 · An active replacement draft blocks publishing and a byline change revokes a pending write", async () => {
  const { service, setup, row, request, claim, detail, scope } =
    await verifiedPatch(567, true);
  const id = randomUUID();
  await admin.db.insert(articleRuns).values({
    ...row,
    id,
    status: "queued",
    nextAt: new Date(),
    editorial: null,
    draft: null,
    input: { ...row.input, runId: id },
  });
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  await admin.db.delete(articleRuns).where(eq(articleRuns.id, id));
  await service.change({ ...request, autoMerge: true });
  const writer = await claim();
  await setup.edit({ author: { name: "Robin Smith" } });
  await expect(writer.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  await writer.fail(new WorkspaceError(409, "GITHUB_CHANGED"));
  expect((await detail()).publicationStatus).toBe("stale");
  expect((await detail()).publication?.autoMerge).toBe(false);
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
});

test("36 · Expired monitoring disables automatic merge and still permits manual refresh and exact-head approval", async () => {
  const { service, row, request, claim, detail, scope, command, expire, repo } =
    await verifiedPatch(568, true);
  await service.change({ ...request, autoMerge: true });
  const first = await claim();
  const head = randomBytes(20).toString("hex");
  Object.assign(first.build.view, {
    status: "checking",
    number: 9,
    headSha: head,
    url: "https://github.com/" + repo.fullName + "/pull/9",
  });
  await first.finish("poll");
  await admin.db
    .update(articleRuns)
    .set({
      context: sql`jsonb_set(${articleRuns.context},'{publication,view,createdAt}',to_jsonb(now() - interval '31 days'))`,
    })
    .where(eq(articleRuns.id, row.id));
  await expire();
  const ending = await claim();
  expect(ending.build.view.autoMerge).toBe(false);
  ending.build.view.status = "checking";
  await ending.finish("poll");
  expect((await detail()).publicationStatus).toBe("blocked");
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await service.change({ ...(await command()), action: "refresh-pr" });
  const refreshed = await claim();
  expect(refreshed.build.action).toBe("refresh-pr");
  refreshed.build.view.status = "ready";
  await refreshed.finish("poll");
  expect((await detail()).publicationActions).toContain("merge-pr");
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await service.change({ ...(await command()), action: "merge-pr" });
  const approved = await claim();
  expect(approved.build.action).toBe("merge-pr");
  expect(approved.build.view.headSha).toBe(head);
  expect(approved.build.view.autoMerge).toBe(false);
});

type Patch = Awaited<ReturnType<typeof verifiedPatch>>;
function policy({ repo }: Patch, mode: "manual" | "request" | "merge") {
  const { repositoryId, installationId, branch } = repo;
  return {
    action: "publishing" as const,
    repositoryId,
    installationId,
    branch,
    mode,
  };
}

async function buildMarkdown({ article, native, view, files }: NativeBuild) {
  const input = new Map([
    [native.articles.template!, "---\ntitle: Sample\n---\nA sample guide.\n"],
  ]);
  const changes = writeNative({
    article,
    native,
    route: view.route,
    files: input,
  });
  for (const [path, text] of changes) {
    expect(text).toContain(article.plan!.title);
    files.set(path, text);
    view.files.push({ path, created: true });
  }
  return "ready" as const;
}

async function publishAutomatically(site: Patch, mode: "request" | "merge") {
  const { service, detail, scope } = site;
  await service.change({ ...cursor(await detail()), action: "implement" });
  await service.change(policy(site, mode));
  await runNativeJob(api, vault, scope.projectId, buildMarkdown);
  expect((await detail()).implementation?.status).toBe("ready");
  expect((await detail()).publication).toMatchObject({
    status: "queued",
    autoMerge: mode === "merge",
  });
  expect(await duePublicationProjects(api, null)).toContain(scope.projectId);
}

for (const outcome of [
  "lost response",
  "changed screenshots",
  "incomplete answer",
  "unconfirmed reassessment",
]) {
  test(
    "44F · Publication repair preserves review identity and charges · " +
      outcome,
    async () => {
      const site = await verifiedPatch(randomInt(1000000, 2 ** 32), true);
      await publishAutomatically(site, "merge");
      const first = await site.claim();
      const { view, native, repairPass } = first.build;
      view.repairs = 1;
      await first.build.checkpoint();
      const sha = randomBytes(20).toString("hex");
      const prefix = sha + "-1-";
      const original = requestId(view.id, prefix + "visual-1");
      const pass = await repairPass(sha, 1);
      expect(pass.independentReview).toBeFalse();
      if (
        outcome === "incomplete answer" ||
        outcome === "unconfirmed reassessment"
      ) {
        await replayVisualCheck(site.scope, native, 210, prefix + "visual-1");
        await first.fail(
          NativeFailure.inconclusive({ ...native.view, repairs: 1 }),
        );
      } else {
        const task = await uncertainVisual(site.scope, original);
        if (outcome === "changed screenshots") {
          await admin.db
            .update(modelExecutions)
            .set({ status: "running", attempts: [] })
            .where(eq(modelExecutions.requestKey, original));
          task.images = ["Yg=="];
        }
        expect(await pass.generate("visual-1", task).catch(first.fail)).toBe(
          false,
        );
      }
      expect((await site.detail()).publication).toMatchObject({
        status: "checking",
        autoMerge: true,
        repairs: 1,
        id: view.id,
      });
      expect(await duePublicationProjects(api, null)).not.toContain(
        site.scope.projectId,
      );
      if (outcome === "changed screenshots") {
        await site.expire();
        const waiting = await site.claim();
        expect(await waiting.build.repairPass(sha, 1).catch(waiting.fail)).toBe(
          false,
        );
        await admin.db
          .update(modelExecutions)
          .set({ status: "uncertain" })
          .where(eq(modelExecutions.requestKey, original));
      }
      await site.expire();
      const retry = await site.claim();
      const build = retry.build;
      expect(build.view.id).toBe(view.id);
      expect([...build.files]).toEqual([...first.build.files]);
      expect((await build.repairPass(sha, 0)).independentReview).toBeFalse();
      expect(
        (await build.repairPass(view.baseSha, 1)).independentReview,
      ).toBeFalse();
      if (outcome === "lost response" || outcome === "changed screenshots") {
        expect(await build.repairPass(sha, 1).catch(retry.fail)).toBe(false);
        expect((await site.detail()).publication).toMatchObject({
          status: "failed",
          autoMerge: false,
          reason: expect.stringContaining("confirmed receipt"),
        });
        const charges = await admin.db
          .select({ key: modelExecutions.requestKey })
          .from(modelExecutions)
          .where(eq(modelExecutions.projectId, site.scope.projectId));
        expect(charges).toEqual([{ key: original }]);
        return;
      }
      const review = await build.repairPass(sha, 1);
      expect(review.independentReview).toBeTrue();
      const second = requestId(view.id, prefix + "layout-1");
      if (outcome === "unconfirmed reassessment") {
        const task = await uncertainVisual(site.scope, second);
        expect(await review.generate("layout-1", task).catch(retry.fail)).toBe(
          false,
        );
        expect((await site.detail()).publication).toMatchObject({
          status: "failed",
          autoMerge: false,
        });
      } else {
        await replayVisualCheck(
          site.scope,
          build.native,
          680,
          prefix + "layout-1",
        );
        build.view.status = "checking";
        await retry.finish("poll");
        expect((await site.detail()).publication).toMatchObject({
          status: "checking",
          autoMerge: true,
          costMicros: 890,
        });
      }
      const ledger = await admin.db
        .select({
          key: modelExecutions.requestKey,
          status: modelExecutions.status,
        })
        .from(modelExecutions)
        .where(eq(modelExecutions.projectId, site.scope.projectId));
      expect(ledger).toHaveLength(2);
      expect(ledger).toContainEqual({
        key: original,
        status: "completed",
      });
      expect(ledger).toContainEqual({
        key: second,
        status:
          outcome === "unconfirmed reassessment" ? "uncertain" : "completed",
      });
    },
  );
}

test("44F · Interrupted repair attempts stop after three retries without opening a pull request", async () => {
  const site = await verifiedPatch(randomInt(1000000, 2 ** 32), true);
  await publishAutomatically(site, "merge");
  for (let i = 0; i < 4; i++) {
    if (i) await site.expire();
    const lease = await site.claim();
    await lease.fail(NativeFailure.interrupted("Build interrupted."));
    expect((await site.detail()).publication).toMatchObject({
      status: i < 3 ? "checking" : "failed",
      autoMerge: i < 3,
      number: null,
      costMicros: 0,
    });
    expect(await duePublicationProjects(api, null)).not.toContain(
      site.scope.projectId,
    );
  }
});

test("36 · Only the owner can opt in on the verified writable repository and older previews remain manual", async () => {
  const invalid = await verifiedPatch(569, false);
  expect((await invalid.service.dashboard()).publishing).toBeNull();
  await expect(
    invalid.service.change(policy(invalid, "merge")),
  ).rejects.toMatchObject({ code: "NATIVE_REPOSITORY" });
  const site = await verifiedPatch(570, true);
  const { service, scope, detail, setup, repo } = site;
  expect((await service.dashboard()).publishing).toMatchObject({
    mode: "manual",
    fullName: repo.fullName,
  });
  const requested = policy(site, "request");
  for (const other of [
    { installationId: repo.installationId + 1 },
    { repositoryId: repo.repositoryId + 1 },
    { branch: "another" },
  ])
    await expect(
      service.change({ ...requested, ...other }),
    ).rejects.toMatchObject(conflict);
  const viewer = {
    ...owner,
    id: randomUUID(),
    email: randomUUID() + "@example.org",
  };
  await api.db.insert(authSchema.user).values(viewer);
  try {
    const invited = await workspaces.invite(scope.workspaceId, {
      email: viewer.email,
      role: "viewer",
      projectIds: [scope.projectId],
    });
    await workspaceService(api, viewer).accept(invited.token);
    const other = articleService(api, viewer, scope, vault);
    expect((await other.dashboard()).publishing).toBeNull();
    await expect(other.change(requested)).rejects.toMatchObject({
      status: 403,
    });
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, viewer.id));
  }
  await service.change(requested);
  expect((await service.dashboard()).publishing?.mode).toBe("request");
  expect((await detail()).publication).toBeNull();
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  const latest = articleRepository(
    owner.id,
    website(scope),
    repo.repositoryId,
    "/guides/{slug}",
    true,
  );
  await setup.bind(latest.repository, { expected: repo });
  expect((await service.dashboard()).publishing).toBeNull();
  const job = (await setup.current()).setup.githubJob!;
  await setup.bind(latest.repository, {
    expected: latest.repository,
    completed: { job, review: latest.repositoryReview },
  });
  expect((await service.dashboard()).publishing?.mode).toBe("request");
  await setup.repository(null);
  await inspect(site, repo.repositoryId, "/guides/{slug}", true);
  expect((await service.dashboard()).publishing?.mode).toBe("manual");
});

async function scheduledMerges() {
  const site = await project("Scheduled publications");
  const { scope, service } = site;
  const repo = await inspect(
    site,
    randomInt(1000000, 2 ** 32),
    "/guides/{slug}",
    true,
  );
  const samples = await Promise.all(
    ["summer tutoring", "adult evening classes", "outdoor safety"].map(
      (keyword) => manuscript(scope, keyword),
    ),
  );
  await admin.db
    .update(articleRuns)
    .set({ status: "cancelled" })
    .where(eq(articleRuns.projectId, scope.projectId));
  await admin.db
    .update(contentIdeas)
    .set({ status: "approved" })
    .where(eq(contentIdeas.projectId, scope.projectId));
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(website(scope), owner.id), enabled: true },
      contentAt: new Date(),
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  const request = {
    action: "publishing" as const,
    mode: "request" as const,
    installationId: repo.installationId,
    repositoryId: repo.repositoryId,
    branch: repo.branch,
  };
  const ids = (await site.content.dashboard()).items
    .filter((i) => i.expectedAt)
    .map((i) => i.id);
  expect(ids).toHaveLength(3);
  async function prepare(manual: boolean) {
    const id = await tenant(api, owner).scoped(
      workspaceId,
      scope.projectId,
      "write",
      async (tx) => {
        const state = await contentState(
          tx,
          scope,
          owner.id,
          vault,
          new Date(),
          null,
        );
        state.config.check = { manual, id: randomUUID(), refused: 0 };
        return enqueueArticle(
          tx,
          state,
          { ...state.first!, status: "scheduled" },
          null,
        );
      },
    );
    const [queued] = await admin.db
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.id, id));
    const { plan, draft, evidence, editorial, ideaId } = samples.find(
      (s) => s.ideaId === queued!.ideaId,
    )!;
    await admin.db
      .update(contentIdeas)
      .set({ status: "scheduled", startedAt: new Date() })
      .where(eq(contentIdeas.id, ideaId));
    const review = (history: EditorialHistory) =>
      tenant(api, owner).scoped(
        workspaceId,
        scope.projectId,
        "write",
        async (tx, role) => {
          const state = await contentState(
            tx,
            scope,
            owner.id,
            vault,
            new Date(),
            null,
          );
          expect(state.research.site?.setup?.editorial?.review).toBeTrue();
          const context = {
            ...queued!.context,
            verification: {
              start: 1,
              manual: false,
              passes: 1,
              patches: 0,
              numeric: false,
            },
          };
          const row = {
            ...queued!,
            context,
            stage: "verify" as const,
            plan,
            draft,
            evidence,
          };
          const patch = { context, editorial: structuredClone(history) };
          applyEditorialDecision(row, patch, state, role);
          return patch;
        },
      );
    return { review, editorial: editorial!, ideaId, id, plan, draft, evidence };
  }
  async function start(manual: boolean) {
    const { review, editorial, ideaId, id, plan, draft, evidence } =
      await prepare(manual);
    const decision = await review(editorial);
    await admin.db
      .update(contentIdeas)
      .set({ status: "review" })
      .where(eq(contentIdeas.id, ideaId));
    const [row] = await admin.db
      .update(articleRuns)
      .set({
        status: "completed",
        stage: "verify",
        nextAt: null,
        plan,
        draft,
        evidence,
        ...decision,
      })
      .where(eq(articleRuns.id, id))
      .returning();
    if (decision.editorial.state === "ready")
      await service.change({ ...cursor(row!), action: "approve" });
    await runNativeJob(api, vault, scope.projectId, buildMarkdown);
    const claim = await acquirePublication(api, vault, scope.projectId);
    expect(claim).not.toBeNull();
    return { id, ideaId, claim: claim!, decision };
  }
  return { scope, service, ids, request, prepare, start, repo };
}

test("58 · Scheduled review permission excludes edited drafts, incomplete reports, changed owner facts and revoked grants", async () => {
  const { service, request, ids, prepare } = await scheduledMerges();
  await service.change({ ...request, mergeIdeaIds: [ids[0]!] });
  const { review, editorial } = await prepare(false);
  for (const origin of [
    "edit",
    "restore",
    "feedback",
    "verify",
    "repair",
  ] as const) {
    const history = structuredClone(editorial);
    history.revisions.push({ ...history.revisions[0]!, revision: 2, origin });
    const result = await review(history);
    expect(result.editorial.state).toBe(
      origin === "repair" ? "approved" : "ready",
    );
    expect(!!result.context.native).toBe(origin === "repair");
  }
  for (const failure of ["owner", "claim", "report", "issue"]) {
    const history = structuredClone(editorial);
    const revision = history.revisions[0]!;
    if (failure === "owner") revision.ownerFacts = ["Stale facts"];
    if (failure === "claim")
      revision.report!.claims.push({
        text: "Not checked",
        verdict: "unjudged",
        reason: "Missing",
        confidence: 0,
        factIds: [],
      });
    if (failure === "report") revision.report = null;
    if (failure === "issue")
      revision.report!.issues.push({
        severity: "block",
        code: "unsupported",
        message: "Unsupported claim",
      });
    const result = await review(history);
    expect(result.editorial.state).toBe("blocked");
    expect(result.context.native).toBeUndefined();
  }
  await service.change(request);
  const revoked = await review(editorial);
  expect(revoked.editorial.state).toBe("ready");
  expect(revoked.context.native).toBeUndefined();
});

test("58 · Scheduled consent follows two exact topics and then returns to pull requests", async () => {
  const { ids, request, service, start, repo, scope } = await scheduledMerges();
  const grant = { ...request, mergeIdeaIds: ids.slice(0, 2) };
  for (const invalid of [
    { ...grant, branch: "other" },
    { ...grant, mode: "merge" as const },
    { ...grant, mergeIdeaIds: ids },
    { ...grant, mergeIdeaIds: [ids[0]!, ids[0]!] },
    { ...grant, mergeIdeaIds: [randomUUID()] },
  ])
    await expect(service.change(invalid)).rejects.toMatchObject(conflict);
  await service.change(grant);
  for (let n = 0; n < 2; n++) {
    const remaining = ids.slice(n, 2);
    const { ideaId, claim, id, decision } = await start(false);
    expect(remaining).toContain(ideaId);
    expect(decision.editorial).toMatchObject({
      state: "approved",
      decisions: [{ action: "automatic" }],
    });
    expect(claim.build.automatic).toBeTrue();
    expect(claim.build.view.autoMerge).toBeTrue();
    await service.change({ ...request, mergeIdeaIds: remaining });
    await claim.build.guard();
    await claim.finish("continue");
    const retry = await acquirePublication(api, vault, scope.projectId);
    expect(retry?.build.view.id).toBe(claim.build.view.id);
    expect(retry?.build.view.autoMerge).toBeTrue();
    Object.assign(retry!.build.view, {
      status: "merged",
      mergeSha: randomBytes(20).toString("hex"),
      headSha: randomBytes(20).toString("hex"),
      number: n + 1,
      url: "https://github.com/" + repo.fullName + "/pull/" + (n + 1),
    });
    await retry!.finish("done");
    const publishing = (await service.dashboard()).publishing!;
    expect(publishing.mode).toBe("request");
    expect(publishing.mergeIdeaIds ?? []).toEqual(
      remaining.filter((i) => i !== ideaId),
    );
    await expect(service.change(grant)).rejects.toMatchObject(conflict);
    await admin.db
      .update(articleRuns)
      .set({
        context: sql`jsonb_set(${articleRuns.context},'{publication,due}',to_jsonb(now()-interval '1 second'))`,
      })
      .where(eq(articleRuns.id, id));
    const verify = await acquirePublication(api, vault, scope.projectId);
    expect(verify?.build.action).toBe("verify-live");
    expect(verify?.build.automatic).toBeFalse();
    await verify!.build.guard();
    const live = verify!.build.verification!.live;
    live.status = "live";
    live.verifiedAt = new Date().toISOString();
    await verify!.finish("done");
    expect((await service.detail(id)).live?.status).toBe("live");
    expect((await service.detail(id)).publication?.autoMerge).toBeFalse();
  }
  const other = await start(false);
  expect(other.decision.editorial.state).toBe("ready");
  expect(other.claim.build.view.autoMerge).toBeFalse();
  expect(other.claim.build.automatic).toBeFalse();
});

test("58 · Owner revocation invalidates the lease and manual checks get no automatic merge", async () => {
  for (const manual of [false, true]) {
    const { service, request, ids, start } = await scheduledMerges();
    await service.change({ ...request, mergeIdeaIds: [ids[0]!] });
    const { claim, decision } = await start(manual);
    expect(decision.editorial.state).toBe(manual ? "ready" : "approved");
    expect(claim.build.view.autoMerge).toBe(!manual);
    await service.change(request);
    if (manual) await claim.build.guard();
    else
      await expect(claim.build.guard()).rejects.toMatchObject({
        code: "GITHUB_CHANGED",
      });
    expect(
      (await service.dashboard()).publishing?.mergeIdeaIds,
    ).toBeUndefined();
  }
});

test("36 · Revoking project consent cancels unstarted work and leaves individual consent untouched", async () => {
  const site = await verifiedPatch(571, true);
  const { service, scope, detail, claim } = site;
  await publishAutomatically(site, "request");
  const job = (await detail()).publication!.id;
  await service.change(policy(site, "request"));
  expect((await detail()).publication!.id).toBe(job);
  await service.change(policy(site, "manual"));
  expect((await detail()).publication).toBeNull();
  expect((await detail()).publicationActions).toEqual(["publish"]);
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  const current = await detail();
  await service.change({
    ...cursor(current),
    build: current.implementation!.id,
    action: "publish",
    autoMerge: true,
  });
  await service.change(policy(site, "merge"));
  await service.change(policy(site, "manual"));
  const own = await claim();
  expect(own.build.view.autoMerge).toBe(true);
  await own.build.guard();
});

test("44 · Revoking consent retains repair charges before a pull request is created", async () => {
  const site = await verifiedPatch(randomInt(1000000, 2 ** 32), true);
  await publishAutomatically(site, "request");
  const active = await site.claim();
  const id = await replayVisualCheck(
    site.scope,
    active.build.native,
    310,
    "visual-0",
  );
  await active.fail(new WorkspaceError(409, "GITHUB_CHANGED"));
  await site.service.change(policy(site, "manual"));
  const article = await site.detail();
  expect(article.publication).toBeNull();
  expect(article.receipts).toMatchObject([{ id, costMicros: 310 }]);
  expect((await site.content.dashboard()).schedule.cycle.costMicros).toBe(310);
});

test("36 · Revocation stops leased jobs, keeps existing PRs available for read-only status and allows an explicit close", async () => {
  const site = await verifiedPatch(572, true);
  const { service, scope, detail, claim, command, repo } = site;
  await publishAutomatically(site, "merge");
  const active = await claim();
  const head = randomBytes(20).toString("hex");
  Object.assign(active.build.view, {
    headSha: head,
    number: 7,
    url: "https://github.com/" + repo.fullName + "/pull/7",
  });
  await active.build.checkpoint();
  await service.change(policy(site, "manual"));
  await expect(active.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  await expect(active.build.checkpoint()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  expect((await detail()).publication).toMatchObject({
    status: "blocked",
    autoMerge: false,
    monitoring: false,
  });
  await service.change(policy(site, "merge"));
  expect((await detail()).publicationActions).toEqual([
    "refresh-pr",
    "close-pr",
  ]);
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await service.change({ ...(await command()), action: "refresh-pr" });
  const refresh = await claim();
  expect(refresh.build.readOnly).toBe(true);
  await expect(refresh.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  refresh.build.view.status = "ready";
  await refresh.finish("poll");
  expect((await detail()).publicationActions).toContain("merge-pr");
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await service.change({ ...(await command()), action: "close-pr" });
  const close = await claim();
  expect(close.build.action).toBe("close-pr");
  expect(close.build.readOnly).toBe(false);
  await close.build.guard();
  close.build.view.status = "closed";
  await close.finish("done");
  const discarded = await detail();
  expect(discarded.publicationStatus).toBe("closed");
  expect(discarded.review).toBe("discarded");
  const [topic] = await admin.db
    .select()
    .from(contentIdeas)
    .where(eq(contentIdeas.id, discarded.ideaId));
  expect(topic).toMatchObject({ status: "approved", startedAt: null });
});

test("36 · Revocation after a branch checkpoint requires read-only reconciliation before a new build", async () => {
  const site = await verifiedPatch(573, true);
  const { setup, service, detail, claim, command, repo } = site;
  await publishAutomatically(site, "merge");
  const lease = await claim();
  lease.build.memo.pending = { head: randomBytes(20).toString("hex") };
  await lease.build.checkpoint();
  await setup.revoke(repo);
  await expect(lease.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  expect((await detail()).publicationStatus).toBe("stale");
  await setup.bind(repo, { expected: null });
  const next = articleRepository(
    owner.id,
    website(site.scope),
    repo.repositoryId,
    "/guides/{slug}",
    true,
  );
  next.repositoryReview.inspection!.sha = repo.sha;
  next.repositoryReview.inspection!.implementation!.articles.template =
    "content/sample.md";
  await setup.bind(repo, {
    expected: repo,
    completed: {
      job: (await setup.current()).setup.githubJob!,
      review: next.repositoryReview,
    },
  });
  expect((await service.dashboard()).publishing?.mode).toBe("manual");
  expect((await detail()).publicationActions).toEqual(["refresh-pr"]);
  await service.change({ ...(await command()), action: "refresh-pr" });
  const refresh = await claim();
  expect(refresh.build.readOnly).toBe(true);
  refresh.build.view.status = "closed";
  await refresh.finish("done");
  await service.change({ ...cursor(await detail()), action: "implement" });
  expect((await detail()).implementation?.status).toBe("queued");
});

test("36 · Rebinding the same repository through a different installation removes the project's authorization", async () => {
  const site = await verifiedPatch(574, true);
  const { setup, service, scope, detail, repo } = site;
  await publishAutomatically(site, "merge");
  const next = articleRepository(
    owner.id,
    website(scope),
    repo.repositoryId,
    "/guides/{slug}",
    true,
  );
  next.repository.installationId++;
  await setup.bind(next.repository, { expected: repo });
  const job = (await setup.current()).setup.githubJob!;
  await setup.bind(next.repository, {
    expected: next.repository,
    completed: { job, review: next.repositoryReview },
  });
  expect((await service.dashboard()).publishing).toMatchObject({
    installationId: next.repository.installationId,
    mode: "manual",
  });
  expect((await detail()).publication).toBeNull();
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await expect(service.change(policy(site, "merge"))).rejects.toMatchObject(
    conflict,
  );
});

test("52E · resuming a trend with saved ideas and queuing an angle leave the rank list unchanged", async () => {
  const { scope } = await project("Trend review");
  const market = { country: "US", language: "en" } as const;
  const createdAt = new Date().toISOString();
  const id = randomUUID();
  const title = "Class registration";
  const take = {
    id: randomUUID(),
    title: "Choosing evening classes",
    keyword: "evening classes",
    angle: "Find a schedule outside working hours.",
    ranking: "Competition unchecked.",
    demand: "Support questions about evening classes.",
    links: [],
    results: [],
    target: null,
    seed: false,
    status: "pending" as const,
    ideaId: null,
    createdAt,
  };
  const { authorization } = await tenant(api, owner).scoped(
    scope.workspaceId,
    scope.projectId,
    "read",
    (tx) => researchAuthorization(tx, scope, vault),
  );
  await admin.db.insert(keywordMarkets).values({
    ...scope,
    ...market,
    discovery: {
      site: website(scope),
      topics: [
        {
          id,
          title,
          createdAt,
          whyNow: "A new term is starting.",
          status: "expanding",
          expandAfter: null,
          notes: [],
          seed: null,
          evidence: [],
          takes: [take],
        },
      ],
      prospects: [],
      history: [],
      lastScan: createdAt,
      scanAfter: null,
      pending: {
        owner: owner.id,
        command: { action: "expand", id },
        authorization,
        due: createdAt,
        lease: randomUUID(),
        started: ["Draft search angles"],
        saved: {
          "Draft search angles": {
            text: JSON.stringify({ takes: [take] }),
            sources: [],
          },
        },
        job: {
          id: randomUUID(),
          action: "expand",
          subject: title,
          createdAt,
          status: "running",
          step: "Draft search angles",
          notes: [],
          receipts: [],
          finishedAt: null,
        },
      },
    },
  });
  const service = discoveryService(api, owner, scope, vault);
  const ranks = keywordService(api, owner, scope, vault, keywords);
  await runDiscoveryJob(api, vault, scope.projectId, keywords);
  const completed = await service.dashboard();
  expect(completed.history[0]?.status).toBe("completed");
  expect(completed.topics[0]).toMatchObject({
    status: "expanded",
    takes: [take],
  });
  expect((await ranks.dashboard(market)).tracked).toEqual([]);
  const decision = {
    action: "decide",
    id: take.id,
    decision: "queue",
  } as const;
  const result = await service.change(decision);
  expect(result.topics[0]?.takes[0]?.ideaId).toBeTruthy();
  await expect(service.change(decision)).rejects.toMatchObject({
    code: "DISCOVERY_CHANGED",
  });
  expect((await ranks.dashboard(market)).tracked).toEqual([]);
});

test("37–38 · A merge queues verification, failures retry, and only a verified article triggers tracking and one owner notification", async () => {
  const {
    scope,
    setup,
    service,
    request,
    claim,
    detail,
    command,
    row,
    repo,
    expire,
  } = await verifiedPatch(589, true);
  const notifications = notificationService(
    api,
    owner,
    scope.workspaceId,
    scope.projectId,
    { email: true, slack: false },
  );
  await notifications.save({
    scope: "project",
    settings: { ...defaultNotifications, email: true, alerts: true },
  });
  await service.change(request);
  const merge = await claim();
  const mergedAt = new Date().toISOString();
  Object.assign(merge.build.view, {
    status: "merged",
    mergeSha: randomBytes(20).toString("hex"),
    headSha: randomBytes(20).toString("hex"),
    mergedAt,
    number: 42,
    url: "https://github.com/" + repo.fullName + "/pull/42",
  });
  await merge.finish("done");
  const pending = (await detail()).live!;
  expect(pending.status).toBe("pending");
  expect(Date.parse(pending.nextCheck!) - Date.parse(mergedAt)).toBe(120000);
  await expect(service.performance(row.id)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  await expire();
  const stale = await claim();
  expect(stale.build.action).toBe("verify-live");
  await expire();
  const probe = await claim();
  await expect(stale.build.guard()).rejects.toMatchObject({
    code: "GITHUB_CHANGED",
  });
  const verification = probe.build.verification!;
  verification.live.status = "failed";
  verification.live.reason = "The public article has not changed.";
  await probe.finish("done");
  const retry = await detail();
  expect(retry.publicationStatus).toBe("merged");
  expect(retry.live?.verifiedAt).toBeNull();
  expect(
    Date.parse(retry.live!.nextCheck!) - Date.parse(retry.live!.checkedAt!),
  ).toBe(300000);
  const counts = async () => {
    const { rows } = await admin.db.execute(sql`select
  (select count(*)::int from deliveries where project_id=${scope.projectId} and key='first-publication') as deliveries,
  (select count(*)::int from alert_events where project_id=${scope.projectId}) as alerts,
  (select status from content_ideas where id=${row.ideaId}) as status,
  (select coalesce(sum(jsonb_array_length(tracked)),0)::int from keyword_markets where project_id=${scope.projectId}) as terms`);
    return rows[0];
  };
  expect(await counts()).toEqual({
    deliveries: 0,
    alerts: 0,
    terms: 0,
    status: "review",
  });
  async function confirm(indexed: boolean) {
    await service.change({ ...(await command()), action: "verify-live" });
    const next = await claim();
    const check = next.build.verification!.live;
    check.status = "live";
    check.reason = null;
    check.canonical = check.url;
    check.sitemap = { url: null, status: "unavailable" };
    check.indexing = {
      status: indexed ? "indexed" : "not-indexed",
      checkedAt: new Date().toISOString(),
      reason: null,
    };
    await next.finish("done");
    return (await detail()).live!;
  }
  const first = await confirm(false);
  expect(first).toMatchObject({
    status: "live",
    tracking: "paused",
    first: true,
  });
  expect(first.nextCheck).toBeTruthy();
  const latest = articleRepository(
    owner.id,
    website(scope),
    repo.repositoryId,
    "/guides/{slug}",
    true,
  );
  await setup.bind(latest.repository, { expected: repo });
  const inspecting = await detail();
  expect(inspecting.implementation?.status).toBe("stale");
  expect(inspecting.preview?.url).toBe(first.url);
  expect(JSON.stringify(inspecting.preview?.schema)).toContain(first.url);
  expect(inspecting.publicationActions).toEqual([]);
  const job = (await setup.current()).setup.githubJob!;
  await setup.bind(latest.repository, {
    expected: latest.repository,
    completed: { job, review: latest.repositoryReview },
  });
  expect((await detail()).preview?.url).toBe(first.url);
  const second = await confirm(true);
  expect(second.verifiedAt).toBe(first.verifiedAt);
  expect(second.nextCheck).toBeNull();
  expect(await counts()).toEqual({
    deliveries: 1,
    alerts: 1,
    terms: 1,
    status: "published",
  });
  const report = await service.performance(row.id);
  expect(report.idea.id).toBe(row.ideaId);
  expect(report.verifiedAt).toBe(first.verifiedAt!);
  expect(report.comparable.search).toBe(false);
  await admin.db
    .update(articleRuns)
    .set({
      input: sql`jsonb_set(${articleRuns.input},'{market,language}','"unsupported"')`,
    })
    .where(eq(articleRuns.id, row.id));
  const unsupported = await confirm(true);
  expect(unsupported).toMatchObject({
    status: "live",
    verifiedAt: first.verifiedAt,
    tracking: "unavailable",
    nextCheck: null,
  });
  expect(unsupported.history.at(-1)?.message).toContain("keyword tracking");
  await service.change({ ...(await command()), action: "rollback-pr" });
  const rollback = await claim();
  rollback.build.view.status = "rolled-back";
  await rollback.finish("done");
  expect((await detail()).live?.status).toBe("rolled-back");
  expect(await counts()).toEqual({
    deliveries: 1,
    alerts: 1,
    terms: 1,
    status: "review",
  });
  expect((await service.performance(row.id)).verifiedAt).toBe(
    first.verifiedAt!,
  );
});

test("40 · interrupted builds and publication claims resume once for each successive article, retaining verification and cost history", async () => {
  const site = await verifiedPatch(598, true);
  const { scope, service, content, repo } = site;
  const id = scope.projectId;
  const notices = notificationService(api, owner, scope.workspaceId, id, {
    email: true,
    slack: false,
  });
  await notices.save({
    scope: "project",
    settings: {
      ...defaultNotifications,
      email: true,
      alerts: true,
      frequency: "immediate",
    },
  });
  await service.change(policy(site, "request"));
  const cycle = async () => (await content.dashboard()).schedule.cycle;
  const costs = [1260, 2540];
  let total = 0;
  for (const [index, amount] of costs.entries()) {
    const row = await manuscript(
      scope,
      ["writing courses", "science courses"][index]!,
    );
    await admin.db
      .update(articleRuns)
      .set({
        memo: {
          write: {
            receipts: [
              {
                id: randomUUID(),
                step: "write",
                provider: "openai",
                status: "complete",
                costMicros: amount,
              },
            ],
          },
        },
      })
      .where(eq(articleRuns.id, row.id));
    total += amount;
    await service.change({ ...cursor(row), action: "approve" });
    await content.change({ action: "pause" });
    await notices.refresh();
    expect(
      (await notices.refresh()).alerts.filter(
        (a) => a.kind === "content-paused" && !a.resolvedAt,
      ),
    ).toHaveLength(1);
    await runNativeJob(api, vault, id, buildMarkdown);
    expect(await dueNativeProjects(api, null)).not.toContain(id);
    expect(await cycle()).toMatchObject({
      stage: "paused",
      costMicros: total,
      verified: index,
    });
    await content.change({ action: "resume" });
    expect(
      (await notices.refresh()).alerts.some(
        (a) => a.kind === "content-paused" && !a.resolvedAt,
      ),
    ).toBe(false);
    expect(await dueNativeProjects(api, null)).toContain(id);
    await Promise.all([
      runNativeJob(api, vault, id, buildMarkdown),
      runNativeJob(api, vault, id, buildMarkdown),
    ]);
    const article = await service.detail(row.id);
    expect(article.implementation?.status).toBe("ready");
    expect(article.publication?.status).toBe("queued");
    expect(await cycle()).toMatchObject({
      stage: "publication",
      articleId: row.id,
    });
    const leased = await site.claim();
    await content.change({ action: "pause" });
    const stopped = await leased.build.guard().catch((e) => e);
    expect(stopped).toBeInstanceOf(Error);
    await leased.fail(stopped);
    expect(await acquirePublication(api, vault, id)).toBeNull();
    await content.change({ action: "resume" });
    const claims = await Promise.all([
      acquirePublication(api, vault, id),
      acquirePublication(api, vault, id),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const claim = claims.find(Boolean)!;
    expect(claim.build.view.id).toEqual(article.publication!.id);
    Object.assign(claim.build.view, {
      status: "merged",
      mergeSha: randomBytes(20).toString("hex"),
      headSha: randomBytes(20).toString("hex"),
      mergedAt: new Date().toISOString(),
      number: index + 1,
      url: "https://github.com/" + repo.fullName + "/pull/" + (index + 1),
    });
    await claim.finish("done");
    expect(await cycle()).toMatchObject({
      stage: "verification",
      verified: index,
    });
    await admin.db
      .update(articleRuns)
      .set({
        context: sql`jsonb_set(${articleRuns.context},'{publication,due}',to_jsonb(now()-interval '1 second'))`,
      })
      .where(eq(articleRuns.id, row.id));
    const verify = await site.claim();
    const live = verify.build.verification!.live;
    live.status = "live";
    live.canonical = live.url;
    live.indexing = {
      status: "indexed",
      checkedAt: new Date().toISOString(),
      reason: null,
    };
    await verify.finish("done");
    await notices.refresh();
    const log = await notices.refresh();
    const published = log.alerts.filter((a) => a.kind === "publication");
    expect(published).toHaveLength(index + 1);
    expect(published.every((a) => !!a.resolvedAt)).toBe(true);
    expect(published.some((a) => a.articleId === row.id)).toBe(true);
    expect(
      log.deliveries.filter((d) =>
        published.some((a) => a.title === d.subject),
      ),
    ).toHaveLength(index + 1);
    expect(await cycle()).toMatchObject({
      verified: index + 1,
      costMicros: total,
      latestVerifiedAt: live.verifiedAt,
    });
    expect(
      (await content.dashboard()).items.find((item) => item.id === row.ideaId)
        ?.status,
    ).toBe("published");
  }
});

test("40 · explicit automatic merge waits on pause and quiet days, then rechecks changed settings", async () => {
  const site = await verifiedPatch(599, true);
  const { service, scope, content, request } = site;
  const acquire = () => acquirePublication(api, vault, scope.projectId);
  await service.change({ ...request, autoMerge: true });
  await content.change({ action: "pause" });
  expect(await acquire()).toBeNull();
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  await content.change({ action: "resume" });
  await content.change({
    action: "settings",
    enabled: false,
    refill: false,
    articlesPerWeek: 1,
    quietDays: [new Date().getUTCDay()],
  });
  expect(await acquire()).toBeNull();
  expect(await duePublicationProjects(api, null)).not.toContain(
    scope.projectId,
  );
  expect((await site.detail()).publication?.step).toContain("publication day");
  await content.change({
    action: "settings",
    enabled: false,
    refill: false,
    articlesPerWeek: 1,
    quietDays: [],
  });
  const claim = await site.claim();
  expect(claim.build.view.autoMerge).toBeTrue();
});

async function scheduledManuscript(scope: ProviderScope, keyword: string) {
  const row = await manuscript(scope, keyword);
  const authorization = await tenant(api, owner).scoped(
    scope.workspaceId,
    scope.projectId,
    "read",
    async (tx) => {
      const base = await researchAuthorization(tx, scope, vault);
      return articleAuthorization(tx, scope, base.authorization);
    },
  );
  await admin.db
    .update(contentIdeas)
    .set({ status: "scheduled", startedAt: new Date() })
    .where(eq(contentIdeas.id, row.ideaId));
  return { row, authorization };
}
async function interrupted(scope: ProviderScope, keyword: string) {
  const { row, authorization } = await scheduledManuscript(scope, keyword);
  const [saved] = await admin.db
    .update(articleRuns)
    .set({
      nextAt: new Date(),
      status: "queued",
      stage: "plan",
      draft: null,
      editorial: null,
      plan: null,
      context: {
        ...row.context,
        authorization,
        check: { id: randomUUID(), manual: true, refused: 0 },
      },
      input: { ...row.input, disabledArchetypes: [...articleArchetypes] },
    })
    .where(eq(articleRuns.id, row.id))
    .returning();
  return saved!;
}
const advance = (scope: ProviderScope) =>
  runArticleJob(
    api,
    vault,
    scope.projectId,
    keywords,
    readEvidencePage,
    contentSource(api, vault, {}),
  );

test("an Inngest retry continues its claimed article, then ignores a stale lease", async () => {
  const { scope } = await project("Interrupted article step");
  const row = await interrupted(scope, "Summer workshops");
  const lease = await claimArticle(api, scope.projectId);
  expect(lease?.articleId).toBe(row.id);
  expect(await claimArticle(api, scope.projectId)).toBeNull();
  const resume = (reservation: typeof lease) =>
    runArticleJob(
      api,
      vault,
      scope.projectId,
      keywords,
      readEvidencePage,
      contentSource(api, vault, {}),
      undefined,
      reservation,
    );
  expect(await resume(null)).toMatchObject({ status: "idle" });
  expect(await resume({ ...lease!, articleId: randomUUID() })).toMatchObject({
    status: "idle",
  });
  expect(
    await resume({ ...lease!, expiresAt: new Date().toISOString() }),
  ).toMatchObject({ status: "idle" });
  expect(await resume(lease)).toMatchObject({ id: row.id, status: "parked" });
  expect(await resume(lease)).toMatchObject({ status: "idle" });
});

test("44C · Missing search receipts are rechecked once before the automatic queue moves on without a new purchase", async () => {
  for (const manual of [false, true]) {
    const { scope, service, content } = await project(
      manual ? "Manual receipt" : "Scheduled receipt",
    );
    const { row, authorization } = await scheduledManuscript(
      scope,
      "Evening class sizes",
    );
    await admin.db
      .update(siteProfiles)
      .set({
        content: { ...initialContent(website(scope), owner.id), enabled: true },
      })
      .where(eq(siteProfiles.projectId, scope.projectId));
    const search = randomUUID();
    const next = randomUUID();
    await admin.db.insert(contentIdeas).values({
      ...scope,
      id: next,
      site: website(scope),
      title: "Speaking practice",
      keyword: "speaking practice",
      source: "search",
      status: "approved",
    });
    await admin.db
      .update(articleRuns)
      .set({
        status: "queued",
        stage: "research",
        nextAt: new Date(),
        draft: null,
        editorial: null,
        evidence: null,
        plan: null,
        context: {
          ...row.context,
          authorization,
          previous: "scheduled",
          check: { id: randomUUID(), manual, refused: 0 },
        },
        memo: { "evidence-serp": { search } },
      })
      .where(eq(articleRuns.id, row.id));
    const outcome = await advance(scope);
    const first = await service.detail(row.id);
    expect(outcome).toMatchObject({
      id: row.id,
      status: first.status,
      more: false,
      nextAt: first.nextAt,
    });
    expect(first.status).toBe(manual ? "uncertain" : "waiting");
    expect(first.receipts).toEqual([
      {
        step: "evidence-serp",
        provider: "DataForSEO",
        status: "uncertain",
        costMicros: null,
        id: search,
      },
    ]);
    if (manual) {
      expect(first.nextAt).toBeNull();
      await service.change({ action: "resume", id: row.id });
      expect((await service.detail(row.id)).status).toBe("queued");
      await advance(scope);
      const rechecked = await service.detail(row.id);
      expect(rechecked.status).toBe("uncertain");
      expect(rechecked.receipts).toEqual(first.receipts);
      expect(rechecked.nextAt).toBeNull();
      continue;
    }
    expect(Date.parse(first.nextAt!)).toBeGreaterThan(Date.now());
    await admin.db
      .update(articleRuns)
      .set({ nextAt: new Date() })
      .where(eq(articleRuns.id, row.id));
    await Promise.all([advance(scope), advance(scope)]);
    const stopped = await service.detail(row.id);
    expect(stopped.status).toBe("parked");
    expect(stopped.receipts).toEqual(first.receipts);
    expect(stopped.nextAt).toBeNull();
    expect(stopped.implementation).toBeNull();
    expect(await dueArticleProjects(api)).not.toContain(scope.projectId);
    const state = await content.dashboard();
    expect(state.nextId).toBe(next);
    expect(state.items.find((i) => i.id === row.ideaId)?.status).toBe("parked");
    expect(state.schedule.usedThisWeek).toBe(0);
    expect(state.schedule.nextCheck).toBeTruthy();
  }
});

test("44C · A late model receipt replaces the unknown cost exactly once on the same article request", async () => {
  const { scope, service } = await project("Late model response");
  const { row, authorization } = await scheduledManuscript(
    scope,
    "Weekend practice",
  );
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(website(scope), owner.id), enabled: true },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  const [leased] = await admin.db
    .update(articleRuns)
    .set({
      status: "running",
      stage: "write",
      draft: null,
      editorial: null,
      nextAt: new Date(Date.now() + 300000),
      context: {
        ...row.context,
        authorization,
        previous: "scheduled",
        check: { id: randomUUID(), manual: false, refused: 0 },
      },
    })
    .where(eq(articleRuns.id, row.id))
    .returning();
  const primary = {
    ...defaultAutomationModel,
    version: 1,
    connectionId: randomUUID(),
  };
  const task: ModelTask = {
    kind: "generate",
    instructions: "Create an article.",
    state: {},
    format: "text",
    search: false,
    maxOutputTokens: 100,
  };
  const requestKey = requestId(row.id, "draft");
  const pending = unconfirmed(primary, 500, null);
  await admin.db.insert(modelExecutions).values({
    ...scope,
    requestKey,
    requesterId: owner.id,
    role: "writer",
    task,
    plan: { primary, fallback: null, effort: "low" },
    status: "uncertain",
    attempts: [pending],
  });
  const execute = (run: typeof row) =>
    articleProvider(
      api,
      owner,
      scope,
      vault,
      keywords,
      readEvidencePage,
      run,
    ).model("draft", "writer", task);
  await expect(execute(leased!)).rejects.toBeInstanceOf(ArticleWait);
  expect((await service.detail(row.id)).receipts).toMatchObject([
    { id: requestKey, status: "uncertain", costMicros: null },
  ]);
  const settled = {
    ...pending,
    failure: null,
    actualModel: primary.model,
    responseId: randomUUID(),
    text: "A settled draft.",
    usage: {
      inputTokens: 120,
      outputTokens: 45,
      cachedTokens: 0,
      searchCalls: 0,
      costMicros: 514,
    },
  };
  await admin.db
    .update(modelExecutions)
    .set({ status: "completed", attempts: [settled] })
    .where(eq(modelExecutions.requestKey, requestKey));
  for (let attempt = 0; attempt < 2; attempt++) {
    const [saved] = await admin.db
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.id, row.id));
    expect(await execute(saved!)).toEqual(settled);
  }
  const completed = await service.detail(row.id);
  expect(completed.costMicros).toBe(514);
  expect(completed.receipts).toMatchObject([
    { id: settled.responseId, status: "complete", costMicros: 514 },
  ]);
  expect(
    await admin.db
      .select({ requestKey: modelExecutions.requestKey })
      .from(modelExecutions)
      .where(eq(modelExecutions.projectId, scope.projectId)),
  ).toEqual([{ requestKey }]);
});

test("44C · Rejected scheduled drafts keep the evidence, release the slot and never request owner review", async () => {
  const { scope, service, content, setup } = await project("Scheduled drafts");
  await setup.edit({ review: false });
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(website(scope), owner.id), enabled: true },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  const nextId = randomUUID();
  await admin.db.insert(contentIdeas).values({
    ...scope,
    id: nextId,
    site: website(scope),
    title: "Practice pronunciation",
    keyword: "practice pronunciation",
    source: "search",
    status: "approved",
  });
  for (const manual of [false, true]) {
    const { row, authorization } = await scheduledManuscript(
      scope,
      manual ? "Weekend study" : "Early sessions",
    );
    const draft = {
      ...row.draft!,
      markdown: row.draft!.markdown + "\n\nThis class has 91872 participants.",
    };
    await admin.db
      .update(articleRuns)
      .set({
        status: "queued",
        nextAt: new Date(),
        draft,
        editorial: newHistory(row.plan!, draft, new Date()),
        context: {
          ...row.context,
          authorization,
          previous: manual ? "review" : "scheduled",
          check: manual
            ? null
            : { id: randomUUID(), manual: false, refused: 0 },
          verification: {
            manual,
            start: 1,
            passes: 7,
            patches: 2,
            numeric: false,
          },
        },
      })
      .where(eq(articleRuns.id, row.id));
    await advance(scope);
    const saved = await service.detail(row.id);
    expect(saved.status).toBe(manual ? "completed" : "parked");
    expect(saved.review).toBe("blocked");
    expect(
      saved.editorial?.revisions
        .at(-1)
        ?.report?.issues.some((i) => i.code === "unsupported_number"),
    ).toBeTrue();
    expect(saved.implementation).toBeNull();
    expect((await service.pending()).articles.map((a) => a.id)).toEqual(
      manual ? [row.id] : [],
    );
    const state = await content.dashboard();
    expect(state.nextId).toBe(nextId);
    expect(state.items.find((i) => i.id === row.ideaId)?.status).toBe(
      manual ? "review" : "parked",
    );
    if (!manual) {
      expect(state.schedule.cycle.pendingReview).toBe(0);
      expect(state.schedule.cycle.articleId).toBeNull();
      expect(state.schedule.usedThisWeek).toBe(0);
      const midnight = (Math.floor(+row.createdAt / 86400000) + 1) * 86400000;
      expect(Date.parse(state.schedule.nextAt!)).toBe(midnight);
      expect(state.schedule.nextCheck).toBeTruthy();
      await tenant(api, owner).scoped(
        scope.workspaceId,
        scope.projectId,
        "read",
        async (tx) => {
          const at = (timestamp: number) =>
            contentState(tx, scope, owner.id, vault, new Date(timestamp), null);
          expect((await at(midnight - 1)).timing.canStart).toBeFalse();
          const resumed = await at(midnight);
          expect(resumed.config.enabled).toBeTrue();
          expect(resumed.timing.canStart).toBeTrue();
          expect(resumed.first?.id).toBe(nextId);
        },
      );
    }
  }
});

test("only the latest parked quality review can restart in place and return to human review", async () => {
  const { scope, service, setup } = await project("Editorial recovery");
  await setup.edit({ review: false });
  await projectCredential(
    api,
    owner,
    scope.workspaceId,
    scope.projectId,
    "openai",
    vault,
  );
  const row = await manuscript(scope, "weekend study");
  const blocked = structuredClone(row.editorial!);
  blocked.state = "blocked";
  blocked.revisions[0]!.report!.issues.push({
    severity: "block",
    message: "Unsupported claim",
    code: "unsupported_claim",
  });
  await admin.db
    .update(contentIdeas)
    .set({ status: "parked", reason: "Unsupported claim" })
    .where(eq(contentIdeas.id, row.ideaId));
  const [parked] = await admin.db
    .update(articleRuns)
    .set({
      status: "parked",
      editorial: blocked,
      context: {
        ...row.context,
        recovery: {
          stage: "verify",
          failure: "quality",
          attempts: 1,
          slot: "grace",
        },
        verification: {
          manual: false,
          start: 1,
          passes: 8,
          patches: 2,
          numeric: true,
        },
      },
    })
    .where(eq(articleRuns.id, row.id))
    .returning();
  const request = { ...cursor(row), action: "verify" as const };
  expect((await service.detail(row.id)).canRecover).toBeTrue();
  await expect(
    service.change({ ...request, action: "approve" }),
  ).rejects.toMatchObject(conflict);
  const newerId = randomUUID();
  await admin.db.insert(articleRuns).values({
    ...parked!,
    id: newerId,
    createdAt: new Date(+row.createdAt + 1000),
  });
  expect((await service.detail(row.id)).canRecover).toBeFalse();
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  await admin.db.delete(articleRuns).where(eq(articleRuns.id, newerId));
  await service.change(request);
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  const saved = await service.detail(row.id);
  expect(saved).toMatchObject({
    canRecover: false,
    review: "checking",
    revision: 2,
    status: "queued",
    stage: "verify",
    implementation: null,
    publication: null,
  });
  expect(saved.editorial!.revisions[0]).toEqual(blocked.revisions[0]!);
  expect(saved.draft).toEqual(row.draft);
  expect(saved.evidence).toEqual(row.evidence);
  const [queued] = await admin.db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  expect(queued!.context.verification).toMatchObject({
    start: 2,
    passes: 0,
    manual: true,
    parked: true,
  });
  expect(await dueArticleProjects(api)).toContain(scope.projectId);
  await service.change({ id: row.id, action: "cancel" });
  expect((await service.pending()).articles.map((r) => r.id)).toEqual([row.id]);
});

test("43C · Expiry, disabled delegation and repeated malformed answers release the active writing slot", async () => {
  for (const mode of ["expired", "switch", "malformed"]) {
    const { scope, service, content } = await project(mode);
    const row = await interrupted(scope, "evening sessions");
    const expiresAt = new Date(
      Date.now() + (mode === "expired" ? -1000 : 600000),
    );
    await admin.db
      .update(articleRuns)
      .set({
        status: "waiting",
        nextAt: expiresAt,
        context: {
          ...row.context,
          settings: { ...defaultWriter, mode: "agent", delegate: ["planner"] },
        },
        task: {
          role: "planner",
          error: null,
          id: randomUUID(),
          step: "plan-1",
          expiresAt: expiresAt.toISOString(),
          task: {
            kind: "generate",
            format: "json",
            state: { keyword: row.input.keyword },
            instructions: "Outline the topic.",
            search: false,
            maxOutputTokens: 400,
          },
        },
      })
      .where(eq(articleRuns.id, row.id));
    if (mode === "switch") {
      expect(await dueArticleProjects(api)).not.toContain(scope.projectId);
      await service.change({ action: "settings", settings: defaultWriter });
    }
    if (mode === "malformed") {
      const [task] = await service.tasks();
      const bad = { id: task!.id, text: "{" };
      expect((await service.submit(bad)).status).toBe("retry");
      expect((await service.submit(bad)).status).toBe("failed");
      await expect(service.submit(bad)).rejects.toMatchObject(conflict);
    }
    expect(await dueArticleProjects(api)).toContain(scope.projectId);
    await Promise.all([advance(scope), advance(scope)]);
    expect(await dueArticleProjects(api)).not.toContain(scope.projectId);
    const result = await content.dashboard();
    expect(result.items[0]).toMatchObject({
      status: "approved",
      startedAt: null,
    });
    expect(result.schedule.usedThisWeek).toBe(0);
    expect(await service.tasks()).toEqual([]);
    expect(await service.detail(row.id)).toMatchObject({
      status: "parked",
      taskId: null,
    });
  }
});

test("43C · One next-day grace precedes normal weekly charges for unsuccessful post-pick planning", async () => {
  const { scope, content } = await project("First try");
  for (const keyword of ["language classes", "exam preparation"]) {
    const row = await interrupted(scope, keyword);
    const receipt = {
      step: "snapshot",
      provider: "DataForSEO",
      id: randomUUID(),
      status: "complete",
      costMicros: 9999,
    };
    const memo = { snapshot: { receipts: [receipt] } };
    expect(cheapUnreadable({ ...row, stage: "research", memo })).toBeTrue();
    receipt.costMicros++;
    expect(cheapUnreadable({ ...row, stage: "research", memo })).toBeFalse();
    await admin.db
      .update(articleRuns)
      .set({ memo })
      .where(eq(articleRuns.id, row.id));
    await advance(scope);
    const [saved] = await admin.db
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.id, row.id));
    expect(saved?.status).toBe("parked");
    const first = keyword === "language classes";
    expect(saved?.context.recovery?.slot).toBe(first ? "grace" : "spent");
    const state = await content.dashboard();
    expect(state.schedule.usedThisWeek).toBe(first ? 0 : 1);
    if (first)
      expect(Date.parse(state.schedule.nextAt!)).toBe(
        (Math.floor(+row.createdAt / 86400000) + 1) * 86400000,
      );
    const failed = { ...receipt, step: "plan-2", status: "unavailable" };
    const pending = { ...receipt, step: "draft", status: "uncertain" };
    const retried = retryArticle(
      {
        ...row,
        memo: {
          ...memo,
          "plan-2": { receipts: [failed] },
          draft: { receipts: [pending] },
        },
      },
      false,
    );
    expect(retried).toEqual({
      ...memo,
      draft: { receipts: [pending] },
      "previous-plan-2-0": { receipts: [failed] },
      "plan-2": { retry: 1 },
    });
  }
});

test("43E · Owner source changes use optimistic updates, isolated destinations and installation-bound state", async () => {
  const site = await project("Managed articles");
  const { setup, scope } = site;
  const repo = await inspect(site, 608, "/guides/{slug}", true);
  const page = {
    url: website(scope) + "guides/learning",
    path: "content/learning.md",
  };
  await setup.ownerPages(repo, { before: null, page });
  const change = {
    action: "edit" as const,
    baseSha: repo.sha,
    headSha: randomBytes(20).toString("hex"),
    id: randomUUID(),
    number: null,
    started: new Date().toISOString(),
    prior: null,
  };
  const attempt = () =>
    setup.ownerPages(repo, { before: page, page: { ...page, change } });
  const race = await Promise.allSettled([attempt(), attempt()]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await setup.trackedPages())?.pages).toEqual([{ ...page, change }]);
  await expect(
    setup.ownerPages(repo, {
      before: null,
      page: { ...page, url: page.url + "2" },
    }),
  ).rejects.toMatchObject(conflict);
  await expect(
    setup.ownerPages(repo, { directory: "../.github/workflows" }),
  ).rejects.toMatchObject({ code: "NATIVE_ROUTE" });
  const other = await project("Other owner destination");
  await inspect(other, 609, "/guides/{slug}", true);
  await expect(
    other.setup.ownerPages(repo, { directory: "new-folder" }),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  expect((await other.setup.trackedPages())?.pages).toEqual([]);
  await setup.ownerPages(repo, { directory: "src/posts" });
  expect((await setup.repositoryInputs()).destination).toEqual({
    directory: "src/posts",
    repositoryId: repo.repositoryId,
  });
  expect(await setup.trackedPages()).toBeNull();
  await setup.repository(null);
  await inspect(site, 610, "/guides/{slug}", true);
  expect((await setup.trackedPages())?.pages).toEqual([]);
  expect((await setup.trackedPages())?.directory).toBeUndefined();
});

test("43E · Planner inspection authorization expires with its verified GitHub job", async () => {
  const site = await project("Store authorization");
  const repo = await inspect(site, 615, "/blog/{slug}", true);
  const { setup, scope } = site;
  await expect(
    setup.ownerPages(repo, { directory: "posts", planner: true }),
  ).rejects.toMatchObject({ code: "NATIVE_ROUTE" });
  await setup.ownerPages(repo, { directory: null, planner: true });
  const { setup: current } = await setup.current();
  const job = current.githubJob!;
  expect(current.ownerPages?.plannerJob).toBe(job);
  expect(job).toBeTruthy();
  const task = {
    kind: "generate" as const,
    search: false,
    format: "json" as const,
    maxOutputTokens: 100,
    state: {},
    instructions: "Review the article source",
  };
  const run = storePlanner(api, owner, scope, undefined, job, repo);
  await expect(
    storePlanner(api, owner, scope, undefined, randomUUID(), repo)(task, 1),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await expect(run(task, 1)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
  await setup.repository(null);
  await expect(run(task, 2)).rejects.toMatchObject({ code: "SETUP_CHANGED" });
});

test("51F · verified edits survive rechecks and only a confirmed public removal retires publication tracking", async () => {
  for (const [index, kind] of ["manual", "shared", "single"].entries()) {
    const manual = kind === "manual";
    const { scope, setup, service, request, claim, detail, repo, expire } =
      await verifiedPatch(649 + index, true);
    const ranks = keywordService(api, owner, scope, vault, keywords);
    const market = { country: "US", language: "en" } as const;
    const keyword = (await detail()).keyword;
    if (manual)
      await ranks.track({ ...market, keywords: [keyword], tracked: true });
    const before = (await ranks.dashboard(market)).tracked;
    expect(before).toHaveLength(manual ? 1 : 0);
    await service.change(request);
    const merge = await claim();
    Object.assign(merge.build.view, {
      status: "merged",
      mergeSha: randomBytes(20).toString("hex"),
      headSha: randomBytes(20).toString("hex"),
      mergedAt: new Date().toISOString(),
      number: 21,
      url: "https://github.com/" + repo.fullName + "/pull/21",
    });
    await merge.finish("done");
    await expire();
    const probe = await claim();
    const live = probe.build.verification!.live;
    live.status = "live";
    live.canonical = live.url;
    await probe.finish("done");
    const source = (await setup.trackedPages())!.source;
    expect((await setup.publishedPages(source)).map((p) => p.url)).toEqual([
      live.url,
    ]);
    await expect(setup.publishedPages(randomUUID())).rejects.toMatchObject({
      code: "SETUP_CHANGED",
    });
    if (kind === "shared") {
      const [published] = await admin.db
        .select()
        .from(articleRuns)
        .where(eq(articleRuns.projectId, scope.projectId));
      const second = structuredClone(published!);
      second.id = randomUUID();
      second.context.publication!.live!.url = live.url + "-another";
      await admin.db.insert(articleRuns).values(second);
    }
    const after = (await ranks.dashboard(market)).tracked;
    if (manual) expect(after).toEqual(before);
    else expect(after).toMatchObject([{ keyword, publication: true }]);
    const page = { url: live.url, path: "content/courses.md" };
    await setup.ownerPages(repo, { before: null, page });
    const checkedAt = new Date().toISOString();
    const change = {
      id: randomUUID(),
      action: "edit" as const,
      baseSha: repo.sha,
      headSha: randomBytes(20).toString("hex"),
      number: 22,
      prior: null,
      started: checkedAt,
    };
    const draft = { ...page, change };
    await setup.ownerPages(repo, { before: page, page: draft });
    const revision = {
      ...page,
      change: {
        ...change,
        prior: change.headSha,
        headSha: randomBytes(20).toString("hex"),
      },
    };
    await setup.ownerPages(repo, { before: draft, page: revision });
    const title = "Evening course times and fees";
    const edited = {
      ...page,
      title,
      verification: {
        action: "edit",
        status: "verified",
        checkedAt,
        reason: "Edit verified.",
      } as const,
    };
    const ownerHash = randomBytes(32).toString("hex");
    await expect(
      setup.ownerPages(repo, { before: draft, page: edited, ownerHash }),
    ).rejects.toMatchObject(conflict);
    await setup.ownerPages(repo, { before: revision, page: edited, ownerHash });
    expect((await detail()).live).toMatchObject({
      status: "live",
      editedTitle: title,
    });
    expect(
      (await setup.publishedPages(source)).find((item) => item.url === live.url)
        ?.title,
    ).toBe(title);
    await expire();
    const recheck = await claim();
    expect(recheck.build.verification?.ownerHash).toBe(ownerHash);
    recheck.build.verification!.live.status = "live";
    await recheck.finish("done");
    await expect(
      setup.ownerPages(repo, {
        before: edited,
        page: { ...page, removed: true },
      }),
    ).rejects.toMatchObject(conflict);
    const removing = {
      ...page,
      title,
      change: {
        ...change,
        action: "remove" as const,
        number: 23,
        id: randomUUID(),
      },
    };
    await setup.ownerPages(repo, { before: edited, page: removing });
    const waiting = {
      ...removing,
      verification: {
        action: "remove",
        status: "waiting",
        checkedAt,
        reason: "Still public.",
      } as const,
    };
    await setup.ownerPages(repo, { before: removing, page: waiting });
    expect((await detail()).live?.status).toBe("live");
    await setup.ownerPages(repo, {
      before: waiting,
      page: {
        ...page,
        title,
        removed: true,
        verification: {
          action: "remove",
          status: "verified",
          checkedAt,
          reason: "Removal verified.",
        },
      },
    });
    const history = (await detail()).live!;
    expect(history).toMatchObject({
      status: "removed",
      nextCheck: null,
      verifiedAt: live.verifiedAt,
    });
    expect(history.history.map((entry) => entry.message)).toContain(
      "Edit verified.",
    );
    expect(history.history.at(-1)?.message).toBe("Removal verified.");
    expect((await detail()).publicationActions).toEqual([]);
    const { rows } = await admin.db.execute(
      sql`select jsonb_array_length(tracked) as terms from keyword_markets where project_id=${scope.projectId}`,
    );
    expect(rows[0]?.terms).toBe(kind === "single" ? 0 : 1);
    expect(
      (await setup.publishedPages(source)).map((p) => p.url),
    ).not.toContain(live.url);
  }
});

test("44K · One research wake delegates every saved search result and resumes only after the last independent answer", async () => {
  const { scope, service } = await project("Research queue");
  const account = await projectCredential(
    api,
    owner,
    workspaceId,
    scope.projectId,
    "dataforseo",
    vault,
  );
  await projectCredential(
    api,
    owner,
    workspaceId,
    scope.projectId,
    "openai",
    vault,
  );
  const { row, authorization } = await scheduledManuscript(
    scope,
    "weekly study schedules",
  );
  const id = randomUUID();
  const results = ["uni.edu", "academy.org", "college.edu"].map(
    (domain, i) => ({
      domain,
      url: "https://" + domain + "/study/schedules",
      title: "Study schedules",
      position: i + 1,
      publishedAt: null,
    }),
  );
  await admin.db.insert(keywordTasks).values({
    ...scope,
    id,
    requesterId: owner.id,
    connectionId: account.id,
    version: account.version,
    fingerprint: id,
    input: {
      ...row.input.market,
      tag: id,
      operation: "snapshot",
      domain: row.input.profile.domain,
      keywords: [row.input.keyword],
      depth: 20,
      limit: 100,
      sweep: false,
    },
    status: "complete",
    source: "research",
    settledAt: new Date(),
    response: { id, code: 20000, costMicros: 600, status: "complete", results },
  });
  await admin.db
    .update(articleRuns)
    .set({
      status: "queued",
      nextAt: new Date(),
      stage: "research",
      draft: null,
      editorial: null,
      evidence: null,
      plan: null,
      context: {
        ...row.context,
        authorization,
        settings: { ...defaultWriter, mode: "agent", delegate: ["researcher"] },
      },
      memo: {
        "evidence-serp": { search: id, receipts: [] },
        ...Object.fromEntries(
          results.map((result, i) => [
            "evidence-page-" + i + "-0",
            {
              read: {
                ok: true,
                page: {
                  ...result,
                  text: "Evening classes take place on Tuesdays.",
                  wordCount: 6,
                  headings: [],
                },
              },
            },
          ]),
        ),
      },
    })
    .where(eq(articleRuns.id, row.id));
  await advance(scope);
  const tasks = await service.tasks();
  expect(tasks.map((t) => t.step)).toEqual(
    results.map((_, i) => "evidence-0-" + i + "-extract"),
  );
  expect(new Set(tasks.map((t) => t.id)).size).toBe(results.length);
  expect(tasks.every((t) => t.role === "extractor")).toBeTrue();
  const answer = { id: tasks[1]!.id, text: '{"facts":[]}' };
  expect((await service.submit({ ...answer, text: "{" })).status).toBe("retry");
  expect((await service.submit(answer)).status).toBe("submitted");
  await expect(service.submit(answer)).rejects.toMatchObject(conflict);
  expect((await service.detail(row.id)).status).toBe("waiting");
  const remaining = await service.tasks();
  expect(remaining.map((t) => t.id)).toEqual([tasks[0]!.id, tasks[2]!.id]);
  await Promise.all(
    remaining.map((t) => service.submit({ ...answer, id: t.id })),
  );
  expect(await service.tasks()).toEqual([]);
  const detail = await service.detail(row.id);
  expect(detail.status).toBe("queued");
  expect(detail.receipts.map((r) => r.id).sort()).toEqual(
    tasks.map((t) => t.id).sort(),
  );
  await advance(scope);
  expect((await service.detail(row.id)).status).toBe("parked");
  expect(await service.tasks()).toEqual([]);
});

test("44K · Eight claim receipts and one rubric share an article lease with bounded admission and replay", async () => {
  const { scope, service } = await project("Parallel claim review");
  const { row, authorization } = await scheduledManuscript(
    scope,
    "tuition and schedules",
  );
  const [leased] = await admin.db
    .update(articleRuns)
    .set({
      status: "running",
      nextAt: new Date(Date.now() + 300000),
      context: { ...row.context, authorization },
    })
    .where(eq(articleRuns.id, row.id))
    .returning();
  const primary = {
    ...defaultAutomationModel,
    version: 1,
    connectionId: randomUUID(),
  };
  const tasks = Array.from({ length: 9 }, (_, index) => ({
    key: index === 0 ? "rubric" : "claim-" + index,
    task: {
      kind: "judge" as const,
      questions: {
        faithful: {
          type: "noul" as const,
          instructions: "Is the claim supported?",
        },
      },
      state: { index },
    },
  }));
  await admin.db.insert(modelExecutions).values(
    tasks.map(({ key, task }) => ({
      ...scope,
      requestKey: requestId(row.id, key),
      requesterId: owner.id,
      role: "judge" as const,
      task,
      plan: { primary, fallback: null, effort: "low" as const },
      status: "running" as const,
      attempts: [],
    })),
  );
  const runtime = () =>
    articleProvider(
      api,
      owner,
      scope,
      vault,
      keywords,
      readEvidencePage,
      leased!,
    );
  const first = runtime();
  await expect(
    first.model("overflow", "judge", tasks[0]!.task),
  ).rejects.toBeInstanceOf(ArticleWait);
  const result = {
    ...unconfirmed(primary, 100, null),
    failure: null,
    answers: { faithful: { type: "noul" as const, noul: 0.9 } },
  };
  await admin.db
    .update(modelExecutions)
    .set({ status: "completed", attempts: [result] })
    .where(eq(modelExecutions.projectId, scope.projectId));
  for (const pass of [first, runtime()]) {
    const requests = tasks.map(({ key, task }) =>
      pass.model(key, "judge", task),
    );
    expect(pass.model("rubric", "judge", tasks[0]!.task)).toBe(requests[0]!);
    expect(await Promise.all(requests)).toEqual(tasks.map(() => result));
    expect((await service.detail(row.id)).receipts).toHaveLength(tasks.length);
  }
});

test("saved writing rules apply to the next article, stay fixed during review and stay inside the project", async () => {
  const { scope, setup } = await project("Voice");
  const sibling = await project("Separate publication");
  const url = website(scope);
  const { repository, repositoryReview } = articleRepository(
    owner.id,
    url,
    randomInt(10_000, 100_000),
    "/notes/{slug}",
    true,
  );
  const skill = { path: "skills/blog/SKILL.md", text: "Use short sentences." };
  repositoryReview.inspection!.writing = { rules: [skill], examples: [] };
  repositoryReview.inspection!.preview = {
    status: "complete",
    id: randomUUID(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    captures: [],
  };
  await setup.bind(repository, { expected: null });
  await setup.bind(repository, {
    expected: repository,
    completed: {
      job: (await setup.current()).setup.githubJob!,
      review: repositoryReview,
    },
  });
  await setup.edit({
    houseRules: "Address readers directly.",
    disabledBlocks: ["faq"],
  });
  async function begin(project: ProviderScope, keyword: string) {
    const [idea] = await admin.db
      .insert(contentIdeas)
      .values({
        ...project,
        site: website(project),
        keyword,
        title: keyword,
        source: "owner",
        status: "review",
      })
      .returning();
    return tenant(api, owner).scoped(
      project.workspaceId,
      project.projectId,
      "write",
      async (tx) => {
        const state = await contentState(
          tx,
          project,
          owner.id,
          vault,
          new Date(),
          null,
        );
        return enqueueArticle(tx, state, idea!, null);
      },
    );
  }
  const id = await begin(scope, "Class schedules");
  await setup.edit({
    houseRules: "Use a formal voice.",
    disabledBlocks: ["tldr"],
  });
  const [saved] = await admin.db
    .update(articleRuns)
    .set({ status: "cancelled", nextAt: null })
    .where(eq(articleRuns.id, id))
    .returning();
  expect(saved!.input.writing?.skills).toEqual([skill]);
  const { row } = await scheduledManuscript(scope, "Lesson options");
  const ctx = await tenant(api, owner).scoped(
    workspaceId,
    scope.projectId,
    "read",
    (tx) =>
      reviewContext(tx, scope, {
        ...row,
        input: saved!.input,
        context: {
          ...row.context,
          verification: {
            start: 1,
            manual: false,
            passes: 0,
            patches: 0,
            numeric: false,
          },
        },
      }),
  );
  expect(ctx.input).toMatchObject({
    instructions: "Address readers directly.",
    disabledBlocks: ["faq"],
    writing: { skills: [skill] },
  });
  const next = await begin(scope, "Study tools");
  const other = await begin(sibling.scope, "Lesson prices");
  async function readInput(id: string) {
    const [run] = await admin.db
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.id, id));
    return run!.input;
  }
  expect(await readInput(next)).toMatchObject({
    instructions: "Use a formal voice.",
    disabledBlocks: ["tldr"],
    writing: { skills: [skill] },
  });
  expect(await readInput(other)).toMatchObject({
    instructions: "",
    writing: { skills: [] },
  });
});

test("57A · recover interrupted verification, reuse settled judgments and block incomplete reviews", async () => {
  const { scope, service } = await project("Recover verification");
  const { row, authorization } = await scheduledManuscript(
    scope,
    "course options",
  );
  row.draft!.markdown =
    "# Scheduling courses\n\nStudents pay $120 a month for unlimited classes on the regular plan.\n\nThe evening course offers 12 scheduled sessions per month at the downtown campus.";
  const context = {
    ...row.context,
    authorization,
    check: { id: randomUUID(), manual: true, refused: 0 },
    verification: {
      start: 1,
      manual: false,
      passes: 0,
      patches: 0,
      numeric: false,
    },
  };
  const ctx = await tenant(api, owner).scoped(
    scope.workspaceId,
    scope.projectId,
    "read",
    (tx) => reviewContext(tx, scope, { ...row, context }),
  );
  const { units } = reviewableClaims(
    ctx.draft.markdown,
    ctx.input.market.language,
  );
  expect(units.length).toBeGreaterThan(1);
  const primary = {
    ...defaultAutomationModel,
    version: 1,
    connectionId: randomUUID(),
  };
  const tasks = units.map((unit) => {
    const task = claimQuestions(
      claimEvidence(unit, ctx.evidence, ctx.input.market.language),
      unit,
    );
    const step =
      ctx.cacheKey +
      "-claim-" +
      createHash("sha256")
        .update(JSON.stringify(task))
        .digest("hex")
        .slice(0, 32);
    const id = requestId(row.id, step);
    return { step, id, task };
  });
  const memo = Object.fromEntries(
    tasks.map(({ step, id }) => [
      step,
      {
        receipts: [
          {
            step,
            provider: primary.model,
            id,
            costMicros: null,
            status: "uncertain",
          },
        ],
      },
    ]),
  );
  await admin.db.insert(modelExecutions).values(
    tasks.map(({ id, task }) => ({
      ...scope,
      requestKey: id,
      role: "judge" as const,
      requesterId: owner.id,
      task,
      plan: { primary, fallback: null, effort: "low" as const },
      status: "uncertain" as const,
      attempts: [],
    })),
  );
  await admin.db
    .update(articleRuns)
    .set({
      status: "uncertain",
      context,
      nextAt: null,
      memo,
      draft: row.draft,
      editorial: newHistory(row.plan!, row.draft!, new Date()),
    })
    .where(eq(articleRuns.id, row.id));
  await service.change({ action: "resume", id: row.id });
  const [resumed] = await admin.db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  expect(resumed).toMatchObject({ status: "queued", memo });
  const [leased] = await admin.db
    .update(articleRuns)
    .set({ status: "running", nextAt: new Date(Date.now() + 300000) })
    .where(eq(articleRuns.id, row.id))
    .returning();
  const runtime = () =>
    articleProvider(
      api,
      owner,
      scope,
      vault,
      keywords,
      readEvidencePage,
      leased!,
    );
  const outage = await reviewClaims(ctx, runtime()).catch(
    (error: unknown) => error,
  );
  expect(outage).toBeInstanceOf(JudgmentUnavailable);
  expect(providerFailure(leased!, outage)).toBe(true);
  const first = tasks[0]!;
  await expect(
    runtime().model(first.step, "judge", { ...first.task, state: {} }),
  ).rejects.toBeInstanceOf(ArticleUncertain);
  await admin.db
    .update(modelExecutions)
    .set({ attempts: [unconfirmed(primary, 1, null)] })
    .where(eq(modelExecutions.requestKey, first.id));
  await expect(reviewClaims(ctx, runtime())).rejects.toBeInstanceOf(
    ArticleUncertain,
  );
  const settled = {
    ...unconfirmed(primary, 100, null),
    failure: null,
    responseId: randomUUID(),
    answers: Object.fromEntries(
      Object.entries(first.task.questions).map(([name, question]) => [
        name,
        question.type === "choice"
          ? {
              type: "choice" as const,
              choice: "none",
              confidence: 1,
              probabilities: { none: 1 },
            }
          : { type: "noul" as const, noul: name === "reasoning" ? 0.95 : 0 },
      ]),
    ),
  };
  await admin.db
    .update(modelExecutions)
    .set({ status: "completed", attempts: [settled] })
    .where(eq(modelExecutions.requestKey, tasks[0]!.id));
  for (let replay = 0; replay < 2; replay++) {
    const report = await reviewClaims(ctx, runtime());
    expect(report.claims[0]!.verdict).not.toBe("unjudged");
    expect(
      report.claims
        .slice(1)
        .every((c) => c.verdict === "unjudged" && c.confidence === 0),
    ).toBe(true);
    expect(report.issues.find((i) => i.code === "unjudged")).toMatchObject({
      severity: "block",
    });
    const detail = await service.detail(row.id);
    expect(detail.receipts).toHaveLength(tasks.length);
    expect(
      detail.receipts.find((r) => r.id === settled.responseId)?.status,
    ).toBe("complete");
  }
  const records = await admin.db
    .select()
    .from(modelExecutions)
    .where(eq(modelExecutions.projectId, scope.projectId));
  expect(records).toHaveLength(tasks.length);
  expect(records.flatMap((r) => r.attempts)).toHaveLength(1);
});

test("verification retries interrupted queries and preserves permanent SQL errors", async () => {
  const connection = openDatabase(config);
  await connection.db.execute(sql`select 1`);
  await connection.close();
  const classify = (error: unknown) => articleDatabaseFailure("verify", error);
  expect(await connection.db.execute(sql`select 1`).catch(classify)).toBe(
    "interrupted verification query",
  );
  expect(await admin.db.execute(sql`select 1/0`).catch(classify)).toBeNull();
});

test("45D · retry only the database checkpoint after a PostgreSQL statement timeout", async () => {
  const { scope } = await project("Receipt recovery");
  const row = await manuscript(scope, "course calendar");
  let attempts = 0;
  const saved = await saveReceipt(() =>
    admin.db.transaction(async (tx) => {
      attempts++;
      const [updated] = await tx
        .update(articleRuns)
        .set({ step: sql`${articleRuns.step} || ' saved'` })
        .where(eq(articleRuns.id, row.id))
        .returning({ step: articleRuns.step });
      if (attempts === 1) {
        await tx.execute(sql`set local statement_timeout = '20ms'`);
        await tx.execute(sql`select pg_sleep(0.2)`);
      }
      return updated;
    }),
  );
  expect(attempts).toBe(2);
  expect(saved?.step).toBe(row.step + " saved");
  let invalid = 0;
  await expect(
    saveReceipt(() => {
      invalid++;
      return admin.db.execute(sql`select 1/0`);
    }),
  ).rejects.toThrow();
  expect(invalid).toBe(1);
});

test("57C · direct edits bind judgments to the owner, current page, project model, facts and exact source", async () => {
  const site = await project("Owner revisions");
  const { setup, scope } = site;
  const repo = await inspect(site, 691, "/guides/{slug}", true);
  const page = { url: website(scope) + "guides/rain", path: "content/rain.md" };
  const change = {
    action: "edit" as const,
    baseSha: repo.sha,
    headSha: randomBytes(20).toString("hex"),
    id: randomUUID(),
    number: null,
    started: new Date().toISOString(),
    prior: null,
  };
  await setup.ownerPages(repo, { before: null, page });
  const next = { ...page, change };
  await setup.ownerPages(repo, { before: page, page: next });
  const source = (await setup.trackedPages())!;
  const key = ownerBinding(source, change);
  expect(ownerBinding(source, { ...change, headSha: repo.sha })).not.toBe(key);
  expect(ownerBinding(source, { ...change, baseSha: change.headSha })).not.toBe(
    key,
  );
  const original = {
    title: "Agua",
    description: "Uso del agua",
    body: `Introducción

## Cantidad

Usa agua.`,
  };
  const revised = {
    ...original,
    body: original.body + " Puede ahorrar un 60 %.",
  };
  const { questions } = editChecks(original, revised);
  expect(questions.section_1).toBeDefined();
  expect(questions.section_0).toBeUndefined();
  expect(editFailure(questions, {})).toContain("incomplete");
  const answers = Object.fromEntries(
    Object.keys(questions).map((key) => [
      key,
      { type: "noul" as const, noul: 1 },
    ]),
  );
  expect(editFailure(questions, answers)).toBeNull();
  answers.section_1!.noul = 0.2;
  expect(editFailure(questions, answers)).toContain("owner facts");
  const reviewer = setup.ownerReview(undefined, repo, next, source.editorial);
  await expect(reviewer.review(original, revised)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
  await setup.edit({ ownerFacts: ["El suministro es de 15 litros."] });
  expect(ownerBinding((await setup.trackedPages())!, change)).not.toBe(key);
  await expect(reviewer.review(original, revised)).rejects.toMatchObject({
    code: "CONTENT_CHANGED",
  });
});

test("published AI edits require the exact verified owner page, current rules and a project model", async () => {
  const site = await project("Live revision");
  const { setup, scope } = site;
  const repo = await inspect(site, 695, "/guides/{slug}", true);
  const page = {
    url: website(scope) + "guides/tides",
    path: "content/tides.md",
  };
  const queued = {
    ...page,
    rewrite: {
      id: randomUUID(),
      head: repo.sha,
      sha: randomBytes(20).toString("hex"),
      feedback: "Shorten the introduction.",
      started: new Date().toISOString(),
    },
  };
  await setup.ownerPages(repo, { before: null, page: queued });
  const source = (await setup.trackedPages())!;
  const original = {
    title: "When to swim",
    description: "Check your local conditions.",
    body: "Look up tide times before setting out. Compare high tide and low tide with the time you plan to reach the beach.",
  };
  const edit = () =>
    setup.ownerRewrite(undefined, repo, queued, source.editorial, original);
  await expect(edit()).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
  await expect(
    setup.ownerPages(repo, { before: null, page: queued }),
  ).rejects.toMatchObject(conflict);
  await setup.ownerPages(repo, { before: queued, page });
  await expect(edit()).rejects.toMatchObject(conflict);
  await setup.ownerPages(repo, { before: page, page: queued });
  await setup.edit({ houseRules: "Use metric units." });
  await expect(edit()).rejects.toMatchObject(conflict);
  expect(
    await admin.db
      .select()
      .from(modelExecutions)
      .where(eq(modelExecutions.projectId, scope.projectId)),
  ).toHaveLength(0);
});

test("57C · late owner facts withdraw approval in the queue, review and leased release", async () => {
  const { setup, service, request, detail, claim, row } = await verifiedPatch(
    693,
    true,
  );
  await service.change(request);
  const lease = await claim();
  await setup.edit({ ownerFacts: ["New courses start in July."] });
  expect((await detail()).publicationActions).not.toContain("publish");
  expect(await detail()).toMatchObject({
    review: "blocked",
    score: null,
    implementation: { status: "stale" },
  });
  expect(
    (await service.library()).articles.find((r) => r.id === row.id)?.review,
  ).toBe("blocked");
  expect(
    (await service.pending()).articles.find((r) => r.id === row.id)?.review,
  ).toBe("blocked");
  await expect(lease.build.guard()).rejects.toThrow("Owner facts changed");
});

test("57C · turning off automatic improvements cancels a leased page update and preserves explicitly requested work", async () => {
  const { service, content, request, claim, detail, row, scope } =
    await verifiedPatch(694, true);
  const settings = (improvements: boolean) =>
    content.change({
      action: "settings",
      enabled: false,
      refill: false,
      articlesPerWeek: 1,
      quietDays: [],
      improvements,
    });
  await settings(true);
  const target = website(scope) + "guides/" + row.plan!.slug;
  const improvement = {
    id: randomUUID(),
    kind: "refresh" as const,
    url: target,
    title: row.plan!.title,
    keyword: row.input.keyword,
    reason: "Refresh the existing article",
    blocked: null,
    evidence: [],
    links: [],
    related: [],
    fingerprint: "1",
  };
  const select = (automatic: boolean) =>
    admin.db
      .update(contentIdeas)
      .set({
        verification: {
          owner: owner.id,
          authorization: "",
          request: randomUUID(),
          improvement,
          automatic,
        },
      })
      .where(eq(contentIdeas.id, row.ideaId));
  await select(true);
  await admin.db
    .update(articleRuns)
    .set({
      input: { ...row.input, target, improvement },
      plan: { ...row.plan!, mode: "edit", targetUrl: target },
    })
    .where(eq(articleRuns.id, row.id));
  expect((await detail()).publicationActions).toContain("publish");
  await service.change({ ...request, autoMerge: true });
  const lease = await claim();
  await lease.build.guard();
  await settings(false);
  await expect(lease.build.guard()).rejects.toThrow("Automatic edits");
  expect((await detail()).implementation).toMatchObject({
    status: "stale",
    reason: expect.stringContaining("Automatic edits"),
  });
  await expect(lease.build.checkpoint()).rejects.toThrow("Automatic edits");
  await select(false);
  await lease.build.guard();
});

test("a scheduled page update checkpoints restored linked sections before verification", async () => {
  const { scope, service } = await project("Page sections");
  const url = website(scope);
  const snapshot = snapshotFor(url);
  const headings = ["Speak with a tutor", "Compare the schedules"];
  Object.assign(snapshot.pages[0]!, { exact: true, linkedSections: headings });
  await admin.db
    .update(inventories)
    .set({ snapshot })
    .where(eq(inventories.projectId, scope.projectId));
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(url, owner.id), enabled: true },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  const { row, authorization } = await scheduledManuscript(
    scope,
    "Study schedules",
  );
  const plan = { ...row.plan!, mode: "edit" as const, targetUrl: url };
  const draft = {
    ...row.draft!,
    markdown:
      row.draft!.markdown +
      "\n\n## Speak with a tutor\n\nAsk about timetables.",
  };
  await admin.db
    .update(articleRuns)
    .set({
      status: "queued",
      stage: "verify",
      nextAt: new Date(),
      draft,
      plan,
      editorial: newHistory(plan, draft, new Date()),
      input: { ...row.input, target: url },
      context: {
        ...row.context,
        authorization,
        previous: "scheduled",
        check: { id: randomUUID(), manual: false, refused: 0 },
        verification: {
          start: 1,
          manual: false,
          passes: 0,
          patches: 0,
          numeric: false,
        },
      },
    })
    .where(eq(articleRuns.id, row.id));
  await advance(scope);
  const result = await service.detail(row.id);
  expect(result.status).toBe("queued");
  expect(result.review).toBe("checking");
  expect(result.receipts).toEqual([]);
  expect(result.editorial?.revisions).toHaveLength(2);
  expect(result.editorial?.revisions[0]?.markdown).toBe(draft.markdown);
  expect(result.editorial?.revisions[1]?.report).toBeNull();
  const restored = result.editorial!.revisions[1]!.markdown;
  expect(restored.split("\n").filter((s) => s.startsWith("## "))).toEqual(
    headings.map((h) => "## " + h),
  );
  expect(result.publication).toBeNull();
});

test("scheduled editorial recovery reconciles an uncertain supplemental search without resubmission or release", async () => {
  const { scope, service } = await project("Automatic evidence recovery");
  const { row, authorization } = await scheduledManuscript(
    scope,
    "Speaking practice",
  );
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(website(scope), owner.id), enabled: true },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  const editorial = structuredClone(row.editorial!);
  editorial.state = "checking";
  editorial.revisions[0]!.report!.issues.push({
    severity: "block",
    code: "unsupported_claim",
    message: "Missing evidence",
    passage: "Compare each class with your scheduled hours.",
  });
  const search = randomUUID();
  const key = "review-1-recovery-serp";
  const url = "https://college.edu/timetable";
  const unread = { url, reason: "timeout" as const, why: "Timeout" };
  await admin.db
    .update(articleRuns)
    .set({
      status: "queued",
      stage: "verify",
      nextAt: new Date(),
      editorial,
      evidence: {
        ...row.evidence!,
        organic: [
          { url, title: "Classes", domain: "college.edu", position: 1 },
        ],
      },
      context: {
        ...row.context,
        authorization,
        previous: "scheduled",
        check: { id: randomUUID(), manual: false, refused: 0 },
        verification: {
          start: 1,
          manual: false,
          passes: 2,
          patches: 1,
          numeric: false,
          evidenceRepair: { phase: "research", revision: 1 },
        },
      },
      memo: {
        [key]: { search },
        [sourceReadKey("review-1", url)]: { read: { ok: false, unread } },
      },
    })
    .where(eq(articleRuns.id, row.id));
  await advance(scope);
  const waiting = await service.detail(row.id);
  expect(waiting.status).toBe("waiting");
  expect(waiting.receipts).toMatchObject([{ id: search, status: "uncertain" }]);
  await admin.db
    .update(articleRuns)
    .set({ nextAt: new Date() })
    .where(eq(articleRuns.id, row.id));
  await advance(scope);
  const [selected] = await admin.db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  expect(selected!.context.verification?.evidenceRepair).toEqual({
    phase: "read",
    revision: 1,
    urls: [url],
  });
  expect(retryArticle(selected!, false)[key]?.search).toBe(search);
  await advance(scope);
  const [saved] = await admin.db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  expect(saved!.context.verification?.evidenceRepair?.phase).toBe("rewrite");
  expect(saved!.evidence?.unread).toContainEqual(unread);
  expect(saved!.status).toBe("queued");
  expect(saved!.editorial!.state).toBe("checking");
  expect(saved!.context.publication).toBeUndefined();
  expect(saved!.memo[key]?.receipts).toEqual(waiting.receipts);
  expect(
    await admin.db
      .select({ id: keywordTasks.id })
      .from(keywordTasks)
      .where(eq(keywordTasks.projectId, scope.projectId)),
  ).toEqual([]);
  const step = "review-1-2-replan";
  const id = requestId(row.id, step);
  const primary = {
    ...defaultAutomationModel,
    version: 1,
    connectionId: randomUUID(),
  };
  await admin.db.insert(modelExecutions).values({
    ...scope,
    requestKey: id,
    requesterId: owner.id,
    role: "patcher",
    task: {
      kind: "generate",
      instructions: "Rewrite the disputed section.",
      state: {},
      format: "text",
      search: false,
      maxOutputTokens: 100,
    },
    plan: { primary, fallback: null, effort: "low" },
    status: "failed",
    attempts: [{ ...unconfirmed(primary, 200, null), failure: "unavailable" }],
  });
  const receipt = {
    id,
    step,
    provider: primary.model,
    costMicros: null,
    status: "unavailable",
  };
  await admin.db
    .update(articleRuns)
    .set({
      context: {
        ...saved!.context,
        check: null,
        previous: "review",
        verification: {
          ...saved!.context.verification!,
          parked: true,
          manual: true,
        },
      },
      memo: { ...saved!.memo, [step]: { receipts: [receipt] } },
    })
    .where(eq(articleRuns.id, row.id));
  await advance(scope);
  const [retry] = await admin.db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, row.id));
  expect(retry!.status).toBe("queued");
  expect(retry!.context.recovery?.attempts).toBe(1);
  expect(retry!.memo[step]?.retry).toBe(1);
  expect(retry!.memo[key]).toEqual(saved!.memo[key]!);
  expect(retry!.context.publication).toBeUndefined();
  expect(retry!.editorial?.state).toBe("checking");
});

test("60P · a manual owner can open one PR after review and stale policy confirmation fails", async () => {
  const { service, request, detail } = await verifiedPatch(2076, true);
  expect((await service.dashboard()).publishing?.mode).toBe("manual");
  await expect(
    service.change({ ...request, expectedMode: "merge" }),
  ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
  await expect(
    service.change({ ...request, expectedMode: "manual", autoMerge: true }),
  ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
  expect((await detail()).publication).toBeNull();
  await service.change({ ...request, expectedMode: "manual" });
  const queued = await detail();
  expect(queued.publication?.autoMerge).toBe(false);
  expect((await service.dashboard()).publishing?.mode).toBe("manual");
  await expect(
    service.change({ ...request, expectedMode: "manual" }),
  ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
  expect((await detail()).publication?.id).toBe(queued.publication?.id);
});
