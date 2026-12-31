import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { projectCredential } from "./project-credential";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { contentReport, defaultNotifications } from "@repo/contracts";
import {
  authSchema,
  deliveryConfig,
  dispatchNotifications,
  notificationService,
  openDatabase,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { articleTraffic } from "./article-performance-data";
import type { ProviderScope } from "../src/provider-targets";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Content report tests require isolated PostgreSQL");
}

function seed(script: string, ...args: string[]) {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/" + script + ".ts",
    ...args,
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}

test("43 · reports use settled project data and respond to article, research and deployment changes", async () => {
  const api = openDatabase(config);
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const id = randomUUID();
  const readerId = randomUUID();
  const owner = {
    name: "Publisher",
    id,
    email: id + "@example.org",
    createdAt: new Date(),
    emailVerified: true,
  };
  const received: { subject: string; text: string }[] = [];
  const inbox = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      received.push(await request.json());
      return Response.json({ id: randomUUID() });
    },
  });
  const channels = deliveryConfig(
    { REPORT_INBOX_URL: "http://127.0.0.1:" + inbox.port + "/emails" },
    "http://localhost:3100",
    undefined,
  );
  const dispatch = () => dispatchNotifications(api, channels);
  try {
    await api.db.insert(authSchema.user).values(owner);
    const scope = JSON.parse(
      seed("report-data", id, "stage21"),
    ) as ProviderScope;
    const { workspaceId: w, projectId: p } = scope;
    const report = notificationService(api, owner, w, p, channels);
    const outsider = notificationService(
      api,
      { ...owner, id: randomUUID() },
      w,
      p,
      channels,
    );
    await expect(outsider.content()).rejects.toThrow();
    seed("content-data", w, p, "empty");
    const site = "https://reports.invalid/";
    const page = site + "accounting";
    const { search } = await articleTraffic(api, db, owner, scope, page);
    await db`set time zone 'UTC'`;
    await db`update search_daily set date=date+(current_date-3-date '2026-02-27') where link_id=${search}`;
    await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position)
 values (${w},${p},${search},current_date-4,'queries','accounting','','accounting',true,1,10,8),
 (${w},${p},${search},current_date-3,'queries','accounting','','accounting',true,3,30,12),
 (${w},${p},${search},current_date-5,'queries','accounting','','accounting',true,0,20,null)`;
    const connection = randomUUID();
    const tracked = [
      "entered",
      "left",
      "rising",
      "falling",
      "shallow",
      "unmeasured",
    ].map((keyword) => ({
      keyword,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    }));
    await db`insert into keyword_markets(workspace_id,project_id,country,language,tracked)
      values (${w},${p},'US','en',${JSON.stringify(tracked)}::text::jsonb)`;
    await db`insert into provider_connections(workspace_id,project_id,id,owner_id,supplier,masked,version,status,verified_models)
     values (${w},${p},${connection},${id},'dataforseo','',1,'revoked','[]')`;
    for (const [keyword, first, last, depth] of [
      ["entered", null, 10, 100],
      ["left", 77, null, 100],
      ["rising", 17, 8, 100],
      ["falling", 2, 75, 100],
      ["shallow", 8, null, 10],
    ] as const) {
      const input = {
        operation: "rank",
        country: "US",
        language: "en",
        domain: "reports.invalid",
        depth,
        keywords: [keyword],
      };
      for (const [offset, position] of [
        [31, 1],
        [20, first],
        [1, last],
      ] as const) {
        const response = {
          results: position
            ? [{ url: page, domain: "reports.invalid", position }]
            : [],
        };
        await db`insert into keyword_tasks(workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
        values (${w},${p},${randomUUID()},${id},${connection},1,'rank',
        ${JSON.stringify(input)}::text::jsonb,'daily','complete',${JSON.stringify(response)}::text::jsonb,now()-${offset}::int*interval '1 day')`;
      }
    }
    const idea = randomUUID(),
      article = randomUUID(),
      research = randomUUID();
    const input = JSON.stringify({
      profile: { url: site },
      keyword: "accounting",
    });
    await report.save({
      scope: "project",
      settings: {
        ...defaultNotifications,
        email: true,
        alerts: true,
        frequency: "immediate",
      },
    });
    await db`insert into content_ideas(workspace_id,project_id,id,site,keyword,title,source,status)
 values (${w},${p},${idea},${site},'accounting','Accounting guide','search','review')`;
    await db`insert into research_runs(workspace_id,project_id,id,requester_id,request,input,status,result,finished_at)
 values (${w},${p},${research},${id},'{}',${input}::text::jsonb,'completed','{"measured":4,"passed":1}',now())`;
    await db`insert into article_runs(workspace_id,project_id,id,idea_id,requester_id,input,context,memo,status,stage,step,editorial,draft,evidence,plan)
 values (${w},${p},${article},${idea},${id},${input}::text::jsonb,'{"settings":{"mode":"agent"}}','{}','completed','verify','Checked','{"state":"ready","revisions":[{"revision":1,"title":"Accounting guide"}]}','{}','{}','{}')`;
    const initial = contentReport.parse(await report.content());
    expect(initial.search).toMatchObject({
      days: 28,
      clicks: 560,
      impressions: 28000,
      queries: [
        {
          query: "accounting",
          position: 11,
          impressions: 60,
          positionImpressions: 40,
          clicks: 4,
        },
      ],
    });
    expect(initial.search?.trend?.impressions).toBe(0);
    expect(
      Object.fromEntries(initial.rankings.map((r) => [r.keyword, r.movement])),
    ).toEqual({
      entered: "entered",
      left: "left",
      rising: "up",
      falling: "down",
      shallow: "unknown",
      unmeasured: "unknown",
    });
    expect(initial.rankings.find((r) => r.keyword === "shallow")).toMatchObject(
      { position: 8 },
    );
    expect(
      initial.rankings.find((r) => r.keyword === "unmeasured")?.history,
    ).toHaveLength(0);
    expect(
      initial.rankings.find((r) => r.keyword === "left")?.history,
    ).toHaveLength(2);
    expect(initial.activity[0]).toMatchObject({
      id: research,
      detail: "4 measured · 1 passed",
    });
    expect(initial.articles[0]).toMatchObject({
      mode: "agent",
      title: "Accounting guide",
    });
    expect(initial.pendingReview).toBe(1);
    expect(initial.warnings.some((w) => w.kind === "content-review")).toBe(
      true,
    );
    await dispatch();
    await dispatch();
    const reviews = () =>
      received.filter((r) => r.subject.includes("ready for review"));
    expect(reviews()).toHaveLength(1);
    const providerNotices = () =>
      received.filter((r) => r.subject.includes("DataForSEO disconnected"));
    expect(providerNotices()).toHaveLength(1);
    expect(providerNotices()[0]?.text).toContain(
      "/settings/connections?workspace=" + w + "&project=" + p,
    );
    const replace = () =>
      projectCredential(
        api,
        owner,
        w,
        p,
        "dataforseo",
        randomBytes(32).toString("base64"),
      );
    const connected = await replace();
    const providerLost = async () =>
      (await report.refresh()).alerts.filter(
        (a) =>
          a.kind === "content-provider" &&
          a.title.includes("DataForSEO") &&
          !a.resolvedAt,
      );
    expect(await providerLost()).toHaveLength(0);
    await connected.service.credentials.revoke(connected.id, {
      version: connected.version,
    });
    expect(await providerLost()).toHaveLength(1);
    expect(await providerLost()).toHaveLength(1);
    await replace();
    expect(await providerLost()).toHaveLength(0);
    await dispatch();
    expect(providerNotices()).toHaveLength(1);
    expect(reviews()[0]?.text).toContain(
      "/articles/" +
        article +
        "?workspace=" +
        w +
        "&project=" +
        p +
        "&tab=review",
    );
    expect(
      received.find((r) => r.subject.includes("Research completed"))?.text,
    ).toContain("section=activity");
    await db`update article_runs set editorial=editorial||'{"state":"approved"}',context='{"native":{"view":{"status":"failed","reason":"Could not compile"}}}' where id=${article}`;
    await dispatch();
    await dispatch();
    const alerts = await report.refresh();
    await dispatch();
    expect(
      alerts.alerts.find((a) => a.kind === "content-review")?.resolvedAt,
    ).toBeTruthy();
    expect(alerts.alerts.find((a) => a.kind === "content-build")).toMatchObject(
      { articleId: article, resolvedAt: null },
    );
    expect(
      received.filter((r) => r.subject.includes("Website build")),
    ).toHaveLength(1);
    expect(
      received.find((r) => r.subject.includes("Website build"))?.text,
    ).toContain("Could not compile");
    const publication = JSON.stringify({
      publication: {
        live: {
          url: page,
          status: "live",
          verifiedAt: new Date().toISOString(),
        },
        view: { status: "merged", costMicros: 4000 },
      },
    });
    await db`update article_runs set editorial=editorial||'{"state":"approved"}',context=${publication}::text::jsonb where id=${article}`;
    const live = contentReport.parse(await report.content());
    expect(live.pendingReview).toBe(0);
    expect(live.verified).toBe(1);
    expect(live.thisMonth.published).toBe(1);
    expect(live.thisWeek.published).toBe(1);
    expect(live.costMicros).toBe(4000);
    expect(live.articles).toHaveLength(1);
    expect(live.articles[0]).toMatchObject({
      page,
      clicks: 112,
      impressions: 1120,
    });
    expect(live.warnings).toHaveLength(0);
    await dispatch();
    await dispatch();
    expect(
      received.filter((r) => r.subject.includes("Publication verified")),
    ).toHaveLength(1);
    expect(
      (await report.get()).alerts.find((a) => a.kind === "content-build")
        ?.resolvedAt,
    ).toBeTruthy();
    expect(reviews()).toHaveLength(1);
    const withdrawn = randomUUID();
    await db`insert into article_runs(workspace_id,project_id,id,idea_id,requester_id,input,context,memo,status,stage,step,editorial,draft,evidence,plan)
       select workspace_id,project_id,${withdrawn},idea_id,requester_id,input,context,memo,status,stage,step,editorial,draft,evidence,plan from article_runs where id=${article}`;
    await report.refresh();
    await db`update article_runs set context=jsonb_set(context,'{publication,live,status}','"rolled-back"') where id=${withdrawn}`;
    await dispatch();
    expect(
      received.filter((r) => r.subject.includes("Publication verified")),
    ).toHaveLength(1);
    expect(
      (await report.get()).deliveries.some(
        (row) =>
          row.subject === "Publication verified" && row.status === "suppressed",
      ),
    ).toBe(true);
    const first = randomUUID();
    await db`update article_runs set context=jsonb_set(context,'{publication,live,first}','true') where id=${article}`;
    await db`insert into alert_events(workspace_id,project_id,id,key,kind,title,detail,resolved_at)
      values (${w},${p},${first},'first-publication','publication','Your first article is live',${page},now())`;
    await db`insert into deliveries(workspace_id,project_id,user_id,channel,key,subject,body,alert_ids)
      values (${w},${p},${id},'email','first-publication','Your first article is live',${page},array[${first}::uuid])`;
    await dispatch();
    expect(
      received.filter((r) => r.subject.includes("Your first article is live")),
    ).toHaveLength(1);
    expect(
      (await report.get()).alerts.some((a) => a.kind === "content-milestone"),
    ).toBe(false);
    const verifiedAt = new Date(Date.now() - 6 * 86400000).toISOString();
    await db`update article_runs set context=jsonb_set(context,'{publication,live,verifiedAt}',to_jsonb(${verifiedAt}::text)) where id=${article}`;
    await report.refresh();
    const milestones = (await report.refresh()).alerts.filter(
      (a) => a.kind === "content-milestone",
    );
    expect(milestones).toHaveLength(1);
    expect(milestones[0]?.resolvedAt).toBeTruthy();
    expect(milestones[0]?.title).toContain("10 clicks");
    await dispatch();
    await dispatch();
    const goodNews = received.filter((r) => r.subject.includes("10 clicks"));
    expect(goodNews).toHaveLength(1);
    expect(goodNews[0]?.text).toContain(
      "/analytics?workspace=" + w + "&project=" + p,
    );
    const reader = { ...owner, id: readerId, email: readerId + "@example.org" };
    await api.db.insert(authSchema.user).values(reader);
    const team = workspaceService(api, owner);
    const { token } = await team.invite(w, {
      email: reader.email,
      projectIds: [p],
      role: "viewer",
    });
    await workspaceService(api, reader).accept(token);
    const member = notificationService(api, reader, w, p, channels);
    await member.save({
      scope: "workspace",
      settings: {
        ...defaultNotifications,
        email: true,
        alerts: true,
        threshold: 42,
      },
    });
    const setWeek = (impressions: number) =>
      db`update search_daily set impressions=${impressions} where link_id=${search} and report='totals' and date>=current_date-9`;
    const setThreshold = (threshold: number) =>
      report.save({
        scope: "project",
        settings: {
          ...defaultNotifications,
          email: true,
          alerts: true,
          threshold,
        },
      });
    const declines = async () =>
      (await report.refresh()).alerts.filter(
        (a) => a.kind === "content-search" && !a.resolvedAt,
      );
    const emails = () =>
      received.filter((r) => r.subject.includes("Search impressions down"));
    await setWeek(630);
    expect(await declines()).toHaveLength(0);
    await setWeek(631);
    await setThreshold(37);
    expect(await declines()).toHaveLength(0);
    await dispatch();
    expect(emails()).toHaveLength(0);
    await setWeek(630);
    const drops = await declines();
    expect(drops).toMatchObject([{ drop: 37 }]);
    expect(await declines()).toEqual(drops);
    await dispatch();
    await dispatch();
    expect(emails()).toHaveLength(1);
    expect(emails()[0]?.subject).toContain("37%");
    expect(emails()[0]?.text).toContain(
      "/analytics?workspace=" + w + "&project=" + p,
    );
    expect(
      (await member.get()).alerts.some((a) => a.kind === "content-search"),
    ).toBe(false);
    await setWeek(580);
    expect(await declines()).toMatchObject([{ id: drops[0]?.id, drop: 42 }]);
    await dispatch();
    expect(emails()).toHaveLength(2);
    expect((await member.get()).deliveries.map((d) => d.subject)).toEqual([
      "Search impressions down 42%",
    ]);
    await team.removeMember(w, reader.id);
    await setWeek(1000);
    expect(await declines()).toHaveLength(0);
    await db`update alert_events set created_at=now()-interval '8 days',resolved_at=now()-interval '7 days'
      where project_id=${p} and kind='content-search' and resolved_at is not null`;
    await setWeek(600);
    expect((await declines())[0]).toMatchObject({ drop: 40 });
    await setThreshold(41);
    await dispatch();
    expect(emails()).toHaveLength(2);
    expect(
      (await report.get()).deliveries.find((d) => d.subject.includes("40%"))
        ?.status,
    ).toBe("suppressed");
    await setWeek(5);
    expect(await declines()).toHaveLength(0);
    expect(
      (await report.refresh()).alerts.some(
        (a) => a.kind === "content-health" && !a.resolvedAt,
      ),
    ).toBe(true);
    await report.save({
      scope: "project",
      settings: { ...defaultNotifications, email: true, alerts: false },
    });
    await dispatch();
    expect(
      (await report.get()).deliveries.find((r) =>
        r.subject.includes("Content automation"),
      )?.status,
    ).toBe("suppressed");
    expect(received.some((r) => r.subject.includes("Content automation"))).toBe(
      false,
    );
    for (const frequency of ["daily", "weekly"] as const) {
      const days = frequency === "daily" ? 1 : 7;
      await report.save({
        scope: "project",
        settings: { ...defaultNotifications, email: true, frequency },
      });
      await db`update subscriptions set created_at=now()-interval '15 days' where project_id=${p}`;
      await db`update research_runs set finished_at=now()-${days}::int*interval '1 day' where id=${research}`;
      await report.refresh();
      await report.refresh();
      await dispatch();
      const subject =
        frequency === "daily" ? "Daily content report" : "Weekly SEO summary";
      const digest = received.filter((r) => r.subject.includes(subject));
      expect(digest).toHaveLength(1);
      expect(digest[0]?.text).toContain("560 clicks");
      if (frequency === "weekly") {
        expect(digest[0]?.text).toContain("140 clicks and 35 impressions");
        expect(digest[0]?.text).toContain("140 clicks and 7000 impressions");
      }
      expect(digest[0]?.text).toContain("tab=content");
    }
    const job = randomUUID();
    const discovery = {
      site,
      topics: [
        {
          status: "expanded",
          takes: [
            { status: "pending", createdAt: new Date().toISOString() },
            { status: "rejected", createdAt: new Date().toISOString() },
          ],
        },
      ],
      history: [
        {
          id: job,
          action: "scan",
          subject: "Accounting",
          step: "Trends",
          status: "completed",
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          receipts: [
            { costMicros: 3200, cached: false },
            { costMicros: 11000, cached: false },
            { costMicros: 3200, cached: true },
          ],
        },
      ],
    };
    await db`update site_profiles set market='United States',language='en' where project_id=${p}`;
    await db`update keyword_markets set discovery=${JSON.stringify(discovery)}::text::jsonb where project_id=${p}`;
    const beforeDisconnect = contentReport.parse(await report.content());
    expect(
      beforeDisconnect.activity.find((run) => run.id === job)?.costMicros,
    ).toBe(14200);
    expect(beforeDisconnect.costMicros).toBe(22200);
    expect(beforeDisconnect.actions.join(" ")).toContain("accounting");
    expect(beforeDisconnect.setup.search).toBe(true);
    await db`update google_grants set sealed=null where workspace_id=${w}`;
    const saved = contentReport.parse(await report.content());
    expect(saved.search).toEqual(beforeDisconnect.search);
    expect(saved.setup.search).toBe(false);
    expect(saved.actions.join(" ")).not.toContain("Connect Search Console");
    expect(saved.warnings.some((w) => w.kind === "content-health")).toBe(false);
    await db`update search_daily set key='different audience',impressions=5000 where project_id=${p} and report='queries'`;
    const suggestions = (await report.content()).actions.join(" ");
    expect(suggestions).toContain("in Trends");
    expect(suggestions).not.toContain("different audience");
    await db`update property_links set unlinked_at=now() where id=${search}`;
    const disconnected = contentReport.parse(await report.content());
    expect(disconnected.search).toBeNull();
    expect(disconnected.articles.every((row) => row.clicks === null)).toBe(
      true,
    );
  } finally {
    inbox.stop(true);
    await db`delete from "user" where id in (${id}, ${readerId})`;
    await Promise.all([api.close(), db.close()]);
  }
}, 20000);
