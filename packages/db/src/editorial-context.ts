import type { ArticleDraft, ArticlePlan, EvidenceSheet } from "@repo/contracts";
import type { ArticleInput } from "./article-runtime";

export type EditorialContext = {
  input: ArticleInput;
  localOwnerFacts?: string[];
  missingSections?: string[];
  draft: ArticleDraft;
  plan: ArticlePlan;
  evidence: EvidenceSheet;
  corpus: { title: string; slug: string; keyword: string; markdown: string }[];
  key: string;
  cacheKey: string;
  round: number;
};
