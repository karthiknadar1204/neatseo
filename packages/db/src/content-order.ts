import type {
  ModelTask,
  JudgmentAnswers,
  BusinessPriority,
  PageFormat,
} from "@repo/contracts";
import { selectedFormat, pageFormatQuestion } from "@repo/contracts";
import { day } from "./keyword-rules";
import {
  ideasNeeded,
  matchesBlockedTopic,
  normalizeKeyword,
  priorityMatch,
  keywordEligibility,
} from "./research-choices-math";
import type {
  ResearchHistory,
  ResearchProfile,
} from "./research-choices-history";
import type { Idea } from "./content-schema";

type Rankable = Pick<
  Idea,
  "volume" | "difficulty" | "source" | "position" | "createdAt"
>;
export function demandScore(row: Pick<Idea, "volume" | "difficulty">) {
  const kd = Math.min(100, Math.max(0, row.difficulty ?? 50));
  return Math.max(0, row.volume ?? 0) / (1 + kd / 20);
}
export function relevantPriority(
  row: Pick<Idea, "keyword" | "verification">,
  goal: BusinessPriority | null | undefined,
  selected?: PageFormat,
) {
  const match = row.verification?.priority;
  return goal &&
    ((selected === "audience" && goal.kind === "audience") ||
      (selected === "comparison" && goal.kind === "decision") ||
      (match?.kind === goal.kind && match.text === goal.text) ||
      priorityMatch(row.keyword, goal))
    ? goal
    : undefined;
}

export function orderQueue(
  rows: Idea[],
  goal: BusinessPriority | null | undefined,
) {
  const approved = rows.filter((i) => i.status === "approved");
  if (!goal) return approved.sort(compareIdeas);
  const matches = new Set(
    approved.filter((row) => relevantPriority(row, goal)).map((row) => row.id),
  );
  return approved.sort((a, b) => {
    if (a.position !== b.position) return compareIdeas(a, b);
    return (
      Number(matches.has(b.id)) - Number(matches.has(a.id)) ||
      compareIdeas(a, b)
    );
  });
}
export function compareIdeas(a: Rankable, b: Rankable) {
  if (a.position !== b.position)
    return (a.position ?? Infinity) - (b.position ?? Infinity);
  const byOwner = Number(b.source === "owner") - Number(a.source === "owner");
  if (byOwner) return byOwner;
  if (a.source !== "owner") {
    const priority = demandScore(b) - demandScore(a);
    if (priority) return priority;
  }
  return +a.createdAt - +b.createdAt;
}
export function reserveFor(rows: Idea[], rate: number) {
  const approved = rows.filter((i) => i.status === "approved").length;
  return rows
    .filter(
      (i) =>
        i.status === "pending" &&
        !i.verification?.reviewRequired &&
        (i.source === "discovery" || i.source === "search"),
    )
    .sort(
      (a, b) =>
        +a.createdAt - +b.createdAt ||
        (a.rank ?? Infinity) - (b.rank ?? Infinity),
    )
    .slice(0, Math.min(100, ideasNeeded(approved, rate)));
}

