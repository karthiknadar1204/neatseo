import { z } from "zod/mini";
import { keywordCountry, keywordLocations } from "./keyword-provider";
import { searchPeriodLimit } from "./search-intelligence";

export function keywordMarketCode(market: string) {
  const normalized = market.trim().toLowerCase();
  return keywordCountry.options.find((code) =>
    [code, keywordLocations[code].country, keywordLocations[code].label].some(
      (value) => value.toLowerCase() === normalized,
    ),
  );
}

export const searchEvidenceFilters = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    market: z.optional(z.string().check(z.minLength(1), z.maxLength(128))),
  })
  .check(
    z.refine(
      ({ from, to }) =>
        from <= to &&
        Date.parse(to) - Date.parse(from) < searchPeriodLimit * 86400000,
    ),
  );
export type SearchEvidenceFilters = z.infer<typeof searchEvidenceFilters>;

const traffic = {
  sessions: z.number(),
  keyEvents: z.number(),
};

export const searchEvidence = z.object({
  overviews: z.object({
    tracked: z.int(),
    shown: z.int(),
    cited: z.int(),
    absent: z.int(),
    failed: z.int(),
    unknown: z.int(),
    failedAttempts: z.int(),
    citationRate: z.nullable(z.number()),
    appearanceRate: z.nullable(z.number()),
    latest: z.array(
      z.object({
        keyword: z.string(),
        country: z.string(),
        language: z.string(),
        checkedAt: z.string(),
        outcome: z.enum(["cited", "missed", "absent", "failed", "unknown"]),
      }),
    ),
  }),
  search: z.nullable(
    z.object({
      scope: z.literal("generativeAi"),
      days: z.int(),
      through: z.nullable(z.string()),
      impressions: z.nullable(z.number()),
      clicks: z.nullable(z.number()),
      ctr: z.nullable(z.number()),
      preliminary: z.boolean(),
      syncFailed: z.boolean(),
    }),
  ),
  analytics: z.nullable(
    z.object({
      ...traffic,
      days: z.int(),
      through: z.nullable(z.string()),
      limited: z.boolean(),
      syncFailed: z.boolean(),
      pages: z.array(
        z.object({ source: z.string(), page: z.string(), ...traffic }),
      ),
    }),
  ),
});
export type GoogleSearchEvidence = z.infer<typeof searchEvidence>;
