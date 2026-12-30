import type { ContentItem } from "./content";
import type { SearchDay } from "./search-intelligence";

export type ArticleRank = {
  checkedAt: string;
  position: number | null;
  depth: number | null;
};

export type ArticleWindow = {
  from: string;
  to: string;
  days: number;
  complete: boolean;
  search: {
    days: number;
    clicks: number | null;
    impressions: number | null;
    position: number | null;
    positionImpressions?: number;
    siteClicks: number | null;
    siteImpressions: number | null;
    daily: SearchDay[];
    queries: {
      query: string;
      clicks: number;
      impressions: number;
      position: number | null;
      positionImpressions?: number;
    }[];
  };
  analytics: {
    days: number;
    organicSessions: number | null;
    siteOrganicSessions: number | null;
    conversions?: number | null;
  };
  ranking: {
    history?: ArticleRank[];
    overviews?: { checks: number; shown: number; cited: number };
    checks: number;
    position: number | null;
    checkedAt: string | null;
    depth: number | null;
  };
};

export type ArticlePerformance = {
  url: string;
  publishedAt: string;
  verifiedAt: string;
  asOf: string;
  newPage: boolean;
  timeZone: string;
  periods?: Record<
    "search" | "analytics" | "ranking",
    {
      timeZone: string;
      published: string;
      yesterday: string;
      before: Pick<ArticleWindow, "from" | "to" | "days" | "complete">;
      after: Pick<ArticleWindow, "from" | "to" | "days" | "complete">;
    }
  >;
  idea: Pick<ContentItem, "id" | "title" | "source" | "rationale" | "runId">;
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  tracked: boolean;
  country: string;
  language: string;
  history: {
    connected: boolean;
    from: string;
    to: string;
    search: ArticleWindow["search"];
    ranking: {
      current: ArticleRank | null;
      previous: ArticleRank | null;
      best: ArticleRank | null;
    };
  };
  before: ArticleWindow;
  after: ArticleWindow;
  comparable: {
    search: boolean;
    analytics: boolean;
    ranking: boolean;
  };
};

export type ArticleListStats = {
  volume: number | null;
  difficulty: number | null;
  clicks28d: number | null;
  impressions28d: number | null;
  position: number | null;
  days: number;
  to: string | null;
  url: string | null;
  publishedAt: string | null;
};
