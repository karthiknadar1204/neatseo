import { isDeepStrictEqual } from "node:util";
import { CliError } from "./session";
import {
  type Client,
  type Fields,
  integer,
  jsonObject,
  requireValue,
  select,
  version,
} from "./editorial-common";

type Connection = {
  id: string;
  supplier: string;
  version: number;
  masked: string;
  status: string;
};
type Routing = {
  connections: Connection[];
  models: {
    version: number;
    roles: Fields;
    effective: Fields;
    catalogue: Fields[];
    missingRoles: string[];
    labels: Fields;
  };
};

export const preferenceCommands: Record<string, string> = {
  "providers list": "get_provider_connections",
  "providers connect": "add_provider_key",
  "providers rotate": "rotate_provider_key",
  "providers verify": "verify_provider_key",
  "providers remove": "remove_provider_key",
  "models list": "get_provider_connections",
  "models roles": "get_provider_connections",
  "models configure": "set_model_routes",
  "settings show": "get_project_preferences",
  "settings writing": "update_writer_preferences",
  "settings design": "update_writer_preferences",
  "settings editorial": "update_editorial_preferences",
  "settings publishing": "update_release_preferences",
};
async function secret() {
  if (process.stdin.isTTY)
    throw new CliError(
      "Pipe a key from a password manager to --key-stdin. Never put it in a command.",
    );
  const reader = Bun.stdin.stream().getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 514)
        throw new CliError("The credential exceeds the provider limit.");
      chunks.push(value);
    }
    const key = Buffer.concat(chunks)
      .toString()
      .replace(/\r?\n$/, "");
    if (!/^[!-~]{16,512}$/.test(key))
      throw new CliError("Expected one provider credential on standard input.");
    return key;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
function difference(current: Fields, changes: Fields) {
  return Object.entries(changes).flatMap(([field, after]) =>
    isDeepStrictEqual(current[field], after)
      ? []
      : [{ field, before: current[field] ?? null, after }],
  );
}
function affected(models: Routing["models"], connection: Connection) {
  return Object.entries(models.effective)
    .filter(
      ([, route]) =>
        route &&
        ["primary", "fallback"].some(
          (which) =>
            (jsonObject(route)[which] as { connectionId?: string } | null)
              ?.connectionId === connection.id,
        ),
    )
    .map(([role]) => role);
}

async function provider(
  api: Client,
  action: string,
  ref: string | undefined,
  v: Fields,
) {
  const { connections, models } = await api.get<Routing>(
    "get_provider_connections",
  );
  if (action === "list") {
    select(v, []);
    return connections.map((c) => ({ ...c, roles: affected(models, c) }));
  }
  const inserting = action === "connect";
  const keyRequired = inserting || action === "rotate";
  select(v, [
    "confirm",
    "dryRun",
    ...(keyRequired ? ["keyStdin"] : []),
    ...(!inserting ? ["expected"] : []),
    ...(["verify", "rotate"].includes(action) ? ["targetId"] : []),
  ]);
  const selected = requireValue(
    ref,
    inserting ? "a supplier" : "a connection ID or supplier",
  );
  const candidates = connections.filter(
    (item) =>
      item.status !== "revoked" &&
      (item.id === selected || item.supplier === selected),
  );
  if (!inserting && candidates.length !== 1)
    throw new CliError(
      "Choose a single active connection ID from neatseo providers list.",
    );
  if (inserting && candidates.length)
    throw new CliError(
      "This supplier is already connected. Use providers rotate with its ID.",
    );
  const connection = candidates[0];
  const expected =
    connection && integer(v.expected ?? connection.version, "expected");
  if (
    connection &&
    (connection.version !== expected ||
      (api.confirmed && v.expected === undefined))
  )
    throw new CliError(
      "Check providers list and supply --expected " +
        connection.version +
        " for the connection you reviewed.",
    );
  const operation = preferenceCommands["providers " + action]!;
  const body = connection
    ? {
        id: connection.id,
        version: connection.version,
        ...(v.targetId ? { targetId: v.targetId } : {}),
      }
    : { supplier: selected };
  if (!api.confirmed)
    return {
      dryRun: true,
      operation,
      ...body,
      roles: connection ? affected(models, connection) : [],
      impact:
        action === "remove"
          ? "Revocation blocks jobs using this connection."
          : inserting
            ? "Add an unverified key. Verify it separately before use."
            : "Verification can use provider credits and resume eligible setup work. Rotation changes future jobs.",
      next:
        "Repeat with --confirm" +
        (expected ? " --expected " + expected : "") +
        (keyRequired
          ? " --key-stdin. Pipe the key directly from your password manager. For DataForSEO, use login:password."
          : ""),
    };
  if (keyRequired && v.keyStdin !== true)
    throw new CliError(
      "Use --key-stdin and pipe the credential from your password manager.",
    );
  return api.get(operation, {
    ...body,
    confirm: true,
    ...(keyRequired ? { key: await secret() } : {}),
  });
}

