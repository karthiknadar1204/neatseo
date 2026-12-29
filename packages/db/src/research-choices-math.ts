import { day } from "./keyword-rules";
import type {
  BusinessPriority,
  PageFormat,
  VisibilityInsight,
} from "@repo/contracts";

export type Candidate = {
  keyword: string;
  volume: number | null;
  kd: number | null;
  detectedLanguage: string | null;
  isAnotherLanguage: boolean | null;
  wider?: boolean;
  proposed?: boolean;
};

export type JudgedCandidate = {
  fit: number;
  intent: string | null;
  evergreen: number;
  pitch: number;
  format?: PageFormat;
  goalMatch?: boolean;
};

export type TopicPolicy = {
  visibility?: VisibilityInsight[];
  blockedTopics: string[];
  takenKeywords: Set<string>;
  existingTexts: string[];
  pageTypeRoom?: { listLike: number };
  disabledTypes?: string[];
  priority?: BusinessPriority | null;
  format?: PageFormat;
  coverage?: Set<string>[];
};

export type FilterContext = TopicPolicy & {
  kdCeiling: number;
  languageCode: string;
  minVolume?: number;
};

export function normalizeKeyword(text: string) {
  return text.toLowerCase().trim().replace(/\s+/g, " ");
}

export function seedKey(text: string) {
  return normalizeKeyword(text.replace(/[_-]/g, " "));
}

