import { articleRuns } from "./article-schema";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import {
  normalizeWebsite,
  type CurrentUser,
  type DiscoveryDashboard,
  type DiscoveryCommand,
  type TrendTopic,
  type TrendTake,
} from "@repo/contracts";
import { keywordMarkets as markets } from "./keyword-schema";
import { type Database } from "./index";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { researchSite } from "./research-site";
import { researchAuthorization } from "./research-input";
import { day, type Market } from "./keyword-rules";
import {
  type DiscoveryState,
  isTrendJob,
  retainTrendWork,
} from "./discovery-state";
import { WorkspaceError, required, type Tx } from "./tenant";
import { note } from "./content-service";
import { readIdeas } from "./content-store";
import { contentIdeas } from "./content-schema";
import { readImprovements } from "./improvements";
import { matchesBlockedTopic } from "./research-choices-math";

export const domainOf = (url: string) =>
  normalizeWebsite(url)?.hostname.replace(/^www\./, "");
export const cooldown = (now: Date) =>
  new Date(+now + 30 * 60000).toISOString();
export function marketWhere(scope: ProviderScope, market: Market) {
  return and(
    matches(scope, markets),
    eq(markets.country, market.country),
    eq(markets.language, market.language),
  );
}
export async function lockedMarket(
  tx: Tx,
  scope: ProviderScope,
  market: Market,
) {
  const [row] = await tx
    .select()
    .from(markets)
    .where(marketWhere(scope, market))
    .for("update");
  return row;
}
function view(
  row: typeof markets.$inferSelect | undefined,
  site: string,
  now: Date,
): DiscoveryState {
  const state = row?.discovery;
  if (!state || state.site !== site)
    return {
      site,
      topics: [],
      history: [],
      pending: null,
      scanAfter: null,
      lastScan: null,
    };
  for (const topic of state.topics) {
    if (topic.status === "new" && Date.parse(topic.createdAt) < +now - 14 * day)
      topic.status = "dismissed";
    for (const take of topic.takes)
      if (
        take.status === "pending" &&
        Date.parse(take.createdAt) < +now - 14 * day
      )
        take.status = "rejected";
  }
  return state;
}
async function queue(
  tx: Tx,
  scope: ProviderScope,
  row: typeof markets.$inferSelect,
  state: DiscoveryState,
  topic: TrendTopic,
  take: TrendTake,
  owner: string,
  now: Date,
) {
  const items = await readIdeas(tx, scope, state.site);
  const improvement = take.target
    ? (await readImprovements(tx, scope, now)).items.find(
        (i) => i.url === take.target && !i.blocked,
      )
    : undefined;
  const blocked = row.research?.blockedTopics ?? [];
  if (
    (take.target && !improvement) ||
    matchesBlockedTopic(take.keyword, blocked) ||
    items.some((i) => i.keyword === take.keyword || i.title === take.title)
  )
    throw new WorkspaceError(409, "DISCOVERY_CHANGED");
  const rationale = [
    topic.whyNow,
    take.angle,
    take.demand,
    take.ranking,
    ...topic.evidence.map((e) => e.url),
    ...take.links,
    take.seed && topic.seed
      ? `Respond directly to ${topic.seed.url} (${topic.seed.stats}) and explain what the original missed.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const [added] = await tx
    .insert(contentIdeas)
    .values({
      ...scope,
      site: state.site,
      keyword: take.keyword,
      title: take.title,
      source: "discovery",
      status: "approved",
      position: Math.min(1, ...items.map((i) => i.position ?? 1)) - 1,
      rationale,
      verification: {
        owner,
        request: take.id,
        authorization: "",
        improvement,
        trend: {
          subject: topic.title,
          whyNow: topic.whyNow,
          evidence: topic.evidence,
          seed: take.seed ? topic.seed : null,
          links: take.links,
        },
      },
    })
    .onConflictDoNothing()
    .returning({ id: contentIdeas.id });
  if (!added) throw new WorkspaceError(409, "DISCOVERY_DUPLICATE");
  take.ideaId = added.id;
  take.status = "queued";
}
export function discoveryService(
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
  async function load(tx: Tx, canManage: boolean): Promise<DiscoveryDashboard> {
    const { site, market, profile, stored } = await researchSite(tx, scope);
    const state = view(stored, site?.url ?? "", new Date());
    const auth = await researchAuthorization(tx, scope, vault);
    const queued = state.topics.flatMap((t) => t.takes).filter((t) => t.ideaId);
    if (queued.length) {
      const items = await readIdeas(tx, scope, state.site);
      const live = await tx
        .selectDistinctOn([articleRuns.ideaId], {
          id: articleRuns.ideaId,
          url: sql<
            string | null
          >`case when context#>>'{publication,live,status}'='live' then context#>>'{publication,live,url}' end`,
        })
        .from(articleRuns)
        .where(
          and(
            matches(scope, articleRuns),
            inArray(
              articleRuns.ideaId,
              queued.map((t) => t.ideaId!),
            ),
          ),
        )
        .orderBy(articleRuns.ideaId, desc(articleRuns.createdAt));
      for (const take of queued) {
        const idea = items.find((i) => i.id === take.ideaId);
        if (idea)
          take.progress = {
            status: idea.status,
            url: live.find((l) => l.id === idea.id)?.url ?? null,
          };
      }
    }
    const blockers: string[] = [];
    if (!site) blockers.push("Verify this website before discovery.");
    if (!profile)
      blockers.push("Complete the website profile to discover trends.");
    if (!auth.models || !vault)
      blockers.push("Connect a research model and judge in Settings.");
    return {
      ...market,
      site: site?.url ?? null,
      canManage,
      canSearch: !!vault && auth.models,
      canRank: auth.data,
      blockers,
      lastScan: state.lastScan,
      scanAfter: state.scanAfter,
      topics: state.topics,
      active:
        state.pending && isTrendJob(state.pending.job)
          ? state.pending.job
          : null,
      history: state.history.filter(isTrendJob),
    };
  }
  const dashboard = () =>
    access("reports.read", (tx, role) => load(tx, role === "owner"));
  const change = (command: DiscoveryCommand) =>
    access("spend.write", async (tx) => {
      const { site, market, profile } = await researchSite(tx, scope);
      if (!site) throw new WorkspaceError(409, "DISCOVERY_NOT_READY");
      await tx
        .insert(markets)
        .values({ ...scope, ...market })
        .onConflictDoNothing();
      const row = required(await lockedMarket(tx, scope, market));
      const now = new Date(),
        at = now.toISOString();
      const state = view(row, site.url, now);
      if (retainTrendWork(state))
        throw new WorkspaceError(409, "DISCOVERY_BUSY");
      switch (command.action) {
        case "dismiss": {
          const topic = required(state.topics.find((t) => t.id === command.id));
          topic.status = "dismissed";
          for (const take of topic.takes)
            if (take.status === "pending") take.status = "rejected";
          break;
        }
        case "decide": {
          const topic = required(
            state.topics.find((t) =>
              t.takes.some((take) => take.id === command.id),
            ),
          );
          const take = required(topic.takes.find((t) => t.id === command.id));
          if (take.status !== "pending" || topic.status === "dismissed")
            throw new WorkspaceError(409, "DISCOVERY_CHANGED");
          if (command.decision === "queue")
            await queue(tx, scope, row, state, topic, take, actor.id, now);
          else take.status = "rejected";
          break;
        }
        case "scan":
        case "expand": {
          const auth = await researchAuthorization(tx, scope, vault);
          if (!vault || !auth.models || !profile)
            throw new WorkspaceError(409, "DISCOVERY_NOT_READY");
          let subject = site.url;
          if (command.action === "scan") {
            if (state.scanAfter && state.scanAfter > at)
              throw new WorkspaceError(429, "DISCOVERY_COOLDOWN");
            state.scanAfter = cooldown(now);
          } else {
            const topic = required(
              state.topics.find((t) => t.id === command.id),
            );
            if (topic.expandAfter && topic.expandAfter > at)
              throw new WorkspaceError(429, "DISCOVERY_COOLDOWN");
            if (topic.status !== "new")
              throw new WorkspaceError(409, "DISCOVERY_CHANGED");
            topic.status = "expanding";
            topic.expandAfter = cooldown(now);
            subject = topic.title;
          }
          state.pending = {
            owner: actor.id,
            command,
            authorization: auth.authorization,
            due: at,
            lease: null,
            started: [],
            saved: {},
            job: {
              action: command.action,
              subject,
              id: crypto.randomUUID(),
              createdAt: at,
              finishedAt: null,
              step: "Waiting for worker",
              status: "queued",
              notes: [],
              receipts: [],
            },
          };
        }
      }
      await tx
        .update(markets)
        .set({ discovery: state })
        .where(marketWhere(scope, market));
      await note(actor, tx, scope, "Discovery · " + command.action);
      return load(tx, true);
    });
  return {
    dashboard,
    change,
    requireOwner: () => access("spend.read", async () => undefined),
  };
}
