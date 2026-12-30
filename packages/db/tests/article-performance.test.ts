import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  authSchema,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { articleTraffic } from "./article-performance-data";
import { readArticleListStats } from "../src/article-performance-list";
import { readArticlePerformance } from "../src/article-performance";
import { connect } from "../src/connection";
import type { ProviderScope } from "../src/provider-targets";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Article performance tests require local PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Article outcomes",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});

afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), db.close()]);
});

const siteUrl = "https://reports.invalid/";
const keyword = "Accounting  software";
const articleInput = {
  keyword,
  market: { country: "US" as const, language: "en" },
  profile: { url: siteUrl, domain: "reports.invalid" },
};
const publication = {
  url: siteUrl + "accounting",
  publishedAt: "2026-01-30T12:00:00.000Z",
  verifiedAt: "2026-01-30T13:00:00.000Z",
};

async function evidence({ workspaceId, projectId }: ProviderScope) {
  const ideaId = randomUUID(),
    runId = randomUUID(),
    insightId = randomUUID(),
    connection = randomUUID();
  const signal = {
    kind: "insight",
    text: "Missing accounting visibility",
    questionId: null,
    answerId: null,
    insightId,
  };
  const result = {
    candidates: [
      { keyword, signals: [signal] },
      { keyword: "Another idea", signals: [] },
    ],
  };
  await db`insert into research_runs(workspace_id,project_id,id,requester_id,request,input,status,result,finished_at)
    values (${workspaceId},${projectId},${runId},${id},'{}','{}','completed',${JSON.stringify(result)}::text::jsonb,now())`;
  await db`insert into content_ideas(workspace_id,project_id,id,site,run_id,keyword,title,source,status,volume,difficulty)
    values (${workspaceId},${projectId},${ideaId},${siteUrl},${runId},${keyword},'Accounting','search','published',54,32)`;
  const tracked = [
    {
      id: randomUUID(),
      keyword: "accounting software",
      createdAt: "2026-01-01",
    },
  ];
  await db`insert into keyword_markets(workspace_id,project_id,country,language,tracked)
    values (${workspaceId},${projectId},'US','en',${JSON.stringify(tracked)}::text::jsonb)`;
  await db`insert into provider_connections(workspace_id,project_id,id,owner_id,supplier,masked,version,status,verified_models)
    values (${workspaceId},${projectId},${connection},${id},'dataforseo','',1,'revoked','[]')`;
  const input = {
    domain: "reports.invalid",
    keywords: ["accounting software"],
    country: "US",
    language: "en",
    depth: 100,
    sweep: true,
  };
  async function rankCheck(
    date: string,
    response: {
      results: { url: string; position: number }[];
      effectiveDepth?: number;
    },
    depth = 100,
  ) {
    await db`insert into keyword_tasks(workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
      values (${workspaceId},${projectId},${randomUUID()},${id},${connection},1,'rank',
        ${JSON.stringify({ ...input, depth, operation: "rank" })}::text::jsonb,'daily','complete',${JSON.stringify(response)}::text::jsonb,${date})`;
  }
  for (const [date, position] of [
    ["2026-01-15T12:00:00.000Z", 8],
    ["2026-02-12T12:00:00.000Z", 3],
  ] as const) {
    const response = {
      aiOverview: true,
      aiReferences: [
        {
          domain: "reports.invalid",
          url: position === 3 ? publication.url : siteUrl + "other",
          title: null,
        },
      ],
      results: [
        { url: siteUrl + "other", position: 1 },
        { url: publication.url, position },
      ],
    };
    await rankCheck(date, response);
  }
  const response = {
    metrics: [{ keyword: "accounting software", volume: 0, difficulty: null }],
  };
  await db`insert into keyword_tasks(workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
    values (${workspaceId},${projectId},${randomUUID()},${id},${connection},1,'overview',
      ${JSON.stringify({ ...input, operation: "overview" })}::text::jsonb,'manual','complete',${JSON.stringify(response)}::text::jsonb,'2026-01-14')`;
  await db`insert into judgments(workspace_id,project_id,answer_id,revision,position,data)
    select workspace_id,project_id,answer_id,revision,position,
    jsonb_build_object('name',data->>'name','recommended',true,'tone','positive')
    from entity_mentions where project_id=${projectId} and data->>'name' in ('Acme','Orbit')`;
  return { ideaId, runId, rankCheck };
}

function reader(scope: ProviderScope, ideaId: string) {
  return (at: string, mode: "new" | "edit", url: string) =>
    tenant(api, actor).scoped(
      scope.workspaceId,
      scope.projectId,
      "read",
      (tx) =>
        readArticlePerformance(
          tx,
          scope,
          { ...scope, ideaId, input: articleInput, plan: { mode } },
          { ...publication, url },
          new Date(at),
        ),
    );
}

