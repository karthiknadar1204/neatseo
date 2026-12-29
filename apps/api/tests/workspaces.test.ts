import { afterAll, expect, test } from "bun:test";
import { readDatabaseConfig } from "@repo/config";
import {
  acceptInput,
  activities,
  invitations,
  project,
  projects,
  workspace,
  workspaces,
} from "@repo/contracts";
import { openDatabase, workspaceService } from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { authRoutes } from "../src/auth-routes";
import { createAuth } from "../src/auth";

const config = readDatabaseConfig(process.env);
if (
  !["127.0.0.1", "localhost"].includes(new URL(config.DATABASE_URL).hostname)
) {
  throw new Error("Workspace tests require local PostgreSQL");
}

const database = openDatabase(config);
const origin = "https://app.example.org";
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: crypto.randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: crypto.randomUUID(),
  },
  database,
);
const { test: accounts } = await betterAuth({
  ...auth.options,
  plugins: [testUtils()],
}).$context;
const app = createApp("workspace-test", database).route(
  "/",
  authRoutes(auth, database),
);
const root = origin + "/api/v1/workspaces";
const accept = origin + "/api/v1/invitations/accept";
const users: string[] = [];

afterAll(async () => {
  try {
    for (const id of users) await accounts.deleteUser(id);
  } finally {
    await database.close();
  }
});

async function signIn(name: string, emailVerified: boolean) {
  const user = await accounts.saveUser(
    accounts.createUser({ name, emailVerified }),
  );
  users.push(user.id);
  const session = await accounts.getAuthHeaders({ userId: user.id });
  const cookie = session.get("cookie")!;
  async function request(method: string, url: string, data?: object) {
    return app.request(url, {
      method,
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }
  return { user, cookie, request };
}

test("workspace requests require verified sessions, trusted writes and valid inputs", async () => {
  expect((await app.request(root)).status).toBe(401);
  const unverified = await signIn("Unverified", false);
  expect((await unverified.request("GET", root)).status).toBe(403);
  const { cookie, request } = await signIn("Verified", true);
  const method = "POST";
  expect(
    (await app.request(root, { method, headers: { cookie } })).status,
  ).toBe(403);
  const foreign = { cookie, Origin: "https://other.example.org" };
  const member = root + "/" + crypto.randomUUID() + "/members/another";
  expect(
    (await app.request(member, { method: "DELETE", headers: foreign })).status,
  ).toBe(403);
  const headers = { cookie, Origin: origin };
  expect(
    (await app.request(root, { method, headers, body: "{}" })).status,
  ).toBe(415);
  const json = { ...headers, "Content-Type": "application/json" };
  expect(
    (await app.request(root, { method, headers: json, body: "{" })).status,
  ).toBe(400);
  expect(
    (await request("POST", root, { name: "Name", ownerId: unverified.user.id }))
      .status,
  ).toBe(400);
  expect((await request("GET", root + "/invalid/projects")).status).toBe(404);
  expect((await request("POST", accept, { token: "invalid" })).status).toBe(
    400,
  );
  const [first, second] = await Promise.all([
    request("GET", root),
    request("GET", root),
  ]);
  expect(first.headers.get("cache-control")).toContain("no-store");
  const directory = workspaces.parse(await first.json());
  expect(directory).toHaveLength(1);
  expect(directory[0]).toMatchObject({ personal: true, role: "owner" });
  expect(await second.json()).toEqual(directory);
});

test("schedules require new consent to a spending ceiling and future assessments stay retired", async () => {
  const { request } = await signIn("Owner", true);
  const directory = workspaces.parse(await (await request("GET", root)).json());
  const projectsUrl = root + "/" + directory[0]!.id + "/projects";
  const created = await request("POST", projectsUrl, { name: "Shop" });
  const path = projectsUrl + "/" + project.parse(await created.json()).id;
  expect(await (await request("GET", path + "/schedules")).json()).toEqual([]);
  expect(
    await (await request("GET", path + "/check-settings")).json(),
  ).toMatchObject({ scheduleReady: false });
  const attempts = [
    await request("POST", path + "/schedules", {}),
    await request("PATCH", path + "/schedules/" + crypto.randomUUID(), {
      action: "resume",
    }),
  ];
  for (const response of attempts) {
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "INVALID_INPUT" });
  }
  const assessment = await request("POST", path + "/assessments", {
    mode: "future",
    quantity: 1,
    requestKey: crypto.randomUUID(),
    selection: null,
  });
  expect(assessment.status).toBe(410);
  expect(await assessment.json()).toEqual({ code: "MONITORING_RETIRED" });
});

