import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { item } from "./text";

export const contextProvider = z.enum(["slack", "notion", "google-docs"]);
export type ContextConnection = { userId: string; accountId: string };
export type ContextProvider = z.infer<typeof contextProvider>;
export type ContextOrigin = ContextProvider | "website" | "owner" | "example";
export type ContextKind =
  "fact" | "proof" | "guidance" | "example" | "feedback";
export type ContextPassage = {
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
export type ContextRead =
  | {
      status: "ok" | "partial";
      account: string;
      accountId: string;
      externalId: string;
      title: string;
      url: string;
      modifiedAt: string | null;
      author: string | null;
      passages: { location: string; text: string; kind?: "feedback" }[];
      cursor: string | null;
    }
  | { status: "denied" | "missing" | "retry" | "invalid"; retryAfter?: number };
export type ContextStatus =
  "current" | "syncing" | "partial" | "paused" | "retry" | "reconnect";
export type ContextSource = {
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
};
export type ContextEvidence = {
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
  "suggested" | "approved" | "rejected" | "withdrawn" | "provided" | "feedback";
export type ContextVersion = {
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
export type BusinessContext = Omit<
  LocalContext,
  "documents" | "references" | "complete" | "websiteScope"
> & {
  canManage: boolean;
  skipped?: number;
  providers?: ContextProvider[];
  pending?: ContextProvider;
  authorizing?: ContextProvider;
  canConnect: boolean;
  sources: ContextSource[];
  facts: ContextFact[];
  activity: {
    at: string;
    title: string;
    detail: string;
    sourceId: string | null;
    factId: string | null;
  }[];
};
const locations = z.array(item(2048)).check(z.minLength(1), z.maxLength(10));
const credentials = {
  provider: contextProvider,
  urls: locations,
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
        proof: string;
      }
    | {
        url: string;
        status: "invalid" | "denied" | "missing" | "retry" | "partial";
      }
  )[];
};
export const contextCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("cancel") }),
  z.strictObject({ action: z.literal("refresh") }),
  z.strictObject({
    action: z.literal("review"),
    id: resourceId,
    decision: z.enum(["approve", "reject"]),
  }),
  z.strictObject({
    action: z.enum(["sync", "pause", "resume", "disconnect"]),
    id: resourceId,
  }),
  z.strictObject({
    action: z.literal("connect"),
    provider: contextProvider,
    items: z
      .array(z.strictObject({ url: item(2048), proof: item(255) }))
      .check(z.minLength(1), z.maxLength(10)),
  }),
]);
export type ContextCommand = z.infer<typeof contextCommand>;
