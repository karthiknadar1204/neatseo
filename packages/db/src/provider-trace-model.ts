import {
  object,
  type EvidenceRejection,
  type JudgmentAnswers,
  type ModelAttempt,
  type ModelTask,
  type TraceItem,
  type TraceSection,
} from "@repo/contracts";
import { repairBlocks, sectionBlocks } from "./editorial-judge-sections";
import { literalFacts, passageJudgment } from "./article-evidence-facts";
import {
  readSavedJudgment,
  proposedKeywords,
  proposedSeeds,
} from "./research-choices-model";
import { rejectionReason } from "./research-choices-math";
import { sourceUrl } from "./provider-trace-keyword";

export type PageSource = { title: string | null; url: string | null };
type Fields = Record<string, unknown>;

function field(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 600) : undefined;
}
function list(value: unknown) {
  return Array.isArray(value) ? value.filter(object) : [];
}
function extraction(state: Fields, attempt: ModelAttempt): TraceSection[] {
  if (typeof state.text !== "string" || typeof state.url !== "string")
    return [];
  const rejected: EvidenceRejection[] = [];
  const passages = literalFacts(
    {
      title: field(state.title) ?? null,
      url: state.url,
      text: state.text,
      publishedAt: null,
      headings: [],
      wordCount: 0,
    },
    attempt.text,
    rejected,
  );
  const items: TraceItem[] = passages.map((row) => ({
    label: row.claim,
    value: row.kind,
    detail: row.quote,
  }));
  for (const row of rejected)
    items.push({
      label: row.quote || "Missing quotation",
      value: row.reason,
      status: "rejected",
    });
  if (!items.length) items.push({ label: "No facts were extracted." });
  return [{ kind: "output", title: "Extracted facts", items }];
}

function review(items: Fields[], answers: JudgmentAnswers | null) {
  return items.map((fact, index): TraceItem => {
    const label = field(fact.claim) ?? "Fact " + (index + 1);
    const quote = field(fact.quote);
    try {
      const { useful, injection, faithful, reason } = passageJudgment(
        answers,
        index,
      );
      return {
        label,
        status: reason ? "rejected" : "accepted",
        value: reason || "Passed the three fact checks",
        detail: [
          quote,
          "Relevance " +
            useful +
            " · Embedded instructions " +
            injection +
            " · Faithfulness " +
            faithful,
        ]
          .filter(Boolean)
          .join(" — "),
      };
    } catch {
      return {
        label,
        status: "unknown",
        value: "Incomplete review",
        detail: quote,
      };
    }
  });
}

function qualification(items: Fields[], answers: JudgmentAnswers | null) {
  return items.map((row, index): TraceItem => {
    const label = field(row.keyword) ?? "Keyword " + (index + 1);
    try {
      const scores = readSavedJudgment(answers ?? {}, index);
      const reason = rejectionReason(scores);
      return {
        label,
        status: reason ? "rejected" : "accepted",
        value: reason || "Passed qualification",
        detail: [
          scores.intent,
          ...(scores.format ? ["Page format · " + scores.format] : []),
          "Audience fit " + scores.fit,
          "Evergreen " + scores.evergreen,
          "Competitive pitch " + scores.pitch,
        ].join(" · "),
      };
    } catch {
      return { label, status: "unknown", value: "Incomplete qualification" };
    }
  });
}

function claimChoices(
  state: Fields,
  answers: JudgmentAnswers | null,
): TraceSection[] {
  const passages = list(state.passages);
  const items: TraceItem[] = [];
  for (const [key, label] of [
    ["support", "Supporting passage"],
    ["conflict", "Conflicting passage"],
  ] as const) {
    const choice = answers?.[key];
    if (choice?.type !== "choice") continue;
    const picked = passages.find((p) => p.id === choice.choice);
    items.push({
      label,
      value:
        choice.choice === "none"
          ? "None selected"
          : (field(picked?.quote) ?? "Passage unavailable"),
      url: sourceUrl(picked?.url),
      detail:
        "Confidence " +
        choice.confidence.toLocaleString("en", {
          style: "percent",
          maximumFractionDigits: 1,
        }),
    });
  }
  for (const [key, label] of [
    ["contradiction", "Contradiction"],
    ["reasoning", "Advice or reasoning"],
    ["offer", "Offer mismatch"],
  ] as const) {
    const score = answers?.[key];
    if (score?.type === "noul")
      items.push({ label, value: String(score.noul) });
  }
  if (!items.length)
    items.push({ label: "No decision recorded", status: "unknown" });
  return [{ kind: "output", title: "Evidence check", items }];
}

