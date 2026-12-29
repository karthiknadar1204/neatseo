import { resourceId } from "@repo/contracts";
import { and, eq, inArray, sql } from "drizzle-orm";
import { keywordTasks as keywords } from "./keyword-schema";
import { modelExecutions as models } from "./model-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { requestId } from "./research-provider";
import type { Tx } from "./tenant";

export type TracePreview = { startedAt: string; preview?: string };

export function articleRequestId(
  id: string,
  step: string,
  key: string,
  retry: number | null,
) {
  const previous = "previous-" + step + "-";
  const number = key.startsWith(previous)
    ? Number(key.slice(previous.length))
    : retry;
  return requestId(id, step + (number ? "." + number : ""));
}

export async function tracePreviews(
  tx: Tx,
  scope: ProviderScope,
  requester: string,
  ids: string[],
) {
  const previews = new Map<string, TracePreview>();
  const keys = [
    ...new Set(ids.filter((id) => resourceId.safeParse(id).success)),
  ];
  if (!keys.length) return previews;
  const queries = tx
    .select({
      id: keywords.id,
      createdAt: keywords.createdAt,
      first: sql<
        string | null
      >`coalesce(${keywords.input}#>>'{keywords,0}',${keywords.input}->>'domain')`,
      count: sql<number>`jsonb_array_length(${keywords.input}->'keywords')`,
    })
    .from(keywords)
    .where(
      and(
        matches(scope, keywords),
        eq(keywords.requesterId, requester),
        inArray(keywords.id, keys),
      ),
    );
  const calls = tx
    .select({
      id: models.requestKey,
      createdAt: models.createdAt,
      first: sql<
        string | null
      >`left(coalesce(${models.task}#>>'{state,claim}',${models.task}#>>'{state,candidates,0,keyword}'),100)`,
      count: sql<number>`1`,
    })
    .from(models)
    .where(
      and(
        matches(scope, models),
        eq(models.requesterId, requester),
        inArray(models.requestKey, keys),
      ),
    );
  for (const { id, createdAt, first, count } of await queries.unionAll(calls)) {
    const preview = first && count > 1 ? first + " +" + (count - 1) : first;
    previews.set(id, {
      startedAt: createdAt.toISOString(),
      ...(preview && { preview }),
    });
  }
  return previews;
}
