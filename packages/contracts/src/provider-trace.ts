import { z } from "zod/mini";
import { item } from "./text";

export const traceQuery = z.strictObject({
  step: item(256),
  receipt: item(256),
  attempt: z.optional(z.string().check(z.regex(/^(0|[1-9]\d{0,3})$/))),
});
export type TraceQuery = z.infer<typeof traceQuery>;

export type TraceItem = {
  label: string;
  value?: string;
  url?: string;
  detail?: string;
  status?: "accepted" | "rejected" | "unknown";
  durationMs?: number;
};
export type TraceSection = {
  title: string;
  kind: "input" | "output" | "attempts";
  items: TraceItem[];
};
export type ProviderTrace = {
  step: string;
  receipt: string;
  provider: string;
  status: string;
  costMicros: number | null;
  cached: boolean;
  startedAt: string | null;
  durationMs: number | null;
  searchCalls: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  unavailable: string | null;
  sections: TraceSection[];
};
