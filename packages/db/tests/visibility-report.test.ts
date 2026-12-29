import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  authSchema,
  checkService,
  libraryService,
  reportService,
  siteService,
  workspaceService,
} from "../src";
import { availableIdea, promoteReserve, readIdeas } from "../src/content-store";
import { required, tenant } from "../src/tenant";
import { inventory } from "./inventory-fixture";
import { reportFixture } from "./report-data";

const { api, owner, questions, catalog, store, targetUrl, market, rival } =
  reportFixture;
const actor = {
  id: randomUUID(),
  name: "Reports",
  email: randomUUID() + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
const date = (days: number, hour: number) =>
  new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) +
  "T" +
  String(hour).padStart(2, "0") +
  ":00:00Z";
const query = { market, days: "7", target: "nano-search" } as const;
const root = new URL(targetUrl).origin + "/";

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await owner.db
    .delete(authSchema.user)
    .where(eq(authSchema.user.id, actor.id));
  await Promise.all([api.close(), owner.close()]);
});

async function setup() {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Visibility")).id;
  const projectId = (await agency.createProject(workspaceId, "Accounting")).id;
  const scope = { workspaceId, projectId };
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Books",
    targetUrl,
    questions,
    ["Apple"],
  );
  const service = reportService(api, actor, workspaceId, projectId);
  const library = libraryService(api, actor, workspaceId, projectId);
  const checks = checkService(api, actor, workspaceId, projectId, undefined);
  return { scope, service, set, library, checks };
}

test("saved answers reproduce the worked example and separate ambiguous, missing and absent evidence", async () => {
  const { scope, set, service } = await setup();
  const date1 = date(1, 12);
  const base = { date: date1, prompt: 0 };
  await store(actor, scope, set, query.target, market, [
    {
      ...base,
      text: "Acme supports invoices. Acme exports files.",
      citations: [targetUrl + "?utm_source=test"],
      recommend: true,
    },
    {
      ...base,
      text: "Acme supports freelancers.",
      citations: [root + "pricing"],
    },
    {
      ...base,
      text: "Orbit processes reports. Orbit handles payouts.",
      citations: ["https://orbit.invalid/"],
    },
    {
      ...base,
      text: "Apple",
      capture: { searchRan: null },
      citations: [targetUrl],
    },
    { ...base, text: "", outcome: "failed" },
  ]);
  const result = await service.visibility(query);
  expect(result.metrics).toMatchObject({
    scheduled: 5,
    eligible: 4,
    collection: { numerator: 4, denominator: 5 },
    mentionRate: { numerator: 2, denominator: 4 },
    citationCoverage: { numerator: 3, denominator: 4 },
    ownedPage: { numerator: 2, denominator: 3 },
    exactPage: { numerator: 1, denominator: 3 },
    shareOfVoice: { numerator: 3, denominator: 5 },
    judgmentCoverage: { numerator: 1, denominator: 2 },
  });
  expect(result.samples.find((s) => s.ambiguous)).toMatchObject({
    mentions: 0,
    citations: false,
    pages: [],
    owned: false,
  });
  expect(result.samples.find((s) => s.owned && !s.exact)?.pages[0]?.url).toBe(
    root + "pricing",
  );
  await store(actor, scope, set, "google-overview", market, [
    { ...base, text: "Acme" },
    { ...base, text: "Acme" },
    { ...base, text: "Acme" },
    { ...base, prompt: 1, text: "No clear answer." },
    { ...base, prompt: 2, text: "", outcome: "no_overview" },
  ]);
  const separate = await service.visibility({
    ...query,
    target: "google-overview",
  });
  expect(separate.metrics).toMatchObject({
    collection: { numerator: 5, denominator: 5 },
    mentionRate: { value: 0.75 },
    topicScore: { value: 0.5 },
    overview: { numerator: 4, denominator: 5 },
    ownedPage: { numerator: 0, denominator: 4 },
  });
  expect(
    separate.samples.find((s) => s.outcome === "no_overview"),
  ).toMatchObject({
    answered: false,
    excluded: "no_overview",
    citations: false,
  });
  expect(separate.samples.find((s) => s.mentions > 0)?.pages).toEqual([]);
  await store(actor, scope, set, "nano", market, [
    {
      ...base,
      text: "No brands were identified.",
      capture: { searchRan: false, citationsComplete: null },
    },
  ]);
  const unnamed = await service.visibility({ ...query, target: "nano" });
  expect(unnamed.metrics.shareOfVoice).toMatchObject({
    value: null,
    denominator: 0,
  });
  expect(unnamed.metrics.mentionRate).toMatchObject({
    value: 0,
    denominator: 1,
  });
  expect(unnamed.metrics.ownedPage).toMatchObject({
    value: null,
    denominator: 0,
  });
  expect(unnamed.gaps).toEqual([]);
}, 30000);

