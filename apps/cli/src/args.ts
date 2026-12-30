import { parseArgs } from "node:util";
import { CliError } from "./session";

const scopes = {
  read: "project, website, queue, research history, rankings and reports",
  setup: "website setup and verification",
  credentials: "manage project provider keys over the CLI or REST",
  context: "private sources, facts, excerpts, versions and activity",
  sources:
    "select links with context and setup permission, sync, pause, resume and disconnect sources",
  proposals: "propose statements, corrections and review requests",
  keywords: "keyword research and rank tracking",
  research: "website rescans and paid research",
  suggestions: "topic proposals",
  writer: "articles, submissions and delegated writing tasks",
  editorial: "editorial checks, revisions, decisions and preferences",
  automation: "queue changes and recurring research and writing",
  publication: "live article revisions, GitHub previews, merges and rollbacks",
  discovery: "trend research",
  notifications: "report delivery and alert settings",
  search: "search market, Search Console property and indexing records",
  prompts: "generate, edit and save visibility questions",
  checks: "quote, run and schedule paid visibility checks",
};
const supportedScopes = new Set(Object.keys(scopes));

export const help = `Neatseo CLI · SEO automation

From the repository, use bun run neatseo in place of neatseo.

Start here
  neatseo init --no-open
  neatseo whoami
  neatseo doctor --live
  neatseo setup resume
  neatseo commands --search research
  neatseo describe visibility plan
  neatseo visibility questions list
  neatseo visibility channels --set <saved-set-id>
  neatseo visibility plan --set <saved-set-id> --channels all
  neatseo research plan --topic "<topic>" --saved-only --dry-run
  neatseo queue next
  neatseo queue refill --dry-run
  neatseo queue start <idea-id> --write-now --dry-run
  neatseo templates preview --topic "<topic>"
  neatseo articles create --topic "<topic>" --outline-only --dry-run
  neatseo publish status <article-id>
  neatseo performance article <article-id>

Connect one project
  neatseo login [--url http://localhost:3100] [--no-open]
  neatseo login --scopes writer,editorial
  neatseo workspace create --scopes setup
  neatseo project create --scopes setup
  neatseo project list
  neatseo project use <id>
  neatseo workspace use <workspace-id> --project <project-id>
  neatseo site add <url>
  neatseo site verify --method dns
  neatseo site verify --watch
  neatseo tools                    Show authorized commands
  neatseo describe <operation>     Show the input schema and required scope
  neatseo list                     Export the project catalog as JSON
  neatseo logout

Inspect your website and SEO workflow
  neatseo get_project
  neatseo get_site
  neatseo get_site_profile
  neatseo get_overview
  neatseo get_pages --limit 10
  neatseo get_research
  neatseo get_content --status approved
  neatseo get_automation
  neatseo get_content_activity
  neatseo get_rankings
  neatseo get_search_performance
  neatseo get_content_report --out report.json
  neatseo get_notifications

Inspect business context
  neatseo login --scopes context
  neatseo get_context_sources
  neatseo get_context_facts --status disputed
  neatseo get_context_fact --id <version-id>
  neatseo get_context_activity --sourceId <source-id>
  neatseo get_context_trace --id <event-id>
  Add sources or proposals only for these actions
  neatseo describe change_context_source
  neatseo describe propose_context_statement
  neatseo describe request_context_review
  Approve business facts and AI access in the dashboard.

Write, review and publish
  neatseo get_articles
  neatseo get_article --id <article-id>
  neatseo get_review --id <article-id>
  neatseo get_publication --id <article-id>
  neatseo describe review_article
  neatseo describe change_publication
  neatseo config writer set <name> -- <executable> [arguments...]
  neatseo config writer list
  neatseo config writer use <name>
  neatseo config writer remove <name>
  neatseo writer [--watch] [--adapter <name>]
  neatseo writer [--watch] -- <executable> [arguments...]
  Setting a writer makes it active. Only configure a trusted program. Never pass secrets in arguments.

Revise a published article with AI
  neatseo login --scopes publication
  neatseo get_live_pages
  neatseo get_live_pages --json '{"url":"<published-url>"}'
  neatseo describe change_live_page
  neatseo change_live_page --json - < revision.json
  In revision.json, provide a change object with action "rewrite", url,
  the latest head and sha, and your feedback. Set confirm to true inside
  change only with owner approval. The project AI provider may charge for
  the revision. GitHub can merge automatically under your publishing policy.
  Run neatseo get_live_pages to check progress and live verification.

Access
  Select a project in the browser. Sign-in defaults to read. Add only the
  permissions you need with --scopes and a comma-separated list.
${Object.entries(scopes)
  .map(([scope, description]) => "  " + scope.padEnd(15) + description)
  .join("\n")}

Arguments and receipts
  neatseo <operation> [--field value ...] [--json '<object>'] [--out file]
  neatseo get_operation_history --json '{"limit":10}'
  neatseo submit_article --json - < article.json
  Use JSON for nested values and inputs named url. Pass --receipt to print
  the operation receipt to stderr. Use tools, list or describe with --legacy
  for archived operations.

Research, writing and verification can use your project's provider keys.
Review the publishing policy before enabling recurring work or changing GitHub.
The writer sends tasks as JSON on stdin to a trusted tool-free program.
Return the answer on stdout. Submissions resume work. Use --watch to poll.

Set NEATSEO_TOKEN and NEATSEO_URL to use an existing REST access token.
Set NEATSEO_CONFIG_DIR to choose a private session directory.

Exit codes
  0 success, 1 invalid command, 2 invalid request, 3 authentication,
  4 permission, 5 conflict, 6 blocked, 7 temporary failure, 8 unknown outcome.`;

export function loginScopes(input: string | undefined) {
  const requested = new Set(["read", ...(input ?? "read").split(/[, ]+/)]);
  if ([...requested].some((scope) => !supportedScopes.has(scope)))
    throw new CliError(
      "Supported scopes are " + Object.keys(scopes).join(", ") + ".",
    );
  return [...requested].join(" ");
}

const options = {
  url: { type: "string" },
  scopes: { type: "string" },
  "no-open": { type: "boolean" },
  json: { type: "string" },
  out: { type: "string" },
  watch: { type: "boolean" },
  receipt: { type: "boolean" },
  format: { type: "string" },
  file: { type: "string" },
  project: { type: "string" },
  verbose: { type: "boolean" },
  "no-input": { type: "boolean" },
  version: { type: "boolean", short: "v" },
  legacy: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

export function args(argv: string[]) {
  const flags = new Map<string, string | undefined>();
  const local: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      local.push(...argv.slice(i));
      break;
    }
    const match = /^--([A-Za-z][A-Za-z_0-9-]*)(?:=(.*))?$/s.exec(arg);
    const key = match?.[1];
    if (key && seen.has(key))
      throw new CliError("Provide each argument only once.");
    if (key) seen.add(key);
    if (
      !key ||
      (Object.hasOwn(options, key) && !(key === "version" && argv.length > 1))
    ) {
      local.push(arg);
      continue;
    }
    if (flags.has(key)) throw new CliError("Provide each argument only once.");
    const next = argv[i + 1];
    const separate = next !== undefined && !next.startsWith("--");
    flags.set(key, match[2] ?? (separate ? argv[++i] : undefined));
  }
  try {
    return {
      ...parseArgs({ args: local, allowPositionals: true, options }),
      flags,
    };
  } catch {
    throw new CliError(help);
  }
}
