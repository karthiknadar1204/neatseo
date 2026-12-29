export type EvidenceFact = {
  corroboration?: Omit<EvidenceFact, "corroboration">[];
  id: string;
  claim: string;
  quote: string;
  url: string;
  kind: string;
  support: number;
  date: string | null;
};
export function evidencePassages(facts: EvidenceFact[]) {
  return facts.flatMap(({ corroboration, ...primary }) => [
    primary,
    ...(corroboration ?? []),
  ]);
}

export type EvidenceRejection = {
  url: string;
  quote: string;
  reason: string;
};
export type EvidenceSource = {
  fingerprint?: string;
  n: number;
  url: string;
  host: string;
  title: string | null;
  date: string | null;
  wordCount: number;
  type: string;
  headings: string[];
  shingles: number[];
};
export type EvidenceSite = {
  name: string;
  url: string;
  about: string;
  tone: string;
  ownerFacts: string[];
  rivals: string[];
  pages: {
    n: number;
    url: string;
    title: string;
    why: string;
    snippet: string;
    says: string[];
  }[];
  queries: { query: string; impressions: number; position: number }[];
  alreadyRanks: { url: string; position: number } | null;
};
export type EvidenceUnread = {
  url: string;
  reason:
    | "invalid-url"
    | "private"
    | "timeout"
    | "network"
    | "redirect"
    | "blocked-status"
    | "not-html"
    | "too-short"
    | "extraction-failed";
  why: string;
};
export type EvidencePage = {
  canonical?: string | null;
  internalLinks?: string[];
  url: string;
  title: string | null;
  publishedAt: string | null;
  text: string;
  headings: string[];
  wordCount: number;
};
export type EvidenceRead =
  { ok: true; page: EvidencePage } | { ok: false; unread: EvidenceUnread };
export type EvidenceSheet = {
  rejected?: EvidenceRejection[];
  revalidatedAt?: string;
  keyword: string;
  intent: string;
  facts: EvidenceFact[];
  sources: EvidenceSource[];
  peopleAlsoAsk: string[];
  relatedSearches: string[];
  coverage: { topic: string; sources: number }[];
  medianWords: number;
  grounding: "serp" | "inventory";
  site: EvidenceSite;
  unread: EvidenceUnread[];
  retrievedAt: string;
  organic: { position: number; title: string; url: string; domain: string }[];
};
