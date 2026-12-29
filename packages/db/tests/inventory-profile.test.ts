import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultAutomationModel,
  modelCost,
  type WebsiteProfile,
} from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  projectModels,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import {
  day,
  inventoryService,
  verifiedSite,
  type Site,
} from "../src/inventory";
import { claimInventories, saveProfileOutcome } from "../src/inventory-runner";
import { finishProfile, prepareProfile } from "../src/inventory-profile";
import { inventories, type Inventory } from "../src/inventory-schema";
import { matches } from "../src/provider-targets";
import { required, tenant, type Tx } from "../src/tenant";
import type { WebsiteProfileOutcome } from "../src/website-profile";
import { inventory, profile, url } from "./inventory-fixture";
import { projectCredential } from "./project-credential";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(raw).hostname))
    throw new Error("Profile tests require local PostgreSQL");
}
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const vault = randomBytes(32).toString("base64");
const owner = {
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const agency = workspaceService(api, owner);

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await db`delete from "user" where id=${owner.id}`;
  await Promise.all([api.close(), db.close()]);
});

async function setup(existing: WebsiteProfile | null) {
  const workspaceId = (await agency.createWorkspace("Learning")).id;
  const projectId = (await agency.createProject(workspaceId, "Studio")).id;
  const scope = { workspaceId, projectId };
  const site = siteService(api, owner, workspaceId, projectId);
  await site.add({ url });
  await site.issue({ hostname: new URL(url).hostname, method: "dns" });
  await db`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`;
  const scoped = <T>(action: (tx: Tx) => Promise<T>) =>
    tenant(api, owner).scoped(workspaceId, projectId, "write", action);
  const snapshot = inventory();
  const [initial] = await scoped((tx) =>
    tx
      .insert(inventories)
      .values({
        ...scope,
        url,
        exclusions: [],
        snapshot,
        status: "completed",
        profile: existing,
        profileStatus: "queued",
      })
      .returning(),
  );
  const service = inventoryService(api, owner, scope);
  async function configure() {
    const key = await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      "openai",
      vault,
    );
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
    return key;
  }
  const filter = matches(scope, inventories);
  async function update<T>(
    run: (
      tx: Tx,
      row: Inventory,
      site: Site,
    ) => Promise<{ change: Partial<Inventory>; request?: T }>,
  ) {
    return scoped(async (tx) => {
      const [row] = await tx
        .select()
        .from(inventories)
        .where(filter)
        .for("update");
      const result = await run(
        tx,
        required(row),
        required(await verifiedSite(tx, scope)),
      );
      if (!Object.keys(result.change).length)
        return { row: required(row), request: result.request };
      const [saved] = await tx
        .update(inventories)
        .set(result.change)
        .where(filter)
        .returning();
      return { row: required(saved), request: result.request };
    });
  }
  function prepare() {
    return update((tx, row, site) => prepareProfile(tx, row, site, vault));
  }
  function finish(outcome: WebsiteProfileOutcome) {
    return update(async (tx, row, site) => ({
      change: await finishProfile(tx, row, site, outcome),
    }));
  }
  return {
    id: required(initial).id,
    scope,
    scoped,
    service,
    configure,
    prepare,
    finish,
    snapshot,
  };
}

function accepted(
  result: WebsiteProfile | null,
): Extract<WebsiteProfileOutcome, { status: "accepted" }> {
  const usage = {
    inputTokens: 310,
    outputTokens: 110,
    cachedTokens: 10,
    searchCalls: 0,
  };
  return {
    status: "accepted",
    responseId: "resp_" + randomUUID(),
    valid: !!result,
    profile: result,
    usage: {
      ...usage,
      costMicros: modelCost(
        defaultAutomationModel,
        { ...usage, searches: 0 },
        false,
      ),
    },
  };
}