function judgments(state: Fields, attempt: ModelAttempt): TraceSection[] {
  if (field(state.claim)) return claimChoices(state, attempt.answers);
  if (Array.isArray(state.sentences) && state.sentences.length) {
    const items = state.sentences.map((sentence, index): TraceItem => {
      const score = attempt.answers?.["claim_" + index];
      const label = field(sentence) ?? "Sentence " + (index + 1);
      if (score?.type !== "noul")
        return { label, value: "No decision recorded", status: "unknown" };
      return {
        label,
        value:
          score.noul >= 0.5
            ? "Selected for fact-checking"
            : "No fact check selected",
        detail: "Factual claim score " + score.noul,
      };
    });
    return [{ kind: "output", title: "Sentence selection", items }];
  }

  const candidates = list(state.candidates);
  if (candidates.length)
    return [
      {
        kind: "input",
        title: "Keywords",
        items: candidates.map((row, index) => ({
          label: field(row.keyword) ?? "Keyword " + (index + 1),
          detail:
            "Monthly searches " +
            (row.monthly_searches ?? "unknown") +
            " · Difficulty " +
            (row.difficulty ?? "unknown"),
        })),
      },
      {
        kind: "output",
        title: "Qualification",
        items: qualification(candidates, attempt.answers),
      },
    ];
  const facts = list(state.facts);
  if (facts.length && facts.some((row) => typeof row.i === "number"))
    return [
      {
        kind: "output",
        title: "Review decisions",
        items: review(facts, attempt.answers),
      },
    ];
  const sources = list(state.sources);
  const items = Object.entries(attempt.answers ?? {}).map(([name, answer]) => {
    const rival = /^rival_(\d+)$/.exec(name);
    const host = rival ? field(sources[Number(rival[1])]?.host) : undefined;
    const value =
      answer.type === "noul"
        ? answer.noul
        : answer.type === "choice"
          ? answer.choice
          : answer.score;
    return {
      label: host ?? name.replaceAll("_", " "),
      value: host ? "Rival probability " + value : String(value),
    };
  });
  return items.length ? [{ kind: "output", title: "Judgments", items }] : [];
}

function visualSummary(text: string, step: string): TraceSection[] {
  const items: TraceItem[] = [];
  if (step === "figures") {
    for (const block of text.split(/^===[ \t]+FIGURE[ \t]*\r?$/gm).slice(1)) {
      const metadata = block.split(/<svg\b/i)[0]!;
      const alt = metadata.match(/^ALT:[ \t]*([^<>\r\n]+)$/im)?.[1];
      const section = metadata.match(/^SECTION:[ \t]*(\d+)$/im)?.[1];
      if (alt)
        items.push({
          label: field(alt)!,
          value: section ? "Section " + section : undefined,
        });
    }
  } else if (step === "cover") {
    const title = text.match(/<title\b[^<>]*>([^<>{}]{1,300})<\/title>/i)?.[1];
    items.push({
      label: "Cover illustration",
      value: title?.replaceAll("&amp;", "&"),
    });
  } else items.push({ label: "Cover scene description generated" });
  if (!items.length)
    items.push({
      label:
        text.trim() === "NONE"
          ? "No figure proposed"
          : "No figure description recorded",
    });
  return [{ kind: "output", title: "Visual summary", items }];
}

