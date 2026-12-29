import { recordCitationRelease } from "../src/publication-live";
import { citationProjects, prepareCitations } from "../src/citation-jobs";
import { readReviews, reviewFor, saveReview } from "../src/citation-store";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  citationPageKey,
  type CitationBaseline,
  type ReportRecord,
  type VisibilitySample,
} from "@repo/contracts";
import { eq, sql } from "drizzle-orm";
import {
  authSchema,
  checkService,
  reportService,
  siteService,
  workspaceService,
} from "../src";
import { citationPairs } from "../src/citation-pairs";
import {
  citationChange,
  citationResults,
  freezeCitationBaseline,
} from "../src/citation-results";
import { reportDays } from "../src/report-records";
import { required, tenant } from "../src/tenant";
import { projectCredential } from "./project-credential";
import { reportFixture } from "./report-data";

const { api, owner, store, questions, catalog, market, targetUrl } =
  reportFixture;
const actor = {
  id: randomUUID(),
  name: "Citation improvements",
  email: randomUUID() + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
const day = 86400000;
const rival = "https://orbit.invalid/guide";
const target = "nano-search";
const agency = workspaceService(api, actor);
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await owner.db
    .delete(authSchema.user)
    .where(eq(authSchema.user.id, actor.id));
  await Promise.all([api.close(), owner.close()]);
});

async function setup(existing?: { workspaceId: string; url: string }) {
  const workspaceId =
    existing?.workspaceId ?? (await agency.createWorkspace("Citation")).id;
  const projectId = (await agency.createProject(workspaceId, "Accounting")).id;
  const scope = { workspaceId, projectId };
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Books",
    existing?.url ?? targetUrl,
    questions,
  );
  const reports = reportService(api, actor, workspaceId, projectId);
  const scoped = tenant(api, actor).scoped;
  const release = {
    at: new Date(Date.now() - 31 * day).toISOString(),
    url: targetUrl,
    created: false,
    rolledBack: false,
  };
  const date = (offset: number) =>
    new Date(Date.parse(release.at) + offset * day).toISOString();
  const measured = (rows: Parameters<typeof store>[5]) =>
    store(actor, scope, set, target, market, rows);
  const data = async () => {
    const report = await reports.visibility({
      days: "90",
      target,
      market,
      kind: "discovery",
    });
    const samples = new Map(report.samples.map((s) => [s.checkId, s]));
    const days = await scoped(workspaceId, projectId, "read", (tx) =>
      reportDays(
        tx,
        scope,
        {
          from: date(-28).slice(0, 10),
          to: date(31).slice(0, 10),
          timeZone: "UTC",
        },
        false,
        () => {},
      ),
    );
    const rows = days
      .flatMap((d) => d.records)
      .filter((r) => samples.has(r.checkId));
    return { samples, rows, pairs: citationPairs(rows, samples) };
  };
  const measure = (baseline: CitationBaseline, cohort?: CitationBaseline[]) =>
    scoped(workspaceId, projectId, "read", (tx) =>
      citationResults(tx, scope, baseline, release, cohort),
    );
  return { scope, set, release, date, measured, data, measure, scoped };
}