test("an owner edit during acceptance survives with one project receipt for the pinned route", async () => {
  const { configure, service, prepare, finish, id, snapshot } =
    await setup(null);
  const key = await configure();
  const { row, request } = await prepare();
  expect(request).toBeFunction();
  const job = required(row.profileJob);
  expect(job.pin).toEqual({
    ...defaultAutomationModel,
    connectionId: key.id,
    version: key.version,
  });
  expect(job.snapshotId).toBe(snapshot.id);
  expect(JSON.stringify(job)).not.toContain(key.key);
  const edited = {
    ...profile,
    name: "Owner's school",
    short: "Coaching for adult learners.",
  };
  await service.edit(id, edited);
  const result = accepted(profile);
  const done = await finish(result);
  await finish(result);
  expect(done.row.profile).toEqual(edited);
  expect(done.row.profileLocked).toBe(true);
  expect(done.row.profileJob).toBeNull();
  expect(done.row.nextAt?.getTime()).toBe(Date.parse(snapshot.at) + 7 * day);
  await expect(service.generate(id, undefined)).rejects.toMatchObject({
    code: "PROFILE_LOCKED",
  });
  const rows =
    await db`select model,connection_id from provider_verifications where id=${job.id}`;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({ model: job.pin.model, connection_id: key.id });
});

test("a workspace lock during profile receipt storage preserves the result exactly once", async () => {
  const { configure, prepare, scoped, scope, service } = await setup(null);
  await configure();
  const event = required((await claimInventories(api, scope))[0]);
  const { row } = await prepare();
  const job = required(row.profileJob);
  const result = accepted(profile);
  const worker = openDatabase({ ...config, DATABASE_POOL_MAX: 1 });
  try {
    await worker.db.execute(sql`set lock_timeout = '100ms'`);
    const save = () => saveProfileOutcome(worker, event, job.id, result);
    const { pending } = await scoped(async (tx) => {
      const pending = save();
      await tx.execute(sql`select pg_sleep(0.2)`);
      return { pending };
    });
    expect(await pending).toBe("done");
    expect(await save()).toBe("done");
    expect(await service.get()).toMatchObject({
      profileStatus: "completed",
      profile: { name: profile.name },
    });
    expect(
      await db`select id from provider_verifications where id=${job.id}`,
    ).toHaveLength(1);
  } finally {
    await worker.close();
  }
});

