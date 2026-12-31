import { expect, test } from "bun:test";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import { inArray, sql } from "drizzle-orm";
import { connect } from "../src/connection";
import {
  authSchema,
  openDatabase,
  operatorService,
  scheduledProject,
  workspaceService,
} from "../src";
import { setScope, tenant, WorkspaceError } from "../src/tenant";
import { projectAccess, projects } from "../src/workspace-schema";
import { siteService } from "../src/sites";

function fixture(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    email: id + "@example.org",
    name,
    emailVerified: true,
    createdAt: new Date(),
  };
}

test("a dropped read restores its tenant on a fresh connection without replaying mutations", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Connection interruption requires local PostgreSQL");
  }
  const db = openDatabase(config);
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const actor = fixture("Site manager");
  const service = workspaceService(db, actor);
  const { scoped } = tenant(db, actor);
  try {
    await db.db.insert(authSchema.user).values(actor);
    const { id: workspace } = await service.createWorkspace("Site recovery");
    const { id: project } = await service.createProject(workspace, "Store");
    const site = siteService(db, actor, workspace, project);
    const hostname = crypto.randomUUID() + ".example.org";
    await site.add({ url: "https://" + hostname });
    const { rows } = await db.db.execute<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const pid = rows[0]!.pid;
    let pending: ReturnType<typeof site.get> | undefined;
    await owner.begin(async (tx) => {
      await tx`lock table site_profiles in access exclusive mode`;
      pending = site.get();
      const deadline = Date.now() + 1000;
      while (true) {
        const [lock] =
          await tx`select 1 from pg_locks where pid = ${pid} and not granted and relation='site_profiles'::regclass`;
        if (lock) break;
        if (Date.now() > deadline)
          throw new Error("The site read did not reach site_profiles");
        await Bun.sleep(10);
      }
      await tx`select pg_terminate_backend(${pid})`;
    });
    expect((await pending)?.hostname).toBe(hostname);

    for (const mode of ["read only", "read", "write"] as const) {
      const attempts: unknown[] = [];
      await expect(
        scoped(workspace, project, mode, async (tx) => {
          const { rows } = await tx.execute("show transaction_read_only");
          attempts.push(rows[0]!.transaction_read_only);
          await tx.execute("select pg_terminate_backend(pg_backend_pid())");
        }),
      ).rejects.toThrow();
      expect(attempts).toEqual(mode === "read only" ? ["on", "on"] : ["off"]);
    }
    let timeouts = 0;
    await expect(
      scoped(workspace, project, "read only", async (tx) => {
        timeouts++;
        await tx.execute("set local statement_timeout='10ms'");
        return tx.execute("select pg_sleep(1)");
      }),
    ).rejects.toThrow();
    expect(timeouts).toBe(1);
    expect(await service.getProject(workspace, project)).toMatchObject({
      name: "Store",
    });
  } finally {
    await db.db
      .delete(authSchema.user)
      .where(inArray(authSchema.user.id, [actor.id]));
    await db.close();
    await owner.close();
  }
}, 15_000);

