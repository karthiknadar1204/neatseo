export type CitationPassage = {
  url: string;
  originals: { url: string; checkId: string }[];
  kind: "owned" | "competitor" | "independent";
  title: string | null;
  canonical: string | null;
  indexed: boolean | null;
  fingerprint: string | null;
  retrievedAt: string;
  changed: boolean;
  heading: string | null;
  passage: string | null;
  issue: string | null;
};

export type CitationDiagnosis = {
  outcome:
    | "update"
    | "create"
    | "link"
    | "technical"
    | "coverage"
    | "proof"
    | "inventory"
    | "monitor";
  action: "Page update" | "Internal link" | "New article" | "No action";
  url: string | null;
  reason: string;
  section: string | null;
  omission: string | null;
  change: string | null;
  expected: string | null;
  proof: string[];
  evidence: CitationPassage[];
  links: { from: string; to: string; anchor: string }[];
  language: string;
  inventoryVersion: string | null;
  contextVersions: string[];
  cost: number | null;
};
