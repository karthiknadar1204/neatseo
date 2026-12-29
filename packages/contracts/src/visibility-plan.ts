import { z } from "zod/mini";
import {
  libraryContext,
  questionInput,
  rivalInput,
  setSummary,
} from "./library";
import { duplicateKey } from "./questions";
import { brandNames } from "./sites";
import { item } from "./text";
import { resourceId } from "./workspaces";

const {
  text,
  language,
  market,
  journey,
  intent,
  targetUrl,
  source,
  evidence,
  track,
} = questionInput.shape;
const label = item(120);
export const visibilityQuestion = z.strictObject({
  id: z.optional(resourceId),
  text,
  language,
  market,
  journey,
  intent,
  targetUrl,
  source,
  evidence,
  product: label,
  buyer: label,
  topic: label,
});
export const visibilityIdentity = z.strictObject({
  revision: item(64),
  company: libraryContext.shape.company,
  brandNames,
  competitors: z
    .array(
      z
        .strictObject({ id: z.optional(resourceId), ...rivalInput.shape })
        .check(z.refine(({ id: _, ...r }) => rivalInput.safeParse(r).success)),
    )
    .check(z.maxLength(100)),
});
export const visibilitySetInput = z.strictObject({
  ...visibilityIdentity.shape,
  track,
  questions: z.array(visibilityQuestion).check(
    z.minLength(1),
    z.maxLength(100),
    z.refine((items) => new Set(items.map(duplicateKey)).size === items.length),
    z.refine((items) => new Set(items.map((q) => q.language)).size === 1),
  ),
});
export const visibilitySetup = z.object({
  revision: visibilityIdentity.shape.revision,
  catalog: libraryContext,
  sets: z.array(z.object({ ...setSummary.shape, track })),
  suggestions: z.array(visibilityQuestion),
});
export const visibilityDiscoveryRequest = z.strictObject({
  requestKey: resourceId,
  purpose: z.enum(["initial", "refresh"]),
});
export const visibilityProposal = z.nullable(
  z.object({
    requestKey: resourceId,
    status: z.enum(["running", "completed", "uncertain", "failed"]),
    purpose: visibilityDiscoveryRequest.shape.purpose,
    createdAt: z.iso.datetime({ offset: true }),
  }),
);
export type VisibilityProposal = z.infer<typeof visibilityProposal>;
export const visibilityDiscovery = z.object({
  ...visibilitySetup.shape,
  candidates: z.array(rivalInput),
});
export type VisibilityDiscovery = z.infer<typeof visibilityDiscovery>;
export type VisibilitySetup = z.infer<typeof visibilitySetup>;
export type VisibilitySetInput = z.infer<typeof visibilitySetInput>;
export type VisibilityIdentity = z.infer<typeof visibilityIdentity>;
export type VisibilityQuestion = z.infer<typeof visibilityQuestion>;
