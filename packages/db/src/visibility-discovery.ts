import { isDeepStrictEqual } from "node:util";
import {
  object,
  visibilityDiscovery,
  type CurrentUser,
  type ModelTask,
  type VisibilityDiscovery,
} from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import { taskRoutes } from "./context-selection";
import type { Database } from "./index";
import { libraryService } from "./library";
import { modelExecution } from "./model-execution";
import { modelExecutions } from "./model-schema";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";
import {
  discoveryOutput,
  type DiscoverySource,
} from "./visibility-discovery-output";
import { assertQuestionDiscovery } from "./visibility-maintenance";
import { targetAllowed, visibilitySignals } from "./visibility-suggestions";

type Purpose = "initial" | "refresh";
type Library = ReturnType<typeof libraryService>;
type Run = typeof modelExecutions.$inferSelect;

const instructions = [
  "Study the public website, approved business information and search demand. Identify real purchase decisions where the company could help.",
  "Return JSON with topics and competitors arrays. Topic fields: name, buyer, intent (each short, under 120 characters), product (best matching product name from products or null), journey (awareness, consideration or decision), source (integer source id), target (integer website source id or null), prompts (array of strings).",
  "Choose 3 to 4 distinct topics grounded in the supplied sources. For each, write 4 to 6 questions real prospective buyers in the supplied market and language would ask an AI assistant. Use different needs, practical tasks and comparisons, not paraphrases. Ask stand-alone questions without name-dropping the company, its products, any competitors, URLs, source references or suggested answers.",
  "Cite one supporting source id per topic. Set target only if a supplied page directly answers that topic. Never make up a URL or disclose source notes.",
  "For refresh, propose only missing topics. Skip existing topics and close variations. Return fewer topics or an empty list if there is no new opportunity.",
  "Suggest up to five real, active direct competitors serving the same audience. Exclude the company and known competitors. Each has name, aliases (unambiguous alternate names only) and domain (primary hostname only, null if unsure). Omit uncertain companies. An empty list is valid.",
].join(" ");

export async function prepareVisibilityDiscovery(
  tx: Tx,
  scope: ProviderScope,
  library: Library,
  purpose: Purpose,
) {
  const { catalog, revision, sets, profile, publicRead } =
    await library.visibilityState(tx);
  const routes = await taskRoutes(tx, scope, ["extractor"]);
  if (!routes.length) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  const { pages, repository, queries, terms, facts, blocked } =
    await visibilitySignals(tx, scope, catalog, routes);
  const sources: DiscoverySource[] = [];
  function add(label: string, text: string, url: string) {
    if (text) sources.push({ label, text, url });
  }
  if (
    publicRead &&
    targetAllowed(catalog, publicRead.finalUrl ?? publicRead.originalUrl)
  )
    add(
      "Website",
      [publicRead.description, publicRead.excerpt, ...publicRead.headings]
        .filter(Boolean)
        .join(" "),
      catalog.url,
    );
  if (profile && !repository)
    add(
      "Website profile",
      [
        profile.short,
        profile.audience,
        ...profile.problems,
        ...profile.offerings,
      ]
        .filter(Boolean)
        .join(" "),
      "",
    );
  for (const page of pages.slice(0, 20))
    add(
      "Website",
      [page.title, page.h1, page.description, ...page.headings]
        .filter(Boolean)
        .join(" ")
        .slice(0, 400),
      page.url,
    );
  for (const text of queries) add("Search Console", text, "");
  for (const text of terms.slice(0, 30)) add("Keyword research", text, "");
  for (const fact of facts.slice(0, 15))
    add("Approved public context", fact.text, "");
  if (!sources.length) add("Business name", catalog.company, "");
  const task: ModelTask = {
    kind: "generate",
    instructions,
    state: {
      feature: "visibility-discovery",
      purpose,
      company: catalog.company,
      website: catalog.url,
      language: catalog.language,
      market: catalog.market,
      products: catalog.products.map((p) => p.name),
      existingTopics:
        purpose === "refresh"
          ? catalog.topics.map((t) => t.name).slice(0, 100)
          : [],
      knownCompetitors: catalog.competitors.map((r) => r.name),
      sources: sources.map((s, id) => ({ id, ...s })),
    },
    format: "json",
    maxOutputTokens: 3600,
    search: false,
  };
  return { catalog, revision, sets, sources, blocked, task };
}

async function readDiscovery(
  tx: Tx,
  scope: ProviderScope,
  library: Library,
  run: Run,
): Promise<VisibilityDiscovery | null> {
  const { state } = run.task;
  const text = run.attempts.at(-1)?.text;
  if (
    run.role !== "extractor" ||
    run.status !== "completed" ||
    !text ||
    !object(state) ||
    state.feature !== "visibility-discovery" ||
    (state.purpose !== "initial" && state.purpose !== "refresh")
  )
    return null;
  const { catalog, revision, sets, sources, blocked, task } =
    await prepareVisibilityDiscovery(tx, scope, library, state.purpose);
  if (!isDeepStrictEqual(task.state, state)) return null;
  const existing = await library.reportQuestions(tx, undefined);
  const proposed = discoveryOutput(
    JSON.parse(text),
    catalog,
    sources,
    existing,
    blocked,
    state.purpose,
  );
  return visibilityDiscovery.parse({ catalog, revision, sets, ...proposed });
}

export function loadVisibilityDiscovery(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  requestKey: string,
) {
  const { workspaceId, projectId } = scope;
  const library = libraryService(database, actor, workspaceId, projectId);
  return spendingAccess(
    database,
    actor,
    workspaceId,
    projectId,
  )("spend.read", async (tx) => {
    const [run] = await tx
      .select()
      .from(modelExecutions)
      .where(
        and(
          matches(scope, modelExecutions),
          eq(modelExecutions.requesterId, actor.id),
          eq(modelExecutions.requestKey, requestKey),
        ),
      );
    return run ? readDiscovery(tx, scope, library, run) : null;
  });
}

export async function discoverVisibility(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vaultKey: string | undefined,
  requestKey: string,
  purpose: Purpose,
  scheduleId?: string,
) {
  const { workspaceId, projectId } = scope;
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const library = libraryService(database, actor, workspaceId, projectId);
  const { task, revision } = await access("spend.read", (tx) =>
    prepareVisibilityDiscovery(tx, scope, library, purpose),
  );
  const run = await modelExecution(database, actor, scope, vaultKey).guardedRun(
    "extractor",
    task,
    requestKey,
    async (tx) => {
      const current = await prepareVisibilityDiscovery(
        tx,
        scope,
        library,
        purpose,
      );
      if (
        current.revision !== revision ||
        !isDeepStrictEqual(current.task, task)
      )
        throw new WorkspaceError(409, "STALE_REVISION");
      if (scheduleId)
        await assertQuestionDiscovery(
          tx,
          scope,
          actor.id,
          scheduleId,
          requestKey,
        );
    },
  );
  if (run.status === "running")
    throw new WorkspaceError(409, "DISCOVERY_RUNNING");
  if (run.status === "uncertain")
    throw new WorkspaceError(409, "DISCOVERY_UNCERTAIN");
  if (run.status === "failed")
    throw new WorkspaceError(409, "DISCOVERY_FAILED");
  const discovery = await access("spend.read", (tx) =>
    readDiscovery(tx, scope, library, run),
  );
  if (!discovery || discovery.revision !== revision)
    throw new WorkspaceError(409, "STALE_REVISION");
  return discovery;
}
