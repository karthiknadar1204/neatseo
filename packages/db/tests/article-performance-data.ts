import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { resourceId, type CurrentUser } from "@repo/contracts";
import { googleService, openDatabase, type Database } from "../src";
import { connect } from "../src/connection";
import type { ProviderScope } from "../src/provider-targets";
import { required } from "../src/tenant";

export async function articleTraffic(
  api: Database,
  db: ReturnType<typeof connect>,
  actor: CurrentUser,
  { workspaceId, projectId }: ProviderScope,
  url: string,
) {
  const siteUrl = "https://reports.invalid/";
  if (!url.startsWith(siteUrl))
    throw new Error("Expected the local reports site");
  const path = new URL(url).pathname.replace(/\/+$/, "");

  const store = googleService(
    api,
    actor,
    workspaceId,
    projectId,
    randomBytes(32).toString("base64"),
  );
  const grant = await store.connect(
    {
      subject: randomUUID(),
      email: actor.email,
      services: ["search", "analytics"],
      scopes: ["webmasters.readonly", "analytics.readonly"],
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
    ["search", "analytics"],
  );
  const property = {
    siteUrl,
    name: "Reports",
    timeZone: "America/Los_Angeles",
  };
  const search = await store.link(grant, {
    ...property,
    service: "search",
    id: siteUrl,
    streamId: null,
  });
  const ga = await store.link(grant, {
    ...property,
    service: "analytics",
    id: "123",
    streamId: "456",
  });
  await db`update property_links set synced_at=now(),date_from='2026-01-02',date_to='2026-02-27' where project_id=${projectId}`;
  await db`update sync_cursors set status='ready',next_at=now()+interval '1 day' where project_id=${projectId}`;
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position,country,device)
    select ${workspaceId},${projectId},${search},'2026-01-30'::date+i,report,key,source,key,true,
     case when i=0 then 900 else clicks end,impressions,position,
     case when report='pairs' then 'usa' else '' end,case when report='pairs' then 'DESKTOP' else '' end
    from generate_series(-28,28)i cross join (values
      ('totals','','',20,1000,6),
      ('pages',${url},'',1,10,4),
      ('pages',${url + "/?utm_source=ai"},'',3,30,8),
      ('pages','https://other.invalid/accounting','',11,880,1),
      ('pairs','my query',${url},2,6,3),
      ('pairs','unrelated','https://reports.invalid/other',10,20,5)
    ) as v(report,key,source,clicks,impressions,position)`;
  await db`insert into analytics_daily(workspace_id,project_id,link_id,date,report,key,source,medium,dimension,published,sessions,key_events,signups,purchases)
    select ${workspaceId},${projectId},${ga},'2026-01-30'::date+i,'sessions',path,'google',medium,path||medium,true,
      case when i=0 then 900 else sessions end,0,0,0
    from generate_series(-28,28)i cross join (values
      (${path + "/"},'organic',2),(${path},'cpc',50),('/other','organic',5)
    ) as v(path,medium,sessions)`;
  return { search, ga };
}

if (import.meta.main) {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Article fixtures require local PostgreSQL");
  const workspaceId = resourceId.parse(process.argv[2]),
    projectId = resourceId.parse(process.argv[3]),
    id = resourceId.parse(process.argv[4]);
  const api = openDatabase(config);
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  try {
    const [article] =
      await db`select u.id,u.name,u.email,a.context#>>'{publication,live,url}' as url
      from article_runs a join "user" u on u.id=a.requester_id
      where a.workspace_id=${workspaceId} and a.project_id=${projectId} and a.id=${id}
        and a.context#>>'{publication,live,status}'='live' and a.input#>>'{profile,url}'='https://reports.invalid/'`;
    const actor = required(article);
    const result = await articleTraffic(
      api,
      db,
      { id: actor.id, name: actor.name, email: actor.email },
      { workspaceId, projectId },
      actor.url,
    );
    await db`update article_runs set plan=jsonb_set(plan,'{mode}','"edit"'),
      context=jsonb_set(context,'{publication,live}',context#>'{publication,live}' ||
       '{"mergedAt":"2026-01-30T11:00:00.000Z","publishedAt":"2026-01-30T12:00:00.000Z","verifiedAt":"2026-01-30T13:00:00.000Z"}'::jsonb)
      where workspace_id=${workspaceId} and project_id=${projectId} and id=${id}`;
    if (process.argv[5] === "indexed") {
      await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position,country,device,provisional)
        values (${workspaceId},${projectId},${result.search},'2026-02-26','hours','2026-02-26T11:00:00-08:00','','11',true,18,910,null,'','',false),
        (${workspaceId},${projectId},${result.search},'2026-02-26','hours','2026-02-26T12:00:00-08:00','','12',true,2,90,null,'','',true),
        (${workspaceId},${projectId},${result.search},'2026-02-25','hours','2026-02-25T09:00:00-08:00','','09',true,3,70,null,'','',false)`;

      await db`update article_runs set context=jsonb_set(context,'{publication,live,indexing}',
        '{"status":"indexed","checkedAt":"2026-02-02T12:00:00.000Z","reason":null}'::jsonb)
        where workspace_id=${workspaceId} and project_id=${projectId} and id=${id}`;
    }
    console.log(JSON.stringify(result));
  } finally {
    await Promise.all([api.close(), db.close()]);
  }
}