test("a single pooled connection isolates projects, invitations and scheduled grants", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  const workerConfig = readWorkerDatabaseConfig(process.env);
  for (const url of [
    config.DATABASE_URL,
    workerConfig.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Isolation fixtures require local PostgreSQL");
  }
  const db = openDatabase(config);
  const worker = openDatabase(workerConfig);
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const alice = fixture("Agency");
  const bob = fixture("Client");
  const edit = fixture("Editor");
  const users = [alice, bob, edit];
  const agency = workspaceService(db, alice);
  const editor = workspaceService(db, edit);
  const client = workspaceService(db, bob);
  try {
    await db.db.insert(authSchema.user).values(users);
    const {
      rows: [runtime],
    } = await db.db.execute(
      sql`select rolsuper,rolbypassrls from pg_roles where rolname=current_user`,
    );
    expect(runtime).toMatchObject({ rolsuper: false, rolbypassrls: false });
    const admin = operatorService(db, alice);
    expect(await admin.allowed()).toBe(false);
    await expect(admin.overview(7)).rejects.toMatchObject({ status: 403 });
    await expect(
      db.db
        .execute(sql`insert into neatseo.operators values (${bob.id})`)
        .execute(),
    ).rejects.toThrow();
    await owner`insert into neatseo.operators(user_id) values (${alice.id})`;
    expect(await admin.allowed()).toBe(true);
    expect(await operatorService(db, bob).allowed()).toBe(false);
    await expect(operatorService(db, bob).overview(30)).rejects.toMatchObject({
      status: 403,
    });
    const summary = await admin.overview(90);
    expect(summary.accounts).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(summary)).not.toContain(alice.email);
    await owner`delete from neatseo.operators where user_id=${alice.id}`;
    await expect(admin.overview(7)).rejects.toMatchObject({ status: 403 });
    const { id: w } = await agency.createWorkspace("Studio");
    const { id: other } = await client.createWorkspace("Separate");
    const first = await agency.createProject(w, "North");
    const { scoped } = tenant(db, alice);
    const backend = async () =>
      (await db.db.execute(sql`select pg_backend_pid() as pid`)).rows[0]!.pid;
    const initial = await backend();
    await expect(
      scoped(w, first.id, "write", async () => {
        throw new WorkspaceError(409, "CONFLICT");
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await backend()).toBe(initial);
    await db.db.execute(sql`set lock_timeout='25ms'`);
    let acquired = 0;
    let pending: Promise<string> | undefined;
    await owner.begin(async (lock) => {
      await lock`select pg_advisory_xact_lock(hashtextextended(${w},0))`;
      pending = scoped(w, first.id, "write", async (_tx, role) => {
        acquired++;
        return role;
      });
      await lock`select pg_sleep(0.15)`;
    });
    expect(await pending).toBe("owner");
    expect(await backend()).not.toBe(initial);
    expect(acquired).toBe(1);
    let attempts = 0;
    await expect(
      scoped(w, first.id, "write", async (tx) => {
        attempts++;
        await tx.execute(sql`set local statement_timeout='10ms'`);
        await tx.execute(sql`select pg_sleep(1)`);
      }),
    ).rejects.toThrow();
    expect(attempts).toBe(1);
    const second = await agency.createProject(w, "South");
    const foreign = await client.createProject(other, "Hidden");
    const input = {
      email: edit.email,
      role: "editor" as const,
      projectIds: [first.id],
    };
    const expired = await agency.invite(w, input);
    await owner`update invitations set expires_at=now()-interval '1 day' where workspace_id=${w} and email=${edit.email}`;
    await expect(editor.accept(expired.token)).rejects.toMatchObject({
      status: 404,
    });
    expect(await agency.listInvitations(w)).toEqual([]);
    const { token } = await agency.invite(w, input);
    await editor.accept(token);
    const scopedRows = (actor: string, workspace: string, project: string) =>
      db.db.transaction(async (tx) => {
        await setScope(tx, actor, workspace, project, "");
        return tx.select({ id: projects.id }).from(projects);
      });
    for (let i = 0; i < 3; i++) {
      expect(await scopedRows(alice.id, w, first.id)).toEqual([
        { id: first.id },
      ]);
      expect(await scopedRows(edit.id, w, second.id)).toHaveLength(0);
      expect(await scopedRows(alice.id, w, second.id)).toEqual([
        { id: second.id },
      ]);
      expect(await scopedRows(edit.id, w, first.id)).toEqual([
        { id: first.id },
      ]);
      expect(await scopedRows(alice.id, other, foreign.id)).toHaveLength(0);
      expect(await scopedRows(bob.id, other, foreign.id)).toEqual([
        { id: foreign.id },
      ]);
    }
    await expect(
      db.db.transaction(async (tx) => {
        await setScope(tx, alice.id, w, "portfolio", "");
        await tx
          .insert(projectAccess)
          .values({ workspaceId: w, userId: edit.id, projectId: foreign.id });
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    const hidden = await db.db
      .execute(sql`select id from workspaces union all select id from projects
      union all select workspace_id from workspace_members union all select workspace_id from project_access
      union all select id from invitations union all select invitation_id from invitation_projects
      union all select id from audit_events union all select project_id from project_service_grants`);
    expect(hidden.rows).toHaveLength(0);
    await db.db.transaction(async (tx) => {
      await setScope(tx, edit.id, w, second.id, "");
      expect(
        await tx.update(projects).set({ name: "Denied" }).returning(),
      ).toHaveLength(0);
    });
    const changes = await editor.updateProject(w, first.id, {
      name: "Renamed",
    });
    expect(changes.name).toBe("Renamed");
    expect((await agency.getProject(w, second.id)).name).toBe(second.name);
    await agency.removeMember(w, edit.id);
    await expect(editor.getProject(w, first.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(await scopedRows(edit.id, w, first.id)).toHaveLength(0);

    await agency.updateProject(w, first.id, { scheduled: true });
    const [grant] = await owner<
      { grantId: string; projectId: string; workspaceId: string }[]
    >`select id as "grantId",project_id as "projectId",workspace_id as "workspaceId" from project_service_grants where workspace_id=${w} and project_id=${first.id}`;
    for (const query of [
      sql`select id from "user"`,
      sql`select id from session`,
      sql`select id from account`,
      sql`select id from invitations`,
      sql`select id from project_service_grants`,
    ]) {
      await expect(
        Promise.resolve(worker.db.execute(query)),
      ).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    }
    await expect(
      Promise.resolve(
        db.db.execute(sql`select id from project_service_grants`),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
    expect(
      (await worker.db.execute(sql`select id from projects`)).rows,
    ).toHaveLength(0);
    await worker.db.transaction(async (tx) => {
      await setScope(tx, alice.id, w, first.id, "");
      expect(
        (await tx.execute(sql`select id from projects`)).rows,
      ).toHaveLength(0);
    });
    if (!grant) throw new Error("Missing service grant");
    expect(await scheduledProject(worker, grant)).toEqual({
      id: first.id,
      name: "Renamed",
    });
    expect(
      await scheduledProject(worker, { ...grant, projectId: second.id }),
    ).toBeNull();
    expect(
      await scheduledProject(worker, {
        ...grant,
        grantId: crypto.randomUUID(),
      }),
    ).toBeNull();
    await agency.updateProject(w, first.id, { scheduled: false });
    expect(await scheduledProject(worker, grant)).toBeNull();
    await agency.updateProject(w, first.id, { scheduled: true });
    expect(await scheduledProject(worker, grant)).toBeNull();
    const history =
      await owner`select * from audit_events where workspace_id=${w}`;
    expect(history).toContainEqual(
      expect.objectContaining({
        actor_id: edit.id,
        project_id: first.id,
        action: "project.renamed",
      }),
    );
    expect(JSON.stringify(history)).not.toContain(token);
  } finally {
    await db.db.delete(authSchema.user).where(
      inArray(
        authSchema.user.id,
        users.map((u) => u.id),
      ),
    );
    await owner.close();
    await worker.close();
    await db.close();
  }
}, 30000);
