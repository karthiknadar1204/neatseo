import { keywordLocations, type VisibilityInsight } from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { citationDependencies } from "./citation-evidence";
import { recentReviews } from "./visibility-observations";
import { pairVersion, readReviews } from "./citation-store";
import type { Site } from "./inventory";
import type { Market } from "./keyword-rules";
import { prompts, promptSets, setMembers } from "./library-schema";
import { matches, type ProviderScope } from "./provider-targets";
import {
  matchesBlockedTopic,
  normalizeKeyword,
  relatedInsights,
} from "./research-choices-math";
import type { Tx } from "./tenant";

export { relatedInsights };

function suitable(text: string, blocked: string[]) {
  return (
    !!text.trim() &&
    !matchesBlockedTopic(text, blocked) &&
    !/https?:\/\/|@|\S{48,}|\p{Cc}/u.test(text)
  );
}

export async function visibilityInsights(
  tx: Tx,
  scope: ProviderScope,
  site: Site,
  market: Market,
  blockedTopics: string[],
  keyword?: string,
): Promise<VisibilityInsight[]> {
  const region = keywordLocations[market.country];
  const labels = new Set(
    [market.country, region.country, region.label].map(normalizeKeyword),
  );
  const approved = await tx
    .selectDistinct({ id: prompts.id, revision: prompts.revision })
    .from(prompts)
    .innerJoin(
      setMembers,
      and(
        matches(scope, setMembers),
        eq(setMembers.promptId, prompts.id),
        eq(setMembers.revision, prompts.revision),
      ),
    )
    .innerJoin(
      promptSets,
      and(matches(scope, promptSets), eq(promptSets.id, setMembers.setId)),
    )
    .where(
      and(
        matches(scope, prompts),
        eq(prompts.status, "approved"),
        sql`${promptSets.context}->>'hostname'=${site.hostname}`,
      ),
    );
  if (!approved.length) return [];
  const revisions = new Map(approved.map((p) => [p.id, p.revision]));
  const current = (await recentReviews(tx, scope, site)).filter(
    ({ baseline, question, signals }) =>
      revisions.get(baseline.promptId) === baseline.revision &&
      signals.some((signal) => signal !== "mention") &&
      labels.has(normalizeKeyword(baseline.market)) &&
      baseline.language.toLowerCase().split(/[-_]/)[0] === market.language &&
      suitable(question, blockedTopics),
  );
  if (!current.length) return [];
  const saved = new Map(
    (await readReviews(tx, scope, site.url))
      .reverse()
      .map((row) => [row.id, row]),
  );
  const questions = new Map<string, VisibilityInsight>();
  for (const latest of current) {
    const row = saved.get(latest.id) ?? latest;
    if (
      row.ideaId ||
      row.release ||
      row.status ||
      row.blocked ||
      !["waiting", "review", "monitoring"].includes(row.stage) ||
      latest.version !== pairVersion(row)
    )
      continue;
    const { id, question, checks, baseline, signals } = latest;
    const key = normalizeKeyword(question);
    const observedAt = baseline.observations[0]?.createdAt;
    if (!observedAt || questions.has(key)) continue;
    const d = row.diagnosis;
    const actionable = row.stage === "review" && d && d.action !== "No action";
    const omission =
      actionable &&
      !d.contextVersions.length &&
      d.omission &&
      suitable(d.omission, blockedTopics)
        ? d.omission
        : undefined;
    const insight: VisibilityInsight = {
      id,
      question,
      checks,
      observedAt,
      answers: baseline.observations,
      assistant: baseline.assistant,
      signals: signals.filter((s) => s !== "mention"),
      ...(omission && { omission }),
    };
    if (keyword && !relatedInsights([insight], keyword).length) continue;
    if (actionable && (await citationDependencies(tx, scope, d))) continue;
    questions.set(key, insight);
    if (questions.size === 10) break;
  }
  const list = [...questions.values()];
  return keyword ? relatedInsights(list, keyword) : list;
}
