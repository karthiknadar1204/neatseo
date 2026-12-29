import { createHash } from "node:crypto";
import {
  canonicalPage,
  comparisonSettings,
  type CurrentUser,
  type ReportRecord,
  type VisibilityDecision,
  type VisibilityGap,
  type VisibilitySample,
} from "@repo/contracts";
import { contentIdeas } from "./content-schema";
import { readIdeas } from "./content-store";
import { note } from "./content-service";
import type { ProviderScope } from "./provider-targets";
import { researchSite } from "./research-site";
import {
  matchesBlockedTopic,
  normalizeKeyword,
  similar,
  terms,
} from "./research-choices-math";
import { WorkspaceError, type Tx } from "./tenant";

type Pair = {
  key: string;
  name: string;
  kind: "mention" | "citation";
  rows: VisibilitySample[];
};

function repeated(
  rows: ReportRecord[],
  samples: Map<string, VisibilitySample>,
) {
  const comparisons = new Map<string, Map<string, VisibilitySample[]>>();
  for (const r of rows) {
    if (r.track !== "monitoring" || !r.answered) continue;
    const sample = samples.get(r.checkId)!;
    const key = JSON.stringify([r.promptId, comparisonSettings(r)]);
    const runs = comparisons.get(key) ?? new Map<string, VisibilitySample[]>();
    const group = runs.get(sample.run) ?? [];
    group.push(sample);
    runs.set(sample.run, group);
    comparisons.set(key, runs);
  }
  const found: Pair[] = [];
  for (const [key, runs] of comparisons) {
    const [first, second] = [...runs.values()];
    if (!first || !second) continue;
    const relevant = [first, second];
    const all = relevant.flat();
    if (all.some((s) => s.ambiguous)) continue;
    for (const { name } of all[0]!.competitors) {
      const kind = all.every(
        (s) =>
          !s.mentions &&
          s.competitors.some((c) => c.name === name && c.occurrences),
      )
        ? "mention"
        : all.every(
              (s) =>
                s.citations &&
                !s.owned &&
                s.pages.some((p) => p.owner === name),
            )
          ? "citation"
          : null;
      if (!kind) continue;
      found.push({ key, name, kind, rows: relevant.map((run) => run[0]!) });
      break;
    }
  }
  return found;
}

function gapKey(scope: ProviderScope, key: string) {
  const hex = createHash("sha256")
    .update(JSON.stringify([scope.workspaceId, scope.projectId, key]))
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}
const keywordFor = (question: string) =>
  normalizeKeyword(question.replace(/[?!.]+$/u, ""))
    .slice(0, 120)
    .trim();

export async function visibilityGaps(
  tx: Tx,
  scope: ProviderScope,
  current: ReportRecord[],
  samples: Map<string, VisibilitySample>,
): Promise<VisibilityGap[]> {
  const pairs = repeated(current, samples);
  if (!pairs.length) return [];
  const { site, current: inventory, stored } = await researchSite(tx, scope);
  if (!site) return [];
  const ideas = await readIdeas(tx, scope, site.url);
  const pages = inventory?.snapshot?.pages ?? [];
  return pairs.map(({ key, name, kind, rows }): VisibilityGap => {
    const sample = rows[0]!;
    const { question, targetUrl } = sample;
    const id = gapKey(scope, key);
    const status = ideas.find((i) => i.id === id)?.status ?? null;
    const keyword = keywordFor(question);
    const words = terms(keyword);
    const overlap =
      pages.find(
        (page) =>
          targetUrl && canonicalPage(page.url) === canonicalPage(targetUrl),
      ) ??
      pages.find((page) =>
        [page.title, ...page.headings].some(
          (t) => t && similar(words, terms(t)),
        ),
      );
    const duplicate = ideas.some(
      (i) =>
        i.id !== id &&
        !["failed", "published", "rejected"].includes(i.status) &&
        similar(words, terms(i.keyword)),
    );
    const url = overlap?.url ?? null;
    const skip =
      duplicate ||
      !pages.length ||
      keyword.length < 3 ||
      matchesBlockedTopic(keyword, stored?.research?.blockedTopics ?? []) ||
      (!overlap && (!!targetUrl || inventory?.snapshot?.truncated));
    const action = skip
      ? "No action"
      : !overlap
        ? "New article"
        : kind === "citation"
          ? "Internal link"
          : "Page update";
    const change = skip
      ? duplicate
        ? "A similar topic is already queued."
        : "Check the page inventory and topic restrictions first."
      : !url
        ? "Review a new answer to this question."
        : kind === "citation"
          ? "Review links to the existing answer from related pages."
          : "Check whether the existing page answers the question directly.";
    const reason = `Two separate runs ${kind === "mention" ? "named" : "cited"} ${name} without ${sample.company}. ${change} Verify claims independently.`;
    return {
      id,
      question,
      url,
      action,
      reason,
      status,
      checks: rows.map((r) => r.checkId),
    };
  });
}

export async function decideVisibility(
  tx: Tx,
  scope: ProviderScope,
  actor: CurrentUser,
  gaps: VisibilityGap[],
  input: VisibilityDecision,
) {
  const gap = gaps.find((g) => g.id === input.id);
  if (!gap || gap.action === "No action")
    throw new WorkspaceError(409, "REQUEST_CONFLICT");
  if (gap.status) return { id: gap.id, status: gap.status };
  const { site } = await researchSite(tx, scope);
  if (!site) throw new WorkspaceError(409, "SITE_VERIFICATION_REQUIRED");
  const status = input.action === "queue" ? "pending" : "rejected";
  const [created] = await tx
    .insert(contentIdeas)
    .values({
      ...scope,
      id: gap.id,
      site: site.url,
      keyword: keywordFor(gap.question),
      title: gap.question,
      source: "agent",
      verification: {
        owner: actor.id,
        authorization: null,
        request: gap.id,
        visibilityChecks: gap.checks,
      },
      status,
      rationale: [gap.action, gap.reason, gap.url].filter(Boolean).join(" · "),
      reason: status === "rejected" ? "Dismissed by the owner." : null,
    })
    .onConflictDoNothing()
    .returning({ id: contentIdeas.id, status: contentIdeas.status });
  if (!created) throw new WorkspaceError(409, "REQUEST_CONFLICT");
  await note(
    actor,
    tx,
    scope,
    `${status === "pending" ? "Queued for review" : "Dismissed"} AI visibility suggestion “${gap.question}”`,
  );
  return created;
}