test("Repeated signals require two independent, comparable and consistent monitoring runs", async () => {
  const { date, measured, data } = await setup();
  const examples = [-20, -10].flatMap((offset) => {
    const run = randomUUID();
    const base = { date: date(offset), run };
    return [
      {
        ...base,
        prompt: 0,
        text: "Orbit offers invoicing.",
        citations: [rival],
      },
      {
        ...base,
        prompt: 1,
        text: "No direct answer.",
        citations: [new URL(targetUrl).origin],
      },
      {
        ...base,
        prompt: 2,
        text: "No direct answer.",
        citations: [rival],
        capture: { citationsComplete: false },
      },
      {
        ...base,
        prompt: 4,
        text: "Orbit offers invoicing.",
        returned: [rival],
      },
      {
        ...base,
        prompt: 5,
        text: "Orbit offers invoicing.",
        citations: [rival],
      },
      {
        ...base,
        prompt: 5,
        text: "Acme offers invoicing.",
        citations: [targetUrl],
      },
    ];
  });
  await measured(examples);
  const { pairs, rows, samples } = await data();
  expect(pairs).toHaveLength(3);
  const both = required(
    pairs.find((p) => p.baseline.question === questions[0]),
  );
  expect(both.signals).toEqual(["mention", "citation"]);
  expect(both.competitors).toEqual(["Orbit"]);
  expect(both.rows.map((r) => r.run)).toEqual([
    examples.at(-1)!.run,
    examples[0]!.run,
  ]);
  expect(
    both.baseline.observations.every(
      (a) => a.answerId && a.analysisRevision === 1,
    ),
  ).toBeTrue();
  expect(
    pairs.find((p) => p.baseline.question === questions[1])?.signals,
  ).toEqual(["wrong-page"]);
  expect(
    pairs.find((p) => p.baseline.question === questions[4])?.signals,
  ).toEqual(["mention"]);
  const originals = rows.filter((r) => r.promptId === both.baseline.promptId);
  const first = originals[0]!,
    second = originals[1]!;
  expect(citationPairs([first, first], samples)).toEqual([]);
  for (const change of [
    { revision: second.revision + 1 },
    { question: "Different wording?" },
    { model: "Changed" },
    { market: "Another market" },
    { track: "experiment" as const },
    { login: "different" },
    { search: false },
    { language: "es" },
    { rule: "revised" },
    { targetUrl: null },
    { rivals: [] },
  ] satisfies Partial<ReportRecord>[]) {
    expect(citationPairs([first, { ...second, ...change }], samples)).toEqual(
      [],
    );
  }
  const ambiguous = new Map<string, VisibilitySample>(samples);
  ambiguous.set(first.checkId, {
    ...required(samples.get(first.checkId)),
    ambiguous: 1,
  });
  expect(citationPairs(originals, ambiguous)).toEqual([]);
  expect(citationPairs([...rows, ...rows], samples)).toEqual(pairs);
});

test("Verified releases preserve the 28-day baseline and compare exact targets by matched question", async () => {
  const { scope, scoped, release, date, data, measure, measured } =
    await setup();
  const ids = [0, 1, 2, 4, 5];
  const group = (offset: number, citations: string[]) =>
    ids.map((prompt) => ({
      prompt,
      date: date(offset),
      text: "Orbit offers invoicing.",
      citations,
    }));
  await measured([-27, -20, -13, -6].flatMap((d) => group(d, [rival])));
  const { pairs } = await data();
  expect(pairs).toHaveLength(5);
  const baselines = await scoped(
    scope.workspaceId,
    scope.projectId,
    "read",
    async (tx) => {
      const saved: CitationBaseline[] = [];
      for (const pair of pairs)
        saved.push(
          await freezeCitationBaseline(tx, scope, pair.baseline, release),
        );
      return saved;
    },
  );
  const first = required(baselines.find((b) => b.question === questions[0]));
  expect(first.frozen?.eligible).toBe(4);
  const noData = await measure(first);
  expect(noData.after?.pageRate).toBeNull();
  expect(noData.page.changePoints).toBeNull();
  const page =
    "https://www.reports.invalid/Accounting/?utm_source=agent#section";
  expect(citationPageKey(page)).toBe(
    citationPageKey("reports.invalid/accounting"),
  );
  expect(citationPageKey("not a url")).toBeNull();
  await measured([
    ...group(0, [page, targetUrl]),
    ...group(8, [new URL(targetUrl).origin]),
    ...group(15, [rival]),
    ...group(22, [targetUrl + "?utm_source=test", targetUrl]),
    ...group(23, []),
    ...group(24, [rival]).map((r) => ({
      ...r,
      capture: { citationsComplete: false },
    })),
    ...group(28, [rival]),
  ]);
  const measurement = await measure(first);
  expect(measurement.before).toEqual(first.frozen!);
  expect(measurement.before).toMatchObject({
    page: 0,
    pageRate: 0,
    site: 0,
    siteRate: 0,
    eligible: 4,
    weeks: 4,
  });
  expect(measurement.after).toMatchObject({
    page: 2,
    pageRate: 40,
    site: 3,
    siteRate: 60,
    eligible: 5,
    weeks: 4,
  });
  expect(measurement.after?.answers).toHaveLength(6);
  expect(measurement.after?.answers.filter((a) => !a.eligible)).toHaveLength(1);
  expect(measurement.firstCitationAt).toEqual(release.at);
  expect(measurement.page).toMatchObject({
    status: "insufficient",
    changePoints: 40,
    interval: null,
  });
  expect(measurement.site).toMatchObject({
    status: "insufficient",
    changePoints: 60,
    interval: null,
  });
  const four = await measure(baselines[0]!, baselines.slice(0, 4));
  expect(four.page).toMatchObject({
    status: "insufficient",
    matchedQuestions: 4,
  });
  const five = await measure(first, baselines);
  expect(five.page).toMatchObject({
    status: "improved",
    matchedQuestions: 5,
    changePoints: 40,
    interval: [40, 40],
  });
  expect(five.site).toMatchObject({
    status: "improved",
    matchedQuestions: 5,
    changePoints: 60,
    interval: [60, 60],
  });
  const missing = baselines.map((b) => ({
    promptId: b.promptId,
    before: b.frozen!,
    after: measurement.after!,
  }));
  missing[2]!.after = { ...measurement.after!, weeks: 3 };
  expect(citationChange(missing, "site", false, false).interval).toBeNull();
  release.rolledBack = true;
  expect((await measure(first, baselines)).site.status).toBe("invalid");
  release.rolledBack = false;
  release.created = true;
  const newPage = await measure(pairs[0]!.baseline);
  expect(newPage.before?.pageRate).toBeNull();
  expect(newPage.page.changePoints).toBeNull();
  expect(newPage.site.changePoints).toBe(60);
  expect(newPage.after?.pageRate).toBe(40);
  const other = randomUUID();
  await owner.db
    .execute(sql`insert into content_ideas(workspace_id,project_id,id,site,title,keyword,source,status)
    values(${scope.workspaceId},${scope.projectId},${other},${new URL(targetUrl).origin},'Accounting','bookkeeping','owner','published')`);
  const context = {
    publication: { live: { url: targetUrl, verifiedAt: date(9) } },
  };
  await owner.db
    .execute(sql`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,draft)
    values(${randomUUID()},${scope.workspaceId},${scope.projectId},${other},${actor.id},${JSON.stringify(context)}::jsonb,'{}','{}','completed','verify','Verified','{}')`);
  const competing = await measure(first, baselines);
  expect(competing.overlapping).toBeTrue();
  expect(competing.site.status).toBe("invalid");
}, 30000);