test("article rank history separates publication windows and distinguishes a missed page from an unchecked day", async () => {
  const workspace = workspaceService(api, actor);
  const workspaceId = (await workspace.createWorkspace("Rank history")).id;
  const projectId = (await workspace.createProject(workspaceId, "Accounting"))
    .id;
  const scope = { workspaceId, projectId };
  await siteService(api, actor, workspaceId, projectId).add({ url: siteUrl });
  const { ideaId, rankCheck } = await evidence(scope);
  const read = reader(scope, ideaId);
  const other = { url: siteUrl + "other", position: 1 };
  await rankCheck(publication.publishedAt, {
    results: [{ url: publication.url, position: 2 }],
  });
  const unchecked = await read("2026-02-06T12:00:00Z", "edit", publication.url);
  expect(unchecked.history).toMatchObject({
    connected: false,
    from: "2026-01-31",
    ranking: {
      current: { position: 2 },
      previous: null,
      best: { position: 2 },
    },
    search: { clicks: null, daily: [] },
  });
  expect(unchecked.after.ranking).toMatchObject({
    checks: 0,
    checkedAt: null,
    depth: null,
    position: null,
  });
  expect(unchecked.after.ranking.history ?? []).toEqual([]);

  const second = "2026-02-13T12:00:00.000Z";
  await rankCheck(second, {
    effectiveDepth: 40,
    results: [
      other,
      { url: publication.url, position: 13 },
      { url: publication.url + "/?ref=search", position: 6 },
    ],
  });
  const at = "2026-02-28T12:00:00Z";
  const report = await read(at, "edit", publication.url);
  expect(report.before.ranking.history).toEqual([
    { checkedAt: "2026-01-15T12:00:00.000Z", position: 8, depth: 100 },
  ]);
  const history = [
    { checkedAt: second, position: 6, depth: 40 },
    { checkedAt: "2026-02-12T12:00:00.000Z", position: 3, depth: 100 },
  ];
  expect(report.after.ranking.history).toEqual(history);
  expect(report.after.ranking).toMatchObject({ checks: 2, ...history[0] });
  expect(report.comparable.ranking).toBeTrue();

  await rankCheck("2026-02-13T14:00:00.000Z", { results: [] }, 30);
  const pending = await read(at, "edit", publication.url);
  expect(pending.after.ranking.history).toEqual(history);
  expect(pending.history.ranking.current).toEqual(history[0]!);
  const missed = {
    checkedAt: "2026-02-14T12:00:00.000Z",
    position: null,
    depth: 20,
  };
  await rankCheck(missed.checkedAt, {
    effectiveDepth: missed.depth,
    results: [other],
  });
  const latest = await read(at, "edit", publication.url);
  expect(latest.after.ranking.history).toEqual([missed, ...history]);
  expect(latest.history.ranking).toMatchObject({
    current: missed,
    previous: history[0],
    best: { position: 2, checkedAt: publication.publishedAt },
  });
  const later = await read("2026-04-08T00:00:00Z", "new", publication.url);
  expect(later.after.ranking.checks).toBe(0);
  expect(later.history.ranking).toEqual(latest.history.ranking);
  expect(latest.after.ranking).toMatchObject({ checks: 3, ...missed });
  expect(latest.comparable.ranking).toBeFalse();
});