test("two separate rival runs support one decision each and replay never approves a suggestion", async () => {
  const { scope, set, service, checks } = await setup();
  const { workspaceId, projectId } = scope;
  const site = siteService(api, actor, workspaceId, projectId);
  await site.issue({ method: "dns", hostname: new URL(targetUrl).hostname });
  await owner.db.execute(
    sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`,
  );
  const scan = inventory();
  scan.url = root;
  const page = required(scan.pages[0]);
  page.url = targetUrl;
  page.canonical = targetUrl;
  await owner.db
    .execute(sql`insert into site_inventories(workspace_id,project_id,url,exclusions,snapshot)
    values(${workspaceId},${projectId},${root},'[]',${JSON.stringify(scan)}::jsonb)
    on conflict(workspace_id,project_id) do update set snapshot=excluded.snapshot`);
  const round = async (days: number) => {
    const common = { run: randomUUID(), date: date(days, 12) };
    await store(actor, scope, set, query.target, market, [
      { ...common, prompt: 0, text: "Orbit handles bookkeeping." },
      { ...common, prompt: 0, text: "Orbit handles bookkeeping." },
      {
        ...common,
        prompt: 1,
        text: "Acme supports imports.",
        citations: ["https://orbit.invalid/guide"],
      },
      {
        ...common,
        prompt: 2,
        text: "No clear answer.",
        citations: ["https://orbit.invalid/guide"],
        capture: { citationsComplete: false },
      },
    ]);
  };
  await round(3);
  await store(actor, scope, set, "nano", market, [
    {
      run: randomUUID(),
      date: date(3, 13),
      prompt: 0,
      text: "Orbit handles bookkeeping.",
    },
  ]);
  expect((await service.visibility(query)).gaps).toEqual([]);
  await round(2);
  const { gaps } = await service.visibility(query);
  expect(gaps).toHaveLength(2);
  const other = await service.visibility({ ...query, target: "nano" });
  expect(other.samples).toHaveLength(1);
  expect(other.gaps.map((g) => g.id)).toEqual(gaps.map((g) => g.id));
  expect(other.gapSamples?.map((s) => s.checkId).sort()).toEqual(
    gaps.flatMap((g) => g.checks).sort(),
  );
  const mention = required(gaps.find((g) => g.signals.includes("mention")));
  const citation = required(gaps.find((g) => g.signals.includes("citation")));
  expect(mention.stage).toBe("monitoring");
  expect(citation.stage).toBe("waiting");
  expect(gaps.every((g) => g.action === "No action")).toBeTrue();
  expect(mention.url).toBe(targetUrl);
  expect(mention.reason).toContain("Orbit");
  expect(mention.checks).toHaveLength(4);
  const details = await Promise.all(
    mention.checks.map((id) => checks.detail(id)),
  );
  expect(
    details.every((d) => d.answer?.text === "Orbit handles bookkeeping."),
  ).toBeTrue();
  expect(new Set(details.map((d) => d.createdAt)).size).toBe(2);
  const dismiss = {
    query,
    id: mention.id,
    version: mention.version,
    action: "dismiss" as const,
  };
  const queue = {
    query,
    id: citation.id,
    version: citation.version,
    action: "queue" as const,
  };
  expect((await service.decide(dismiss)).status).toBe("rejected");
  await expect(service.decide(queue)).rejects.toMatchObject({
    code: "REQUEST_CONFLICT",
  });
  await round(1);
  expect((await service.decide(dismiss)).status).toBe("rejected");
  await expect(service.decide(queue)).rejects.toMatchObject({
    code: "STALE_REVISION",
  });
  expect((await service.decide({ ...dismiss, action: "queue" })).status).toBe(
    "rejected",
  );
  const next = await service.visibility(query);
  expect(next.gaps).toHaveLength(2);
  expect(next.gaps.find((g) => g.id === mention.id)?.status).toBe("rejected");
  expect(next.gaps.find((g) => g.id === citation.id)?.stage).toBe("waiting");
  await tenant(api, actor).scoped(
    workspaceId,
    projectId,
    "write",
    async (tx) => {
      const ideas = await readIdeas(tx, scope, root);
      expect(ideas).toHaveLength(0);
      expect(ideas.every((i) => !availableIdea(i, []))).toBeTrue();
      expect(
        await promoteReserve(tx, scope, root, ideas, 3, [], new Date()),
      ).toBe(0);
    },
  );
}, 30000);

test("four matched questions are insufficient and a fifth enables a paired interval", async () => {
  const { scope, set, service } = await setup();
  const prompts = [0, 1, 2, 4, 5];
  const baseline = prompts.map((prompt) => ({
    prompt,
    date: date(8, 8),
    text: "No clear result.",
  }));
  const current = prompts.map((prompt) => ({
    prompt,
    date: date(1, 8),
    text: "Acme",
  }));
  await store(actor, scope, set, query.target, market, [
    ...baseline,
    ...current.slice(0, 4),
  ]);
  const initial = await service.visibility(query);
  expect(initial.trend).toMatchObject({
    matchedQuestions: 4,
    insufficient: true,
    interval: null,
    excludedPrevious: 1,
  });
  await store(actor, scope, set, query.target, market, current.slice(4));
  const full = await service.visibility(query);
  expect(full.trend).toMatchObject({
    matchedQuestions: 5,
    insufficient: false,
    interval: [100, 100],
    changePoints: 100,
    excludedPrevious: 0,
  });
}, 30000);

test("question edits, market changes, channel changes and new rivals exclude old samples", async () => {
  const { scope, set, service, library } = await setup();
  const now = date(1, 10);
  await store(
    actor,
    scope,
    set,
    query.target,
    market,
    [0, 1, 2, 4, 5].map((prompt) => ({
      prompt,
      date: date(8, 8),
      text: "Orbit",
    })),
  );
  await store(actor, scope, set, "google-overview", market, [
    { prompt: 4, date: now, text: "Acme" },
  ]);
  const edit = async (
    prompt: number,
    change: { text?: string; targetUrl?: string; market?: string },
  ) => {
    const previous = required(
      set.questions.find((q) => q.text === questions[prompt]),
    );
    const { id, status, kind, ...values } = previous;
    expect(status).toBe("approved");
    expect(kind).toBe("discovery");
    return library.edit(id, { ...values, ...change });
  };
  const wording = "What bookkeeping tools suit freelancers?";
  const items = [
    await edit(0, { text: wording }),
    await edit(1, { targetUrl: root + "plans" }),
    await edit(2, { market: "Canada" }),
  ];
  await library.review({ items, status: "approved" });
  const changed = await library.freeze();
  await store(actor, scope, changed, query.target, market, [
    { prompt: 0, date: now, wording, text: "Acme" },
    { prompt: 1, date: now, text: "Acme" },
  ]);
  await store(actor, scope, changed, query.target, "Canada", [
    { prompt: 2, date: now, text: "Acme" },
  ]);
  await library.saveRival(null, rival("Juniper"));
  await store(actor, scope, await library.freeze(), query.target, market, [
    { prompt: 5, date: now, text: "Acme" },
  ]);
  const main = await service.visibility(query);
  expect(main.trend).toMatchObject({
    matchedQuestions: 0,
    excludedPrevious: 5,
    excludedCurrent: 3,
    changePoints: null,
    reasons: { wording: 2, ownership: 2, rivals: 2, unmatched: 2 },
  });
  expect(main.samples).toHaveLength(3);
  for (const selected of [
    { ...query, target: "google-overview" },
    { ...query, market: "Canada" },
  ]) {
    const result = await service.visibility(selected);
    expect(result.samples).toHaveLength(1);
    expect(result.trend).toMatchObject({
      matchedQuestions: 0,
      excludedCurrent: 1,
      excludedPrevious: 0,
      changePoints: null,
    });
  }
}, 30000);

test("citation reports preserve titles and only aggregate app evidence from the same cohort", async () => {
  const { scope, set, service, library } = await setup();
  const other = await setup();
  const search = {
    ...query,
    market: "United States",
    kind: "discovery",
    track: "monitoring",
  } as const;
  const sample = { date: date(1, 12), prompt: 0, text: "Orbit" };
  const external = "https://orbit.invalid/features";
  const original = external + "?utm_campaign=accounting";
  const excluded = { ...sample, citations: ["https://unrelated.invalid/"] };
  await store(actor, scope, set, search.target, search.market, [excluded]);
  await store(actor, scope, set, "google-mode", search.market, [
    {
      ...sample,
      citations: [original, external],
      returned: excluded.citations,
    },
    { ...excluded, prompt: 3 },
    { ...excluded, date: date(8, 12) },
  ]);
  await store(actor, scope, set, "google-mode", market, [excluded]);
  await store(actor, other.scope, other.set, "google-mode", search.market, [
    excluded,
  ]);
  await store(actor, scope, set, "google-overview", search.market, [
    { ...sample, date: date(1, 14), text: "Acme", citations: [targetUrl] },
    { ...excluded, capture: { citationsComplete: null } },
  ]);
  const { revision, catalog, suggestions } = await library.visibilitySetup();
  const experiment = await library.saveVisibilitySet({
    company: catalog.company,
    brandNames: required(catalog.brandNames),
    competitors: catalog.competitors,
    revision,
    track: "experiment",
    questions: [{ ...required(suggestions[0]), text: required(questions[0]) }],
  });
  await store(actor, scope, experiment, "app", search.market, [excluded]);

  await store(actor, scope, set, "claude-response", search.market, [
    { ...sample, citations: ["https://example.org/claude"] },
  ]);
  await store(actor, scope, set, "perplexity-response", search.market, [
    { ...sample, citations: ["https://example.org/sonar"] },
  ]);
  const standard = await service.visibility(search);
  expect(standard.sourceReport).toBeUndefined();
  expect(standard.sourceSamples).toBeUndefined();
  const selected = await service.visibility({ ...search, sources: "selected" });
  expect(selected.sourceSamples).toBeUndefined();
  expect(selected.sourceReport?.citations).toHaveLength(1);
  expect(selected.sourceReport?.citations[0]).toMatchObject({
    channel: "api",
    checkId: standard.samples[0]?.checkId,
    page: excluded.citations[0],
  });
  const grouped = await service.visibility({
    ...search,
    sources: "dataforseo",
  });
  expect(grouped.sourceSamples).toHaveLength(5);
  expect(grouped.sourceReport?.citations).toHaveLength(4);
  expect(
    grouped.sourceSamples?.every((sample) => sample.supplier === "dataforseo"),
  ).toBeTrue();
  expect(
    grouped.sourceReport?.citations.filter((row) => row.channel === "api"),
  ).toHaveLength(2);
  const apps = await service.visibility({ ...search, sources: "apps" });
  const { sourceReport, sourceSamples, ...same } = apps;
  expect(same).toEqual(standard);
  expect(sourceSamples).toHaveLength(3);
  expect(sourceReport?.company).toBe("Acme");
  expect(sourceReport?.citations).toHaveLength(2);
  expect(sourceReport?.citations).toMatchObject([
    { owned: true, page: targetUrl, mentioned: true },
    {
      owned: false,
      page: external,
      originalUrl: original,
      title: "Accounting",
      rivals: ["Orbit"],
      rivalDomains: ["Orbit"],
    },
  ]);
  for (const row of sourceReport!.citations) {
    const result = sourceSamples!.find((s) => s.checkId === row.checkId);
    expect(result).toMatchObject({
      channel: "app",
      assistant: row.assistant,
      citations: true,
    });
  }
  const single = await service.visibility({
    ...search,
    target: "google-mode",
    sources: "selected",
  });
  expect(single.sourceReport?.citations).toEqual([sourceReport!.citations[1]!]);
});