test("One-time follow-up approval quotes and enqueues only the original question and respects matching schedules", async () => {
  const { scope, set, release, date, data, measure, measured } = await setup();
  const { workspaceId: w, projectId: p } = scope;
  await measured(
    [-3, -2].map((offset) => ({
      prompt: 0,
      date: date(offset),
      text: "Orbit offers invoicing.",
      citations: [rival],
    })),
  );
  const { pairs } = await data();
  const baseline = required(pairs[0]).baseline;
  release.at = new Date().toISOString();
  expect((await measure(baseline)).hold).toContain("connection");
  const vault = randomBytes(32).toString("base64");
  const credentials = await projectCredential(
    api,
    actor,
    w,
    p,
    "openai",
    vault,
  );
  const service = checkService(api, actor, w, p, vault);
  const sample = baseline.observations[0]!;
  await owner.db.execute(
    sql`update spend_quotes set data=jsonb_set(data,'{plan,connectionId}',to_jsonb(${credentials.id}::text)) where id=(select quote_id from checks where id=${sample.checkId})`,
  );
  const repeat = required((await measure(baseline)).repeat);
  const preview = () => credentials.service.preview(repeat);
  const quote = await preview();
  expect(quote.eligible).toBe(1);
  expect(quote.planned).toBe(1);
  expect(quote.setVersion).toBe(set.version);
  expect(repeat.targetIds).toEqual([target]);
  await expect(
    credentials.service.preview({ ...repeat, markets: ["Canada"] }),
  ).rejects.toThrow("QUOTE_CHANGED");
  const input = {
    quoteId: quote.id,
    setVersion: set.version,
    requestKey: randomUUID(),
    approvedEligible: 1,
  };
  const accepted = await service.start(input);
  expect(await service.start(input)).toEqual(accepted);
  const { rows } = await owner.db.execute<{ text: string; prompt: string }>(
    sql`select input->>'question' as text,input->>'promptId' as prompt from checks where quote_id=${quote.id}`,
  );
  expect(rows).toEqual([
    { text: baseline.question, prompt: baseline.promptId },
  ]);
  await agency.updateProject(w, p, { scheduled: true });
  const site = siteService(api, actor, w, p);
  await site.issue({ method: "dns", hostname: new URL(targetUrl).hostname });
  await owner.db.execute(
    sql`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${p}`,
  );
  const stale = await preview();
  const timing = {
    time: "11:00",
    timeZone: "UTC",
    weekday: null,
    cadence: "daily" as const,
  };
  const schedule = {
    timing,
    requestKey: randomUUID(),
    missed: "skip" as const,
    setVersion: set.version,
  };
  await expect(
    service.createSchedule({
      ...schedule,
      quoteId: stale.id,
      monthlyLimitMicros: stale.cost.total,
    }),
  ).rejects.toThrow("UNSUPPORTED_PLAN");
  const full = await credentials.service.preview({
    ...repeat,
    repeatCheckId: undefined,
  });
  const saved = await service.createSchedule({
    ...schedule,
    quoteId: full.id,
    monthlyLimitMicros: full.cost.total * 31,
  });
  const scheduled = await measure(baseline);
  expect(scheduled.nextCheckAt).toBeTruthy();
  expect(scheduled.repeat).toBeNull();
  await service.updateSchedule(saved.id, { action: "pause" });
  expect((await measure(baseline)).repeat).toBeNull();
  await expect(
    service.start({ ...input, quoteId: stale.id, requestKey: randomUUID() }),
  ).rejects.toThrow("QUOTE_CHANGED");
  await credentials.service.credentials.revoke(credentials.id, {
    version: credentials.version,
  });
  await expect(preview()).rejects.toThrow();
}, 30000);

