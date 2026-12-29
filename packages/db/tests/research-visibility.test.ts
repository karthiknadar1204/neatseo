import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  defaultAutomationModel,
  defaultUtilityModel,
  modelTask,
} from "@repo/contracts";
import { eq } from "drizzle-orm";
import {
  articleService,
  authSchema,
  libraryService,
  workspaceService,
} from "../src";
import { enqueueArticle } from "../src/article-input";
import { readReviews, saveReview } from "../src/citation-store";
import { contentState } from "../src/content-view";
import {
  analysisVersions,
  articleRuns,
  contentIdeas,
  researchRuns,
  siteProfiles,
} from "../src/schema";
import {
  keywordProposalTask,
  proposalStrength,
  seedProposalTask,
} from "../src/research-choices-model";
import { selectRanked } from "../src/research-choices-math";
import { researchService } from "../src/research-service";
import { researchSite } from "../src/research-site";
import { required, tenant } from "../src/tenant";
import {
  relatedInsights,
  visibilityInsights,
} from "../src/visibility-intelligence";
import { projectCredential } from "./project-credential";
import { reportFixture } from "./report-data";

const { api, owner, citationGaps, questions, targetUrl } = reportFixture;
const actor = {
  id: randomUUID(),
  name: "Researcher",
  email: randomUUID() + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
const { scoped } = tenant(api, actor);
const site = new URL(targetUrl).origin + "/";
const keyword = "reconcile transactions";
const question = required(questions[1]);

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await owner.db
    .delete(authSchema.user)
    .where(eq(authSchema.user.id, actor.id));
  await Promise.all([api.close(), owner.close()]);
});

test("keyword research and the ordinary draft share relevant visibility questions without approving the proposed edit", async () => {
  const scope = await citationGaps(actor, "proposals");
  const { workspaceId, projectId } = scope;
  const vault = randomBytes(32).toString("base64");
  for (const supplier of new Set([
    "dataforseo",
    defaultAutomationModel.supplier,
    defaultUtilityModel.supplier,
  ] as const))
    await projectCredential(
      api,
      actor,
      workspaceId,
      projectId,
      supplier,
      vault,
    );

  const service = researchService(api, actor, scope, vault);
  const id = randomUUID();
  await service.run({
    id,
    policy: "default",
    shadow: false,
    ignoreDead: false,
  });
  const [run] = await owner.db
    .select()
    .from(researchRuns)
    .where(eq(researchRuns.id, id));
  const input = required(run).input;
  const visibility = required(input.visibility);
  expect(visibility.map((v) => v.question).sort()).toEqual(
    questions.slice(0, 2).sort(),
  );
  const report = await service.dashboard(id);
  expect(report.runs[0]?.visibility).toEqual(visibility);
  const insights = relatedInsights(visibility, keyword);
  expect(insights).toHaveLength(1);
  const signal = required(insights[0]);
  expect(signal.question).toBe(question);
  expect(signal.checks).toHaveLength(2);
  expect(signal.signals).toEqual(["citation"]);
  expect(signal.omission).toBe("The guide omits partial payments.");
  expect(relatedInsights(visibility, "reset software passwords")).toBeEmpty();
  expect(relatedInsights(undefined, keyword)).toBeEmpty();
  const source = {
    ...input,
    dead: new Set(input.dead),
    strength: proposalStrength(null, input.lastRating, input.indexedCount),
  };
  for (const task of [
    keywordProposalTask(source, 12),
    seedProposalTask(source, { seeds: [], failed: [] }),
  ]) {
    const state = JSON.stringify(modelTask.parse(task).state);
    expect(state).toContain(signal.omission!);
    expect(state).not.toContain(signal.id);
    expect(state).not.toContain(required(signal.checks[0]));
    expect(state).not.toContain("Orbit tracks invoices for freelancers.");
    expect(state).not.toContain("https://orbit.invalid/guide");
  }
  const candidates = ["expense approvals", keyword].map((keyword) => ({
    keyword,
    volume: 100,
    kd: 14,
    cluster: null,
  }));
  const policy = {
    blockedTopics: [],
    takenKeywords: new Set<string>(),
    existingTexts: [],
    visibility,
  };
  const limits = {
    needed: 1,
    visibleNeeded: 1,
    young: false,
    open: [],
    policy,
  };
  expect(
    selectRanked(candidates, {
      ...limits,
      policy: { ...policy, visibility: [] },
    })[0]?.keyword,
  ).toBe("expense approvals");
  expect(selectRanked(candidates, limits)[0]?.keyword).toBe(keyword);
  expect(
    selectRanked(candidates, {
      ...limits,
      policy: {
        ...policy,
        priority: { kind: "product", text: "expense approvals" },
      },
    })[0]?.keyword,
  ).toBe("expense approvals");
  expect(
    selectRanked(candidates, {
      ...limits,
      policy: { ...policy, blockedTopics: [keyword] },
    }).find((c) => c.status === "approved")?.keyword,
  ).toBe("expense approvals");

  const articleId = await scoped(
    workspaceId,
    projectId,
    "write",
    async (tx) => {
      const [idea] = await tx
        .insert(contentIdeas)
        .values({
          ...scope,
          site,
          keyword,
          title: "Reconcile transactions in a ledger",
          source: "discovery",
          status: "scheduled",
          startedAt: new Date(),
        })
        .returning();
      const state = await contentState(
        tx,
        scope,
        actor.id,
        vault,
        new Date(),
        null,
      );
      return enqueueArticle(tx, state, required(idea), null);
    },
  );
  const [article] = await owner.db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, articleId));
  const brief = required(article).input;
  expect(brief.visibility).toEqual(insights);
  expect(brief.target).toBeNull();
  expect(brief.citation).toBeUndefined();
  expect(brief.improvement).toBeUndefined();
  expect(brief.ownerFacts).not.toContain(signal.omission!);
  expect(
    (await articleService(api, actor, scope, vault).detail(articleId)).focus
      ?.visibility,
  ).toEqual(insights);
  await scoped(workspaceId, projectId, "read", async (tx) => {
    const proposals = await readReviews(tx, scope, site);
    expect(proposals.map((p) => p.stage)).toEqual(["review", "review"]);
    expect(proposals.some((p) => p.ideaId)).toBeFalse();
  });
}, 15000);