const common = new Set(
  "a an and are best can do does explained for guide how in is my of on or the tips to use uses using vs what when why with you your".split(
    " ",
  ),
);
function parts(keyword: string) {
  return new Set(
    normalizeKeyword(keyword)
      .split(" ")
      .filter((w) => w.length >= 2 && !common.has(w)),
  );
}
export function spacedIdea(queue: Idea[], rows: Idea[], now: Date) {
  return spacedChoice(queue, rows, now).idea;
}
function spacedChoice(queue: Idea[], rows: Idea[], now: Date) {
  const first = queue[0];
  const original = { idea: first, explanation: null };
  if (!first || queue.length < 2) return original;
  const recent = rows
    .filter(
      (i) =>
        i.startedAt && i.startedAt <= now && +i.startedAt >= +now - 21 * day,
    )
    .sort((a, b) => +b.startedAt! - +a.startedAt!)
    .slice(0, 50);
  if (!recent.length) return original;
  const corpus = rows
    .filter(
      (i) =>
        i.status !== "rejected" &&
        i.status !== "failed" &&
        i.status !== "checking",
    )
    .slice(0, 80);
  const frequency = new Map<string, number>();
  for (const item of corpus)
    for (const word of parts(item.keyword))
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const previous = recent.map((i) => ({
    keyword: i.keyword,
    words: parts(i.keyword),
  }));
  let explanation: string | null = null;
  for (const item of queue) {
    const words = parts(item.keyword);
    const distinct = [...words].filter((t) => {
      const count = frequency.get(t) ?? 0;
      return corpus.length < 5 || (count > 0 && count <= corpus.length / 5);
    });
    const shared = previous.find((prior) =>
      corpus.length >= 5
        ? distinct.some((t) => prior.words.has(t))
        : intersection(words, prior.words) >= 0.5,
    );
    if (!shared) return { idea: item, explanation };
    if (item === first) {
      const terms = distinct.filter((t) => shared.words.has(t));
      const position =
        first.position === null
          ? ""
          : " (manual position " + first.position + ")";
      explanation =
        "“" +
        first.keyword +
        "”" +
        position +
        " moved back because it shares “" +
        terms.join("”, “") +
        "” with “" +
        shared.keyword +
        "”, started in the last 21 days.";
    }
  }
  return {
    idea: first,
    explanation:
      "Every topic overlaps a recent start, so the original order was kept.",
  };
}

function tokens(text: string, language: string) {
  const base = language.split(/[-_]/)[0]!.toLowerCase();
  const s = text.toLowerCase();
  if (["th", "ja", "zh", "km", "lo", "my"].includes(base)) {
    const words = new Intl.Segmenter(base, { granularity: "word" }).segment(s);
    return new Set(
      [...words].filter((w) => w.isWordLike).map((w) => w.segment),
    );
  }
  return new Set(s.match(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu));
}
function intersection(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const word of a) if (b.has(word)) n++;
  return n ? n / (a.size + b.size - n) : 0;
}
export const overlap = (a: string, b: string, language: string) =>
  intersection(tokens(a, language), tokens(b, language));
