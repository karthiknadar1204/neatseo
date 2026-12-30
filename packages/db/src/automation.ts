import { createHash } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  allRoles,
  executionModels,
  executionRoles,
  type AutomationRole,
  defaultEffort,
  defaultAutomationModel,
  jevModel,
  supportsRole,
  utilityRole,
  isRouter,
  type ExecutionRole,
  type ModelPlan,
  defaultUtilityModel,
  roleLabels,
  modelSettings,
  utilityTarget,
  type CurrentUser,
  type ModelRole,
  type ModelSettings,
  type ModelSelection,
  type ModelPin,
  type ProviderTarget,
} from "@repo/contracts";
import type { Database } from "./index";
import { connections, automationSettings } from "./provider-schema";
import { matches, targets, type ProviderScope } from "./provider-targets";
import { queueProfile, verifiedSite } from "./inventory";
import { inventories } from "./inventory-schema";
import { spendingAccess } from "./provider-access";
import { WorkspaceError, type Tx } from "./tenant";

async function settings(tx: Tx, scope: ProviderScope): Promise<ModelSettings> {
  const [current] = await tx
    .select()
    .from(automationSettings)
    .where(matches(scope, automationSettings));
  if (!current) return { version: 0, roles: {} };
  const roles = Object.fromEntries(
    Object.entries(current.roles).filter(([role]) =>
      Object.hasOwn(roleLabels, role),
    ),
  );
  return modelSettings.parse({ version: current.version, roles });
}
async function choices(tx: Tx, scope: ProviderScope) {
  return tx
    .select({
      connectionId: connections.id,
      supplier: connections.supplier,
      version: connections.version,
      models: connections.verifiedModels,
    })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.status, "verified"),
        sql`neatseo.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt), connections.id);
}
type Choices = Awaited<ReturnType<typeof choices>>;
function resolve(
  pool: Choices,
  selected: ModelSelection | undefined,
): ModelPin | undefined {
  const model = selected?.model ?? defaultUtilityModel.model;
  const key = pool.find(
    (k) =>
      (selected
        ? k.connectionId === selected.connectionId
        : k.supplier === defaultUtilityModel.supplier) &&
      k.models.includes(model),
  );
  if (!key) return;
  const info = executionModels.find(
    (m) => m.model === model && m.supplier === key.supplier,
  );
  if (!info) return;
  return {
    connectionId: key.connectionId,
    version: key.version,
    supplier: info.supplier,
    model,
  };
}
function chosen(pool: Choices, role: ExecutionRole, selection: ModelSelection) {
  const route = resolve(pool, selection);
  if (!route) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  const model = executionModels.find(
    (m) => m.model === route.model && m.supplier === route.supplier,
  );
  if (!model || !supportsRole(role, model))
    throw new WorkspaceError(400, "INVALID_INPUT");
  if (
    role === "researcher" &&
    isRouter(model.supplier) &&
    !pool
      .find((k) => k.connectionId === route.connectionId)
      ?.models.includes("search:" + model.model)
  )
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  return route;
}

function planFor(
  pool: Choices,
  roles: ModelSettings["roles"],
  role: ExecutionRole,
): ModelPlan | null {
  const explicit = roles[role];
  const effort = explicit?.effort ?? defaultEffort(role);
  if (explicit) {
    const primary = chosen(pool, role, explicit.primary);
    const fallback = explicit.fallback
      ? chosen(pool, role, explicit.fallback)
      : null;
    if (
      fallback &&
      primary.connectionId === fallback.connectionId &&
      primary.model === fallback.model
    )
      throw new WorkspaceError(400, "INVALID_INPUT");
    return { primary, fallback, effort };
  }
  function automatic(spec: typeof defaultAutomationModel | typeof jevModel) {
    const key = pool.find(
      (k) => k.supplier === spec.supplier && k.models.includes(spec.model),
    );
    return key
      ? chosen(pool, role, {
          connectionId: key.connectionId,
          model: spec.model,
        })
      : null;
  }
  const standard = automatic(defaultAutomationModel);
  const jev = role === "judge" ? automatic(jevModel) : null;
  if (jev) return { primary: jev, fallback: standard, effort };
  return standard ? { primary: standard, fallback: null, effort } : null;
}
export async function executionPlan(
  tx: Tx,
  scope: ProviderScope,
  role: ExecutionRole,
) {
  const { roles } = await settings(tx, scope);
  return planFor(await choices(tx, scope), roles, role);
}
async function selectedModels(tx: Tx, scope: ProviderScope) {
  const { roles } = await settings(tx, scope);
  const pool = await choices(tx, scope);
  return {
    assessment: resolve(pool, roles.assessment?.primary),
    onboarding: resolve(pool, roles.onboarding?.primary),
  };
}
function targetFor(pin: ModelPin | undefined, catalog: ProviderTarget[]) {
  if (!pin) return;
  const target = catalog.find(
    (t) =>
      utilityTarget(t) &&
      t.model === pin.model &&
      t.supplier === pin.supplier &&
      t.price &&
      !t.unavailable,
  );
  if (target)
    return { connectionId: pin.connectionId, targetId: target.id, pin, target };
}
export async function onboardingRoute(tx: Tx, scope: ProviderScope) {
  const { onboarding } = await selectedModels(tx, scope);
  if (!onboarding) return;
  return targetFor(onboarding, await targets(tx, scope));
}

export async function resumeSetupProfile(
  tx: Tx,
  scope: ProviderScope,
  connectionId: string | null,
) {
  const site = await verifiedSite(tx, scope);
  if (!site?.setup?.qualification?.canContinue || site.setup.launch) return;
  const route = await onboardingRoute(tx, scope);
  if (!route || (connectionId && connectionId !== route.connectionId)) return;
  await tx
    .update(inventories)
    .set(queueProfile())
    .where(
      and(
        matches(scope, inventories),
        eq(inventories.url, site.url),
        eq(inventories.exclusions, site.exclusions),
        eq(inventories.status, "completed"),
        eq(inventories.profileStatus, "unavailable"),
        eq(inventories.profileAttempts, 0),
        eq(inventories.profileLocked, false),
        isNull(inventories.profile),
        isNull(inventories.profileJob),
        isNull(inventories.delivery),
        sql`(${inventories.snapshot}->>'at')::timestamptz > now() - interval '7 days'`,
      ),
    );
}

export async function setupModels(tx: Tx, scope: ProviderScope) {
  const { roles } = await settings(tx, scope);
  const pool = await choices(tx, scope);
  const selected = resolve(pool, roles.onboarding?.primary);
  const profile =
    selected && targetFor(selected, await targets(tx, scope))?.pin;
  const missingRoles: AutomationRole[] = profile ? [] : ["onboarding"];
  const plans: Partial<Record<ExecutionRole, ModelPlan>> = {};
  for (const role of executionRoles) {
    try {
      const plan = planFor(pool, roles, role);
      if (plan) plans[role] = plan;
      else missingRoles.push(role);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      missingRoles.push(role);
    }
  }
  return { profile, plans, missingRoles };
}

export async function assessmentRoute(
  tx: Tx,
  scope: ProviderScope,
  pinned?: ModelPin,
) {
  const pin = pinned ?? (await selectedModels(tx, scope)).assessment;
  const route = targetFor(pin, await targets(tx, scope));
  if (!route) return;
  if (
    pinned &&
    !(await choices(tx, scope)).some(
      (k) =>
        k.connectionId === pinned.connectionId &&
        k.version === pinned.version &&
        k.models.includes(pinned.model) &&
        k.supplier === pinned.supplier,
    )
  )
    return;
  const price = route.target.price!;
  const unitMicros =
    Math.ceil((price.input * 8192) / 1000000) +
    Math.ceil((price.output * 1024) / 1000000) +
    price.observation;
  const proof = createHash("sha256")
    .update(JSON.stringify([route.pin, price.id, unitMicros]))
    .digest("hex");
  return {
    ...route,
    quote: { unitMicros, model: route.target.assistant, proof },
  };
}
export async function utilityRoutes(
  tx: Tx,
  scope: ProviderScope,
  catalog: ProviderTarget[],
) {
  const plan = await selectedModels(tx, scope);
  function match(role: ModelRole) {
    const t = targetFor(plan[role], catalog);
    if (t) return { connectionId: t.connectionId, targetId: t.targetId };
  }
  return { onboarding: match("onboarding"), assessment: match("assessment") };
}
export function projectModels(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );

  function save(update: ModelSettings) {
    return access("spend.write", async (tx) => {
      if (!modelSettings.safeParse(update).success)
        throw new WorkspaceError(400, "INVALID_INPUT");
      const current = await settings(tx, scope);
      if (current.version !== update.version)
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      const pool = await choices(tx, scope);
      const catalog = await targets(tx, scope);
      for (const role of allRoles) {
        const selected = update.roles[role];
        if (!selected) continue;
        if (!utilityRole(role)) {
          planFor(pool, update.roles, role);
          continue;
        }
        if (selected.fallback || selected.effort)
          throw new WorkspaceError(400, "INVALID_INPUT");
        const primary = resolve(pool, selected.primary);
        if (!primary) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
        if (!targetFor(primary, catalog))
          throw new WorkspaceError(400, "INVALID_INPUT");
      }
      const next = { roles: update.roles, version: current.version + 1 };
      await tx
        .insert(automationSettings)
        .values({ ...scope, ...next })
        .onConflictDoUpdate({
          target: [
            automationSettings.workspaceId,
            automationSettings.projectId,
          ],
          set: {
            version: next.version,
            roles: sql`(${automationSettings.roles} - ${sql.param(allRoles)}::text[]) || excluded.roles`,
          },
        });
      const before = current.roles.onboarding?.primary;
      const after = next.roles.onboarding?.primary;
      if (
        before?.connectionId !== after?.connectionId ||
        before?.model !== after?.model
      )
        await resumeSetupProfile(tx, scope, after?.connectionId ?? null);
      return next;
    });
  }
  return {
    get: () => access("spend.read", (tx) => settings(tx, scope)),
    routing: () =>
      access("spend.read", async (tx) => {
        const saved = await settings(tx, scope);
        const { plans, profile, missingRoles } = await setupModels(tx, scope);
        const { assessment } = await selectedModels(tx, scope);
        const checked =
          assessment && targetFor(assessment, await targets(tx, scope));
        if (!checked) missingRoles.push("assessment");
        return {
          ...saved,
          effective: {
            ...plans,
            onboarding: profile ? { primary: profile } : null,
            assessment: checked ? { primary: checked.pin } : null,
          },
          missingRoles,
          labels: roleLabels,
          catalogue: executionModels.map((model) => ({
            ...model,
            roles: allRoles.filter((role) => supportsRole(role, model)),
          })),
        };
      }),
    save,
  };
}