test("verified article outcomes use the same page, market and complete days in both windows", async () => {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage21",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  const { workspaceId, projectId } = JSON.parse(
    result.stdout.toString(),
  ) as ProviderScope;
  const scope = { workspaceId, projectId };
  const { search, ga } = await articleTraffic(
    api,
    db,
    actor,
    scope,
    publication.url,
  );
  const { ideaId, runId } = await evidence(scope);
  const read = reader(scope, ideaId);
  const at = "2026-02-28T12:00:00.000Z";
  await db`update analytics_daily set key_events=case when medium='organic' then 1 else 5 end where link_id=${ga} and report='sessions'`;
  const live = randomUUID(),
    draft = randomUUID();
  const context = {
    publication: {
      live: {
        status: "live",
        url: publication.url,
        verifiedAt: publication.verifiedAt,
      },
    },
  };
  await db`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,draft)
    values (${live},${workspaceId},${projectId},${ideaId},${id},${JSON.stringify(context)}::text::jsonb,${JSON.stringify(articleInput)}::text::jsonb,'{}','completed','verify','ready','{}'),
    (${draft},${workspaceId},${projectId},${ideaId},${id},'{}',${JSON.stringify(articleInput)}::text::jsonb,'{}','completed','write','ready','{}')`;
  const articles = [
    { id: live, ideaId },
    { id: draft, ideaId },
    { id: randomUUID(), ideaId },
  ];
  const stats = await tenant(api, actor).scoped(
    workspaceId,
    projectId,
    "read",
    (tx) => readArticleListStats(tx, scope, articles, new Date(at)),
  );
  expect(stats.size).toBe(2);
  expect(stats.get(live)).toEqual({
    volume: 0,
    difficulty: 32,
    url: publication.url,
    publishedAt: publication.verifiedAt,
    clicks28d: 112,
    impressions28d: 1120,
    position: 7,
    days: 28,
    to: "2026-02-27",
  });
  expect(stats.get(draft)).toMatchObject({
    volume: 0,
    difficulty: 32,
    url: null,
    publishedAt: null,
    clicks28d: null,
    impressions28d: null,
  });
  const report = await read(at, "edit", publication.url);
  expect(report.idea).toMatchObject({ id: ideaId, runId });
  expect(report.idea).not.toHaveProperty("signals");
  expect(report).not.toHaveProperty("mentionTrend");
  expect(report).not.toHaveProperty("questions");
  expect(report.before).not.toHaveProperty("ai");
  expect(report.after).not.toHaveProperty("ai");
  expect(report).toMatchObject({
    volume: 0,
    difficulty: 32,
    tracked: true,
    comparable: { search: true, ranking: true, analytics: true },
  });
  expect(report.before).toMatchObject({
    from: "2026-01-02",
    to: "2026-01-29",
    days: 28,
    complete: true,
    ranking: {
      checks: 1,
      position: 8,
      overviews: { checks: 1, shown: 1, cited: 0 },
    },
    search: {
      days: 28,
      clicks: 112,
      impressions: 1120,
      position: 7,
      siteClicks: 560,
      siteImpressions: 28000,
    },
    analytics: {
      days: 28,
      organicSessions: 56,
      siteOrganicSessions: 196,
      conversions: 28,
    },
  });
  expect(report.before.search.daily).toHaveLength(28);
  expect(report.before.search.queries).toEqual([
    { query: "my query", clicks: 56, impressions: 168, position: 3 },
  ]);
  expect(report.after).toMatchObject({
    from: "2026-01-31",
    to: "2026-02-27",
    days: 28,
    ranking: {
      checks: 1,
      position: 3,
      overviews: { checks: 1, shown: 1, cited: 1 },
    },
  });
  const early = await read(publication.verifiedAt, "edit", publication.url);
  expect(early.after).toMatchObject({
    days: 0,
    complete: false,
    search: { clicks: null },
    analytics: { organicSessions: null },
  });
  expect(early.comparable).toEqual({
    search: false,
    ranking: false,
    analytics: false,
  });
  const fresh = await read(at, "new", publication.url);
  expect(fresh.before).toMatchObject({
    search: { clicks: null },
    analytics: { organicSessions: null },
    ranking: { checks: 0 },
  });
  expect(fresh.comparable.search).toBeFalse();
  expect(fresh.history.search.daily[0]?.date).toBe("2026-01-30");
  expect(report.history).toMatchObject({
    connected: true,
    from: "2026-01-31",
    to: "2026-02-27",
    search: { clicks: 112, impressions: 1120, position: 7 },
  });
  expect(report.history.search.daily[0]?.date).toBe("2026-01-31");
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position,country,device)
    select ${workspaceId},${projectId},${search},'2026-01-31','pairs',
      case when i=0 then '   Accounting    Software ' else 'query '||i end,
      ${publication.url}, 'low '||i,true,i,40,9,'usa','MOBILE' from generate_series(0,30)i`;
  const targeted = await read(at, "edit", publication.url);
  const target = {
    query: "accounting software",
    clicks: 0,
    impressions: 40,
    position: 9,
  };
  expect(targeted.history.search.queries.at(-1)).toEqual(target);
  expect(targeted.after.search.queries.at(-1)).toEqual(target);
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position,country,device)
    values (${workspaceId},${projectId},${search},'2026-01-31','pairs','accounting software',${publication.url},'unranked',true,0,40,null,'usa','DESKTOP')`;
  const partial = await read(at, "edit", publication.url);
  expect(
    partial.after.search.queries.find((q) => q.query === target.query),
  ).toEqual({ ...target, impressions: 80, positionImpressions: 40 });
  await db`update analytics_daily set medium=null where link_id=${ga} and date<'2026-01-30'`;
  await db`update search_daily set provisional=true where link_id=${search} and date='2026-02-03'`;
  await db`update keyword_tasks set response='{"results":[]}' where project_id=${projectId} and settled_at>'2026-02-01'`;
  const incomplete = await read(at, "edit", publication.url);
  expect(incomplete.before.analytics.organicSessions).toBeNull();
  expect(incomplete.after.search.days).toBe(27);
  expect(incomplete.after.ranking).toMatchObject({
    depth: 100,
    position: null,
    checks: 1,
  });
  expect(incomplete.comparable).toMatchObject({
    search: false,
    ranking: false,
    analytics: false,
  });
  await expect(
    read(at, "edit", "https://other.invalid/accounting"),
  ).rejects.toMatchObject({ status: 404 });
}, 20000);