function generated(
  state: Fields,
  attempt: ModelAttempt,
  step: string,
): TraceSection[] {
  if (!attempt.text || attempt.failure) return [];
  if (step.endsWith("-extract")) return extraction(state, attempt);
  if (["cover", "cover-scene", "figures"].includes(step))
    return visualSummary(attempt.text, step);
  if (step === "draft" || step === "draft-shorter") {
    const markdown = attempt.text
      .trim()
      .replace(/^```(?:markdown|md)?[ \t]*\n([\s\S]+)\n```$/i, "$1");
    const items = sectionBlocks(markdown).flatMap(({ heading, line }) => {
      const label = field(heading || line.replace(/^# /, ""));
      return label ? [{ label, value: heading ? "Section" : "Title" }] : [];
    });
    if (items.length)
      return [{ kind: "output", title: "Draft outline", items }];
  }
  if (Array.isArray(state.targets)) {
    const targets = list(state.targets);
    const items = repairBlocks(attempt.text).flatMap((block) => {
      const target = targets.find((t) =>
        block.id ? t.id === block.id : t.heading === block.heading,
      );
      const label =
        field(target?.heading) ||
        (target?.id === "section_0" ? "Introduction" : null);
      return label
        ? [{ label, value: block.body.trim().length + " characters" }]
        : [];
    });
    if (items.length)
      return [{ kind: "output", title: "Proposed revisions", items }];
  }
  if (step === "propose" || step === "widen") {
    const items =
      step === "propose"
        ? proposedKeywords(attempt.text, Number.MAX_SAFE_INTEGER).map(
            (row) => ({ label: row.keyword, value: row.topic }),
          )
        : proposedSeeds(attempt.text).map((label) => ({ label }));
    return [
      {
        kind: "output",
        title: "Proposals",
        items: items.length ? items : [{ label: "No usable proposals." }],
      },
    ];
  }
  if (/^plan-\d+$/.test(step)) {
    const plan: unknown = JSON.parse(attempt.text);
    if (!object(plan)) return [];
    const items: TraceItem[] = [];
    const title = field(plan.title);
    if (title) items.push({ label: title, value: field(plan.angle) });
    for (const row of list(plan.sections)) {
      const label = field(row.heading);
      if (label) items.push({ label, detail: field(row.outcome) });
    }
    return items.length
      ? [{ kind: "output", title: "Proposed outline", items }]
      : [];
  }
  return [
    {
      kind: "output",
      title: "Generated content",
      items: [
        {
          label: "Response length",
          value: attempt.text.length + " characters",
        },
      ],
    },
  ];
}

export function modelSections(
  task: ModelTask | null,
  attempt: ModelAttempt,
  source: PageSource | null,
  step: string,
  attempts: ModelAttempt[],
): TraceSection[] {
  const state = task && object(task.state) ? task.state : {};
  const site = object(state.site) ? state.site : {};
  const items: TraceItem[] = [];
  const add = (label: string, raw: unknown) => {
    const value = field(raw);
    if (value) items.push({ label, value });
  };
  add("Keyword", state.keyword);
  add("Intent", state.intent ?? state.searchIntent);
  add("Market", site.market ?? state.market ?? state.country);
  add("Language", site.language ?? state.language);
  add("Site", site.name);
  add(
    "Article",
    object(state.plan) ? state.plan.title : !state.url ? state.title : null,
  );
  add("Section", state.section);
  add("Claim", state.claim);
  if (field(state.claim))
    items.push({
      label: "Passages compared",
      value: String(list(state.passages).length),
    });
  if (step === "propose" || step === "widen") {
    if (Array.isArray(site.categories))
      add("Categories", site.categories.map(field).filter(Boolean).join(", "));
    if (Array.isArray(state.activeTopics))
      add(
        "Active topics",
        state.activeTopics.map(field).filter(Boolean).join(", "),
      );
    add(
      "Recent queries",
      list(state.observed)
        .map((row) => field(row.query))
        .filter(Boolean)
        .join(", "),
    );
  }
  const url = sourceUrl(source?.url ?? state.url);
  const title = field(source?.title ?? state.title);
  if (url) items.push({ label: title || "Source page", url, value: url });
  const sections: TraceSection[] = [];
  if (items.length)
    sections.push({ kind: "input", title: url ? "Source" : "Request", items });
  try {
    sections.push(
      ...(task?.kind === "judge"
        ? judgments(state, attempt)
        : generated(state, attempt, step)),
    );
  } catch {
    sections.push({
      kind: "output",
      title: "Result",
      items: [
        {
          label: "No usable structured result was recorded.",
          status: "unknown",
        },
      ],
    });
  }
  const sources = attempt.sources.flatMap((source) => {
    const url = sourceUrl(source);
    return url ? [{ label: url, url }] : [];
  });
  if (sources.length)
    sections.push({ kind: "output", title: "Web sources", items: sources });
  sections.push({
    kind: "attempts",
    title: "Attempts",
    items: attempts.map((row, index) => ({
      label: "Attempt " + (index + 1) + (row === attempt ? " · Selected" : ""),
      value: row.actualModel ?? row.route.model,
      detail: row.failure ?? "Complete",
      durationMs: row.actualModel === "agent" ? undefined : row.durationMs,
    })),
  });
  return sections;
}
