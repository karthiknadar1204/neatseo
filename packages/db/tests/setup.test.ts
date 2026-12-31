import { articleRepository } from "./article-fixture";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  qualification,
  articleTypes,
  defaultAutomationModel,
  type ScheduleInput,
  setupRepository,
  type RepositoryPreview,
  type LaunchAutomation,
} from "@repo/contracts";
import {
  authSchema,
  contentService,
  libraryService,
  checkService,
  dueResearchProjects,
  projectModels,
  googleService,
  openDatabase,
  siteService,
  workspaceService,
  setupDirectory,
  setupService,
  pendingSetups,
} from "../src";
import { resumeSetupProfile } from "../src/automation";
import { claimInventories } from "../src/inventory-runner";
import { tenant } from "../src/tenant";
import { connect } from "../src/connection";
import { inventory, profile } from "./inventory-fixture";
import { projectCredential } from "./project-credential";
import { researchService } from "../src/research-service";
import { launchAge } from "../src/setup-rules";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Onboarding tests require local PostgreSQL");
}
const api = openDatabase(config),
  admin = connect(DATABASE_URL_UNPOOLED, 1);
const identity = () => ({
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
});
const owner = identity(),
  visitor = identity();
const accounts = workspaceService(api, owner);
const sites = setupDirectory(api, owner);
const unavailable = { github: "missing", available: false } as const;
function qualify(path: string) {
  return qualification.parse({
    url: "https://studio.example.org/" + path,
    checkedAt: new Date().toISOString(),
    verdict: "ready",
    destination: null,
    platform: "static",
    framework: "Astro",
    host: null,
    confidence: "medium",
    signals: ["Astro detected"],
    hasBlog: true,
    company: "Studio",
    country: "CA",
    language: "fr",
    confirmed: false,
    canContinue: true,
  });
}
async function workspace() {
  return (await accounts.createWorkspace("Studio")).id;
}
beforeAll(async () => {
  const { rows } = await api.db.execute(
    sql`select rolsuper, rolbypassrls from pg_roles where rolname=current_user`,
  );
  expect(rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false });
  await api.db.insert(authSchema.user).values([owner, visitor]);
});
afterAll(async () => {
  await admin`delete from "user" where id in (${owner.id},${visitor.id})`;
  await Promise.all([api.close(), admin.close()]);
});

test("concurrent callbacks share one project and inspection while independent folders resume by address", async () => {
  const workspaceId = await workspace();
  const first = qualify("courses");
  const before = await sites.list();
  await expect(
    sites.open({ ...first, canContinue: false }, { workspaceId }),
  ).rejects.toMatchObject({ code: "QUALIFICATION_REQUIRED" });
  expect(await sites.list()).toEqual(before);
  const rows = await Promise.all(
    Array.from({ length: 5 }, () => sites.open(first, { workspaceId })),
  );
  expect(new Set(rows.map((r) => r.projectId)).size).toBe(1);
  const primary = rows[0]!;
  const alias = await sites.open(
    { ...first, url: "https://www.studio.example.org/courses/" },
    { workspaceId },
  );
  expect(alias.projectId).toBe(primary.projectId);
  const second = await sites.open(qualify("store"), { workspaceId });
  expect(second.projectId).not.toBe(primary.projectId);
  expect(
    (await sites.list()).filter((s) => s.workspaceId === workspaceId),
  ).toHaveLength(2);
  expect(await sites.open(qualify("store/"), { workspaceId })).toEqual(second);
  const service = setupService(api, owner, primary);
  const jobs = (await pendingSetups(api)).filter(
    (s) => s.projectId === primary.projectId,
  );
  expect(jobs).toHaveLength(1);
  expect(await service.inspect()).toBe(jobs[0]!.inspection!);
  expect(await service.preferences()).toEqual(
    (await service.state(unavailable)).preferences,
  );
  expect(await service.state(unavailable)).toMatchObject({
    preferences: { company: "Studio", country: "CA", language: "fr" },
    step: "website",
    verified: false,
    canActivate: false,
  });
  await expect(
    sites.open(qualify("other"), { workspaceId, projectId: second.projectId }),
  ).rejects.toMatchObject({ code: "PRIMARY_DOMAIN_SET" });
});

test("onboarding keeps a supported language without a country and respects explicit markets", async () => {
  const workspaceId = await workspace();
  for (const [language, country, expected] of [
    ["hi", null, "IN"],
    ["es", null, "ES"],
    ["fr", null, "FR"],
    ["es", "US", "US"],
    ["fr", "CA", "CA"],
  ] as const) {
    const input = {
      ...qualify(language + "-" + (country ?? "auto")),
      language,
      country,
    };
    const project = await sites.open(input, { workspaceId });
    const resumed = await sites.open(input, { workspaceId });
    expect(resumed.projectId).toBe(project.projectId);
    const service = setupService(api, owner, resumed);
    expect((await service.state(unavailable)).preferences).toMatchObject({
      country: expected,
      language,
    });
  }
});

