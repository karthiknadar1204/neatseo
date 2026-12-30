import { z } from "zod/mini";
import { resourceId } from "./workspaces";

const version = {
  id: resourceId,
  updatedAt: z.iso.datetime(),
  build: resourceId,
};
const sha = z.string().check(z.regex(/^[a-f0-9]{40}$/));
export const publicationCommand = z.union([
  z.strictObject({
    ...version,
    action: z.literal("publish"),
    expectedMode: z.optional(z.enum(["manual", "request", "merge"])),
    autoMerge: z.boolean(),
  }),
  z.strictObject({
    ...version,
    action: z.enum([
      "refresh-pr",
      "retry-pr",
      "close-pr",
      "merge-pr",
      "rollback-pr",
      "stop-auto-merge",
      "verify-live",
    ]),
    publication: resourceId,
    head: z.nullable(sha),
  }),
]);

export type Publication = {
  id: string;
  build: string;
  revision: number;
  status:
    | "queued"
    | "running"
    | "open"
    | "checking"
    | "blocked"
    | "conflict"
    | "failed"
    | "ready"
    | "merged"
    | "closed"
    | "empty"
    | "stale"
    | "rolled-back";
  reason: string | null;
  step: string;
  branch: string;
  baseSha: string;
  headSha: string | null;
  number: number | null;
  url: string | null;
  mergeSha: string | null;
  openedAt?: string;
  mergedAt?: string;
  mergeOrigin?: "automatic" | "manual" | "external";
  autoMerge: boolean;
  rollbackOf: { number: number; url: string; mergeSha: string } | null;
  checks: {
    name: string;
    status: "pending" | "passed" | "failed" | "skipped";
    url: string | null;
    baseline?: { head: string; compared: string; key: string };
  }[];
  repairs: number;
  updates: number;
  rebuilds: number;
  costMicros: number;
  createdAt: string;
  checkedAt: string | null;
};

export type LivePublication = {
  status:
    "pending" | "checking" | "live" | "failed" | "rolled-back" | "removed";
  url: string;
  mergedAt: string;
  editedTitle?: string;
  editedAt?: string;
  publishedAt?: string;
  verifiedAt: string | null;
  checkedAt: string | null;
  nextCheck: string | null;
  reason: string | null;
  deployment: "unknown" | "pending" | "success" | "failure";
  canonical: string | null;
  sitemap: {
    url: string | null;
    status:
      | "pending"
      | "invalid"
      | "unavailable"
      | "verified"
      | "submitted"
      | "failed";
  };
  indexing: {
    status:
      | "pending"
      | "unavailable"
      | "indexed"
      | "not-indexed"
      | "unknown"
      | "failed";
    checkedAt: string | null;
    reason: string | null;
  };
  tracking: "pending" | "active" | "paused" | "unavailable";
  history: { at: string; message: string }[];
  first: boolean;
};

export type ManagedPage = {
  url: string;
  title: string;
  path: string | null;
  status: "available" | "tracked" | "editing" | "removing" | "removed";
  rewriting?: true;
  proposalId?: string;
  pull: string | null;
  verification?: {
    action: "edit" | "remove";
    status: "waiting" | "verified" | "failed";
    checkedAt: string;
    reason: string;
  };
};
export type PageInventory = {
  repository: string | null;
  autoMerge?: boolean;
  directory: string | null;
  override: string | null;
  checking: boolean;
  writable: boolean;
  reason: string;
  pages: ManagedPage[];
};
export type PageSource = ManagedPage & {
  path: string;
  head: string;
  sha: string;
  description: string;
  body: string;
  proposal?: {
    id: string;
    title: string;
    description: string;
    body: string;
  };
};
