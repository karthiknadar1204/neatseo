import { z } from "zod/mini";
import type { ModelRoute } from "./model-routing";
import { item } from "./text";

const optionalDetail = z.nullable(item(160));
export const contextClaim = z.strictObject({
  quote: item(4000),
  subject: item(160),
  property: item(160),
  value: item(400),
  valueMode: z.enum(["single", "multiple", "unknown"]),
  product: optionalDetail,
  plan: optionalDetail,
  audience: optionalDetail,
  market: optionalDetail,
  units: optionalDetail,
  period: optionalDetail,
  language: optionalDetail,
  effectiveFrom: z.nullable(z.iso.date()),
  effectiveUntil: z.nullable(z.iso.date()),
  stage: z.nullable(
    z.enum(["proposal", "plan", "beta", "release", "discussion"]),
  ),
  uncertain: z.boolean(),
  negated: z.boolean(),
  replaces: z.boolean(),
  equivalentTo: z.optional(z.nullable(item(64))),
});
export type ContextClaim = Omit<
  z.infer<typeof contextClaim>,
  "equivalentTo" | "valueMode"
> & {
  canonicalValue?: string;
  valueMode?: z.infer<typeof contextClaim>["valueMode"];
};
export const contextExtraction = z.strictObject({
  passages: z
    .array(
      z.strictObject({
        id: item(64),
        claims: z.array(contextClaim).check(z.maxLength(16)),
      }),
    )
    .check(z.maxLength(32)),
});

export function contextExtractionFormat() {
  const schema = z.toJSONSchema(contextExtraction, {
    override({ jsonSchema }) {
      if (jsonSchema.properties)
        jsonSchema.required = Object.keys(jsonSchema.properties);
    },
  });
  delete schema.$schema;
  return schema;
}

export type ContextReceipt = ModelRoute & {
  id: string;
  at: string;
  status: "running" | "complete" | "partial" | "unresolved" | "failed";
  rules: string;
  count: number;
  inputs: string[];
  responseId: string | null;
  costMicros: number | null;
  reason?: string;
};
export type ContextAnalysis = {
  status: ContextReceipt["status"] | "waiting";
  rules: string;
  model: string;
  pending: number;
  receipts: ContextReceipt[];
  results: Record<string, ContextClaim[]>;
};
