import { and, eq, sql } from "drizzle-orm";
import { articleRuns } from "./article-schema";
import { contentHealth } from "./content-health";
import { contentObservations } from "./content-observations";
import type { ContentSettings } from "./content-schema";
import { quietWindow } from "./content-timing";
import { matches, type ProviderScope } from "./provider-targets";
import { siteProfiles } from "./site-schema";
import { keywordTasks } from "./keyword-schema";
import { researchRuns } from "./research-schema";
import type { Tx } from "./tenant";

export async function inspecting(tx: Tx, scope: ProviderScope) {
  const [row] = await tx
    .select({ id: siteProfiles.projectId })
    .from(siteProfiles)
    .where(
      and(
        matches(scope, siteProfiles),
        sql`${siteProfiles.setup}->>'githubJob' is not null`,
      ),
    );
  return !!row;
}

export async function automationSettings(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select({ content: siteProfiles.content })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  return site?.content;
}

export class CycleHold extends Error {
  constructor(
    reason: string,
    readonly until: Date | null,
  ) {
    super(reason);
  }
  async nextCheck(tx: Tx, scope: ProviderScope) {
    if (this.until) return this.until.toISOString();
    return (await automationSettings(tx, scope))?.pause
      ? null
      : new Date().toISOString();
  }
}

export async function guardAutomation(
  tx: Tx,
  scope: ProviderScope,
  site: { content: ContentSettings | null; timeZone: string | null },
  publish: boolean,
) {
  const config = site.content;
  if (config?.pause) throw new CycleHold(config.pause.reason, null);
  const now = new Date();
  if (publish && config?.quietDays.length) {
    const next = quietWindow(config.quietDays, site.timeZone || "UTC")(now);
    if (+next > +now)
      throw new CycleHold("Waiting for the next publication day.", next);
  }
  const observations = await contentObservations(tx, scope, now);
  const alarm = contentHealth(
    observations,
    now,
    config?.resumedAt ? new Date(config.resumedAt) : null,
    null,
  );
  if (alarm) throw new CycleHold(alarm.reason, new Date(+now + 60 * 60000));
}

export const researchHold = "Waiting for content automation to resume.";

export async function continueHeld(
  tx: Tx,
  scope: ProviderScope,
  config: ContentSettings,
  now: Date,
) {
  const context = articleRuns.context;
  const same = and(
    matches(scope, articleRuns),
    sql`${articleRuns.input}#>>'{profile,url}'=${config.site}`,
  );
  await tx
    .update(articleRuns)
    .set({
      status: "queued",
      context: sql`${context}-'held'`,
      reason: null,
      nextAt: now,
      updatedAt: now,
    })
    .where(
      and(
        same,
        eq(articleRuns.status, "paused"),
        sql`${context}->>'held'='true' and (${config.enabled} or ${context}#>>'{check,manual}' is distinct from 'false')`,
      ),
    );
  for (const phase of ["native", "publication"] as const) {
    await tx
      .update(articleRuns)
      .set({
        context: sql`jsonb_set(${context} #- array[${phase}::text,'held'],array[${phase}::text,'due'],to_jsonb(${now.toISOString()}::text))`,
        updatedAt: now,
      })
      .where(
        and(
          same,
          eq(articleRuns.status, "completed"),
          sql`${context}#>>array[${phase}::text,'held']='true'`,
        ),
      );
  }
  await tx
    .update(keywordTasks)
    .set({ reason: null, nextAt: now })
    .where(
      and(
        matches(scope, keywordTasks),
        eq(keywordTasks.source, "research"),
        eq(keywordTasks.status, "queued"),
        eq(keywordTasks.reason, "paused"),
      ),
    );
  await tx
    .update(researchRuns)
    .set({ reason: null, nextAt: now })
    .where(
      and(
        matches(scope, researchRuns),
        eq(researchRuns.status, "queued"),
        eq(researchRuns.reason, researchHold),
        sql`${researchRuns.input}#>>'{profile,url}'=${config.site} and ${researchRuns.request}->>'scheduled'='true'`,
      ),
    );
}
