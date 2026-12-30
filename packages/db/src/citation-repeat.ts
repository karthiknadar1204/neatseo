import { isDeepStrictEqual } from "node:util";
import {
  observationRoute,
  type CitationBaseline,
  type CitationResults,
  type ProviderTarget,
  type QuoteInput,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { checks, observations } from "./check-schema";
import { setMembers } from "./library-schema";
import { quotes, connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { schedules } from "./schedule-schema";
import { scheduleAccess } from "./schedules";
import { WorkspaceError, type Tx } from "./tenant";

export function repeatMember(scope: ProviderScope, plan: QuoteInput) {
  if (!plan.repeatCheckId) return undefined;
  return sql`exists (select 1 from ${observations}
    where ${matches(scope, observations)} and ${observations.checkId}=${plan.repeatCheckId}
    and ${observations.promptId}=${setMembers.promptId} and ${observations.revision}=${setMembers.revision})`;
}

type Recommendation = Pick<CitationResults, "nextCheckAt" | "hold" | "repeat">;

function wait(hold: string): Recommendation {
  return { nextCheckAt: null, repeat: null, hold };
}

async function original(tx: Tx, scope: ProviderScope, id: string) {
  const [row] = await tx
    .select({
      input: checks.input,
      revision: observations.revision,
      quote: quotes.data,
    })
    .from(checks)
    .innerJoin(
      observations,
      and(matches(scope, observations), eq(observations.checkId, checks.id)),
    )
    .innerJoin(
      quotes,
      and(matches(scope, quotes), eq(quotes.id, checks.quoteId)),
    )
    .where(
      and(
        matches(scope, checks),
        eq(checks.id, id),
        eq(checks.status, "completed"),
        eq(checks.outcome, "answered"),
      ),
    );
  if (
    !row ||
    !row.input.promptId ||
    !row.quote.plan.setId ||
    row.input.purpose !== "measurement"
  )
    return null;
  const { input, quote, revision } = row;
  const { route, question, market, language, inputTokens, outputTokens } =
    input;
  const connectionId =
    quote.plan.targetConnections?.[route.id] ?? quote.plan.connectionId;
  const plan: QuoteInput = {
    setId: row.quote.plan.setId,
    repeatCheckId: id,
    connectionId,
    funding: "customer",
    targetIds: [route.id],
    markets: [market],
    language,
    inputTokens,
    outputTokens,
    repeats: 1,
    retries: 0,
    judgment: false,
    rendering: false,
  };
  const { blocked, site } = await scheduleAccess(tx, scope);
  if (!site || blocked === "GLOBAL_PAUSE")
    return { plan, input, status: wait("Project automation is paused.") };
  const possible = await tx
    .select({ status: schedules.status, due: schedules.nextDueAt })
    .from(schedules)
    .where(
      and(
        matches(scope, schedules),
        sql`${schedules.template} @> ${JSON.stringify([
          {
            revision,
            input: {
              promptId: input.promptId,
              question,
              market,
              language,
              route,
              entities: input.entities,
            },
          },
        ])}::jsonb`,
      ),
    )
    .orderBy(schedules.nextDueAt);
  if (possible.length && blocked)
    return {
      plan,
      input,
      status: wait("Restore scheduled access before repeating this check."),
    };
  const active = possible.find((s) => s.status === "active" && s.due);
  if (possible.length && !active)
    return {
      plan,
      input,
      status: wait("The matching schedule is paused or canceled."),
    };
  const [key] = await tx
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.id, connectionId),
        eq(connections.status, "verified"),
        sql`neatseo.connection_granted(${connections.workspaceId},${connections.projectId},${connections.ownerId})`,
      ),
    );
  if (!key)
    return {
      plan,
      input,
      status: wait(
        "The original connection needs verification or authorization.",
      ),
    };
  return {
    plan,
    input,
    status: {
      nextCheckAt: active?.due?.toISOString() ?? null,
      repeat: plan,
      hold: null,
    },
  };
}

export async function citationRepeat(
  tx: Tx,
  scope: ProviderScope,
  baseline: CitationBaseline,
  end: string,
): Promise<Recommendation> {
  const checkId = baseline.observations[0]?.checkId;
  const previous = checkId && (await original(tx, scope, checkId));
  if (
    !previous ||
    previous.input.promptId !== baseline.promptId ||
    previous.input.question !== baseline.question
  )
    return wait("The original monitoring check is unavailable.");
  const { nextCheckAt } = previous.status;
  if (nextCheckAt && Date.parse(nextCheckAt) < Date.parse(end))
    return { nextCheckAt, hold: null, repeat: null };
  return previous.status;
}

export async function repeatQuestion(tx: Tx, scope: ProviderScope, id: string) {
  const saved = await original(tx, scope, id);
  if (!saved?.status.repeat) throw new WorkspaceError(409, "QUOTE_CHANGED");
  return { plan: saved.status.repeat, question: saved.input.question };
}

export async function validateRepeat(
  tx: Tx,
  scope: ProviderScope,
  plan: QuoteInput,
  target: ProviderTarget | undefined,
) {
  const previous =
    plan.repeatCheckId && (await original(tx, scope, plan.repeatCheckId));
  if (
    !previous ||
    !previous.status.repeat ||
    !target ||
    !isDeepStrictEqual(previous.plan, plan) ||
    !isDeepStrictEqual(previous.input.route, observationRoute.parse(target))
  )
    throw new WorkspaceError(409, "QUOTE_CHANGED");
  return previous.input;
}
