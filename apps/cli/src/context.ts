import type {
  ContextFact,
  ContextProvider,
  ContextSource,
  ContextPreview,
} from "@repo/contracts";
import {
  client,
  fields,
  integer,
  requireValue,
  select,
  watch,
  type Call,
  type Client,
  type Fields,
} from "./editorial-common";
import { CliError } from "./session";

export const contextCommands: Record<string, string> = {
  "context connect":
    "Choose notion or google-docs, review accounts and continue consent in the browser",
  "context add":
    "Preview <url> --source <id>, then review and repeat with --proof <proof> --confirm",
  "context sources": "get_context_sources",
  "context status": "get_context_source",
  "context sync": "change_context_source",
  "context pause": "change_context_source",
  "context resume": "change_context_source",
  "context disconnect": "disconnect_context_source",
  "context search": "get_context_facts",
  "context facts": "get_context_facts",
  "context disputes": "get_context_facts",
  "context history": "get_context_activity",
  "context trace": "get_context_trace",
  "context evidence":
    "Read a fact by version ID or preview a brief with --topic <text>",
  "context affected-pages": "get_context_fact",
  "context propose": "propose_context_statement",
  "context review":
    "Request review with --reason, or inspect a decision by version ID",
};
const controls = ["watch", "timeout"];
const changes = ["confirm", "dryRun"];
const paging = ["offset", "limit"];
const filters = [...paging, "sourceId", "documentId", "status", "from", "to"];
function inputs(flags: Map<string, string | undefined>, input: Fields) {
  const rest = new Map(flags);
  const v = { ...input };
  for (const flag of ["descendants", "confirm-charges"]) {
    if (!flags.has(flag)) continue;
    const key = flag === "confirm-charges" ? "confirmCharges" : flag;
    const value = flags.get(flag);
    if (
      Object.hasOwn(v, key) ||
      (value !== undefined && value !== "true" && value !== "false")
    )
      throw new CliError("Provide --" + flag + " once with true or false.");
    v[key] = value !== "false";
    rest.delete(flag);
  }
  const result = fields(rest, v);
  for (const k of paging)
    if (result[k] !== undefined) result[k] = integer(result[k], k);
  return result;
}
function browser(base: string, path: string) {
  const target = new URL(path, base);
  if (
    target.origin !== new URL(base).origin ||
    target.pathname !== "/settings/business-context"
  )
    throw new CliError("Unexpected consent URL.");
  return target.href;
}
type Accounts = {
  provider: ContextProvider;
  dashboard: string;
  configured: boolean;
  connections: { sourceId: string; account: string; scope: string }[];
};
async function connect(api: Client, v: Fields, base: string) {
  select(v, ["provider", ...controls]);
  if (v.provider !== "notion" && v.provider !== "google-docs")
    throw new CliError(
      "Use context connect notion or context connect google-docs.",
    );
  const read = () =>
    api.get<Accounts>("get_context_connections", { provider: v.provider });
  const state = await read();
  const url = browser(base, state.dashboard);
  if (v.watch === true && state.configured) {
    console.error("Continue in the browser at " + url);
    return watch(
      read,
      (current) =>
        current.connections.some(
          (c) => !state.connections.some((p) => p.sourceId === c.sourceId),
        ),
      true,
      v.timeout,
    );
  }
  return {
    ...state,
    continueAt: url,
    next: state.connections.length
      ? "Use neatseo context add <url> --source <sourceId> to preview another link."
      : state.configured
        ? "Open the link, authorize the provider and save your first link. Check neatseo context sources."
        : "The server needs a read-only provider connection.",
  };
}
async function add(api: Client, v: Fields) {
  select(v, ["sourceId", "url", "descendants", "proof", ...changes]);
  const selected = {
    sourceId: requireValue(v.sourceId, "--source <id> from context connect"),
    url: requireValue(v.url, "the document link"),
    descendants: v.descendants,
  };
  try {
    if (api.confirmed) {
      const proof = requireValue(v.proof, "--proof from the reviewed preview");
      return await api.get("add_context_source", {
        ...selected,
        proof,
        confirm: true,
      });
    }
    const preview = await api.get<ContextPreview["items"][number]>(
      "preview_context_source",
      selected,
    );
    return {
      dryRun: true,
      ...preview,
      next:
        preview.status === "ok"
          ? "Review this private preview. Repeat with --proof <proof> --confirm within ten minutes. Model access stays off."
          : "Check the link, account permissions and source list before retrying.",
    };
  } catch (error) {
    if (error instanceof CliError && error.status === 4)
      throw new CliError(
        "Adding links requires the connection owner and neatseo login --scopes context,sources,setup.",
        4,
        error.code,
      );
    throw error;
  }
}
type SourceState = { source: ContextSource; dashboard: string };
async function source(api: Client, v: Fields, action: string, base: string) {
  if (action === "status" && !v.id && !v.watch) {
    select(v, paging);
    return api.get("get_context_sources", v);
  }
  const id = requireValue(v.id, "a source ID");
  const read = async () => {
    const state = await api.get<SourceState>("get_context_source", { id });
    return { ...state, manageAccess: browser(base, state.dashboard) };
  };
  const status = () =>
    watch(read, (s) => s.source.status !== "syncing", v.watch, v.timeout);
  if (action === "status") {
    select(v, ["id", ...controls]);
    return status();
  }
  if (action === "disconnect") {
    select(v, ["id", ...changes]);
    return api.mutate(
      "disconnect_context_source",
      { id, confirm: true },
      "Remove this source and its evidence. Dependent articles may need review.",
    );
  }
  select(v, [
    "id",
    ...changes,
    ...(action === "sync" ? ["operationId"] : []),
    ...(action === "pause" ? [] : ["confirmCharges", ...controls]),
  ]);
  const operationId =
    action === "sync" ? (v.operationId ?? crypto.randomUUID()) : undefined;
  const impact =
    action === "pause"
      ? "Stop scheduled syncs for this source."
      : "A previously authorized model may incur charges. Pass --confirm-charges to permit this.";
  const readback = await api.mutate(
    "change_context_source",
    { id, action, operationId, confirmCharges: v.confirmCharges },
    impact,
    {},
    operationId
      ? "Review the request and repeat with --operation-id " +
          operationId +
          " --confirm. Reuse that ID on retries."
      : undefined,
  );
  if (!api.confirmed || !v.watch) return readback;
  return { accepted: readback, result: await status() };
}
type FactState = ContextFact & { selectedVersion: string; review?: string };
async function fact(api: Client, v: Fields, action: string, base: string) {
  const id = requireValue(v.id, "a fact version ID");
  if (action === "review" && v.reason !== undefined) {
    select(v, ["id", "reason", ...changes]);
    const result = (await api.mutate(
      "request_context_review",
      { id, reason: requireValue(v.reason, "--reason") },
      "Request an owner decision for this exact version.",
    )) as { review?: string };
    return result.review
      ? { ...result, continueAt: browser(base, result.review) }
      : result;
  }
  select(v, action === "review" ? ["id", ...controls] : ["id"]);
  const read = async () => {
    const state = await api.get<FactState>("get_context_fact", { id });
    return {
      ...state,
      ...(state.review && { continueAt: browser(base, state.review) }),
    };
  };
  const state = await read();
  if (action === "review" && v.watch && state.continueAt) {
    console.error("Review the proposal in the browser at " + state.continueAt);
    return watch(
      read,
      (s) => s.id !== state.id || s.status !== state.status,
      true,
      v.timeout,
    );
  }
  if (action === "affected-pages")
    return { id: state.id, selectedVersion: id, articles: state.articles };
  return state;
}
export async function context(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  base: string,
): Promise<unknown> {
  const [, action, ...extra] = path;
  if (!action || !Object.hasOwn(contextCommands, "context " + action))
    throw new CliError("Use neatseo help context.");
  const v = inputs(flags, input);
  const api = client(call, v);
  if (v.source !== undefined) {
    if (v.sourceId !== undefined)
      throw new CliError("Provide a single source ID.");
    v.sourceId = v.source;
    delete v.source;
  }
  if (extra.length) {
    const key =
      action === "connect"
        ? "provider"
        : action === "add"
          ? "url"
          : action === "search"
            ? "query"
            : "id";
    if (v[key] !== undefined || (extra.length > 1 && key !== "query"))
      throw new CliError("Provide " + key + " only once.");
    v[key] = extra.join(" ");
  }
  if (action === "connect") return connect(api, v, base);
  if (action === "add") return add(api, v);
  if (action === "sources") {
    select(v, paging);
    return api.get("get_context_sources", v);
  }
  if (["status", "sync", "pause", "resume", "disconnect"].includes(action))
    return source(api, v, action, base);
  if (action === "trace") {
    select(v, ["id"]);
    return api.get("get_context_trace", {
      id: requireValue(v.id, "an event ID"),
    });
  }
  if (action === "history") {
    select(v, [...filters, "factId", "id"]);
    if (v.id !== undefined && v.factId !== undefined)
      throw new CliError("Provide a single fact ID.");
    const { id, ...rest } = v;
    return api.get("get_context_activity", { ...rest, factId: id ?? v.factId });
  }
  if (action === "evidence" && v.topic !== undefined) {
    select(v, ["topic", "country", "language", "publishAt", ...paging]);
    return api.get("preview_context_evidence", v);
  }
  if (action === "propose") {
    select(v, ["text", "reason", "id", ...changes]);
    const result = (await api.mutate(
      "propose_context_statement",
      {
        text: requireValue(v.text, "--text"),
        reason: requireValue(v.reason, "--reason"),
        id: v.id,
      },
      "Submit a statement or correction for owner review.",
    )) as { review?: string };
    return result.review
      ? { ...result, continueAt: browser(base, result.review) }
      : result;
  }
  if (
    ["affected-pages", "review", "evidence"].includes(action) ||
    (action === "facts" && v.id !== undefined)
  )
    return fact(api, v, action, base);
  select(v, [...filters, "query", "product", "market"]);
  if (action === "search") v.query = requireValue(v.query, "a search query");
  if (action === "disputes") {
    if (v.status)
      throw new CliError("Use context facts to select a different status.");
    v.status = "disputed";
  }
  return api.get("get_context_facts", v);
}