test("a monitoring project keeps its proof, profile, and project identity through setup and revocation", async () => {
  const workspaceId = await workspace();
  const projectId = (await accounts.createProject(workspaceId, "Existing")).id;
  const input = qualify("portfolio/");
  const monitor = siteService(api, owner, workspaceId, projectId);
  await monitor.add({ url: input.url });
  const hostname = new URL(input.url).hostname;
  await monitor.issue({ hostname, method: "dns" });
  await admin`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`;
  const row = await sites.open(input, { workspaceId });
  expect(row.projectId).toBe(projectId);
  const service = setupService(api, owner, { workspaceId, projectId });
  const initial = await service.state(unavailable);
  expect(initial.verified).toBe(true);
  await expect(
    service.detectLaunch(qualify("other").url, null, null),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  const evidence = await service.detectLaunch(initial.url, "2022-02-12", {
    linkId: randomUUID(),
    date: "2016-01-01",
  });
  expect(evidence).toMatchObject({
    source: "archive",
    launchedAt: "2022-02-12",
  });
  expect((await service.state(unavailable)).age).toEqual(initial.age);
  const prior = await monitor.get();
  await service.edit({ company: "Atelier du Nord" });
  expect(await monitor.get()).toMatchObject({
    profile: {
      company: "Atelier du Nord",
      description: prior!.profile.description,
    },
    domains: prior!.domains,
  });
  await admin`update verification_challenges set last_error='missing' where project_id=${projectId}`;
  expect(await service.state(unavailable)).toMatchObject({
    verified: false,
    canActivate: false,
    preferences: { company: "Atelier du Nord" },
  });
  expect((await monitor.get())?.domains[0]?.status).toBe("invalid");
});

test("other workspaces cannot read or mutate setup and project editors cannot administer it", async () => {
  const workspaceId = await workspace();
  const { projectId } = await sites.open(qualify("public"), { workspaceId });
  const hidden = setupService(api, visitor, { workspaceId, projectId });
  const guest = setupDirectory(api, visitor);
  expect(await guest.list()).toEqual([]);
  await expect(
    guest.open(qualify("other"), { workspaceId }),
  ).rejects.toMatchObject({ status: 404 });
  for (const attempt of [
    hidden.current,
    hidden.previous,
    hidden.inspect,
    () => hidden.edit({ review: true }),
    () => hidden.repository(null),
  ]) {
    await expect(attempt()).rejects.toMatchObject({ status: 404 });
  }
  const wrong = setupService(api, owner, {
    workspaceId: await workspace(),
    projectId,
  });
  await expect(wrong.current()).rejects.toMatchObject({ status: 404 });
  const { token } = await accounts.invite(workspaceId, {
    role: "editor",
    email: visitor.email,
    projectIds: [projectId],
  });
  await workspaceService(api, visitor).accept(token);
  expect(await guest.list()).toEqual([]);
  await expect(hidden.current()).rejects.toMatchObject({ code: "OWNER_ONLY" });
  await expect(hidden.edit({ review: true })).rejects.toMatchObject({
    code: "OWNER_ONLY",
  });
  expect(
    (
      await setupService(api, owner, { workspaceId, projectId }).state(
        unavailable,
      )
    ).preferences.review,
  ).toBe(false);
});

test("repository selection survives resume, blocks duplicate assignment and rejects changed or revoked launch inputs", async () => {
  const workspaceId = await workspace();
  const site = await sites.open(qualify("new"), { workspaceId });
  const first = setupService(api, owner, site);
  const second = setupService(
    api,
    owner,
    await sites.open(qualify("home"), { workspaceId }),
  );
  const target = setupRepository.parse({
    installationId: 123,
    repositoryId: 456,
    fullName: "studio/docs",
    branch: "main",
    sha: "a".repeat(40),
    login: "studio",
    ownerId: owner.id,
    githubUserId: 7,
    canPublish: true,
  });
  await first.repository(target);
  const sibling = setupService(
    api,
    owner,
    await sites.open(qualify("catalog"), { workspaceId: await workspace() }),
  );
  expect(await sibling.previous()).toEqual({
    prior: target,
    used: [target.repositoryId],
  });
  await expect(sibling.repository(target)).rejects.toMatchObject({
    code: "GITHUB_IN_USE",
  });
  const unrelated = setupService(
    api,
    visitor,
    await setupDirectory(api, visitor).open(qualify("visitor"), {}),
  );
  expect(await unrelated.previous()).toEqual({ prior: null, used: [] });
  const other = { ...target, repositoryId: 457, fullName: "studio/catalog" };
  await sibling.repository(other);
  expect(await sibling.previous()).toEqual({
    prior: other,
    used: [target.repositoryId],
  });
  expect(await first.previous()).toEqual({
    prior: target,
    used: [other.repositoryId],
  });
  await sibling.repository(null);
  expect(await second.previous()).toEqual({
    prior: target,
    used: [target.repositoryId],
  });
  await expect(
    second.repository({ ...target, ownerId: visitor.id }),
  ).rejects.toMatchObject({ code: "GITHUB_ACCESS" });
  await expect(second.repository(target)).rejects.toMatchObject({
    code: "GITHUB_IN_USE",
  });
  const live = { github: "ready", available: true } as const;
  expect((await first.state(live)).step).toBe("website");
  await verifySite(site);
  const ready = await first.state({ ...live, google: "ready" });
  expect(ready).toMatchObject({
    step: "github",
    github: "unknown",
    canActivate: false,
  });
  for (const github of [
    "revoked",
    "unknown",
    "read_only",
    "changed",
  ] as const) {
    expect(await first.state({ ...live, github })).toMatchObject({
      step: "github",
      canActivate: false,
    });
  }
  await expect(
    first.activate(ready.revision, { ...live, github: "revoked" }, undefined),
  ).rejects.toMatchObject({ code: "SETUP_INCOMPLETE" });
  await first.repository({ ...target, sha: "b".repeat(40) });
  await expect(
    first.activate(ready.revision, live, undefined),
  ).rejects.toMatchObject({
    code: "SETUP_CHANGED",
  });
  await first.repository(null);
  expect(await second.previous()).toEqual({ prior: null, used: [] });
  await second.repository(target);
  expect((await second.state(live)).repository).toEqual(target);
});

test("editorial controls normalize supported values, preserve concurrent changes and reject invalid edits atomically", async () => {
  const row = await sites.open(qualify("marketing"), {
    workspaceId: await workspace(),
  });
  const service = setupService(api, owner, row);
  const maxFact = "t".repeat(240);
  await Promise.all([
    service.edit({ country: "CA", language: "en", review: true }),
    service.edit({
      ownerFacts: ["   First   fact here ", "", "first FACT here ", maxFact],
      houseRules: "   Use SI units  ",
    }),
    service.edit({
      disabledTypes: ["tutorial", "tutorial", "opinion", "comparison"],
      disabledBlocks: ["faq", "cover", "faq"],
    }),
  ]);
  expect((await service.state(unavailable)).preferences).toMatchObject({
    country: "CA",
    language: "en",
    review: true,
    houseRules: "Use SI units",
    ownerFacts: ["First fact here", maxFact],
    disabledTypes: ["tutorial", "comparison", "opinion"],
    disabledBlocks: ["cover", "faq"],
  });
  await service.edit({ country: "FR", language: "fr" });
  const saved = (await service.state(unavailable)).preferences;
  expect(saved).toMatchObject({ country: "FR", language: "fr" });
  await expect(
    service.edit({ country: "IN", language: "fr" }),
  ).rejects.toMatchObject({ code: "SETUP_MARKET" });
  for (const change of [
    { ownerFacts: ["a".repeat(7)] },
    { ownerFacts: [maxFact + "x"] },
    { ownerFacts: Array<string>(9).fill(maxFact) },
    { houseRules: "a".repeat(2001) },
    { disabledTypes: articleTypes.filter((type) => type !== "data-study") },
    { launchDate: "2024-02-31" },
  ]) {
    await expect(
      service.edit({ ...change, review: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  expect((await service.state(unavailable)).preferences).toEqual(saved);
});

test("inspection and age evidence are bound to the site, current job and connected search property", async () => {
  const q = qualify("lessons");
  const row = await sites.open(q, { workspaceId: await workspace() });
  const service = setupService(api, owner, row);
  const original = (await service.inspect())!;
  await service.failed(original);
  expect((await service.state(unavailable)).inspection).toBe("failed");
  const id = (await service.inspect())!;
  expect(id).not.toBe(original);
  await service.failed(original);
  expect((await service.state(unavailable)).inspection).toBe("pending");
  const age = { registeredAt: "2010-04-01", archivedAt: "2019-05-04" };
  await service.inspected(randomUUID(), q, age);
  await service.inspected(id, qualify("wrong"), age);
  expect((await service.current()).setup).toMatchObject({ inspection: id });
  expect((await service.current()).setup.age).toBeUndefined();
  await service.inspected(id, q, age);
  await service.inspected(id, q, { registeredAt: null, archivedAt: null });
  expect(await service.inspect()).toBeUndefined();
  await service.failed(id);
  expect((await service.state(unavailable)).inspection).toBe("complete");
  expect(
    (await pendingSetups(api)).some((p) => p.projectId === row.projectId),
  ).toBeFalse();
  const link = randomUUID();
  await service.searched(link, "2018-04-05");
  await service.searched(link, "2021-02-01");
  const { setup } = await service.current();
  expect(setup.search).toEqual({ linkId: link, date: "2018-04-05" });
  expect((await service.state(unavailable)).age).toMatchObject({
    ...age,
    source: "archive",
    launchedAt: age.archivedAt,
  });
  await service.edit({ launchDate: "2020-02-01" });
  expect((await service.state(unavailable)).age).toMatchObject({
    source: "owner",
    launchedAt: "2020-02-01",
  });
  await service.edit({ launchDate: null });
  expect((await service.state(unavailable)).age.source).toBe("archive");
  expect(launchAge(setup, "2020-01-01", "2016-01-01").source).toBe("archive");
  expect(launchAge(setup, age.archivedAt, null).source).toBe("search");
  const registration = { age: { ...age, archivedAt: null } };
  expect(launchAge(registration, null, null)).toMatchObject({
    source: null,
    launchedAt: null,
  });
  expect(launchAge(registration, null, "2020-02-01")).toMatchObject({
    source: "site",
    launchedAt: "2020-02-01",
  });
  const edge = new Date();
  edge.setUTCMonth(edge.getUTCMonth() - 16);
  edge.setUTCDate(edge.getUTCDate() + 7);
  expect(
    launchAge(registration, edge.toISOString().slice(0, 10), null),
  ).toMatchObject({ source: "search", atLeast: true });
  edge.setUTCDate(edge.getUTCDate() + 1);
  expect(
    launchAge(registration, edge.toISOString().slice(0, 10), null).atLeast,
  ).toBeFalse();
});

test("signed-in personal setup resumes the root and keeps search evidence scoped to each linked folder", async () => {
  const root = await sites.open(qualify(""), {});
  const { workspaceId } = root;
  expect((await accounts.listWorkspaces()).find((w) => w.personal)?.id).toBe(
    workspaceId,
  );
  expect(await sites.open(qualify(""), {})).toEqual(root);
  const folder = await sites.open(qualify("articles/"), {});
  expect(folder.projectId).not.toBe(root.projectId);
  const key = randomBytes(32).toString("base64");
  const search = googleService(api, owner, workspaceId, folder.projectId, key);
  const main = googleService(api, owner, workspaceId, root.projectId, key);
  const rootSetup = setupService(api, owner, root);
  const nested = setupService(api, owner, folder);
  const grant = await search.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  expect((await rootSetup.state(unavailable)).google).toBe("connected");
  const domain = {
    service: "search" as const,
    name: "Studio",
    siteUrl: root.url,
    id: "sc-domain:example.org",
    timeZone: "America/Los_Angeles",
    streamId: null,
  };
  const rootId = await main.link(grant, domain);
  const broad = await search.link(grant, domain);
  await nested.searched(broad, "2019-01-01");
  expect(await nested.state(unavailable)).toMatchObject({
    google: "mismatch",
    age: { source: null },
  });
  expect((await rootSetup.state(unavailable)).google).toBe("ready");
  await search.unlink(broad);
  const exact = await search.link(grant, {
    ...domain,
    id: folder.url,
    siteUrl: folder.url,
  });
  expect(await nested.state(unavailable)).toMatchObject({
    google: "ready",
    age: { source: null },
  });
  await nested.searched(exact, "2021-02-01");
  expect(await nested.state(unavailable)).toMatchObject({
    google: "ready",
    age: { source: "search", launchedAt: "2021-02-01" },
  });
  expect((await rootSetup.state(unavailable)).age.source).toBeNull();
  await admin`update google_grants set reconnect=true where id=${grant}`;
  expect(await nested.state(unavailable)).toMatchObject({
    google: "revoked",
    age: { source: null },
  });
  expect((await rootSetup.state(unavailable)).google).toBe("revoked");
  await main.unlink(rootId);
});

test("review jobs belong to one binding and only the active review can replace it", async () => {
  const scope = await sites.open(qualify("review"), {
    workspaceId: await workspace(),
  });
  await verifySite(scope);
  const service = setupService(api, owner, scope);
  const live = { github: "ready", available: true } as const;
  const selected = setupRepository.parse({
    installationId: 389,
    repositoryId: 471,
    fullName: "team/old",
    branch: "main",
    sha: "c".repeat(40),
    login: "studio",
    ownerId: owner.id,
    githubUserId: 7,
    canPublish: true,
  });
  const match = { ...selected, repositoryId: 472, fullName: "team/site" };
  const queued = async () => {
    const { setup } = await service.current();
    const id = setup.githubJob!;
    expect(id).toBeTruthy();
    expect(
      (await pendingSetups(api)).some(
        (s) => s.projectId === scope.projectId && s.review === id,
      ),
    ).toBeTrue();
    expect(await service.state(live)).toMatchObject({
      github: "checking",
      canActivate: false,
    });
    return id;
  };
  const review = {
    verdict: "match",
    named: 8,
    found: 8,
    matches: 1,
    previous: selected.fullName,
  } as const;
  const retry = (expected: typeof selected) =>
    service.githubEvent(
      selected.installationId,
      { action: "recheck", removed: [] },
      expected,
    );
  const initial = (expected: typeof selected) =>
    service.githubEvent(
      selected.installationId,
      { action: "initial", removed: [] },
      expected,
    );
  await service.bind(selected, { expected: null });
  const first = await queued();
  expect(await retry(selected)).toBeFalse();
  expect(await initial(selected)).toBeFalse();
  await service.bind(selected, {
    expected: selected,
    completed: {
      job: first,
      review: {
        ...review,
        verdict: "mismatch",
        found: 0,
        matches: 0,
        previous: null,
      },
    },
  });
  const blocked = await service.state(live);
  expect(blocked).toMatchObject({
    github: "mismatch",
    canActivate: false,
    step: "github",
  });
  await expect(
    service.activate(blocked.revision, live, undefined),
  ).rejects.toMatchObject({
    code: "SETUP_INCOMPLETE",
  });
  expect(await initial(selected)).toBeFalse();
  expect(await retry(match)).toBeFalse();
  expect(await retry(selected)).toBeTrue();
  const next = await queued();
  expect(next).not.toBe(first);
  await service.failed(next);
  expect(await service.state(live)).toEqual(blocked);
  for (const verdict of ["unknown", "failed"] as const) {
    expect(await retry(selected)).toBeTrue();
    await service.bind(selected, {
      expected: selected,
      completed: {
        job: await queued(),
        review: { verdict, named: 0, found: 0, matches: 0, previous: null },
      },
    });
    expect(await service.state(live)).toEqual(blocked);
    await expect(
      service.activate(blocked.revision, live, undefined),
    ).rejects.toMatchObject({
      code: "SETUP_INCOMPLETE",
    });
  }
  const renamed = { ...selected, fullName: "team/renamed" };
  await service.bind(renamed, { expected: selected });
  expect(await retry(selected)).toBeFalse();
  await service.failed(await queued());
  expect(await service.state(live)).toMatchObject({
    github: "mismatch",
    repository: renamed,
    repositoryReview: blocked.repositoryReview,
  });
  expect(await retry(renamed)).toBeTrue();
  const job = await queued();
  await service.bind(match, {
    expected: renamed,
    completed: { job: next, review },
  });
  expect(await queued()).toBe(job);
  const recovered = { ...review, previous: renamed.fullName };
  await service.bind(match, {
    expected: renamed,
    completed: { job, review: recovered },
  });
  await service.revoke(selected);
  expect(await service.state(live)).toMatchObject({
    github: "unknown",
    step: "github",
    repository: match,
    repositoryReview: recovered,
  });
  expect(await initial(match)).toBeFalse();
  expect(await retry(selected)).toBeFalse();
  expect(await retry(match)).toBeTrue();
  const last = await queued();
  await service.repository(null);
  await expect(
    service.bind(match, { expected: match, completed: { job: last, review } }),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await service.failed(last);
  expect((await service.current()).setup).not.toHaveProperty("repository");
  expect(
    (await pendingSetups(api)).some(
      (s) => s.projectId === scope.projectId && s.review,
    ),
  ).toBeFalse();
  await service.repository(selected);
  expect(await initial(match)).toBeFalse();
  expect(await initial(selected)).toBeTrue();
  expect(await initial(selected)).toBeFalse();
  await service.failed(await queued());
  expect(await service.state(live)).toMatchObject({
    github: "unknown",
    canActivate: false,
  });
  expect(await initial(selected)).toBeFalse();
  expect(await retry(selected)).toBeTrue();
  await service.bind(selected, {
    expected: selected,
    completed: { job: await queued(), review: { ...review, previous: null } },
  });
  expect(await service.state(live)).toMatchObject({
    github: "unknown",
    canActivate: false,
  });
});

async function verifySite(scope: {
  projectId: string;
  workspaceId: string;
  url: string;
}) {
  const { projectId, workspaceId, url } = scope;
  const monitor = siteService(api, owner, workspaceId, projectId);
  await monitor.issue({ hostname: new URL(url).hostname, method: "dns" });
  await admin`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`;
  return monitor;
}

test("late onboarding credentials resume the initial business profile once through normal inventory maintenance", async () => {
  for (const event of ["verification", "selection"]) {
    const scope = await sites.open(qualify(""), {
      workspaceId: await workspace(),
    });
    const { workspaceId, projectId, url } = scope;
    const vault = randomBytes(32).toString("base64");
    const key = await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      "openai",
      vault,
    );
    const other = await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      "dataforseo",
      vault,
    );
    const verified = (connectionId: string) =>
      tenant(api, owner).scoped(workspaceId, projectId, "write", (tx) =>
        resumeSetupProfile(tx, scope, connectionId),
      );
    const [scan] =
      await admin`insert into site_inventories(workspace_id,project_id,url,exclusions,status,snapshot,profile_status,profile_error,next_at)
      values (${workspaceId},${projectId},${url},'[]','completed',${JSON.stringify(inventory())}::text::jsonb,'unavailable','CONNECTION_UNAVAILABLE', now()+interval '6 hours') returning id`;
    await verified(key.id);
    await verifySite(scope);
    await verified(other.id);
    expect(await claimInventories(api, scope)).toHaveLength(0);
    if (event === "selection") {
      await projectModels(api, owner, scope).save({
        version: 0,
        roles: {
          onboarding: {
            primary: {
              connectionId: key.id,
              model: defaultAutomationModel.model,
            },
          },
        },
      });
    } else {
      await Promise.all([verified(key.id), verified(key.id)]);
    }
    const [row] =
      await admin`select profile_status, profile_error,profile_attempts from site_inventories where project_id=${projectId}`;
    expect(row).toMatchObject({
      profile_status: "queued",
      profile_error: null,
      profile_attempts: 0,
    });
    const claims = (
      await Promise.all([
        claimInventories(api, scope),
        claimInventories(api, scope),
      ])
    ).flat();
    expect(claims).toHaveLength(1);
    expect(claims[0]?.id).toBe(scan.id);
    await verified(key.id);
    expect(await claimInventories(api, scope)).toHaveLength(0);
  }
});

test("key verification preserves user profiles, prior attempts and uncertain receipts", async () => {
  const scope = await sites.open(qualify(""), {
    workspaceId: await workspace(),
  });
  await verifySite(scope);
  const { workspaceId, projectId, url } = scope;
  const key = await projectCredential(
    api,
    owner,
    workspaceId,
    projectId,
    "openai",
    randomBytes(32).toString("base64"),
  );
  await admin`insert into site_inventories(workspace_id,project_id,url,exclusions,status,snapshot,profile_status,profile,profile_locked,next_at)
    values (${workspaceId},${projectId},${url},'[]','completed',${JSON.stringify(inventory())}::text::jsonb,'unavailable',${JSON.stringify(profile)}::text::jsonb,true,now()+interval '6 hours')`;
  async function unchanged() {
    const state = async () =>
      (
        await admin`select * from site_inventories where project_id=${projectId}`
      )[0];
    const before = await state();
    await tenant(api, owner).scoped(workspaceId, projectId, "write", (tx) =>
      resumeSetupProfile(tx, scope, key.id),
    );
    expect(await state()).toEqual(before);
  }
  await unchanged();
  await admin`update site_inventories set profile_locked=false where project_id=${projectId}`;
  await unchanged();
  await admin`update site_inventories set profile=null,profile_attempts=1 where project_id=${projectId}`;
  await unchanged();
  await admin`update site_inventories set profile_status='uncertain',profile_job=jsonb_build_object('responseId',${randomUUID()}::text) where project_id=${projectId}`;
  await unchanged();
});

async function preview(repositoryId: number) {
  const scope = await sites.open(qualify(""), {
    workspaceId: await workspace(),
  });
  const monitor = await verifySite(scope);
  const { url } = scope;
  const service = setupService(api, owner, scope);
  const repo = setupRepository.parse({
    installationId: 381,
    repositoryId,
    fullName: "team/content",
    branch: "main",
    sha: "d".repeat(40),
    login: "studio",
    ownerId: owner.id,
    githubUserId: 7,
    canPublish: true,
  });
  const live = { github: "ready", available: true } as const;
  await service.bind(repo, { expected: null });
  const first = (await service.current()).setup.githubJob!;
  expect((await service.state({ ...live, available: false })).github).toBe(
    "queued",
  );
  const retry = async () => {
    expect(
      await service.githubEvent(
        repo.installationId,
        { action: "recheck", removed: [] },
        repo,
      ),
    ).toBeTrue();
    return (await service.current()).setup.githubJob!;
  };
  const complete = (job: string, preview: RepositoryPreview) =>
    service.bind(repo, {
      expected: repo,
      completed: {
        job,
        review: {
          verdict: "match",
          previous: null,
          named: 3,
          found: 3,
          matches: 0,
          inspection: {
            sha: repo.sha,
            site: url,
            inspectedAt: new Date().toISOString(),
            identity: {
              root: "",
              verdict: "match",
              signals: [],
              candidates: [""],
              assets: { named: 3, found: 3 },
            },
            files: 3,
            excluded: 0,
            pages: 1,
            deployments: 0,
            proposal: null,
            implementation: articleRepository(
              owner.id,
              url,
              repositoryId,
              "/guides/{slug}",
              true,
            ).repositoryReview.inspection!.implementation,
            preview,
          },
        },
      },
    });
  const pending = { status: "pending", reason: "Building" } as const;
  const done = {
    status: "complete" as const,
    id: first,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    captures: [],
  };
  await complete(first, done);
  const ready = await service.state(live);
  expect(ready).toMatchObject({
    github: "ready",
    step: "google",
    canActivate: false,
  });
  return {
    scope,
    service,
    monitor,
    repo,
    live,
    first,
    complete,
    retry,
    pending,
    done,
    ready,
  };
}
test("preview checkpoints preserve the active binding, isolate retries and expire when the site scope changes", async () => {
  const {
    scope: { projectId },
    service,
    monitor,
    repo,
    live,
    first,
    complete,
    retry,
    pending,
    done,
    ready,
  } = await preview(449);
  const launch = {
    id: randomUUID(),
    stage: "live",
    status: "complete",
    revision: ready.revision,
    error: null,
  } as const;
  await admin`update site_profiles set setup=jsonb_set(setup,'{launch}',${JSON.stringify(launch)}::text::jsonb) where project_id=${projectId}`;
  const second = await retry();
  await complete(second, pending);
  await service.revoke(repo, first);
  await complete(first, done);
  expect((await service.current()).setup).toMatchObject({
    githubJob: second,
    repository: repo,
    launch,
    repositoryReview: { inspection: { preview: pending } },
  });
  await complete(second, { ...done, id: second });
  expect((await service.current()).setup.launch).toEqual(launch);
  expect(
    (await service.state({ ...live, github: "changed" })).repositoryReview,
  ).toBeNull();
  await monitor.save((await monitor.get())!.profile);
  expect((await service.current()).setup.launch).toEqual(launch);
  const third = await retry();
  await complete(third, pending);
  await service.failed(third);
  expect(await service.state(live)).toMatchObject({
    github: "unknown",
    canActivate: false,
    launch: null,
    repositoryReview: {
      inspection: { sha: repo.sha, preview: { status: "failed" } },
    },
  });
  const fourth = await retry();
  await complete(fourth, pending);
  await monitor.save({
    ...(await monitor.get())!.profile,
    exclusions: ["/internal"],
  });
  await complete(fourth, { ...done, id: fourth });
  const result = await service.current();
  expect(result.setup.repository).toEqual(repo);
  expect(result.setup.githubJob).toBeUndefined();
  expect(result.setup.repositoryReview).toBeUndefined();
});

async function readyActivation(repositoryId: number) {
  const { scope, service } = await preview(repositoryId);
  const { workspaceId, projectId, url } = scope;
  const vault = randomBytes(32).toString("base64");
  const live = { github: "ready", google: "ready", available: true } as const;
  await projectCredential(api, owner, workspaceId, projectId, "openai", vault);
  const account = await projectCredential(
    api,
    owner,
    workspaceId,
    projectId,
    "dataforseo",
    vault,
  );
  const search = googleService(api, owner, workspaceId, projectId, vault);
  const grant = await search.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  const property = {
    service: "search" as const,
    name: "Studio",
    siteUrl: url,
    id: url,
    timeZone: "America/Los_Angeles",
    streamId: null,
  };
  const link = await search.link(grant, property);
  return {
    scope,
    service,
    account,
    search,
    grant,
    property,
    link,
    vault,
    live,
  };
}

async function unifiedActivation(repositoryId: number) {
  const { scope, service, vault, live, account } =
    await readyActivation(repositoryId);
  const { workspaceId, projectId } = scope;
  const { revision } = await service.state(live);
  const library = libraryService(api, owner, workspaceId, projectId);
  const preview = await library.visibilitySetup();
  const set = await library.saveVisibilitySet({
    revision: preview.revision,
    company: preview.catalog.company,
    brandNames: { aliases: [], exclusions: [] },
    competitors: [],
    questions: [
      {
        text: "How can I manage documents?",
        product: "Documents",
        buyer: "Teams",
        topic: "Collaboration",
        evidence: "",
        market: "United States",
        language: "en",
        intent: "Evaluate options",
        journey: "consideration",
        targetUrl: "",
        source: "manual",
      },
    ],
    track: "monitoring",
  });
  expect((await service.state(live)).revision).toBe(revision);
  const checks = checkService(api, owner, workspaceId, projectId, vault);
  const policy: LaunchAutomation = {
    recurring: true,
    articlesPerWeek: 2,
    publishing: "manual",
    ranking: false,
    review: true,
    improvements: false,
  };
  async function plan(): Promise<ScheduleInput> {
    const quote = await account.service.preview({
      connectionId: account.id,
      setId: set.id,
      targetIds: ["google-overview", "google-mode"],
      markets: ["United States"],
      language: "en",
      repeats: 1,
      inputTokens: 4096,
      outputTokens: 512,
      retries: 0,
      judgment: false,
      rendering: false,
      funding: "customer",
    });
    expect(quote.eligible).toBe(2);
    return {
      quoteId: quote.id,
      setVersion: set.version,
      requestKey: randomUUID(),
      timing: {
        time: "09:00",
        timeZone: "America/New_York",
        weekday: 3,
        cadence: "weekly",
      },
      missed: "skip",
      startNow: true,
      discoverQuestions: true,
      monthlyLimitMicros: quote.cost.total * 5,
    };
  }
  const activate = (monitoring: ScheduleInput) =>
    service.activate(revision, live, vault, policy, monitoring);
  return {
    ...scope,
    plan,
    activate,
    service,
    checks,
    revision,
    live,
    vault,
    policy,
    account,
  };
}

test("combined activation queues one approved check and one launch under simultaneous submissions", async () => {
  const {
    workspaceId,
    projectId,
    plan,
    activate,
    service,
    checks,
    revision,
    live,
    vault,
    policy,
    account,
  } = await unifiedActivation(454);
  const monitoring = await plan();
  const { monthlyLimitMicros } = monitoring;
  await expect(
    service.activate(revision, live, vault, undefined, monitoring),
  ).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
  await expect(
    activate({ ...monitoring, startNow: undefined }),
  ).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
  await expect(
    activate({ ...monitoring, monthlyLimitMicros: 1 }),
  ).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
  expect((await service.state(live)).active).toBeFalse();
  expect(
    (await accounts.getProject(workspaceId, projectId)).scheduled,
  ).toBeFalse();
  expect(await checks.schedules()).toHaveLength(0);
  expect((await account.service.get()).holds).toHaveLength(0);
  const result = await Promise.all([
    activate(monitoring),
    activate(monitoring),
  ]);
  expect(result.sort()).toEqual([false, true]);
  expect((await service.state(live)).active).toBeTrue();
  expect(
    (await accounts.getProject(workspaceId, projectId)).scheduled,
  ).toBeTrue();
  const schedules = await checks.schedules();
  expect(schedules).toHaveLength(1);
  expect(schedules[0]).toMatchObject({
    status: "active",
    timing: { ...monitoring.timing, startNow: true, discoverQuestions: true },
    quoteId: monitoring.quoteId,
    monthlyLimitMicros,
    occurrences: [{ status: "started", progress: { planned: 2, pending: 2 } }],
  });
  expect((await service.current()).setup.launch?.automation).toEqual(policy);
  expect((await account.service.get()).holds).toHaveLength(1);
  expect(
    await admin`select id from audit_events where project_id=${projectId} and action='schedule.enabled'`,
  ).toHaveLength(1);
  await expect(
    activate({ ...monitoring, monthlyLimitMicros: monthlyLimitMicros + 1 }),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await checks.updateSchedule(schedules[0]!.id, { action: "pause" });
  await accounts.updateProject(workspaceId, projectId, { scheduled: false });
  expect(await activate(monitoring)).toBeFalse();
  expect(
    (await accounts.getProject(workspaceId, projectId)).scheduled,
  ).toBeFalse();
  expect((await checks.schedules())[0]?.status).toBe("paused");
});

test("expired monitoring approvals and existing schedules cannot create a partial or duplicate launch", async () => {
  const {
    workspaceId,
    projectId,
    plan,
    activate,
    service,
    checks,
    live,
    account,
  } = await unifiedActivation(455);
  const expired = await plan();
  await admin`update spend_quotes set expires_at=now()-interval '1 minute' where id=${expired.quoteId} and project_id=${projectId}`;
  await expect(activate(expired)).rejects.toMatchObject({
    code: "QUOTE_EXPIRED",
  });
  expect(
    (await accounts.getProject(workspaceId, projectId)).scheduled,
  ).toBeFalse();
  expect((await service.state(live)).active).toBeFalse();
  await accounts.updateProject(workspaceId, projectId, { scheduled: true });
  const active = await plan();
  const schedule = await checks.createSchedule(active);
  const next = await plan();
  await expect(activate(next)).rejects.toMatchObject({
    code: "MONITORING_ACTIVE",
  });
  expect((await service.state(live)).active).toBeFalse();
  await checks.updateSchedule(schedule.id, { action: "cancel" });
  await expect(activate(active)).rejects.toMatchObject({
    code: "REQUEST_CONFLICT",
  });
  expect(await activate(next)).toBeTrue();
  expect((await checks.schedules()).map((s) => s.status)).toEqual([
    "active",
    "canceled",
  ]);
  expect((await account.service.get()).holds).toHaveLength(2);
});

for (const publishing of [undefined, "request", "merge", "manual"] as const)
  test(`Activation starts once and respects the publishing choice (${publishing ?? "research only"})`, async () => {
    const recurring = publishing !== undefined;
    const {
      scope,
      service,
      account,
      search,
      grant,
      property,
      link,
      vault,
      live,
    } = await readyActivation(
      publishing ? { request: 451, merge: 452, manual: 453 }[publishing] : 450,
    );
    const { workspaceId, projectId, url } = scope;
    if (publishing === "manual") {
      const before = await service.state(live);
      await account.service.credentials.revoke(account.id, {
        version: account.version,
      });
      expect(await service.state(live)).toMatchObject({
        step: "providers",
        canActivate: false,
        providers: { model: true, research: false },
      });
      await expect(
        service.activate(before.revision, live, vault),
      ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
      await projectCredential(
        api,
        owner,
        workspaceId,
        projectId,
        "dataforseo",
        vault,
      );
    }
    if (!publishing) {
      const revoked = await projectCredential(
        api,
        owner,
        workspaceId,
        projectId,
        "openai",
        vault,
      );
      const models = projectModels(api, owner, scope);
      await models.save({
        version: 0,
        roles: {
          writer: {
            primary: {
              connectionId: revoked.id,
              model: defaultAutomationModel.model,
            },
          },
        },
      });
      const before = await service.state(live);
      expect(before.canActivate).toBeTrue();
      await revoked.service.credentials.revoke(revoked.id, {
        version: revoked.version,
      });
      expect(await service.state(live)).toMatchObject({
        step: "providers",
        canActivate: false,
        providers: { model: false, research: true },
      });
      await expect(
        service.activate(before.revision, live, vault),
      ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
      await models.save({ version: 1, roles: {} });
    }
    const { revision, canActivate, activationPublishing, preferences } =
      await service.state(live);
    expect(canActivate).toBeTrue();
    expect(activationPublishing).toBe("merge");
    expect(preferences.review).toBeFalse();
    expect((await service.current()).setup.publishing).toBeUndefined();
    await service.edit({ review: true });
    await expect(service.activate(revision, live, vault)).rejects.toMatchObject(
      { code: "SETUP_CHANGED" },
    );
    await service.edit({ review: false });
    const legacy = {
      id: randomUUID(),
      stage: "website",
      status: "queued",
      revision,
      error: null,
    };
    await admin`update site_profiles set setup=jsonb_set(setup,'{launch}',${JSON.stringify(legacy)}::text::jsonb) where project_id=${projectId}`;
    await expect(
      service.firstResearch(legacy.id, live, vault),
    ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
    await service.advance(legacy.id, live);
    expect((await service.state(live)).launch?.status).toBe("waiting");
    expect(await service.activate(revision, live, vault)).toBeFalse();
    await admin`update site_profiles set setup=setup-'launch' where project_id=${projectId}`;
    const activated = await Promise.all([
      service.activate(revision, live, vault),
      service.activate(revision, live, vault),
    ]);
    expect(activated.sort()).toEqual([false, true]);
    const id = (await service.state(live)).launch!.id;
    expect(
      (await pendingSetups(api)).some((row) => row.activation === id),
    ).toBeTrue();
    await service.advance(id, live);
    expect((await service.state(live)).launch).toMatchObject({
      id,
      stage: "website",
      status: "queued",
    });
    expect(await service.prepareResearch(id, live, vault)).toBeFalse();
    await expect(service.firstResearch(id, live, vault)).rejects.toMatchObject({
      code: "SETUP_CHANGED",
    });
    await admin`insert into site_inventories(workspace_id,project_id,url,exclusions,status,snapshot,profile_status) values (${workspaceId},${projectId},${url},'[]','completed',${JSON.stringify(inventory())}::text::jsonb,'unavailable')`;
    await tenant(api, owner).scoped(workspaceId, projectId, "write", (tx) =>
      resumeSetupProfile(tx, scope, null),
    );
    expect(await service.prepareResearch(id, live, vault)).toBeFalse();
    expect(await service.prepareResearch(id, live, vault)).toBeFalse();
    expect((await service.state(live)).launch).toMatchObject({
      id,
      stage: "profile",
      status: "queued",
    });
    expect(
      (
        await admin`select profile_status from site_inventories where project_id=${projectId}`
      )[0].profile_status,
    ).toBe("queued");
    await admin`update site_inventories set profile_status='failed',profile_error='PROVIDER_RETRY',profile_attempts=1,next_at=now()+interval '2 minutes' where project_id=${projectId}`;
    expect(await service.prepareResearch(id, live, vault)).toBeFalse();
    expect((await service.state(live)).launch).toMatchObject({
      id,
      stage: "profile",
      status: "queued",
    });
    await admin`update site_inventories set profile_status='completed',profile_error=null,profile=${JSON.stringify(profile)}::text::jsonb where project_id=${projectId}`;
    await admin`update site_inventories set status='cancelled' where project_id=${projectId}`;
    await expect(
      service.prepareResearch(id, live, vault),
    ).rejects.toMatchObject({
      code: "INVENTORY_FAILED",
    });
    await admin`update site_inventories set status='completed' where project_id=${projectId}`;
    expect(await service.prepareResearch(id, live, vault)).toBeTrue();
    const research = researchService(
      api,
      owner,
      { workspaceId, projectId },
      vault,
    );
    await expect(
      service.firstResearch(id, { ...live, google: "revoked" }, vault),
    ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
    await expect(
      service.firstResearch(id, { ...live, github: "changed" }, vault),
    ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
    await search.unlink(link);
    await search.link(grant, property);
    await expect(service.firstResearch(id, live, vault)).rejects.toMatchObject({
      code: "SETUP_CHANGED",
    });
    expect((await research.dashboard()).runs).toHaveLength(0);
    const confirmed = (await service.state(live)).revision;
    const policy: LaunchAutomation | undefined = recurring
      ? {
          recurring,
          articlesPerWeek: 2,
          ranking: true,
          research: publishing !== "manual",
          publishing,
          review: publishing === "request",
          improvements: true,
        }
      : undefined;
    const claim = () => service.activate(confirmed, live, vault, policy);
    expect((await Promise.all([claim(), claim(), claim()])).sort()).toEqual([
      false,
      false,
      true,
    ]);
    if (policy) {
      await expect(
        service.activate(confirmed, live, vault, { ...policy, ranking: false }),
      ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
    }
    const current = (await service.state(live)).launch!.id;
    expect(current).not.toBe(id);
    const dispatch = () => service.firstResearch(current, live, vault);
    await Promise.all([dispatch(), dispatch()]);
    await dispatch();
    expect(await claim()).toBeFalse();
    expect((await service.state(live)).launch?.id).toBe(current);
    await expect(
      service.activate(
        confirmed,
        { ...live, google: "revoked" },
        vault,
        policy,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (await pendingSetups(api)).some((row) => row.activation === current),
    ).toBeFalse();
    const result = await research.dashboard();
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]).toMatchObject({
      id: current,
      scheduled: false,
      shadow: false,
      policy: "default",
      status: "queued",
    });
    expect(result.schedule.enabled).toBe(recurring && publishing !== "manual");
    if (publishing === "manual") expect(result.schedule.nextAt).toBeNull();
    if (recurring) {
      expect(result.schedule.articlesPerWeek).toBe(2);
      const { setup } = await service.current();
      expect(setup.publishing?.mode ?? "manual").toBe(publishing);
      expect(setup.editorial?.review).toBe(publishing === "request");
      expect((await service.state(live)).activationPublishing).toBe(publishing);
      expect(
        (await contentService(api, owner, scope, vault).dashboard()).schedule,
      ).toMatchObject({
        enabled: true,
        refill: publishing !== "manual",
        cycle: { improvements: true },
      });
      expect((await service.state(live)).launch?.recurring).toBeTrue();
    } else expect((await service.current()).setup.publishing).toBeUndefined();
    expect((await service.state(live)).launch).toMatchObject({
      status: "queued",
      stage: "research",
      research: { status: "queued" },
    });
    await admin`update research_runs set status='completed',next_at=null,finished_at=now(),result='{"passed":4,"measured":8}'::jsonb where id=${current}`;
    expect((await service.state(live)).launch).toMatchObject({
      status: recurring ? "waiting" : "complete",
      stage: recurring ? "writing" : "research",
      research: { status: "completed", passed: 4, measured: 8 },
    });
    if (recurring) {
      const article = randomUUID();
      const idea = randomUUID();
      const keyword = "Guide to pricing";
      const parked = randomUUID();
      const skipped = randomUUID();
      await admin`insert into content_ideas(id,workspace_id,project_id,site,title,keyword,source,status) values(${skipped},${workspaceId},${projectId},${url},'Intro','intro','search','parked')`;
      await admin`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step)
        values(${parked},${workspaceId},${projectId},${skipped},${owner.id},'{}',${JSON.stringify({ keyword: "intro", profile: { url } })}::text::jsonb,'{}','parked','verify','Parked after editorial checks')`;
      expect((await service.state(live)).launch).toMatchObject({
        stage: "writing",
        status: "waiting",
        article: {
          id: parked,
          detail: expect.stringContaining("another eligible topic"),
          nextCheck: expect.any(String),
        },
      });
      await admin`insert into content_ideas(id,workspace_id,project_id,site,title,keyword,source,status) values(${idea},${workspaceId},${projectId},${url},${keyword},${keyword},'owner','review')`;
      await admin`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,next_at)
        values(${article},${workspaceId},${projectId},${idea},${owner.id},'{}',${JSON.stringify({ keyword, profile: { url } })}::text::jsonb,'{}','running','write','Composing',now())`;
      expect((await service.state(live)).launch).toMatchObject({
        stage: "writing",
        status: "running",
        article: {
          id: article,
          title: keyword,
          url: null,
          detail: "Composing",
        },
      });
      const retry = new Date(Date.now() + 300_000);
      await admin`update article_runs set status='waiting',step='evidence-redirect-1',reason='Waiting for a source redirect',next_at=${retry} where id=${article}`;
      expect((await service.state(live)).launch).toMatchObject({
        status: "waiting",
        article: {
          detail: "Waiting for a source redirect",
          nextCheck: retry.toISOString(),
        },
      });
      const published = new URL("guide", url).href;
      await admin`update article_runs set status='completed',draft='{}',next_at=null,context='{"publication":{"view":{"status":"open"}}}' where id=${article}`;
      expect((await service.state(live)).launch).toMatchObject({
        stage: "publishing",
        status: "running",
        article: { id: article, url: null },
      });
      await admin`update article_runs set context=${JSON.stringify({ publication: { view: { status: "merged" }, live: { status: "live", url: published } } })}::text::jsonb where id=${article}`;
      expect((await service.state(live)).launch).toMatchObject({
        stage: "live",
        status: "complete",
        article: { id: article, url: published },
      });
      await admin`update research_runs set status='failed',result=null,reason='INCOMPLETE_CHECKPOINT' where id=${current}`;
      const recovered = (await service.state(live)).launch;
      expect(recovered).toMatchObject({
        id: current,
        stage: "live",
        status: "complete",
        error: null,
        article: { id: article, url: published },
      });
      expect(recovered?.research?.reason).toBeFalsy();
      await admin`delete from content_ideas where id in (${idea},${skipped})`;
      expect((await service.state(live)).launch).toMatchObject({
        status: "failed",
        research: { reason: "INCOMPLETE_CHECKPOINT" },
      });
      const followUp = randomUUID();
      await admin`insert into research_runs(id, workspace_id, project_id, requester_id, request, input, status, result, finished_at)
        select ${followUp},workspace_id,project_id,requester_id,request||'{"shadow":true}',input,'completed','{"passed":2,"measured":9}',now()
        from research_runs where id=${current}`;
      expect((await service.state(live)).launch?.status).toBe("failed");
      await admin`update research_runs set request=request||'{"shadow":false}' where id=${followUp}`;
      expect((await service.state(live)).launch).toMatchObject({
        id: current,
        stage: "writing",
        status: "waiting",
        research: { status: "completed", passed: 2, measured: 9 },
      });
      await admin`delete from research_runs where id=${followUp}`;
      await admin`update research_runs set status='completed',reason=null,result='{"passed":4,"measured":8}'::jsonb where id=${current}`;
    }
    expect(
      await service.activate(
        (await service.state(live)).revision,
        live,
        vault,
        policy,
      ),
    ).toBeFalse();

    const schedule = {
      enabled: true,
      articlesPerWeek: 1,
      policy: "v2",
    } as const;
    await research.schedule(schedule);
    await Promise.all([research.due(), research.due()]);
    const delayed = await research.dashboard();
    expect(delayed.runs).toHaveLength(1);
    expect(Date.parse(delayed.schedule.nextAt!)).toBeGreaterThan(Date.now());
    await admin`update research_runs set status='failed',result=null where id=${current}`;
    const content = contentService(api, owner, scope, vault);
    await content.change({
      action: "settings",
      enabled: true,
      refill: true,
      articlesPerWeek: schedule.articlesPerWeek,
      quietDays: [],
    });
    expect(await dueResearchProjects(api)).toContain(projectId);
    await content.change({ action: "pause" });
    expect((await content.dashboard()).schedule).toMatchObject({
      enabled: true,
      refill: true,
      paused: true,
      nextCheck: null,
      researchAt: null,
    });
    expect(await dueResearchProjects(api)).not.toContain(projectId);
    await research.schedule(schedule);
    expect((await research.dashboard()).schedule.nextAt).toBeNull();
    await admin`update keyword_markets set research_at=now()-interval '1 minute' where project_id=${projectId} and research is not null`;
    await research.due();
    const paused = await research.dashboard();
    expect(paused.schedule).toMatchObject({ ...schedule, nextAt: null });
    expect(paused.runs).toHaveLength(1);
    await content.change({ action: "resume" });
    const active = (await content.dashboard()).schedule;
    expect(active.paused).toBeFalse();
    expect(active.resumedAt).toBeTruthy();
    expect(active.nextCheck).toBeTruthy();
    expect(active.researchAt).toBeTruthy();
    expect(await dueResearchProjects(api)).toContain(projectId);
    await Promise.all([research.due(), research.due()]);
    const resumed = await research.dashboard();
    expect(resumed.runs).toHaveLength(2);
    expect(resumed.runs[0]).toMatchObject({
      scheduled: true,
      status: "queued",
      policy: "v2",
      receipts: [],
    });
    await research.schedule({ ...schedule, enabled: false });
    await content.change({ action: "pause" });
    await content.change({ action: "resume" });
    expect((await research.dashboard()).schedule).toMatchObject({
      enabled: false,
      nextAt: null,
    });
  });
