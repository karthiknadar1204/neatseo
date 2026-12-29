import { z } from "zod/mini";
import { mention, mentionReview } from "./mentions";
import { sourceEvidence } from "./sources";
import { resourceId } from "./workspaces";

export const assessmentMicros = 2919;
import { defaultUtilityModel } from "./model-routing";
export const assessmentModel = defaultUtilityModel.model;
const revision = z.int().check(z.positive());
export const capabilityEvidence = z.object({
  quote: z.string().check(z.minLength(4), z.maxLength(410)),
  attribute: z.string().check(z.minLength(2), z.maxLength(90)),
  available: z.boolean(),
  plan: z.string().check(z.maxLength(120)),
});
export type CapabilityEvidence = z.infer<typeof capabilityEvidence>;

export function evidencePhrase(source: string, phrase: string) {
  if (!phrase.trim()) return false;
  const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    "(?<![\\p{L}\\p{M}\\p{N}])" + literal + "(?![\\p{L}\\p{M}\\p{N}])",
    "u",
  ).test(source);
}

export function matchesCapability(
  sentence: string,
  { attribute, plan, available }: CapabilityEvidence,
) {
  if (
    attribute.trim().split(/\s+/).length > 5 ||
    /^price$/i.test(attribute) ||
    !evidencePhrase(sentence, attribute) ||
    (plan && !evidencePhrase(sentence, plan)) ||
    /\?|\b(?:if|unless|may|might|could|would|possibly|only|except|maybe|perhaps|probably|reportedly)\b/i.test(
      sentence,
    )
  )
    return false;
  const denied =
    /\b(?:not|never|without|cannot|no|lacks?|unavailable|unsupported|excludes?|(?:doesn|can|isn|won|aren)['’]t)\b/i.test(
      sentence,
    );
  return available === !denied;
}

export const alternativeEvidence = z.object({
  name: z.string().check(z.minLength(2), z.maxLength(55)),
  alternative: z.boolean(),
});
export const judgment = z.object({
  capabilities: z.optional(z.array(capabilityEvidence).check(z.maxLength(2))),
  alternatives: z.optional(z.array(alternativeEvidence).check(z.maxLength(3))),
  name: z.string(),
  tone: z.enum(["positive", "negative", "neutral", "mixed", "unknown"]),
  recommended: z.nullable(z.boolean()),
  excerpt: z.nullable(z.string()),
  model: z.string(),
});
export const analysisVersion = z.object({
  ...sourceEvidence.shape,
  revision,
  createdAt: z.iso.datetime({ offset: true }),
  rule: z.string(),
  mentions: z.array(mention),
  judgments: z.array(judgment),
  assessment: z.enum(["none", "pending", "completed", "unknown", "denied"]),
  costMicros: z.nullable(z.int().check(z.nonnegative())),
  error: z.nullable(z.string()),
});
export const assessmentQuote = z.object({
  model: z.string(),
  unitMicros: z.int(),
  proof: z.string(),
});
export const analysisHistory = z.object({
  quote: z.optional(assessmentQuote),
  versions: z.array(analysisVersion),
  pending: z.boolean(),
  canAssess: z.boolean(),
});
export const reanalysisInput = z
  .strictObject({
    requestKey: resourceId,
    scope: z.enum(["answer", "comparison"]),
    review: z.optional(mentionReview),
  })
  .check(z.refine(({ scope, review }) => !review || scope === "answer"));
export const assessmentInput = z.strictObject({
  proof: z.optional(z.string()),
  requestKey: resourceId,
  revision,
});
export type Judgment = z.infer<typeof judgment>;
export type AnalysisVersion = z.infer<typeof analysisVersion>;
export type AnalysisHistory = z.infer<typeof analysisHistory>;
export type ReanalysisInput = z.infer<typeof reanalysisInput>;
export type AssessmentInput = z.infer<typeof assessmentInput>;
