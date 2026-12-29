import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import type { ResearchReceipt } from "./research";

export const discoveryCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("scan") }),
  z.strictObject({ action: z.literal("expand"), id: resourceId }),
  z.strictObject({ action: z.literal("dismiss"), id: resourceId }),
  z.strictObject({
    action: z.literal("decide"),
    id: resourceId,
    decision: z.enum(["queue", "reject"]),
  }),
]);
export type DiscoveryCommand = z.infer<typeof discoveryCommand>;
export type DiscoveryEvidence = {
  title: string;
  url: string;
  signal: string;
  date: string | null;
};
export type TrendTake = {
  id: string;
  title: string;
  keyword: string;
  angle: string;
  demand: string;
  ranking: string;
  results: { title: string; url: string }[];
  links: string[];
  target: string | null;
  seed: boolean;
  status: "pending" | "queued" | "rejected";
  ideaId: string | null;
  progress?: { status: string; url: string | null };
  createdAt: string;
};
export type TrendTopic = {
  id: string;
  title: string;
  whyNow: string;
  evidence: DiscoveryEvidence[];
  seed: { url: string; stats: string } | null;
  createdAt: string;
  status: "new" | "expanding" | "expanded" | "dismissed";
  expandAfter: string | null;
  takes: TrendTake[];
  notes: string[];
};
export type DiscoveryJob = {
  id: string;
  action: "scan" | "expand";
  subject: string;
  status: "queued" | "running" | "completed" | "failed";
  step: string;
  createdAt: string;
  finishedAt: string | null;
  notes: string[];
  receipts: ResearchReceipt[];
};
export type DiscoveryDashboard = {
  country: string;
  language: string;
  site: string | null;
  canManage: boolean;
  canSearch: boolean;
  canRank: boolean;
  blockers: string[];
  lastScan: string | null;
  scanAfter: string | null;
  topics: TrendTopic[];
  active: DiscoveryJob | null;
  history: DiscoveryJob[];
};
