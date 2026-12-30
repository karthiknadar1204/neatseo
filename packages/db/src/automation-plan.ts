import { createHash } from "node:crypto";
import type { ContentState } from "./content-view";

export function automationPlan(state: ContentState) {
  const { research, config, timeZone, alarm } = state;
  const { site, market, settings, stored, refillPolicy } = research;
  const setup = site?.setup;
  const cadence =
    setup?.rankCadence?.[market.country + ":" + market.language] ??
    (stored?.enabled ? "daily" : "weekly");
  const plan = {
    site: site?.url ?? null,
    market,
    paused: !!(config.pause || alarm),
    pauseReason: config.pause?.reason ?? alarm?.reason ?? null,
    writing: {
      enabled: config.enabled,
      improvements: !!config.improvements,
      quietDays: config.quietDays,
      articlesPerWeek: settings.articlesPerWeek,
      timeZone,
    },
    research: {
      enabled: settings.enabled,
      blockedTopics: settings.blockedTopics ?? [],
      policy: settings.policy,
      articlesPerWeek: settings.articlesPerWeek,
    },
    rankings: {
      enabled: !!stored?.enabled,
      cadence,
      competitors: stored?.competitors ?? [],
    },
    templateDefaults: setup?.templateLibrary?.defaults ?? {},
  };
  return {
    ...plan,
    version: createHash("sha256")
      .update(
        JSON.stringify([
          state.scope,
          plan,
          config.pause,
          config.resumedAt,
          config.writer,
          config.check?.id,
          setup?.publishing,
          setup?.editorial,
          setup?.repository?.repositoryId,
          stored?.connectionId,
          stored?.version,
          research.input?.authorization,
          stored?.tracked.map((t) => t.id),
        ]),
      )
      .digest("hex"),
    nextRankCheck:
      stored?.enabled && !plan.paused
        ? (stored.nextAt?.toISOString() ?? null)
        : null,
    tracked: stored?.tracked.map((t) => t.keyword) ?? [],
    refillPolicy,
  };
}