async function models(api: Client, action: string, v: Fields) {
  const { models } = await api.get<Routing>("get_provider_connections");
  if (action === "list") {
    select(v, []);
    return models.catalogue;
  }
  if (action === "roles") {
    select(v, []);
    const { catalogue: _catalogue, ...routing } = models;
    return routing;
  }
  select(v, ["roles", "confirm", "expected", "dryRun"]);
  const patch = jsonObject(v.roles);
  const expected = integer(v.expected ?? models.version, "expected");
  if (
    expected !== models.version ||
    (api.confirmed && v.expected === undefined)
  )
    throw new CliError(
      "Review models roles and pass --expected " + models.version + ".",
    );
  const roles: Fields = { ...models.roles };
  for (const [role, selection] of Object.entries(patch)) {
    if (!Object.hasOwn(models.labels, role))
      throw new CliError("Choose roles from neatseo models roles.");
    if (selection === null) delete roles[role];
    else roles[role] = jsonObject(selection);
  }
  return api.mutate(
    "set_model_routes",
    { settings: { version: expected, roles }, confirm: true },
    "Changes future provider routing. A waiting profile may resume.",
    { diff: difference(models.roles, patch), expected },
    "Review and repeat with --expected " + expected + " --confirm.",
  );
}

type Preferences = {
  editorial: Fields;
  writer: Fields;
  publishing: Fields | null;
  versions: Record<string, string>;
};
const settingsFields: Record<string, string[]> = {
  writing: [
    "mode",
    "delegate",
    "requireSources",
    "internalLinks",
    "latinSlugs",
  ],
  design: ["coverBrief", "coverPalette", "figureBrief", "maxFigures"],
  editorial: [
    "author",
    "houseRules",
    "review",
    "disabledTypes",
    "disabledBlocks",
  ],
  publishing: ["mode", "mergeIdeaIds"],
};
const modes = {
  immediate: "Call the model as each step becomes ready.",
  batch:
    "Submit supported tasks for later collection. Other tasks can still use immediate calls.",
  agent:
    "Send selected roles to an external writer. Other model and search tasks can still incur provider charges.",
};
async function settings(api: Client, action: string, v: Fields) {
  const prefs = await api.get<Preferences>("get_project_preferences");
  if (action === "show") {
    select(v, []);
    return { ...prefs, modes };
  }
  const key =
    action === "writing" || action === "design"
      ? "writer"
      : (action as "editorial" | "publishing");
  const allowed = settingsFields[action]!;
  const old = prefs[key];
  const { expected, confirm: _confirm, dryRun: _dryRun, ...patch } = v;
  select(patch, allowed);
  const saved = prefs.versions[key];
  if (!Object.keys(patch).length)
    return {
      section: action,
      expected: saved,
      values:
        old && Object.fromEntries(allowed.map((k) => [k, old[k] ?? null])),
      ...(action === "writing" ? { modes } : {}),
    };
  if (!old)
    throw new CliError(
      "Finish GitHub publishing setup before changing the release policy.",
    );
  const guard = version(saved, expected, "expected", api.confirmed);
  if (
    action === "publishing" &&
    patch.mode &&
    patch.mode !== "request" &&
    old.mergeIdeaIds
  )
    patch.mergeIdeaIds = null;
  const diff = difference(old, patch);
  if (!diff.length) return { changed: false, section: action };
  const merged = { ...old, ...patch };
  for (const [field, val] of Object.entries(merged))
    if (val === null) delete merged[field];
  if (
    action === "writing" &&
    patch.mode !== undefined &&
    patch.mode !== "agent"
  )
    merged.delegate = [];
  const change =
    key === "writer"
      ? { settings: merged }
      : key === "publishing"
        ? { mode: merged.mode, mergeIdeaIds: merged.mergeIdeaIds }
        : { changes: patch };
  return api.mutate(
    preferenceCommands["settings " + action]!,
    { expected: guard, confirm: true, ...change },
    key === "publishing"
      ? "Changes future GitHub actions, including automated publication."
      : "Applies to future drafts. Existing drafts keep their settings.",
    { diff, expected: guard },
    "Review and repeat with --expected " + guard + " --confirm.",
  );
}
export function preferencesCommand(
  api: Client,
  group: string,
  action: string,
  ref: string | undefined,
  v: Fields,
) {
  if (group === "providers") return provider(api, action, ref, v);
  if (group === "models") return models(api, action, v);
  return settings(api, action, v);
}
