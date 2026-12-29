import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  authSchema,
  openDatabase,
  siteService,
  setupService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { localContext } from "../src/context-local";
import { tenant } from "../src/tenant";
import { inventory, profile, url } from "./inventory-fixture";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(raw).hostname))
    throw new Error("Context tests require local PostgreSQL");
}
const api = openDatabase(config);
const admin = connect(DATABASE_URL_UNPOOLED, 1);
const owner = {
  id: randomUUID(),
  name: "Editor",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const account = workspaceService(api, owner);
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await admin`delete from "user" where id=${owner.id}`;
  await Promise.all([admin.close(), api.close()]);
});

async function project() {
  const workspaceId = (await account.createWorkspace("Publisher")).id;
  const projectId = (await account.createProject(workspaceId, "Studio")).id;
  const scope = { workspaceId, projectId };
  const sites = siteService(api, owner, workspaceId, projectId);
  const read = () =>
    tenant(api, owner).scoped(workspaceId, projectId, "read", (tx) =>
      localContext(tx, scope),
    );
  expect((await read()).site).toBeNull();
  await sites.add({ url });
  expect((await read()).verified).toBe(false);
  await sites.issue({ method: "dns", hostname: new URL(url).hostname });
  await admin`update verification_challenges set verified_at=now(), checked_at=now(), last_error=null where project_id=${projectId}`;
  return { read, sites, scope };
}

test("Local context preserves the source and keeps fresh projects and their products separate", async () => {
  const draft = await project();
  const other = await project();
  for (const [site, price] of [
    [draft, 35],
    [other, 90],
  ] as const) {
    expect(await site.read()).toMatchObject({
      documents: [],
      references: [],
      complete: false,
      verified: true,
    });
    const state = await site.sites.get();
    if (!state) throw new Error("Missing website");
    await site.sites.save({
      ...state.profile,
      products: ["Coaching"],
      company: "Studio",
      description: "Language classes",
    });
    await setupService(api, owner, site.scope).edit({
      ownerFacts: [`Coaching costs $${price}.`],
      houseRules: "Use short sentences.",
    });
  }
  const first = await draft.read();
  expect(await draft.read()).toEqual(first);
  expect(first.products).toEqual(["Coaching"]);
  expect(
    first.documents.every((d) => d.provider === "owner" && d.author === null),
  ).toBe(true);
  expect(first.documents.flatMap((d) => d.passages)).toContainEqual({
    text: "Coaching costs $35.",
    kind: "fact",
    location: "Owner fact 1",
  });
  expect(first.documents.flatMap((d) => d.passages)).toContainEqual({
    text: "Use short sentences.",
    kind: "guidance",
    location: "House rules",
  });
  expect(JSON.stringify(first)).not.toContain("$90");
  expect(JSON.stringify(await other.read())).not.toContain("$35");
});

test("Inventory grounds suggestions and article references only in exact, supported passages", async () => {
  const { read, scope, sites } = await project();
  const { workspaceId, projectId } = scope;
  const quote = "Classes are limited to three people.";
  const ownerFacts = [quote];
  await setupService(api, owner, scope).edit({ ownerFacts });
  const snapshot = inventory();
  const home = snapshot.pages[0];
  if (!home) throw new Error("A home page is required");
  const evidence = home.text;
  const article = {
    ...home,
    url: url + "news",
    purpose: "landing" as const,
    text: "A writing sample for a blog.",
  };
  snapshot.pages.push(article);
  const website = {
    ...profile,
    offerings: ["Courses"],
    claims: [
      { kind: "offering", value: "Courses", quote: evidence, url },
      { quote: "A claim absent from the scan.", url },
      { quote: article.text, url: article.url },
    ],
  };
  await admin`insert into site_inventories(workspace_id,project_id,url,exclusions,status,snapshot,profile,profile_status)
    values(${workspaceId},${projectId},${url},'[]','completed',${JSON.stringify(snapshot)}::text::jsonb,${JSON.stringify(website)}::text::jsonb,'completed')`;
  const [idea] =
    await admin`insert into content_ideas(workspace_id,project_id,site,keyword,title,source,status)
    values(${workspaceId},${projectId},${url},'language','A language guide','owner','review') returning id`;
  const markdown =
    "## Live lessons\n\nSign up for professional courses.\n\n## Attendance\n\nClasses have a limit of three.\n\n## Details\n\nJoin us.";
  const claims = [
    {
      text: "Sign up for professional courses.",
      quote: evidence,
      factIds: ["S2"],
      verdict: "supported",
    },
    {
      text: "Classes have a limit of three.",
      quote,
      factIds: [],
      verdict: "supported",
    },
    { text: "Join us.", quote, factIds: [], verdict: "weak" },
    { text: "Missing", quote, factIds: [], verdict: "supported" },
    {
      text: "Join us.",
      quote: evidence,
      factIds: ["S3"],
      verdict: "supported",
    },
  ];
  const revision = {
    title: "Lessons",
    revision: 2,
    markdown,
    ownerFacts,
    report: { claims },
  };
  const editorial = {
    state: "blocked",
    revisions: [{ revision: 1, report: null }, revision],
  };
  const articleId = randomUUID();
  const source = { site: { pages: [{ n: 2, url, says: [evidence] }] } };
  const context = {
    publication: { live: { status: "live", url: article.url + "/" } },
  };
  await admin`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,evidence,plan,draft,editorial)
    values (${articleId},${workspaceId},${projectId},${idea.id},${owner.id},${JSON.stringify(context)}::text::jsonb,'{"market":{"language":"en"}}','{}','completed','write','done',${JSON.stringify(source)}::text::jsonb,'{}','{}',${JSON.stringify(editorial)}::text::jsonb)`;
  const result = await read();
  expect(result.complete).toBe(true);
  expect(result.references).toHaveLength(2);
  expect(result.references).toContainEqual({
    articleId,
    revision: 2,
    title: "Lessons",
    section: "Attendance",
    sourceUrl: null,
    quote,
  });
  expect(result.references).toContainEqual({
    articleId,
    revision: 2,
    title: "Lessons",
    section: "Live lessons",
    sourceUrl: url,
    quote: evidence,
  });
  expect(
    result.documents.filter((d) => d.provider === "website"),
  ).toMatchObject([
    {
      url,
      passages: [
        { text: evidence, claim: "Courses", product: "Courses", kind: "fact" },
      ],
    },
  ]);
  expect(
    result.documents.filter((d) => d.provider === "example"),
  ).toMatchObject([
    { url: article.url, passages: [{ text: article.text, kind: "example" }] },
  ]);
  expect(await read()).toEqual(result);
  await admin`update site_inventories set status='failed' where project_id=${projectId}`;
  expect(await read()).toMatchObject({
    complete: false,
    documents: result.documents,
  });
  const state = await sites.get();
  if (!state) throw new Error("Missing site");
  await sites.save({ ...state.profile, exclusions: ["/private"] });
  const limited = await read();
  expect(limited.websiteScope).not.toBe(result.websiteScope);
  expect(limited.documents.every((d) => d.provider === "owner")).toBe(true);
  await sites.save(state.profile);
  expect((await read()).websiteScope).toBe(result.websiteScope);
  await admin`update verification_challenges set last_error='missing' where project_id=${projectId}`;
  const revoked = await read();
  expect(revoked.verified).toBe(false);
  expect(revoked.documents.every((d) => d.provider === "owner")).toBe(true);
});
