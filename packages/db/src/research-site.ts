import { sql } from "drizzle-orm";
import type { ContentSettings } from "./content-schema";
import { inventories } from "./inventory-schema";
import { scopeChanged, verifiedSite } from "./inventory";
import { preferences } from "./setup-rules";
import { defaultMarket } from "./keyword-rules";
import { marketFor } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type SharedSchedule = {
  url: string;
  hostname: string;
  market: string;
  language: string;
  timeZone: string;
  contentAt: string | null;
  review: boolean | null;
  content: Pick<
    ContentSettings,
    | "enabled"
    | "enabledAt"
    | "improvements"
    | "quietDays"
    | "pause"
    | "resumedAt"
    | "earliest"
    | "message"
    | "check"
  > | null;
};

async function sharedSchedule(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute<SharedSchedule>(
    sql`select * from neatseo.shared_content_schedule(${scope.workspaceId},${scope.projectId})`,
  );
  return rows[0];
}

export async function researchSite(tx: Tx, scope: ProviderScope) {
  const site = await verifiedSite(tx, scope);
  const shared = site ? undefined : await sharedSchedule(tx, scope);
  const [scan] = await tx
    .select()
    .from(inventories)
    .where(matches(scope, inventories));
  const current = site && scan && !scopeChanged(site, scan) ? scan : null;
  const profile = current?.profile;
  const prefs = site ? preferences(site, null, profile ?? null) : null;
  const market = defaultMarket(
    prefs?.country ?? shared?.market ?? "",
    prefs?.language ?? shared?.language ?? "",
  );
  const stored = await marketFor(tx, scope, market);
  return { site, shared, current, market, profile, prefs, stored };
}
