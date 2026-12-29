export type Improvement = {
  matchedTopic?: boolean;
  id: string;
  contextCorrection?: boolean;
  contextSections?: string[];
  kind:
    "refresh" | "decay" | "consolidate" | "differentiate" | "orphan" | "link";
  url: string;
  title: string;
  keyword: string;
  reason: string;
  blocked: string | null;
  evidence: string[];
  links: { from: string; to: string; anchor: string }[];
  related: { url: string; title: string; keyword: string }[];
  fingerprint: string;
};

export type ImprovementReport = {
  scannedAt: string | null;
  pages: number;
  articles: number;
  searchDays: number;
  active: number;
  slots: number;
  notes: string[];
  items: Improvement[];
};