test("only the email recipient can redeem a current project grant, exactly once", async () => {
  const owner = await signIn("Owner", true);
  const client = await signIn("Client", true);
  const outsider = await signIn("Outsider", true);
  const agency = await owner.request("POST", root, { name: "Agency" });
  expect(agency.status).toBe(201);
  const base = root + "/" + workspace.parse(await agency.json()).id;
  async function createProject(name: string) {
    const response = await owner.request("POST", base + "/projects", { name });
    expect(response.status).toBe(201);
    return project.parse(await response.json());
  }
  const assigned = await createProject("Assigned");
  const hidden = await createProject("Hidden");
  const assignedPath = base + "/projects/" + assigned.id;
  const hiddenPath = base + "/projects/" + hidden.id;
  const grant = { role: "admin", projectIds: [assigned.id] };
  const endpoint = base + "/invitations";
  const invite = { email: client.user.email, ...grant };
  const ownerPath = base + "/members/" + owner.user.id;
  expect((await owner.request("DELETE", ownerPath)).status).toBe(409);
  expect((await owner.request("PATCH", ownerPath, grant)).status).toBe(409);
  expect(
    (await owner.request("POST", endpoint, { ...invite, role: "owner" }))
      .status,
  ).toBe(400);
  expect(
    (
      await owner.request("POST", endpoint, {
        ...invite,
        projectIds: [crypto.randomUUID()],
      })
    ).status,
  ).toBe(404);
  const issued = await owner.request("POST", endpoint, invite);
  expect(issued.status).toBe(201);
  const revoked = acceptInput.parse(await issued.json());
  expect((await owner.request("POST", endpoint, invite)).status).toBe(409);
  const pending = await (await owner.request("GET", endpoint)).json();
  expect(JSON.stringify(pending).includes(revoked.token)).toBe(false);
  const [entry] = invitations.parse(pending);
  expect(entry).toMatchObject(invite);
  expect(
    (await owner.request("DELETE", endpoint + "/" + entry!.id)).status,
  ).toBe(200);
  expect((await client.request("POST", accept, revoked)).status).toBe(404);

  const active = await owner.request("POST", endpoint, invite);
  const ticket = acceptInput.parse(await active.json());
  expect((await outsider.request("POST", accept, ticket)).status).toBe(404);
  const claims = await Promise.all([
    client.request("POST", accept, ticket),
    client.request("POST", accept, ticket),
  ]);
  expect(claims.map((r) => r.status).sort()).toEqual([200, 404]);
  const [
    portfolio,
    visible,
    denied,
    outside,
    team,
    pendingInvites,
    events,
    granted,
  ] = await Promise.all([
    owner.request("GET", base + "/projects"),
    client.request("GET", base + "/projects"),
    client.request("GET", hiddenPath),
    outsider.request("GET", assignedPath),
    owner.request("GET", base + "/members"),
    owner.request("GET", endpoint),
    owner.request("GET", base + "/activity"),
    client.request("GET", assignedPath),
  ]);
  expect(projects.parse(await portfolio.json())).toEqual([assigned, hidden]);
  expect(projects.parse(await visible.json())).toEqual([assigned]);
  expect(denied.status).toBe(404);
  expect(outside.status).toBe(404);
  expect(await team.json()).toHaveLength(2);
  expect(await pendingInvites.json()).toEqual([]);
  expect(activities.parse(await events.json())).toContainEqual(
    expect.objectContaining({ action: "invitation.accepted" }),
  );
  expect(project.parse(await granted.json())).toEqual(assigned);
  expect(
    (await client.request("PATCH", assignedPath, { scheduled: true })).status,
  ).toBe(403);
  expect(
    (await client.request("POST", base + "/projects", { name: "New" })).status,
  ).toBe(403);
  for (const path of ["/members", "/invitations", "/activity"]) {
    expect((await client.request("GET", base + path)).status).toBe(403);
  }
  const renamed = await client.request("PATCH", assignedPath, {
    name: "Renamed",
  });
  expect(renamed.status).toBe(200);
  const history = await (await owner.request("GET", base + "/activity")).json();
  expect(JSON.stringify(history).includes(ticket.token)).toBe(false);
  const edit = activities
    .parse(history)
    .find((event) => event.action === "project.renamed");
  expect(edit).toMatchObject({
    actorName: client.user.name,
    projectId: assigned.id,
    subject: "Renamed",
  });
  expect(Number.isFinite(Date.parse(edit!.createdAt))).toBe(true);
});

