export const projectAccess = {
  title: "Read project",
  detail:
    "View website analysis, research, the content queue, article status, search performance, costs, reports and activity. This includes access to archived monitoring data.",
};

type Permission = {
  scope: string;
  title: string;
  detail: string;
  legacy?: boolean;
};

export const optionalAccess: Permission[] = [
  {
    scope: "setup",
    title: "Manage website setup",
    detail:
      "Rename this project, inspect and verify its website, edit the business profile and import sanitized server logs. Manage Google reporting properties and revoke Google access used only by this project. Website verification may replace a pending challenge.",
  },
  {
    scope: "credentials",
    title: "Manage provider and traffic collection credentials",
    detail:
      "Manage provider keys, model routing and traffic collection keys for this project. This can change which account pays for future work. Existing secrets cannot be read back.",
  },
  {
    scope: "context",
    title: "Read private business context",
    detail:
      "Read selected sources, private excerpts, facts, feedback, decision history, linked articles and model receipts.",
  },
  {
    scope: "sources",
    title: "Manage business sources",
    detail:
      "Sync, pause, resume or disconnect existing sources. Combined with website setup and private context, this allows reading and adding links from connected accounts. Sync and resume can incur charges for previously authorized models. Connecting accounts and granting AI access require the dashboard.",
  },
  {
    scope: "proposals",
    title: "Propose business information",
    detail:
      "Submit statements, corrections and requests for owner review. Only the owner can decide in the dashboard.",
  },
  {
    scope: "research",
    title: "Analyze the website and research topics",
    detail:
      "Rescan the site, save research notes and run one-time research. AI and DataForSEO requests can use your project keys.",
  },
  {
    scope: "keywords",
    title: "Track keywords",
    detail:
      "Get Google suggestions and run paid DataForSEO checks. New keywords join any active schedule.",
  },
  {
    scope: "discovery",
    title: "Research trends",
    detail:
      "Scan for trends, expand or dismiss topics and reject proposed angles. Scans and expansions can use your project keys.",
  },
  {
    scope: "suggestions",
    title: "Propose article ideas",
    detail:
      "Suggest topics for your approval. Managing the queue requires automation access.",
  },
  {
    scope: "automation",
    title: "Manage the queue and automation",
    detail:
      "Approve and reorder topics, schedule research, configure writing and start or stop articles. This can incur recurring charges and publish under your current policy.",
  },
  {
    scope: "writer",
    title: "Write and submit articles",
    detail:
      "Read drafts and sources, complete delegated tasks and submit articles for approved topics. Research and images can use your project keys.",
  },
  {
    scope: "editorial",
    title: "Review and approve drafts",
    detail:
      "Edit, verify, approve or discard drafts and change review settings. Verification can use your AI keys. Approval can trigger publication.",
  },
  {
    scope: "publication",
    title: "Manage GitHub publishing",
    detail:
      "Inspect source files, build previews, change publishing settings and manage pull requests, merges and rollbacks. AI revisions send published articles and feedback to your project’s AI provider. These actions can incur charges and change or remove live pages.",
  },
  {
    scope: "search",
    title: "Manage search settings",
    detail:
      "Change the search market, switch Search Console properties and record indexing requests.",
  },
  {
    scope: "notifications",
    title: "Manage SEO notifications",
    detail:
      "Change your delivery schedule, refresh reports and queue alerts for existing subscribers.",
  },
  {
    scope: "prompts",
    title: "Manage AI visibility questions",
    detail:
      "Generate, import and edit questions and save question sets and tracked brands. Generating questions can use your project’s AI credits.",
  },
  {
    scope: "checks",
    title: "Run and schedule AI visibility checks",
    detail:
      "Quote, run and schedule paid checks using your project keys. Includes pausing, resuming and canceling schedules.",
  },
];

export function permissionTitle(scope: string) {
  if (scope === "read") return projectAccess.title;
  return optionalAccess.find((p) => p.scope === scope)?.title ?? scope;
}
