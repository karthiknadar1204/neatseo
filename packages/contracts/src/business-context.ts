import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { item } from "./text";
import { routeSupplier } from "./providers";
import type { ModelRoute } from "./model-routing";
import type { ContextAnalysis } from "./context-analysis";

const route = z.strictObject({ supplier: routeSupplier, model: item(180) });
const qualifier = z.optional(item(160));
const instant = z.optional(z.iso.datetime({ offset: true }));
export const contextReviewDetail = z.strictObject({
  reason: z.optional(item(1000)),
  publicText: z.optional(item(4000)),
  proposal: z.optional(item(4000)),
  route: z.optional(route),
  product: qualifier,
  market: qualifier,
  plan: qualifier,
  language: qualifier,
  audience: qualifier,
  effectiveFrom: instant,
  effectiveUntil: instant,
  timeZone: qualifier,
  comparedId: z.optional(resourceId),
});
export type ContextDetail = z.infer<typeof contextReviewDetail> & {
  discussion?: boolean;
  relationship?:
    | "new"
    | "duplicate"
    | "complementary"
    | "updated"
    | "conflicting"
    | "unrelated";
  relatedId?: string;
  reviewedBy?: string;
  uncertain?: boolean;
  decision?: ContextDecision;
};
const decisions = z.enum([
  "approve",
  "reject",
  "correct",
  "schedule",
  "request",
  "keep",
  "withdraw",
]);
export type ContextDecision = z.infer<typeof decisions>;

export const contextProvider = z.enum(["notion", "google-docs"]);
export type ContextConnection = {
  userId: string;
  accountId: string;
  drive?: boolean;
  comments?: boolean;
};
export type ContextStructure = {
  discussionId?: string;
  messageId?: string;
  reply?: boolean;
  surrounding?: string;
  language?: string;
  headingPath?: string[];
  links?: { text: string; url: string }[];
  structure?: string;
  stage?: "proposal" | "plan" | "beta" | "release" | "discussion";
};
export type ContextProvider = z.infer<typeof contextProvider>;
export type ContextOrigin = ContextProvider | "website" | "owner" | "example";
export type ContextKind =
  "fact" | "proof" | "guidance" | "example" | "feedback";
export type ContextPassage = ContextStructure & {
  url?: string;
  location: string;
  text: string;
  claim?: string;
  kind?: ContextKind;
  product?: string;
  audience?: string;
  effectiveFrom?: string;
  effectiveUntil?: string;
  market?: string;
  language?: string;
};
export type ContextInput = {
  provider: "website" | "owner" | "example";
  externalId: string;
  title: string;
  url: string | null;
  modifiedAt: string | null;
  author: string | null;
  passages: ContextPassage[];
};
export type ContextReference = {
  articleId: string;
  revision: number;
  title: string;
  section: string;
  sourceUrl: string | null;
  quote: string;
};
export type LocalContext = {
  websiteScope?: string;
  verified?: boolean;
  site: string | null;
  company: string;
  description: string;
  products: string[];
  audiences: string[];
  documents: ContextInput[];
  complete: boolean;
  references: ContextReference[];
};
export type ContextNotionState = {
  descendants: boolean;
  pages: Record<string, { version: string; blocks: string[] }>;
};
export type ContextBaseline = {
  commentsSince?: string;
  title?: string;
  author?: string | null;
  notionCommentTargets?: string[];
  accountId: string;
  externalId: string;
  modifiedAt: string | null;
  passages: ContextPassage[];
  notion?: ContextNotionState;
};
export type ContextRead =
  | {
      status: "unchanged";
      commentsSince?: string;
      accountId: string;
      externalId: string;
      cursor: string | null;
      modifiedAt: string | null;
      requests?: number;
    }
  | {
      status: "ok" | "partial";
      commentsSince?: string;
      notion?: ContextNotionState;
      incremental?: boolean;
      requests?: number;
      account: string;
      accountId: string;
      externalId: string;
      title: string;
      url: string;
      modifiedAt: string | null;
      author: string | null;
      passages: (ContextStructure & {
        location: string;
        text: string;
        kind?: "feedback";
        url?: string;
      })[];
      eventIds?: string[];
      descendants?: boolean;
      issues?: string[];
      withhold?: boolean;
      quota?: boolean;
      retryAfter?: number;
      cursor: string | null;
    }
  | {
      status: "denied" | "missing" | "retry" | "invalid";
      quota?: boolean;
      retryAfter?: number;
      requests?: number;
    };