test("parallel Google intents preserve the initiating project and session and recheck access after demotion", async () => {
  const owner = await signIn("Site owner", true);
  const admin = await signIn("Project admin", true);
  const service = workspaceService(database, owner.user);
  const { id: workspaceId } = await service.createWorkspace("Search");
  const first = await service.createProject(workspaceId, "First");
  const second = await service.createProject(workspaceId, "Second");
  const invite = await service.invite(workspaceId, {
    email: admin.user.email,
    role: "admin",
    projectIds: [first.id],
  });
  await workspaceService(database, admin.user).accept(invite.token);
  const reporting = authRoutes(
    auth,
    database,
    Buffer.from(crypto.randomUUID().slice(0, 32)).toString("base64"),
    {
      clientId: "local.apps.googleusercontent.com",
      clientSecret: crypto.randomUUID(),
    },
  );
  const path = origin + "/api/integrations/google/";
  async function start(cookie: string, projectId: string, setup: boolean) {
    const response = await reporting.request(path + "authorize", {
      method: "POST",
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId,
        projectId,
        setup,
        services: ["search"],
      }),
    });
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    const state = new URL(url).searchParams.get("state")!;
    return {
      cookie: response.headers.get("set-cookie")!.split(";")[0],
      back: path + "callback?state=" + state,
    };
  }
  const a = await start(owner.cookie, first.id, true);
  const b = await start(owner.cookie, second.id, false);
  const cookies = (session: string) => [session, a.cookie, b.cookie].join("; ");
  const otherSession = await accounts.getAuthHeaders({ userId: owner.user.id });
  const wrong = await reporting.request(a.back + "&error=access_denied", {
    headers: { cookie: cookies(otherSession.get("cookie")!) },
  });
  expect(wrong.status).toBe(400);
  expect(await wrong.json()).toEqual({ code: "GOOGLE_INVALID" });
  for (const [attempt, destination] of [
    [
      a,
      "/start?workspace=" +
        workspaceId +
        "&project=" +
        first.id +
        "&step=google",
    ],
    [
      b,
      "/dashboard?workspace=" +
        workspaceId +
        "&project=" +
        second.id +
        "&view=google",
    ],
  ] as const) {
    const back = await reporting.request(
      attempt.back + "&error=access_denied",
      { headers: { cookie: cookies(owner.cookie) } },
    );
    expect(back.status).toBe(303);
    expect(back.headers.get("location")).toBe(
      origin + destination + "&google=denied",
    );
  }
  const revoked = await start(admin.cookie, first.id, false);
  const demote = await owner.request(
    "PATCH",
    root + "/" + workspaceId + "/members/" + admin.user.id,
    { role: "viewer", projectIds: [first.id] },
  );
  expect(demote.status).toBe(200);
  const back = await reporting.request(revoked.back + "&code=unused", {
    headers: { cookie: [admin.cookie, revoked.cookie].join("; ") },
  });
  expect(back.headers.get("location")).toBe(
    origin +
      "/dashboard?workspace=" +
      workspaceId +
      "&project=" +
      first.id +
      "&view=google&google=failed",
  );
  const state = await owner.request(
    "GET",
    root + "/" + workspaceId + "/projects/" + first.id + "/google",
  );
  expect(await state.json()).toMatchObject({ grants: [], links: [] });
});

