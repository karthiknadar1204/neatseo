import { automationPlan } from "./automation-plan";
import { saveRankSchedule } from "./keyword-service";
import { type ResearchSchedule, formatDisabled } from "@repo/contracts";
import { topicEvidence } from "./topic-evidence";
import { readOverview, type OverviewServices } from "./content-overview";
import { resumeReinspection } from "./publication-reinspection";
import { readImprovements, existingPageUpdate } from "./improvements";
import { visibilityGaps } from "./visibility-gaps";
import { editorial } from "./setup-rules";
import { researchSite } from "./research-site";
import { continueHeld } from "./content-continuation";
import { articleFormat, ongoing, selectedBrief } from "./article-input";
import { articleRuns } from "./article-schema";
import { keywordMarkets } from "./keyword-schema";
import { auditEvents } from "./workspace-schema";
import { randomUUID } from "node:crypto";
import type {
  PageFormat,
  Improvement,
  ContentCommand,
  ContentSuggestion,
  CurrentUser,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";
import { siteProfiles } from "./site-schema";
import {
  contentIdeas as ideas,
  type Idea,
  type ContentSettings,
} from "./content-schema";
import { inventoryFor, titleFor, promoteReserve } from "./content-store";
import { contentState, present, type ContentState } from "./content-view";
import {
  keywordEligibility,
  matchesBlockedTopic,
  normalizeKeyword,
  pageTypeOf,
  pageTypeRoom,
  priorityMatch,
} from "./research-choices-math";
import { overlappingPage } from "./research-choices-history";
import { researchService } from "./research-service";
import { day } from "./keyword-rules";

export function changed(): never {
  throw new WorkspaceError(409, "CONTENT_CHANGED");
}
export function unavailable(): never {
  throw new WorkspaceError(409, "CONTENT_NOT_READY");
}
export async function saveContent(
  tx: Tx,
  state: ContentState,
  config: ContentSettings,
  next: Date | null,
) {
  const [saved] = await tx
    .update(siteProfiles)
    .set({ content: config, contentAt: next })
    .where(
      and(
        matches(state.scope, siteProfiles),
        eq(siteProfiles.url, config.site),
      ),
    )
    .returning({ id: siteProfiles.projectId });
  if (!saved) changed();
  const before = state.research.site?.content;
  if (
    !config.pause &&
    (before?.pause ||
      (!before?.enabled && config.enabled) ||
      before?.quietDays.some((d) => !config.quietDays.includes(d)))
  )
    await continueHeld(tx, state.scope, config, state.now);
  if (before?.pause && !config.pause)
    await resumeReinspection(tx, state.scope, config.site, before.pause.at);
  if (config.pause || before?.pause) {
    await tx
      .update(keywordMarkets)
      .set({ researchAt: config.pause ? null : state.now })
      .where(
        and(
          matches(state.scope, keywordMarkets),
          sql`${keywordMarkets.research}->>'enabled'='true'`,
        ),
      );
  }
}
export async function note(
  actor: CurrentUser,
  tx: Tx,
  scope: ProviderScope,
  subject: string,
) {
  await tx.insert(auditEvents).values({
    ...scope,
    actorId: actor.id,
    actorName: actor.name,
    action: "content.update",
    subject,
  });
}

export async function changeIdea(
  tx: Tx,
  state: ContentState,
  row: Idea,
  update: Partial<typeof ideas.$inferInsert>,
) {
  const [updated] = await tx
    .update(ideas)
    .set({ ...update, changedAt: state.now })
    .where(
      and(
        inventoryFor(state.scope, row.site),
        eq(ideas.id, row.id),
        eq(ideas.status, row.status),
      ),
    )
    .returning();
  if (!updated) changed();
  return updated;
}
export async function promote(tx: Tx, state: ContentState, rate: number) {
  return promoteReserve(
    tx,
    state.scope,
    state.config.site,
    state.displayed,
    rate,
    state.research.settings.blockedTopics ?? [],
    state.now,
  );
}
function normalized(raw: string) {
  const keyword = normalizeKeyword(raw.replace(/[?!.]+$/u, ""));
  if (keyword.length < 3 || keyword.length > 120)
    throw new WorkspaceError(400, "INVALID_INPUT");
  return keyword;
}
function existing(
  state: ContentState,
  id: string,
  keyword: string,
  source: Idea["source"],
) {
  const previous = state.displayed.find((i) => i.id === id);
  if (previous) {
    if (previous.keyword !== keyword || previous.source !== source) changed();
    return previous;
  }
  if (matchesBlockedTopic(keyword, state.research.settings.blockedTopics ?? []))
    throw new WorkspaceError(409, "TOPIC_BLOCKED");
  return state.displayed.find(
    (i) =>
      i.keyword === keyword &&
      !["rejected", "failed", "published"].includes(i.status),
  );
}
function submittedTopic(
  state: ContentState,
  keyword: string,
  chosen?: PageFormat,
) {
  const { input, site, settings } = state.research;
  const prefs = site?.setup?.editorial;
  const priority = prefs?.priority;
  const format = chosen;
  const history = input?.history.pages ?? [];
  const target =
    format === "comparison" ||
    format === "audience" ||
    priorityMatch(keyword, priority)
      ? overlappingPage(keyword, history)
      : undefined;
  const rows = state.displayed.filter(
    (i) =>
      !["rejected", "failed"].includes(i.status) &&
      !(target && i.status === "published"),
  );
  const room = pageTypeRoom(input?.recent ?? rows);
  const blocked = keywordEligibility(keyword, {
    existingTexts: [
      ...rows.flatMap((i) => [i.keyword, i.title]),
      ...history.flatMap((p) => (p.title && p.url !== target ? [p.title] : [])),
    ],
    takenKeywords: new Set(rows.map((i) => i.keyword)),
    pageTypeRoom: room,
    blockedTopics: settings.blockedTopics ?? [],
    disabledTypes: prefs?.disabledTypes,
    priority,
    format,
  });
  if (blocked) {
    const kind = pageTypeOf(keyword);
    if (kind === "self-promo")
      throw new WorkspaceError(409, "TOPIC_SELF_RANKING");
    if (format && formatDisabled(format, prefs?.disabledTypes))
      throw new WorkspaceError(409, "TOPIC_FORMAT_DISABLED");
    if ((kind === "listicle" || kind === "glossary") && room.listLike === 0)
      throw new WorkspaceError(409, "TOPIC_FORMAT_LIMIT");
    throw new WorkspaceError(409, "TOPIC_DUPLICATE");
  }
  if (
    target &&
    rows.some(
      (i) =>
        (i.verification?.target ?? i.verification?.improvement?.url) === target,
    )
  )
    throw new WorkspaceError(409, "TOPIC_DUPLICATE");
  return {
    format,
    target,
    priority:
      priority && priorityMatch(keyword, priority) ? priority : undefined,
  };
}

function ownerChecks(
  state: ContentState,
  keyword: string,
  format?: PageFormat,
) {
  const { input } = state.research;
  if (
    !input ||
    !state.research.readiness.pages ||
    !state.research.authorization.models
  )
    unavailable();
  const recent = state.displayed.filter(
    (i) => i.source === "owner" && +i.createdAt >= +state.now - day,
  );
  if (recent.length >= 20) throw new WorkspaceError(429, "TOPIC_LIMIT");
  return {
    ...submittedTopic(state, keyword, format),
    owner: state.actor,
    authorization: input.authorization,
    request: randomUUID(),
  };
}
async function reorder(tx: Tx, state: ContentState, ids: string[]) {
  const valid = new Set(state.queue.map((row) => row.id));
  for (const id of ids) if (!valid.delete(id)) changed();
  const tail = state.queue.filter((row) => valid.has(row.id));
  const order = [...ids, ...tail.map((row) => row.id)];
  await tx
    .update(ideas)
    .set({
      position: sql`array_position(array[${sql.join(
        order.map((id) => sql`${id}::uuid`),
        sql`,`,
      )}],${ideas.id})`,
      changedAt: state.now,
    })
    .where(
      and(
        inventoryFor(state.scope, state.config.site),
        eq(ideas.status, "approved"),
      ),
    );
}
export async function addImprovement(
  tx: Tx,
  state: ContentState,
  plan: Improvement,
  automatic: boolean,
) {
  const { config, actor, research, scope } = state;
  if (
    !config.site ||
    plan.blocked ||
    matchesBlockedTopic(plan.keyword, research.settings.blockedTopics ?? [])
  )
    changed();
  const [added] = await tx
    .insert(ideas)
    .values({
      ...scope,
      site: config.site,
      keyword: plan.keyword,
      title: plan.title,
      source: "search",
      status: "approved",
      rationale: plan.reason,
      verification: {
        owner: actor,
        request: randomUUID(),
        authorization: research.input?.authorization ?? "",
        improvement: plan,
        automatic,
      },
    })
    .onConflictDoNothing()
    .returning({ id: ideas.id });
  if (!added) changed();
}
export function contentService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const load = (tx: Tx) =>
    contentState(tx, scope, actor.id, vault, new Date(), null);
  const overview = (services: OverviewServices) =>
    access("reports.read", (tx, role) =>
      readOverview(tx, scope, role === "owner" ? actor.id : null, services),
    );
  const dashboard = () =>
    access("reports.read", async (tx, role) =>
      present(tx, await load(tx), role === "owner"),
    );
  const log = (tx: Tx, text: string) => note(actor, tx, scope, text);
  const research = researchService(database, actor, scope, vault);
  async function suggest(raw: string, id: string, details: ContentSuggestion) {
    return access("spend.write", async (tx) => {
      const state = await load(tx);
      if (!state.research.site) unavailable();
      const keyword = normalized(raw);
      const found = existing(state, id, keyword, "agent");
      if (found) return { id: found.id, status: found.status, duplicate: true };
      const topic = submittedTopic(state, keyword);
      if (state.displayed.filter((i) => i.status === "pending").length >= 500)
        throw new WorkspaceError(429, "TOPIC_LIMIT");
      const [added] = await tx
        .insert(ideas)
        .values({
          ...scope,
          ...details,
          id,
          site: state.config.site,
          keyword,
          source: "agent",
          verification: {
            ...topic,
            owner: actor.id,
            request: id,
            authorization: state.research.input?.authorization ?? null,
            reviewRequired: true,
          },
          status: "pending",
        })
        .onConflictDoNothing()
        .returning({ id: ideas.id, status: ideas.status });
      if (!added) changed();
      await log(tx, "Agent proposed “" + keyword + "” for review");
      return { ...added, duplicate: false };
    });
  }
  const improvements = () =>
    access("reports.read", async (tx) => ({
      ...(await readImprovements(tx, scope, new Date())),
      gaps: await visibilityGaps(tx, scope, actor.id, vault),
    }));
  async function queueImprovement({
    id,
    fingerprint,
  }: Pick<Improvement, "id" | "fingerprint">) {
    await access("spend.write", async (tx) => {
      const state = await load(tx);
      const report = await readImprovements(tx, scope, state.now);
      const plan = report.items.find(
        (item) => item.id === id && item.fingerprint === fingerprint,
      );
      if (!plan || !report.slots) changed();
      await addImprovement(tx, state, plan, false);
      const { config } = state;
      if (config.enabled && !config.pause && !config.check)
        await saveContent(tx, state, config, state.now);
      await log(tx, "Queued a page update for " + plan.url);
    });
    return dashboard();
  }
  const plan = () =>
    access("reports.read", async (tx, role) => {
      const state = await load(tx);
      const { schedule, counts, nextId, items } = await present(
        tx,
        state,
        role === "owner",
      );
      return {
        ...automationPlan(state),
        schedule,
        counts,
        nextId,
        calendar: items
          .filter((i) => i.expectedAt || i.status === "scheduled")
          .map(({ id, status, title, expectedAt, startedAt, blocked }) => ({
            id,
            status,
            title,
            expectedAt,
            startedAt,
            blocked,
          })),
      };
    });
  type PolicyChange =
    | { action: "research"; settings: ResearchSchedule }
    | {
        action: "rankings";
        enabled: boolean;
        competitors: string[];
        cadence: "daily" | "weekly";
      }
    | {
        action: "writing";
        enabled: boolean;
        quietDays: number[];
        articlesPerWeek: number;
        improvements: boolean;
        timeZone: string;
      };
  async function change(
    command: ContentCommand | PolicyChange,
    expected?: string,
  ) {
    await access("spend.write", async (tx) => {
      const state = await load(tx);
      if (expected && automationPlan(state).version !== expected)
        throw new WorkspaceError(409, "STALE_REVISION");
      const { config, now, research: r, displayed } = state;
      const { site, input, settings, readiness } = r;
      if (!site) unavailable();
      const at = now.toISOString();
      const save = async (text: string) => {
        const checking = displayed.some((i) => i.status === "checking");
        await saveContent(
          tx,
          state,
          config,
          checking || (!config.pause && (config.enabled || config.check))
            ? now
            : null,
        );
        await log(tx, text);
      };
      const run = () => {
        if (!input || readiness.blockers.length) unavailable();
        config.owner = actor.id;
        config.authorization = input.authorization;
      };
      const pause = () => {
        config.pause = { rule: "manual", at, reason: "Paused by the owner." };
        config.check = null;
      };
      switch (command.action) {
        case "priority": {
          const { prefs } = await researchSite(tx, scope);
          if (!prefs) unavailable();
          const settings = editorial({ ...prefs, priority: command.priority });
          await tx
            .update(siteProfiles)
            .set({
              setup: { ...site.setup, editorial: settings },
            })
            .where(
              and(matches(scope, siteProfiles), eq(siteProfiles.url, site.url)),
            );
          return log(
            tx,
            command.priority
              ? "Updated the business priority"
              : "Cleared the business priority",
          );
        }
        case "research": {
          await research.scheduleIn(tx, command.settings);
          return log(tx, "Updated automatic keyword research");
        }
        case "rankings": {
          await saveRankSchedule(tx, scope, actor.id, vault, r.market, command);
          return log(tx, "Updated scheduled rank checks");
        }
        case "writing":
        case "settings": {
          if (command.enabled) run();
          if (
            command.action === "writing" &&
            command.timeZone !== state.timeZone
          ) {
            await tx
              .update(siteProfiles)
              .set({ timeZone: command.timeZone })
              .where(matches(scope, siteProfiles));
          }
          if (command.enabled && !config.enabled) config.enabledAt = at;
          config.enabled = command.enabled;
          if (command.improvements !== undefined)
            config.improvements = command.improvements;
          config.check = null;
          config.message = null;
          config.quietDays = command.quietDays;
          if (
            command.action === "settings" ||
            command.articlesPerWeek !== settings.articlesPerWeek
          )
            await research.scheduleIn(tx, {
              ...settings,
              articlesPerWeek: command.articlesPerWeek,
              enabled:
                command.action === "settings"
                  ? command.refill
                  : settings.enabled,
            });
          if (!config.pause) await promote(tx, state, command.articlesPerWeek);
          return save(
            "Updated automation settings · " +
              command.articlesPerWeek +
              " per week",
          );
        }
        case "pause":
          if (config.pause) return;
          pause();
          return save("Paused content automation");
        case "resume":
          if (config.enabled) run();
          config.pause = null;
          config.resumedAt = at;
          config.message = null;
          await promote(tx, state, settings.articlesPerWeek);
          return save("Resumed content automation");
        case "write-now":
        case "check":
          if (config.pause || config.check || state.active) changed();
          if (command.action === "write-now" && !state.timing.canWriteNow)
            changed();
          if ("ideaId" in command && command.ideaId !== state.next?.id)
            changed();
          if (state.next) {
            if ("direction" in command && command.direction?.brief)
              await selectedBrief(tx,scope,state.next,command.direction.brief);
            const selected = "format" in command ? command.format : undefined;
            const format = articleFormat({
              selected,
              verified: state.next.verification?.format,
            });
            if (
              (format &&
                formatDisabled(format, site.setup?.editorial?.disabledTypes)) ||
              (selected && selected !== format)
            )
              throw new WorkspaceError(409, "TOPIC_FORMAT_DISABLED");
          }
          run();
          config.check = {
            id: randomUUID(),
            manual: true,
            refused: 0,
            ...(command.action === "write-now" && { writeNow: true }),
            ...("ideaId" in command && {
              page: {
                ideaId: command.ideaId,
                format: command.format,
                ...("direction" in command && { direction: command.direction }),
              },
            }),
          };
          config.message = null;
          return save(
            command.action === "write-now"
              ? "Requested Write now · " + state.next?.keyword
              : "Requested a schedule check",
          );
        case "order":
          await reorder(tx, state, command.ids);
          return log(tx, "Changed queue order");
        case "suggest": {
          const keyword = normalized(command.keyword);
          const found = existing(state, command.id, keyword, "owner");
          if (found?.id === command.id) return;
          if (found) throw new WorkspaceError(409, "TOPIC_DUPLICATE");
          const verification = ownerChecks(state, keyword, command.format);
          const [added] = await tx
            .insert(ideas)
            .values({
              ...scope,
              site: site.url,
              keyword,
              title: titleFor(keyword),
              id: command.id,
              status: "checking",
              source: "owner",
              verification,
            })
            .onConflictDoNothing()
            .returning({ id: ideas.id });
          if (!added) changed();
          await saveContent(tx, state, config, now);
          return log(tx, "Requested a topic check for “" + keyword + "”");
        }
      }
      if (!("id" in command)) changed();
      const row = displayed.find((i) => i.id === command.id);
      if (!row) changed();
      const action = command.action;
      const message = (verb: string) => verb + " “" + row.keyword + "”";
      if (
        action === "retry" &&
        row.status === "failed" &&
        row.source === "owner"
      ) {
        if (
          displayed.some(
            (i) =>
              i.id !== row.id &&
              i.keyword === row.keyword &&
              i.status !== "rejected" &&
              i.status !== "failed",
          )
        )
          changed();
        if (matchesBlockedTopic(row.keyword, settings.blockedTopics ?? []))
          throw new WorkspaceError(409, "TOPIC_BLOCKED");
        const verification = ownerChecks(
          state,
          row.keyword,
          row.verification?.format,
        );
        await changeIdea(tx, state, row, {
          status: "checking",
          verification,
          reason: null,
        });
        await saveContent(tx, state, config, now);
        return log(tx, message("Retried"));
      }
      if (action === "front" && row.status === "approved") {
        const position =
          Math.min(1, ...state.queue.map((i) => i.position ?? 1)) - 1;
        await changeIdea(tx, state, row, { position });
        return log(tx, message("Moved to front"));
      }
      if (action === "release" && row.status === "scheduled") {
        const [writing] = await tx
          .select({ id: articleRuns.id })
          .from(articleRuns)
          .where(ongoing(scope));
        if (writing) throw new WorkspaceError(409, "ARTICLE_ACTIVE");
        await changeIdea(tx, state, row, {
          status: "approved",
          startedAt: null,
          reason: null,
        });
        pause();
        config.earliest = null;
        return save(message("Released and paused scheduling for"));
      }
      if (
        (action === "approve" && row.status === "pending") ||
        (action === "restore" && row.status === "parked")
      ) {
        if (matchesBlockedTopic(row.keyword, settings.blockedTopics ?? []))
          throw new WorkspaceError(409, "TOPIC_BLOCKED");
        const target = row.verification?.target;
        const update =
          target &&
          (await existingPageUpdate(
            tx,
            scope,
            now,
            row.id,
            row.keyword,
            target,
          ));
        if (target && (!update || update.blocked))
          throw new WorkspaceError(409, "TOPIC_DESTINATION");
        await changeIdea(tx, state, row, {
          status: "approved",
          ...(row.verification && {
            verification: {
              ...row.verification,
              reviewRequired: false,
              ...(update && { improvement: update, automatic: false }),
            },
          }),
          reason: null,
          position: null,
        });
        config.message = null;
        return save(message(action === "restore" ? "Restored" : "Approved"));
      }
      const park = action === "park" && row.status === "approved";
      const dismiss =
        action === "dismiss" &&
        ["approved", "pending", "parked", "failed"].includes(row.status);
      if (!park && !dismiss) changed();
      await changeIdea(tx, state, row, {
        status: park ? "parked" : "rejected",
        reason: park ? "Set aside by the owner." : "Dismissed by the owner.",
        position: null,
      });
      if (!config.pause && row.status === "approved")
        await promote(tx, await load(tx), settings.articlesPerWeek);
      return save(message(park ? "Parked" : "Dismissed"));
    });
    return dashboard();
  }
  return {
    overview,
    plan,
    evidence: (id: string) =>
      access("reports.read", (tx) => topicEvidence(tx, scope, id)),
    dashboard,
    suggest,
    change,
    improvements,
    queueImprovement,
  };
}