test("lost acknowledgements cannot resubmit, and revocation prevents pending receipt collection", async () => {
  const { configure, prepare, id, service } = await setup(null);
  const key = await configure();
  const before = await prepare();
  const uncertain = await prepare();
  expect(uncertain.request).toBeUndefined();
  expect(uncertain.row.profileStatus).toBe("uncertain");
  expect(uncertain.row.profileJob).toEqual(before.row.profileJob);
  await expect(service.generate(id, undefined)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  await service.generate(id, "resp_" + randomUUID());
  const resumed = await prepare();
  expect(resumed.request).toBeFunction();
  expect(resumed.row.profileAttempts).toBe(1);
  expect(resumed.row.profileJob?.id).toBe(before.row.profileJob?.id);
  await key.service.credentials.revoke(key.id, { version: key.version });
  const revoked = await prepare();
  expect(revoked.request).toBeUndefined();
  expect(revoked.row.profileStatus).toBe("uncertain");
});

test("unavailable keys and thin answers preserve existing profile and snapshot through manual regeneration", async () => {
  const { configure, service, prepare, finish, id, snapshot } =
    await setup(profile);
  const missing = await prepare();
  expect(missing.request).toBeUndefined();
  expect(missing.row.profileStatus).toBe("unavailable");
  expect(missing.row.profileAttempts).toBe(0);
  await configure();
  await service.generate(id, undefined);
  expect((await prepare()).request).toBeFunction();
  const thin = await finish(accepted(null));
  expect(thin.row.profile).toEqual(profile);
  expect(thin.row.profileError).toBe("INVALID_RESULT");
  await service.generate(id, undefined);
  expect((await prepare()).request).toBeFunction();
  const updated = { ...profile, short: "Professional language classes." };
  const done = await finish(accepted(updated));
  expect(done.row.profile).toEqual(updated);
  expect(done.row.snapshot).toEqual(snapshot);
});

test("uncharged rate limits preserve the job and price pin until all five attempts are exhausted", async () => {
  const { configure, prepare, finish, snapshot } = await setup(profile);
  await configure();
  const start = await prepare();
  const first = required(start.row.profileJob);
  const { workspaceId, projectId } = start.row;
  for (const minutes of [2, 4, 8, 16]) {
    const { row } = await finish({ status: "retry" });
    expect(row.profileError).toBe("PROVIDER_RETRY");
    expect(
      Math.round((required(row.nextAt).getTime() - Date.now()) / 60000),
    ).toBe(minutes);
    expect(await claimInventories(api, { workspaceId, projectId })).toEqual([]);
    await db`update site_inventories set next_at=now(),delivery=null where project_id=${projectId}`;
    expect(
      await claimInventories(api, { workspaceId, projectId }),
    ).toHaveLength(1);
    const resumed = await prepare();
    expect(resumed.request).toBeFunction();
    expect(resumed.row.profileJob).toMatchObject({
      id: first.id,
      pin: first.pin,
      priceId: first.priceId,
    });
  }
  const { row } = await finish({ status: "retry" });
  expect(row.profileAttempts).toBe(5);
  expect(row.profileError).toBe("RETRIES_EXHAUSTED");
  expect(row.nextAt?.getTime()).toBe(Date.parse(snapshot.at) + 7 * day);
  expect(row.profile).toEqual(profile);
  expect(
    await db`select id from provider_verifications where id=${first.id}`,
  ).toHaveLength(0);
});

test("slow profile generation resumes from the response ID after a timeout and settles once", async () => {
  const { id, configure, prepare, finish, service } = await setup(null);
  await configure();
  const first = await prepare();
  const job = required(first.row.profileJob);
  const { workspaceId, projectId } = first.row;
  const scope = { workspaceId, projectId };
  const responseId = "resp_" + randomUUID();
  const pending = { status: "pending", responseId } as const;
  const started = (await finish(pending)).row;
  expect(started.profileJob).toMatchObject({ id: job.id, responseId });
  await db`update site_inventories set profile_job=profile_job||jsonb_build_object('submittedAt', now()-interval '21 minutes')
    where project_id=${projectId}`;
  const slow = (await finish(pending)).row;
  expect(slow.profileStatus).toBe("running");
  expect(slow.profileAttempts).toBe(1);
  expect(required(slow.nextAt).getTime()).toBeGreaterThan(Date.now());
  expect(await claimInventories(api, scope)).toHaveLength(0);
  const resume = async () => {
    await db`update site_inventories set delivery=null,next_at=now() where project_id=${projectId}`;
    const deliveries = await Promise.all([
      claimInventories(api, scope),
      claimInventories(api, scope),
    ]);
    expect(deliveries.flat()).toHaveLength(1);
    const resumed = await prepare();
    expect(resumed.request).toBeFunction();
    expect(resumed.row.profileAttempts).toBe(1);
    expect(resumed.row.profileJob).toMatchObject({
      id: job.id,
      responseId,
      pin: job.pin,
    });
  };
  await resume();
  const unavailable = await finish({ status: "uncertain" });
  expect(unavailable.row.profileStatus).toBe("running");
  expect(await claimInventories(api, scope)).toHaveLength(0);
  await resume();
  const result = { ...accepted(profile), responseId };
  await finish(result);
  await finish(result);
  expect(await service.get()).toMatchObject({
    id,
    profileStatus: "completed",
    profile: { name: profile.name },
  });
  expect(
    await db`select id from provider_verifications where id=${job.id}`,
  ).toHaveLength(1);
});

test("previously stalled profile receipts can recover without another submission and stop polling after a day", async () => {
  const { configure, prepare, finish } = await setup(null);
  await configure();
  const { row } = await prepare();
  const { workspaceId, projectId } = row;
  const scope = { workspaceId, projectId };
  const responseId = "resp_" + randomUUID();
  await finish({ status: "pending", responseId });
  await db`update site_inventories set profile_status='uncertain',profile_error='RECEIPT_REQUIRED',next_at=now()+interval '6 days' where project_id=${projectId}`;
  expect(await claimInventories(api, scope)).toHaveLength(1);
  expect(await claimInventories(api, scope)).toHaveLength(0);
  const resumed = await prepare();
  expect(resumed.row.profileAttempts).toBe(1);
  expect(resumed.row.profileJob?.responseId).toBe(responseId);
  await db`update site_inventories set profile_job=profile_job||jsonb_build_object('submittedAt',now()-interval '25 hours') where project_id=${projectId}`;
  const expired = await finish({ status: "pending", responseId });
  expect(expired.row.profileStatus).toBe("uncertain");
  expect(expired.row.profileJob?.responseId).toBe(responseId);
  expect(await claimInventories(api, scope)).toHaveLength(0);
  expect((await prepare()).request).toBeUndefined();
});