test("historical answers work before a diagnosis, respect project isolation and stop contributing when questions are archived", async () => {
  const scope = await citationGaps(actor, undefined);
  const { workspaceId, projectId } = scope;
  const workspaces = workspaceService(api, actor);
  const sibling = (await workspaces.createWorkspace("Another project")).id;
  const project = await workspaces.createProject(sibling, "Accounting");
  const otherScope = { workspaceId: sibling, projectId: project.id };
  await reportFixture.catalog(
    actor,
    otherScope,
    "Acme",
    "Books",
    targetUrl,
    questions.slice(0, 3),
  );
  const [profile] = await owner.db
    .select()
    .from(siteProfiles)
    .where(eq(siteProfiles.projectId, project.id));
  const empty = await scoped(sibling, project.id, "read", (tx) =>
    visibilityInsights(
      tx,
      otherScope,
      required(profile),
      { country: "IN", language: "en" },
      [],
    ),
  );
  expect(empty).toBeEmpty();
  await owner.db
    .update(analysisVersions)
    .set({ citationReview: { stage: "scanned" } })
    .where(eq(analysisVersions.projectId, projectId));
  const read = () =>
    scoped(workspaceId, projectId, "read", async (tx) => {
      const { site, market } = await researchSite(tx, scope);
      const verified = required(site);
      expect(
        await visibilityInsights(
          tx,
          scope,
          { ...verified, hostname: "other.invalid" },
          market,
          [],
        ),
      ).toBeEmpty();
      return visibilityInsights(tx, scope, verified, market, []);
    });
  const leads = await read();
  expect(leads.flatMap((lead) => lead.signals).sort()).toEqual([
    "citation",
    "wrong-page",
  ]);
  expect(leads.every((lead) => !lead.omission)).toBeTrue();
  const library = libraryService(api, actor, workspaceId, projectId);
  await library.review({ items: await library.prompts(), status: "archived" });
  expect(await read()).toBeEmpty();
}, 15000);

test("unrelated markets, blocked topics, inactive decisions and superseded findings stay out of research", async () => {
  const scope = await citationGaps(actor, undefined);
  const { workspaceId, projectId } = scope;
  await scoped(workspaceId, projectId, "write", async (tx) => {
    const { site: verified, market } = await researchSite(tx, scope);
    const read = (
      country: typeof market.country,
      language: string,
      blocked: string[],
    ) =>
      visibilityInsights(
        tx,
        scope,
        required(verified),
        { country, language },
        blocked,
      );
    expect(await read(market.country, "en", [])).toHaveLength(2);
    expect(await read("US", "en", [])).toBeEmpty();
    expect(await read(market.country, "hi", [])).toBeEmpty();
    expect(
      await read(market.country, "en", ["freelancers", keyword]),
    ).toBeEmpty();
    const proposals = await readReviews(tx, scope, site);
    const first = required(proposals[0]),
      second = required(proposals[1]);
    await saveReview(tx, scope, {
      ...first,
      stage: "dismissed",
      status: "rejected",
    });
    await saveReview(tx, scope, {
      ...second,
      stage: "monitoring",
      status: "monitoring",
    });
    expect(await read(market.country, "en", [])).toBeEmpty();
    await saveReview(tx, scope, {
      ...first,
      stage: "approved",
      status: "approved",
      ideaId: randomUUID(),
    });
    await saveReview(tx, scope, { ...second, stage: "stale" });
    expect(await read(market.country, "en", [])).toBeEmpty();
  });
}, 15000);