export function terms(text: string) {
  const words = text
    .toLowerCase()
    .match(/[\p{N}\p{L}\p{M}]+(?:[’'][\p{N}\p{L}\p{M}]+)*/gu);
  return new Set(
    words?.map((word) => {
      const singular =
        word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
      return singular.replace(/is(?=ed$|ation$)/, "iz");
    }),
  );
}

export function sharedTerms(left: Set<string>, right: Set<string>) {
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared;
}

export function similar(left: Set<string>, right: Set<string>) {
  const count = sharedTerms(left, right);
  return count > 0 && count / (left.size + right.size - count) >= 0.6;
}

export function covered(query: Set<string>, existing: Set<string>) {
  const count = sharedTerms(query, existing);
  return (
    (query.size >= 3 && query.size === count) ||
    (count > 0 && count / (query.size + existing.size - count) >= 0.6)
  );
}

export const stopWords = new Set(
  "a an the and or but of in on at to for with by from as is are was were be been being it its this that these those you your we our they their he she his her them i my me us not no do does did can could will would should may might must have has had if than then so such up down out about into over under again further just also how what when where why which who whom".split(
    " ",
  ),
);

export function relatedInsights(
  insights: VisibilityInsight[] | undefined,
  keyword: string,
) {
  if (!insights?.length) return [];
  const query = new Set(
    [...topicTerms(keyword)].filter((term) => !stopWords.has(term)),
  );
  return insights
    .flatMap((insight) => {
      const score = (text: string) => {
        const subject = topicTerms(text);
        if (keyword && normalizeKeyword(text) === normalizeKeyword(keyword))
          return 1;
        const shared = sharedTerms(query, subject);
        return shared >= 2 && shared / query.size >= 0.6
          ? shared / query.size
          : 0;
      };
      const match = Math.max(
        score(insight.question),
        insight.omission ? score(insight.omission) : 0,
      );
      return match ? [{ insight, match }] : [];
    })
    .sort((a, b) => b.match - a.match)
    .slice(0, 3)
    .map((r) => r.insight);
}

export function visibilityContext(insights?: VisibilityInsight[]) {
  return {
    ...(insights?.length && {
      visibility: insights.map(({ question, signals, omission }) => ({
        question,
        signals,
        ...(omission && { omission }),
      })),
    }),
  };
}

export function visibilityMatch(insights: VisibilityInsight[] | undefined) {
  const scores = new Map<string, number>();
  return ({ keyword }: { keyword: string }) => {
    if (!insights?.length) return 0;
    if (!scores.has(keyword))
      scores.set(
        keyword,
        Number(relatedInsights(insights, keyword).length > 0),
      );
    return scores.get(keyword)!;
  };
}

export function matchesBlockedTopic(keyword: string, blocked: string[]) {
  const query = terms(keyword);
  return (
    blocked.find((text) => {
      const target = terms(text);
      return target.size > 0 && sharedTerms(target, query) === target.size;
    }) ?? null
  );
}

export function languageFits(row: Candidate, language: string) {
  const base = (value: string) => value.split(/[-_]/, 1)[0]?.toLowerCase();
  return (
    !row.isAnotherLanguage &&
    (!row.detectedLanguage || base(row.detectedLanguage) === base(language))
  );
}

type PageKind = "self-promo" | "versus" | "glossary" | "listicle";

export function pageTypeOf(keyword: string): PageKind | null {
  const query = normalizeKeyword(keyword);
  if (
    /\b(?:top \d+|(?:is|are) (?:the )?(?:best|number one|#1))\b/.test(query) &&
    !/^(?:what|which|who) (?:is|are)\b/.test(query)
  )
    return "self-promo";
  if (
    /\b(?:vs|versus|alternatives?|competitors?|compar(?:e|ed|es|ing|ison|isons)|difference between)\b/.test(
      query,
    ) ||
    /(?:^מה ההבדל בין|(?:^| )(?:לעומת|מתחרים|אלטרנטיבות|אלטרנטיבה|חלופות|חלופה))(?: |$)/u.test(
      query,
    )
  )
    return "versus";
  if (
    /\b(?:top|best)\b.*\b(?:saas|software|(?:tool|app|platform|plugin|extension)s?|services)\b/.test(
      query,
    )
  )
    return "self-promo";
  if (/^(?:what (?:does|are|is)|(?:meaning|definition) of)\b/.test(query))
    return "glossary";
  if (
    /(?:^| )ה?(?:כלים|תוכנות|תוכנה|אפליקציות|אפליקציה|מערכות|פלטפורמות) (?:.* )?ה?(?:טובים|טובות|מומלצים|מומלצות)(?: |$)/u.test(
      query,
    )
  )
    return "self-promo";
  if (
    /^(?:מה (?:זה|זו|זאת|הם|הן|הוא|היא)|מה[ויםן]|הגדר(?:ה של|ת)|פירוש|משמעות)(?: |$)/u.test(
      query,
    )
  )
    return "glossary";
  if (
    /(?:\d+ (?:דרכים|טיפים|רעיונות|סיבות|דוגמאות|טעויות)|(?:^| )הטוב(?:ים|ות) ביותר)(?: |$)/u.test(
      query,
    )
  )
    return "listicle";
  if (/\b\d+ (?:ways|tips|ideas|reasons|examples|mistakes|best)\b/.test(query))
    return "listicle";
  if (
    /^(?:top|best)\b/.test(query) &&
    !/^(?:top|best) (?:age|day|month|place|season|setting|size|temperature|time|way)s?\b/.test(
      query,
    )
  )
    return "listicle";
  return null;
}

export function pageTypeRoom(recent: { keyword: string }[]) {
  let lists = 2;
  for (const row of recent.slice(0, 10)) {
    const kind = pageTypeOf(row.keyword);
    if (kind === "glossary" || kind === "listicle") lists--;
  }
  return { listLike: Math.max(0, lists) };
}

export function topicTerms(text: string) {
  return terms(text.replace(/\bversus\b/gi, "vs"));
}

export function priorityMatch(
  keyword: string,
  priority?: BusinessPriority | null,
) {
  if (!priority) return false;
  const goal = topicTerms(priority.text);
  const query = topicTerms(keyword);
  return goal.size > 0 && sharedTerms(goal, query) === goal.size;
}

export function pageFormatOf(
  keyword: string,
  priority?: BusinessPriority | null,
): PageFormat | undefined {
  if (pageTypeOf(keyword) === "versus") return "comparison";
  if (priority?.kind === "audience" && priorityMatch(keyword, priority))
    return "audience";
}

type Decision = { keyword: string; format?: PageFormat; goalMatch?: boolean };

export function supportsGoal(
  row: Decision,
  priority?: BusinessPriority | null,
) {
  return !!priority && (row.goalMatch ?? priorityMatch(row.keyword, priority));
}

export function researchFormat(
  row: Decision,
  priority?: BusinessPriority | null,
) {
  const detected = pageFormatOf(row.keyword);
  if (detected || row.format) return detected ?? row.format;
  return priority?.kind === "audience" && supportsGoal(row, priority)
    ? "audience"
    : undefined;
}

export function qualificationBatch(priority?: BusinessPriority | null) {
  return priority ? 8 : 10;
}

export function opportunity({ volume, kd }: Pick<Candidate, "kd" | "volume">) {
  return (volume ?? 0) * (1 - Math.max(0, Math.min(kd ?? 50, 100)) / 100);
}

const allDrops = {
  volume: 0,
  kd: 0,
  language: 0,
  blocked: 0,
  duplicate: 0,
  "near-duplicate": 0,
};
type DropReason = keyof typeof allDrops;

function topicExclusion(
  keyword: string,
  ctx: TopicPolicy,
  history: Set<string>[],
) {
  const kind = pageTypeOf(keyword);
  const inferred = pageFormatOf(keyword, ctx.priority);
  const format = inferred ?? ctx.format;
  if (kind === "self-promo")
    return {
      code: "blocked",
      reason: "Self-promotional ranking or predetermined winner",
    } as const;
  const disabled = [ctx.format, inferred].find(
    (type) =>
      (type === "comparison" || type === "audience") &&
      ctx.disabledTypes?.includes(type),
  );
  if (disabled)
    return {
      code: "blocked",
      reason:
        disabled === "comparison"
          ? "Comparison pages are disabled"
          : "Audience pages are disabled",
    } as const;
  if (matchesBlockedTopic(keyword, ctx.blockedTopics))
    return { code: "blocked", reason: "Excluded topic" } as const;
  if (ctx.takenKeywords.has(keyword))
    return { code: "duplicate", reason: "Existing keyword" } as const;
  const words = topicTerms(keyword);
  if (history.some((previous) => covered(words, previous)))
    return {
      code: "near-duplicate",
      reason: "Similar to an existing topic",
    } as const;
  if (
    !format &&
    !priorityMatch(keyword, ctx.priority) &&
    ctx.coverage?.some((previous) => covered(words, previous))
  )
    return {
      code: "near-duplicate",
      reason: "Already covered on the website",
    } as const;
  if (
    (kind === "glossary" || kind === "listicle") &&
    ctx.pageTypeRoom &&
    ctx.pageTypeRoom.listLike <= 0
  )
    return {
      code: "blocked",
      reason: "List and glossary limit reached",
    } as const;
  return null;
}

export function keywordScreen(ctx: TopicPolicy) {
  const history = ctx.existingTexts.map(topicTerms);
  return (keyword: string) =>
    topicExclusion(normalizeKeyword(keyword), ctx, history)?.reason ?? null;
}

export function keywordEligibility(keyword: string, ctx: TopicPolicy) {
  return keywordScreen(ctx)(keyword);
}

export function reviewablePriority(rows: Candidate[], ctx: FilterContext) {
  const exclusion = keywordScreen(ctx);
  const excluded = new Set<string>();
  const possible = new Map<string, Candidate>();
  for (const row of rows) {
    const keyword = normalizeKeyword(row.keyword);
    if (
      (row.volume !== null && row.volume < 10) ||
      (row.kd !== null && row.kd > ctx.kdCeiling) ||
      (row.volume !== null && row.kd !== null) ||
      !languageFits(row, ctx.languageCode)
    ) {
      excluded.add(keyword);
      continue;
    }
    if (!row.proposed && !priorityMatch(keyword, ctx.priority)) continue;
    const prior = possible.get(keyword);
    possible.set(keyword, {
      ...row,
      keyword,
      volume: row.volume ?? prior?.volume ?? null,
      kd: row.kd ?? prior?.kd ?? null,
    });
  }
  return [...possible.values()].filter(
    (row) =>
      !excluded.has(row.keyword) &&
      (row.volume === null || row.kd === null) &&
      !exclusion(row.keyword),
  );
}

function exclusion(
  c: Candidate,
  ctx: FilterContext,
  history: Set<string>[],
  recovering: boolean,
): { code: DropReason; reason: string } | null {
  const restricted = topicExclusion(c.keyword, ctx, history);
  if (restricted) return restricted;
  if (c.volume === null || !(c.volume >= (ctx.minVolume ?? 50)))
    return { code: "volume", reason: "volume" };
  if (!recovering && (c.kd === null || c.kd > ctx.kdCeiling))
    return { code: "kd", reason: "kd" };
  if (!languageFits(c, ctx.languageCode))
    return { code: "language", reason: "language" };
  if (recovering) return null;
  const kind = pageTypeOf(c.keyword);
  if ((kind === "listicle" || kind === "glossary") && ctx.pageTypeRoom)
    ctx.pageTypeRoom.listLike--;
  history.push(topicTerms(c.keyword));
  return null;
}

export function filterCandidates(raw: Candidate[], ctx: FilterContext) {
  const unique = new Map<string, Candidate>();
  for (const row of raw) {
    const keyword = normalizeKeyword(row.keyword);
    const prior = unique.get(keyword);
    if (keyword && (!prior || (prior.kd === null && row.kd !== null)))
      unique.set(keyword, { ...row, keyword });
  }
  const history = ctx.existingTexts.map(topicTerms);
  const dropped = { ...allDrops };
  const reasons: { keyword: string; reason: string }[] = [];
  const kept: Candidate[] = [];
  for (const row of unique.values()) {
    const reason = exclusion(row, ctx, history, false);
    if (!reason) kept.push(row);
    else {
      dropped[reason.code]++;
      reasons.push({ keyword: row.keyword, reason: reason.reason });
    }
  }
  const focus = (row: Candidate) =>
    Number(priorityMatch(row.keyword, ctx.priority));
  const match = visibilityMatch(ctx.visibility);
  kept.sort(
    (a, b) =>
      focus(b) - focus(a) ||
      opportunity(b) - opportunity(a) ||
      match(b) - match(a) ||
      (b.volume ?? 0) - (a.volume ?? 0),
  );
  return { kept, dropped, reasons };
}

export function kdRecoveryKeys(
  raw: Candidate[],
  ctx: FilterContext,
  cap: number,
) {
  const eligible = new Map<string, number>();
  const known = new Set<string>();
  for (const row of raw) {
    const keyword = normalizeKeyword(row.keyword);
    if (row.kd !== null) known.add(keyword);
    if (
      !keyword ||
      row.volume === null ||
      known.has(keyword) ||
      exclusion({ ...row, keyword }, ctx, [], true)
    )
      continue;
    eligible.set(keyword, Math.max(row.volume, eligible.get(keyword) ?? 0));
  }
  return [...eligible.keys()]
    .filter((keyword) => !known.has(keyword))
    .sort((a, b) => eligible.get(b)! - eligible.get(a)!)
    .slice(0, Math.max(0, cap));
}

export function rejectionReason({
  fit,
  intent,
  evergreen,
  pitch,
}: JudgedCandidate) {
  const reasons: string[] = [];
  if (!(fit >= 0.7)) reasons.push(`Audience fit ${fit.toFixed(2)} below 0.70`);
  if (intent !== "commercial" && intent !== "informational")
    reasons.push(`${intent ?? "Unclear"} intent`);
  if (!(evergreen >= 0.5))
    reasons.push(`Evergreen score ${evergreen.toFixed(2)} below 0.50`);
  if (!(pitch < 0.5))
    reasons.push(
      `Competitive pitch score ${pitch.toFixed(2)} at or above 0.50`,
    );
  return reasons.join(", ");
}

export function passesJudge(verdict: JudgedCandidate) {
  return !rejectionReason(verdict);
}

export function selectRanked<
  T extends {
    keyword: string;
    volume: number | null;
    kd: number | null;
    cluster: string | null;
    goalMatch?: boolean;
    format?: PageFormat;
  },
>(
  ranked: T[],
  limits: {
    needed: number;
    visibleNeeded: number;
    young: boolean;
    open: string[];
    policy?: TopicPolicy;
  },
) {
  const topics = new Set(limits.open);
  let visible = limits.visibleNeeded;
  let remaining = limits.needed;
  const { policy } = limits;
  const focus = (row: T) => Number(supportsGoal(row, policy?.priority));
  const history = policy?.existingTexts.map(topicTerms) ?? [];
  const match = visibilityMatch(policy?.visibility);
  const ordered =
    policy?.priority || policy?.visibility?.length
      ? [...ranked].sort((a, b) => focus(b) - focus(a) || match(b) - match(a))
      : ranked;
  return ordered.map((row) => {
    if (remaining <= 0)
      return {
        ...row,
        status: "deferred" as const,
        reason: "Inventory capacity reached",
      };
    if (row.volume === null || row.volume < 10 || row.kd === null)
      return {
        ...row,
        status: "deferred" as const,
        reason: "Insufficient measured demand or difficulty",
      };
    const excluded =
      policy &&
      topicExclusion(
        row.keyword,
        { ...policy, format: researchFormat(row, policy.priority) },
        history,
      );
    if (excluded)
      return { ...row, status: "deferred" as const, reason: excluded.reason };
    if (limits.young && row.cluster && !topics.has(row.cluster)) {
      if (topics.size >= 2)
        return {
          ...row,
          status: "deferred" as const,
          reason: "Young site already has two active topics",
        };
      topics.add(row.cluster);
    }
    history.push(topicTerms(row.keyword));
    remaining--;
    const signal = match(row) ? ". Matches a repeated AI citation gap." : "";
    if (visible <= 0)
      return {
        ...row,
        status: "pending" as const,
        reason: "Reserved for later" + signal,
      };
    visible--;
    return {
      ...row,
      status: "approved" as const,
      reason: "Selected for the visible queue" + signal,
    };
  });
}

export function targetApprovedIdeas(articlesPerWeek: number) {
  return Math.max(6, Math.floor(articlesPerWeek) * 2);
}

export function ideasNeeded(approved: number, articlesPerWeek: number) {
  return Math.max(0, targetApprovedIdeas(articlesPerWeek) - approved);
}

export function backlogTarget(articlesPerWeek: number) {
  return Math.max(8, Math.min(100, 8 * Math.floor(articlesPerWeek)));
}

export function backlogNeeded(live: number, target: number) {
  return Math.max(0, target - live);
}

export function backlogShort(live: number, articlesPerWeek: number) {
  return live < Math.max(4, Math.floor(articlesPerWeek) * 4);
}

export function earlyResearchAllowed(state: { recent_added: number[] }) {
  return (
    state.recent_added.length < 2 ||
    state.recent_added.slice(0, 2).some((count) => count >= 2)
  );
}

export function researchEveryMs({
  recent_added: [last, prior],
}: {
  recent_added: number[];
}) {
  return (last === 0 && prior === 0 ? 28 : 6.5) * day;
}

export function isYoungSite(createdAt: string, now: number) {
  return now - Date.parse(createdAt) < 90 * day;
}