test("a pending run delays only its own questions and replay cannot re-open a decision or charge a model", async () => {
  const { scope, measured, scoped, date } = await setup();
  const { workspaceId, projectId } = scope;
  const project = { ...scope, actorId: actor.id };
  const site = siteService(api, actor, workspaceId, projectId);
  await site.issue({ method: "dns", hostname: new URL(targetUrl).hostname });
  await owner.db.execute(
    sql`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`,
  );
  const read = () =>
    scoped(workspaceId, projectId, "read", (tx) =>
      readReviews(tx, scope, new URL(targetUrl).origin + "/"),
    );
  const samples = (offset: number) =>
    [0, 1].map((prompt) => ({
      run: randomUUID(),
      prompt,
      date: date(offset),
      text: "Orbit offers invoicing.",
      citations: [rival],
    }));
  await measured(samples(1));
  expect(await prepareCitations(api, project, undefined)).toEqual([]);
  expect(await read()).toHaveLength(0);
  const second = samples(2);
  await measured(second);
  const run = required(second[0]).run;
  await owner.db.execute(
    sql`update checks set finished_at=null,status='analyzing' where comparison_id=${run}`,
  );
  expect(await citationProjects(api, projectId)).toEqual([project]);
  await prepareCitations(api, project, undefined);
  expect((await read()).map((r) => r.question)).toEqual([questions[1]!]);
  await owner.db.execute(
    sql`update checks set finished_at=created_at,status='completed' where comparison_id=${run}`,
  );
  await prepareCitations(api, project, undefined);
  expect(await read()).toHaveLength(2);
  const selected = required(
    (await read()).find((r) => r.question === questions[0]),
  );
  expect(selected.stage).toBe("waiting");
  const reports = reportService(api, actor, workspaceId, projectId);
  await reports.decide({
    id: selected.id,
    version: selected.version,
    query: {},
    action: "dismiss",
  });
  await measured(samples(3));
  for (let i = 0; i < 2; i++)
    expect(await prepareCitations(api, project, undefined)).toEqual([]);
  expect(
    (await read()).filter((r) => r.id === selected.id).map((r) => r.stage),
  ).toEqual(["dismissed"]);
  expect(await citationProjects(api, projectId)).toEqual([]);
  expect(
    (
      await owner.db.execute(
        sql`select 1 from model_executions where project_id=${projectId}`,
      )
    ).rows,
  ).toEqual([]);
}, 30000);