export function nearTitles(
  keyword: string,
  language: string,
  titles: string[],
) {
  return titles
    .map((title) => ({ title, score: overlap(keyword, title, language) }))
    .filter((t) => t.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((t) => t.title);
}
export function preflight(
  idea: Idea,
  profile: ResearchProfile,
  history: ResearchHistory,
) {
  const keyword = idea.keyword;
  const blocked = matchesBlockedTopic(keyword, profile.blockedTopics);
  if (blocked) return "Excluded topic: " + blocked;
  const reason = keywordEligibility(keyword, {
    existingTexts: [],
    takenKeywords: new Set(),
    blockedTopics: profile.blockedTopics,
    disabledTypes: profile.disabledTypes,
    priority: profile.priority,
    format: idea.verification?.format,
  });
  if (reason) return reason;
  if (idea.verification?.improvement) return null;
  if (idea.verification?.target)
    return (
      "Review the existing page before creating a new one: " +
      idea.verification.target
    );
  const slug = (s: string) =>
    normalizeKeyword(s)
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
  const paths = new Set([slug(keyword), slug(idea.title)].filter(Boolean));
  for (const page of history.pages) {
    const path = URL.parse(page.url)
      ?.pathname.split("/")
      .filter(Boolean)
      .at(-1);
    if (
      (page.title && paths.has(slug(page.title))) ||
      (path && paths.has(slug(decode(path))))
    )
      return "An existing page covers this address or title: " + page.url;
  }
  const ranking = rankedQuery(keyword, profile, history);
  if (ranking)
    return (
      "The site already ranks at position " +
      ranking.position +
      " for “" +
      ranking.query +
      "”. Review the existing page."
    );
  return null;
}
export function rankedQuery(
  keyword: string,
  profile: ResearchProfile,
  history: ResearchHistory,
) {
  const words = tokens(keyword, profile.language);
  const matches = history.search[0]?.queries
    .filter((q) =>
      [...tokens(q.query, profile.language)].some(
        (t) => t.length > 2 && words.has(t),
      ),
    )
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 20);
  return matches?.find(
    (q) =>
      q.position > 0 &&
      q.position <= 20 &&
      overlap(q.query, keyword, profile.language) >= 0.8,
  );
}
function decode(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function pickTask(
  keyword: string,
  profile: ResearchProfile,
  titles: string[],
  assigned?: PageFormat,
): ModelTask {
  return {
    kind: "judge",
    state: {
      keyword,
      site: profile.name + ": " + profile.about + " " + profile.details,
      capabilities: profile.capabilities ?? [],
      market: profile.market,
      language: profile.language,
      priority: profile.priority ?? null,
      titles,
    },
    questions: {
      ...(!assigned && {
        format: pageFormatQuestion("Search phrase in keyword"),
      }),
      intent: {
        type: "choice",
        instructions: "Identify the main intent of this search phrase.",
        criteria: {
          informational: "Learn or solve a problem",
          commercial: "Compare options before a purchase",
          transactional: "Buy, install or sign up",
          navigational: "Reach a particular site",
        },
      },
      on_topic: {
        type: "noul",
        instructions:
          "Does a page answering this query fit the site and its readers?",
      },
      ...Object.fromEntries(
        titles.map((_, i) => [
          "same_" + i,
          {
            type: "noul",
            instructions:
              "Would the reader get essentially the same answer from the existing page in titles[" +
              i +
              "]? Wording variants count as the same. Shared words alone do not.",
          },
        ]),
      ),
    },
  };
}
export function pickResult(
  answers: JudgmentAnswers,
  titles: string[],
  assigned?: PageFormat,
) {
  const intent = answers.intent;
  const onTopic = answers.on_topic;
  const format = assigned ?? selectedFormat(answers.format);
  if (!format || intent?.type !== "choice" || onTopic?.type !== "noul")
    throw new Error("Incomplete topic review");
  const duplicate = titles.find((_, i) => {
    const same = answers["same_" + i];
    if (same?.type !== "noul") throw new Error("Missing page comparison");
    return same.noul >= 0.7;
  });
  return {
    format,
    intent: intent.choice,
    reason:
      onTopic.noul <= 0.3
        ? "The topic is outside the site's area of expertise."
        : duplicate
          ? "An existing page answers the same question: " + duplicate
          : null,
  };
}

export function nextPick(
  queue: Idea[],
  history: Idea[],
  now: Date,
  checks: Map<string, string>,
  refused: number,
  goal?: BusinessPriority | null,
) {
  const choose = (rows: Idea[]) => {
    const top = rows[0];
    const matched = top && top.position === null && relevantPriority(top, goal);
    return spacedChoice(
      matched ? rows.filter((row) => relevantPriority(row, goal)) : rows,
      history,
      now,
    );
  };
  let remaining = queue;
  let choice = choose(remaining);
  const first = choice.idea;
  while (choice.idea && checks.has(choice.idea.id)) {
    if (++refused >= 4) return { first, next: undefined };
    const id = choice.idea.id;
    remaining = remaining.filter((row) => row.id !== id);
    choice = choose(remaining);
  }
  const { idea: next, explanation } = choice;
  if (!next) return { first, next };
  const priority =
    next.position !== null
      ? "manual position " + next.position
      : next.source === "owner"
        ? "owner request, oldest first"
        : "priority score " +
          Number(demandScore(next).toFixed(2)) +
          ", oldest first on ties";
  const rank = next.rank === null ? "" : "Research rank " + next.rank + ". ";
  const skipped = queue.length - remaining.length;
  const reason = [
    rank + "Queue order uses " + priority + ".",
    relevantPriority(next, goal) && next.position === null
      ? "Matches the current business priority."
      : null,
    skipped
      ? "Skipped " +
        skipped +
        " blocked " +
        (skipped === 1 ? "topic." : "topics.")
      : null,
    explanation,
  ]
    .filter(Boolean)
    .join(" ");
  return { first, next, reason };
}