export type ContextStatus =
  "current" | "syncing" | "partial" | "paused" | "retry" | "reconnect";
export type ContextSource = {
  connectionId?: string;
  comments?: boolean;
  discussions?: boolean;
  ai?: ModelRoute;
  requests?: number;
  analysis?: Omit<ContextAnalysis, "results">;
  retryUntil?: number;
  descendants?: boolean;
  drive?: boolean;
  issues?: string[];
  id: string;
  provider: ContextOrigin;
  title: string;
  url: string | null;
  account: string | null;
  status: ContextStatus;
  attemptedAt: string | null;
  succeededAt: string | null;
  nextAt: string | null;
  error: string | null;
  count: number;
  reconciledAt?: string;
  lastRead?: "full" | "incremental" | "unchanged";
};
export type ContextEvidence = ContextStructure & {
  messageIndex?: number;
  documentId: string;
  id: string;
  sourceId: string;
  provider: ContextOrigin;
  title: string;
  url: string | null;
  location: string;
  text: string;
  modifiedAt: string | null;
  importedAt: string;
  author: string | null;
};
export type ContextFactState =
  | "scheduled"
  | "disputed"
  | "superseded"
  | "requested"
  | "suggested"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "provided"
  | "feedback";
export type ContextVersion = {
  detail?: ContextDetail;
  id: string;
  text: string;
  status: ContextFactState;
  at: string;
  reviewer: string | null;
  evidence: ContextEvidence[];
};
export type ContextFact = ContextVersion & {
  kind: ContextKind;
  product: string | null;
  market: string | null;
  language: string | null;
  history: ContextVersion[];
  articles: ContextReference[];
};
export type ContextSearchResult = {
  matches: { id: string; via: "keyword" | "semantic" | "both" }[];
  semanticAvailable: boolean;
};
export type BusinessContext = Omit<
  LocalContext,
  "documents" | "references" | "complete" | "websiteScope"
> & {
  canManage: boolean;
  route?: ModelRoute;
  skipped?: number;
  providers?: ContextProvider[];
  pending?: ContextProvider;
  authorizing?: ContextProvider;
  driveAvailable?: boolean;
  commentsAvailable?: boolean;
  comments?: boolean;
  drive?: boolean;
  canConnect: boolean;
  sources: ContextSource[];
  facts: ContextFact[];
  activity: {
    id: string;
    status?: string;
    documentId?: string;
    at: string;
    title: string;
    detail: string;
    sourceId: string | null;
    factId: string | null;
  }[];
};
const locations = z.array(item(2048)).check(z.minLength(1), z.maxLength(10));
const credentials = {
  sourceId: z.optional(resourceId),
  provider: contextProvider,
  urls: locations,
  descendants: z.optional(z.boolean()),
};
export const contextPreviewRequest = z.strictObject(credentials);
export type ContextPreviewRequest = z.infer<typeof contextPreviewRequest>;
export type ContextPreview = {
  items: (
    | {
        url: string;
        status: "ok";
        account: string;
        title: string;
        sample: string;
        count: number;
        feedback: number;
        proof: string;
      }
    | {
        url: string;
        status:
          "invalid" | "denied" | "missing" | "retry" | "partial" | "exists";
        issues?: string[];
        retryAfter?: number;
      }
  )[];
};
export const contextCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("cancel") }),
  z.strictObject({ action: z.literal("refresh") }),
  z.strictObject({
    action: z.literal("review"),
    id: resourceId,
    decision: decisions,
    detail: z.optional(contextReviewDetail),
  }),
  z.strictObject({
    action: z.literal("processing"),
    discussions: z.optional(z.boolean()),
    id: resourceId,
    route: z.nullable(route),
  }),
  z.strictObject({
    action: z.literal("statement"),
    text: item(4000),
    reason: item(1000),
    id: z.optional(resourceId),
  }),
  z.strictObject({
    action: z.enum(["sync", "pause", "resume", "disconnect"]),
    id: resourceId,
  }),
  z.strictObject({
    action: z.literal("connect"),
    sourceId: z.optional(resourceId),
    provider: contextProvider,
    descendants: z.optional(z.boolean()),
    items: z
      .array(z.strictObject({ url: item(2048), proof: item(255) }))
      .check(z.minLength(1), z.maxLength(10)),
  }),
]);
export type ContextCommand = z.infer<typeof contextCommand>;