test("queued analysis holds its comparison together while another project can scan the same comparison ID", async () => {
  const first = await setup();
  const sibling = "https://second.invalid/accounting";
  const second = await setup({
    workspaceId: first.scope.workspaceId,
    url: sibling,
  });
  const run = randomUUID();
  for (const [{ scope, date, measured }, url] of [
    [first, targetUrl],
    [second, sibling],
  ] as const) {
    const { workspaceId, projectId } = scope;
    const site = siteService(api, actor, workspaceId, projectId);
    await site.issue({ method: "dns", hostname: new URL(url).hostname });
    await owner.db.execute(
      sql`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`,
    );
    await measured(
      [0, 1].map((prompt) => ({
        prompt,
        run,
        date: date(1),
        text: "Orbit offers invoicing.",
        citations: [rival],
      })),
    );
  }
  const queued = required(
    (
      await owner.db.execute<{ id: string }>(sql`
    update analysis_versions set status='queued'
    where id=(select id from analysis_versions where project_id=${first.scope.projectId} limit 1)
    returning id`)
    ).rows[0],
  );
  const scanned = async (projectId: string) =>
    (
      await owner.db.execute(sql`
    select id from analysis_versions where project_id=${projectId} and citation_review is not null`)
    ).rows.length;
  const scan = (scope: typeof first.scope) =>
    prepareCitations(api, { ...scope, actorId: actor.id }, undefined);
  await scan(first.scope);
  expect(await scanned(first.scope.projectId)).toBe(0);
  await scan(second.scope);
  expect(await scanned(second.scope.projectId)).toBe(2);
  expect(await scanned(first.scope.projectId)).toBe(0);
  await owner.db.execute(
    sql`update analysis_versions set status='ready' where id=${queued.id}`,
  );
  await scan(first.scope);
  expect(await scanned(first.scope.projectId)).toBe(2);
});

test("verified publication records each approved question once and never moves the boundary on recheck or rollback", async () => {
  const { scope, scoped, date, measured, data, release } = await setup();
  const site = new URL(targetUrl).origin + "/";
  const ideaId = randomUUID(),
    articleId = randomUUID();
  await measured(
    [-26, -19, -12, -5].flatMap((offset) =>
      [0, 1, 2].map((prompt) => ({
        prompt,
        date: date(offset),
        text: "Orbit offers invoicing.",
        citations: [rival],
      })),
    ),
  );
  const { pairs } = await data();
  expect(pairs.length).toBe(3);
  const deployment = {
    ...release,
    commit: "ef10",
    previousCommit: "100f",
    revision: 2,
    changedUrls: [targetUrl],
  };
  await scoped(scope.workspaceId, scope.projectId, "write", async (tx) => {
    for (const [i, pair] of pairs.entries())
      await saveReview(tx, scope, {
        ...reviewFor(scope, site, pair),
        stage: "approved",
        ideaId: i < 2 ? ideaId : randomUUID(),
      });
    const record = (change: typeof deployment) =>
      recordCitationRelease(tx, scope, site, ideaId, articleId, change);
    await record({ ...deployment, rolledBack: true });
    expect((await readReviews(tx, scope, site)).every((r) => !r.release)).toBe(
      true,
    );
    await record(deployment);
    await record({ ...deployment, at: date(6), commit: "f008" });
    const linked = (await readReviews(tx, scope, site)).filter(
      (r) => r.ideaId === ideaId,
    );
    expect(linked.length).toBe(2);
    for (const row of linked) {
      expect(row.articleId).toBe(articleId);
      expect(row.stage).toBe("published");
      expect(row.release).toEqual(deployment);
      expect(row.baseline.frozen?.eligible).toBe(4);
    }
    await record({
      ...deployment,
      rolledBack: true,
      at: date(12),
      commit: "c109",
    });
    await record({
      ...deployment,
      rolledBack: true,
      at: date(13),
      commit: "c109",
    });
    await record({ ...deployment, at: date(14), commit: "f029" });
    const saved = await readReviews(tx, scope, site);
    for (const row of saved) {
      if (row.ideaId !== ideaId) {
        expect(row.release).toBeUndefined();
        continue;
      }
      expect(row.release).toEqual({
        ...deployment,
        rolledBack: true,
        rollback: { at: date(12), commit: "c109" },
      });
      expect(row.baseline.frozen).toEqual(
        linked.find((r) => r.id === row.id)?.baseline.frozen,
      );
    }
  });
});
