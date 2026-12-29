import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { searchDashboard, type SearchFilters } from "@repo/contracts";
import { rolling24 } from "../../google/src/hourly";
import {
  authSchema,
  googleService,
  openDatabase,
  searchService,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { articleTraffic } from "./article-performance-data";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Search traffic tests require local PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const actor = {
  id: randomUUID(),
  name: "Search traffic",
  email: randomUUID() + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
afterAll(async () => {
  await db`delete from "user" where id=${actor.id}`;
  await Promise.all([api.close(), db.close()]);
});

test("GA4 reports only published organic sessions in the selected dates and stays independent of Search Console", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const workspace = workspaceService(api, actor);
  const { id: workspaceId } = await workspace.createWorkspace("Analytics");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Reports",
  );
  const scope = { workspaceId, projectId };
  const site = "https://reports.invalid/";
  await siteService(api, actor, workspaceId, projectId).add({ url: site });
  const service = searchService(api, actor, scope);
  const read = async (filters: SearchFilters) =>
    searchDashboard.parse(await service.dashboard(filters, rolling24));
  const period = { from: "2026-01-31", to: "2026-02-01" };
  expect((await read(period)).analytics).toBeNull();
  const { ga, search } = await articleTraffic(
    api,
    db,
    actor,
    scope,
    site + "accounting",
  );
  const result = await read(period);
  expect(result.report.metrics.clicks).toBe(40);
  expect(result.analytics).toMatchObject({
    days: 2,
    organicSessions: 14,
    status: "ready",
    limited: false,
  });
  const segmented = await read({ ...period, country: "can", device: "TABLET" });
  expect(segmented.report.segmented).toBe(true);
  expect(segmented.analytics).toEqual(result.analytics);
  await db`update analytics_daily set medium=null where link_id=${ga} and medium='cpc' and date=${period.from}`;
  await db`update analytics_daily set published=false where link_id=${ga} and medium='organic' and date=${period.to}`;
  expect((await read(period)).analytics).toMatchObject({
    days: 1,
    organicSessions: 0,
  });
  expect((await read({ ...period, to: period.from })).analytics).toMatchObject({
    days: 0,
    organicSessions: null,
  });
  const connections = googleService(
    api,
    actor,
    workspaceId,
    projectId,
    undefined,
  );
  await connections.unlink(search);
  const standalone = await read(period);
  expect(standalone.report.link).toBeNull();
  expect(standalone.analytics?.days).toBe(1);
  const all = await read({ range: "all" });
  expect(all.report.from).toBe("2026-01-02");
  expect(all.report.to).toBe("2026-02-27");
  expect(all.analytics?.days).toBe(56);
  expect((await read({ range: "7" })).analytics).toMatchObject({
    days: 7,
    organicSessions: 49,
  });
  await db`update property_links set property=jsonb_set(property,'{siteUrl}',to_jsonb('https://other.invalid/'::text)) where id=${ga}`;
  expect((await read(period)).analytics).toBeNull();
});
