import type {
  CrawlPage,
  ArticleSubmission,
  EvidenceUnread,
  EvidenceRead,
  EvidenceSheet,
  ExecutionRole,
  KeywordResponse,
  ModelAttempt,
  ModelTask,
  PageFormat,
  BusinessPriority,
  PinnedTemplate,
  WriterSettings,
  WriterTask,
} from "@repo/contracts";
import type {
  ResearchHistory,
  ResearchProfile,
} from "./research-choices-history";
import type { Market } from "./keyword-rules";

export type ArticleInput = {
  visibility?: import("@repo/contracts").VisibilityInsight[];
  citation?: import("@repo/contracts").CitationBrief;
  citationOriginal?: import("./owner-rewrite").EditText;
  priority?: BusinessPriority | null;
  format?: PageFormat;
  writingLanguage?: string;
  template?: PinnedTemplate;
  business?: import("./context-selection").Selection;
  improvement?: import("@repo/contracts").Improvement;
  runId: string;
  keyword: string;
  intent: string;
  selection?: {
    brief?: import("@repo/contracts").DirectedBrief & {
      id: string;
      version: string;
    };
    trend?: import("./content-schema").Verification["trend"];
    suggestedTitle: string;
    rationale: string | null;
    cluster: string | null;
  };
  profile: ResearchProfile;
  history: ResearchHistory;
  pages: CrawlPage[];
  market: Market;
  now: string;
  requireSources: boolean;
  minFacts: number;
  target: string | null;
  instructions: string;
  writing?: {
    skills: { path: string; text: string }[];
    examples: { url: string; title: string; text: string; reason?: string }[];
    namedAuthor?: boolean;
    repositorySha?: string;
  };
  style: string;
  tone: string;
  ownerFacts: string[];
  internalLinks: boolean;
  colors: string[];
  prior: {
    keyword?: string;
    title: string;
    slug: string;
    headings: string[];
    archetype?: string;
    opening?: string;
    hue?: string;
  }[];
  crossSite: string[][];
  disabledBlocks: string[];
  disabledArchetypes: string[];
  latinSlugs: boolean;
  cachedSheet: EvidenceSheet | null;
  submission?: ArticleSubmission;
};
export function writingLanguage(
  input: Pick<ArticleInput, "market" | "writingLanguage" | "template">,
) {
  return (
    input.writingLanguage ?? input.template?.language ?? input.market.language
  );
}

export type ArticleRuntime = {
  settings?: WriterSettings;
  picture?(prompt: string): Promise<string | null>;
  model(
    key: string,
    role: ExecutionRole,
    task: ModelTask,
  ): Promise<ModelAttempt>;
  read(key: string, url: string, language: string): Promise<EvidenceRead>;
  search(key: string, keyword: string): Promise<KeywordResponse>;
  wait(key: string, ms: number): Promise<void>;
};
export class ArticlePark extends Error {
  constructor(
    message: string,
    readonly details?: { unread: EvidenceUnread[]; unreadable: boolean },
  ) {
    super(message);
  }
}
export class ArticleModelError extends Error {}
export class JudgmentUnavailable extends ArticleModelError {}
export class ArticleWait extends Error {
  constructor(
    message?: string,
    readonly until?: Date,
  ) {
    super(message);
  }
}
export class ArticleUncertain extends Error {}
export class MissingOutline extends ArticleUncertain {}
export class MissingJudgment extends ArticleUncertain {}

export const claimConcurrency = 8;

export class WriterWait extends ArticleWait {
  constructor(readonly tasks: WriterTask[]) {
    super("Waiting for a connected writer", new Date(tasks[0]!.expiresAt));
  }
}
export async function articleSteps<T>(requests: Promise<T>[]) {
  const settled = await Promise.allSettled(requests);
  const tasks: WriterTask[] = [];
  const results: T[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") results.push(result.value);
    else if (result.reason instanceof WriterWait)
      tasks.push(...result.reason.tasks);
    else throw result.reason;
  }
  if (tasks.length) throw new WriterWait(tasks);
  return results;
}
