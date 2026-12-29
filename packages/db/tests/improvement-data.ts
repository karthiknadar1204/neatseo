import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { resourceId, type CurrentUser } from "@repo/contracts";
import { openDatabase, type Database } from "../src";
import { connect } from "../src/connection";
import { matches, type ProviderScope } from "../src/provider-targets";
import { challenges, siteProfiles } from "../src/schema";
import { inventories } from "../src/inventory-schema";
import { required } from "../src/tenant";
import { articleRepository } from "./article-fixture";
import { articleTraffic } from "./article-performance-data";
import { inventory, profile } from "./inventory-fixture";

export async function improvementData(
  api: Database,
  admin: Database,
  db: ReturnType<typeof connect>,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { workspaceId, projectId } = scope;
  const site = "https://reports.invalid/";
  const primary = site + "guides/ledger";
  const secondary = site + "guides/review";
  const orphan = site + "guides/receipts";
  const snapshot = inventory();
  const base = required(snapshot.pages[0]);
  const home = {
    ...base,
    url: site,
    canonical: site,
    links: [primary, secondary],
  };
  function article(url: string, title: string, text: string, age: number) {
    return {
      ...base,
      url,
      title,
      h1: title,
      canonical: url,
      text,
      wordCount: text.split(" ").length,
      published: new Date(Date.now() - age * 86400000).toISOString(),
      purpose: "article" as const,
      fingerprint: randomUUID(),
    };
  }
  snapshot.url = site;
  snapshot.home = home;
  snapshot.pages = [
    home,
    article(
      primary,
      "Bank reconciliation guide",
      "Record the opening and closing balance for each account. Compare posted bank transactions against ledger entries, mark their differences, and log corrections. Flag missing transfers and identify external charges before reconciling the monthly statements. Document outstanding checks and keep the reconciliation report.",
      87,
    ),
    article(
      secondary,
      "Bank reconciliation checklist",
      "A bank reconciliation starts by checking the dates on a statement and identifying transactions that need review. Use receipt matching to verify what was paid before clearing reimbursements. Add notes to the expense record and return any discrepancies to the employee who filed it.",
      77,
    ),
    article(
      orphan,
      "Receipt matching workflow",
      "Receipt matching lets an accountant verify proof of payment. For accurate receipt matching, collect the original receipt, look up the expense, then compare the amount and vendor. Attach the receipt to the corresponding expense. The matching process ends after a final check.",
      36,
    ),
  ];
  snapshot.digest.totalPages = snapshot.pages.length;
  await admin.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(siteProfiles)
      .where(matches(scope, siteProfiles));
    if (row?.url !== site) throw new Error("Expected the reports fixture");
    await tx.insert(challenges).values({
      ...scope,
      hostname: row.hostname,
      method: "dns",
      value: randomUUID(),
      verifiedAt: new Date(),
    });
    await tx
      .update(siteProfiles)
      .set({
        setup: articleRepository(actor.id, site, 42, "/guides/{slug}", true),
      })
      .where(matches(scope, siteProfiles));
    await tx.insert(inventories).values({
      ...scope,
      url: site,
      exclusions: row.exclusions,
      status: "completed",
      finishedAt: new Date(),
      snapshot,
      profile: { ...profile, name: row.company },
      profileStatus: "completed",
      nextAt: null,
    });
  });
  const { search } = await articleTraffic(api, db, actor, scope, primary);
  await db`delete from search_daily where link_id=${search}`;
  await db`update property_links set date_from=current_date-30, date_to=current_date-3 where id=${search}`;
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position,country,device)
    select ${workspaceId},${projectId},${search},current_date-i,report,key,source,key||source,true,
      case when i>=17 then clicks else recent end,impressions,position,
      case when report='pairs' then 'usa' else '' end,case when report='pairs' then 'DESKTOP' else '' end
    from generate_series(3,30)i cross join (values
      ('totals','','',20,15,110,6),
      ('pages',${primary},'',12,8,64,8),
      ('pages',${secondary},'',6,6,31,10),
      ('pairs','bank reconciliation',${primary},10,8,57,8),
      ('pairs','bank reconciliation',${secondary},6,6,30,10),
      ('pairs','receipt matching',${orphan},1,1,2,2)
    ) as v(report,key,source,clicks,recent,impressions,position)`;
  return { primary, secondary, orphan };
}

if (import.meta.main) {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Improvement fixtures require local PostgreSQL");
  const scope = {
    workspaceId: resourceId.parse(process.argv[2]),
    projectId: resourceId.parse(process.argv[3]),
  };
  const api = openDatabase(config);
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  try {
    const [user] =
      await db`select id,name,email from "user" where id=${required(process.argv[4])}`;
    console.log(
      JSON.stringify(
        await improvementData(
          api,
          admin,
          db,
          required(user) as CurrentUser,
          scope,
        ),
      ),
    );
  } finally {
    await Promise.all([api.close(), admin.close(), db.close()]);
  }
}