test("only owners can delete a project using its current hostname or unlinked name", async () => {
  const owner = await signIn("Project owner", true);
  const admin = await signIn("Administrator", true);
  const service = workspaceService(database, owner.user);
  const { id } = await service.createWorkspace("Studio");
  const target = await service.createProject(id, "First");
  const other = await service.createProject(id, "Second");
  const grant = await service.invite(id, {
    email: admin.user.email,
    role: "admin",
    projectIds: [target.id, other.id],
  });
  await workspaceService(database, admin.user).accept(grant.token);
  const base = root + "/" + id;
  const path = base + "/projects/" + target.id;
  const hostname = "studio.example.org";
  expect((await owner.request("DELETE", path, { confirm: " " })).status).toBe(
    400,
  );
  expect(
    (
      await owner.request("POST", path + "/domains", {
        url: "https://" + hostname,
      })
    ).status,
  ).toBe(202);
  const stale = await owner.request("DELETE", path, { confirm: target.name });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ code: "CONFIRMATION_CHANGED" });
  const confirm = { confirm: hostname };
  expect((await admin.request("DELETE", path, confirm)).status).toBe(403);
  expect((await owner.request("DELETE", path, confirm)).status).toBe(204);
  expect((await admin.request("GET", path)).status).toBe(404);
  expect((await owner.request("DELETE", path, confirm)).status).toBe(404);
  expect(await (await admin.request("GET", base + "/projects")).json()).toEqual(
    [other],
  );
  expect(
    activities.parse(
      await (await owner.request("GET", base + "/activity")).json(),
    ),
  ).toContainEqual(
    expect.objectContaining({
      action: "project.deleted",
      subject: hostname,
      projectId: null,
    }),
  );
  expect(
    (
      await owner.request("DELETE", base + "/projects/" + other.id, {
        confirm: other.name,
      })
    ).status,
  ).toBe(204);
});

test("account deletion rechecks all owned workspaces and revokes sessions without deleting shared projects", async () => {
  const member = await signIn("Member", true);
  const colleague = await signIn("Colleague", true);
  const service = workspaceService(database, member.user);
  const shared = workspaceService(database, colleague.user);
  const { id } = await shared.createWorkspace("Shared");
  const other = await shared.createProject(id, "Other");
  const grant = await shared.invite(id, {
    email: member.user.email,
    role: "admin",
    projectIds: [other.id],
  });
  await service.accept(grant.token);
  const owned = (await service.listWorkspaces())
    .filter((w) => w.role === "owner")
    .map((w) => w.id);
  const latest = await service.createWorkspace("New");
  await service.createProject(latest.id, "Owned");
  const me = origin + "/api/v1/me";
  const confirm = member.user.email;
  const current = [latest.id, ...owned];
  expect((await member.request("DELETE", me, { confirm })).status).toBe(400);
  for (const input of [
    { confirm, owned },
    { confirm, owned: [id, ...owned] },
    { confirm: colleague.user.email, owned: current },
  ]) {
    const denied = await member.request("DELETE", me, input);
    expect(denied.status).toBe(409);
    expect(await denied.json()).toEqual({ code: "CONFIRMATION_CHANGED" });
  }
  const session = await accounts.getAuthHeaders({ userId: member.user.id });
  expect((await app.request(root, { headers: session })).status).toBe(200);
  expect(
    (await member.request("DELETE", me, { confirm, owned: current })).status,
  ).toBe(204);
  expect((await member.request("GET", root)).status).toBe(401);
  expect((await app.request(root, { headers: session })).status).toBe(401);
  expect(await shared.getProject(id, other.id)).toEqual(other);
  expect(
    await (await colleague.request("GET", root + "/" + id + "/members")).json(),
  ).toHaveLength(1);
});
