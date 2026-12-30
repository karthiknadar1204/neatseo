import { accessToken, login, logout } from "./oauth";
import {
  CliError,
  origin,
  credentials,
  directory,
  privateFile,
  store,
  type Storage,
} from "./session";
import type { Catalog } from "./operations";

export type Fields = Record<string, unknown>;
export type Flags = Map<string, string | undefined>;
export type Call = (name: string, input: string | null) => Promise<unknown>;
export type Connection = {
  base: string;
  call: Call;
  catalog: () => Promise<Catalog>;
  receipt: () => string | undefined;
  session: Storage;
};
type Profile = {
  projectId: string;
  workspaceId: string;
  name: string;
  origin: string;
  file: string;
};
type Config = { active?: string; output?: string; profiles: Profile[] };
const config = privateFile<Config>(directory, "profiles.json");
export function preferences(): Config {
  const data = config.load() ?? { profiles: [] };
  if (
    !Array.isArray(data.profiles) ||
    data.profiles.some((p) => !/^grant-[a-f0-9-]+\.json$/.test(p.file))
  )
    throw new CliError("Invalid CLI configuration.");
  return data;
}
export function configure(args: string[]) {
  const p = preferences();
  if (args.join(" ") === "list")
    return { output: p.output ?? "table", connections: p.profiles.length };
  if (
    args.length !== 3 ||
    args[0] !== "set" ||
    args[1] !== "output" ||
    !["table", "json", "markdown"].includes(args[2]!)
  )
    throw new CliError(
      "Use config list or config set output table|json|markdown.",
    );
  config.save({ ...p, output: args[2] });
  return { output: args[2] };
}
export function profiles() {
  const p = preferences();
  return p.profiles.map(({ file, ...value }) => ({
    ...value,
    active: p.active === file,
  }));
}
function resolveProfile(
  selector?: string,
  workspace = false,
  server?: string,
  project?: string,
) {
  const p = preferences();
  if (!selector) return p.profiles.find((v) => p.active === v.file);
  const target = server ? origin(server) : undefined;
  const possible = p.profiles.filter(
    (v) =>
      (!target || v.origin === target) &&
      (!workspace || v.workspaceId === selector),
  );
  const id = workspace ? project : selector;
  const exact = possible.filter((v) => v.projectId === id);
  const matches = exact.length
    ? exact
    : possible.filter((v) => !id || v.name === id);
  if (matches.length !== 1)
    throw new CliError(
      matches.length
        ? "Multiple matching projects. Choose a project ID and server.\n" +
            matches
              .map(
                (v) => `neatseo project use ${v.projectId} --url ${v.origin}`,
              )
              .join("\n")
        : "No saved grant matches. Use neatseo login to connect that project.",
    );
  return matches[0];
}
export async function selectProject(
  value: string,
  workspace: boolean,
  url?: string,
  selector?: string,
) {
  if (Bun.env.NEATSEO_TOKEN)
    throw new CliError("Unset NEATSEO_TOKEN before switching local sessions.");
  if (!preferences().profiles.length && store.exists()) {
    const previous = connect({ url });
    const project = object(await previous.call("get_project", "{}"));
    if (
      workspace
        ? project.workspaceId !== value ||
          (selector && ![project.id, project.name].includes(selector))
        : ![project.id, project.name].includes(value)
    )
      throw new CliError(
        "No saved grant matches. Use neatseo login to connect that project.",
      );
    return {
      active: project.id,
      workspace: project.workspaceId,
      origin: previous.base,
    };
  }
  const found = resolveProfile(
    value,
    workspace,
    url ?? Bun.env.NEATSEO_URL,
    selector,
  );
  if (!found) throw new CliError("Select a project first.");
  const connection = connect({ project: found.projectId, url: found.origin });
  const project = object(await connection.call("get_project", "{}"));
  if (project.workspaceId !== found.workspaceId)
    throw new CliError(
      "The project has changed workspaces. Sign in again.",
      4,
      "PROJECT_MISMATCH",
    );
  config.save({ ...preferences(), active: found.file });
  return {
    active: found.projectId,
    workspace: found.workspaceId,
    origin: found.origin,
  };
}
export const serverDefault = () =>
  Bun.env.NEATSEO_URL ?? "http://localhost:3100";
export function baseUrl(explicit?: string) {
  const current = Bun.env.NEATSEO_TOKEN ? undefined : resolveProfile()?.origin;
  return origin(explicit ?? Bun.env.NEATSEO_URL ?? current ?? serverDefault());
}
export function hasSession() {
  return !!Bun.env.NEATSEO_TOKEN || !!resolveProfile() || store.exists();
}
export function object(value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new CliError("Expected a JSON object.");
  return value as Fields;
}
export function connect(
  opts: {
    project?: string;
    url?: string;
    receipt?: boolean;
    verbose?: boolean;
    legacy?: boolean;
  },
  explicit?: Storage,
): Connection {
  const supplied = explicit ? undefined : Bun.env.NEATSEO_TOKEN;
  const active =
    supplied || explicit || (!preferences().profiles.length && store.exists())
      ? undefined
      : resolveProfile(opts.project, false, opts.url ?? Bun.env.NEATSEO_URL);
  const local =
    explicit ?? (active ? credentials(directory, active.file) : store);
  const initial = supplied ? null : local.read();
  const base = origin(initial?.origin ?? serverDefault());
  const requested = opts.url ?? Bun.env.NEATSEO_URL;
  if (
    (requested && origin(requested) !== base) ||
    (active && active.origin !== base)
  )
    throw new CliError("The credential belongs to another origin.");
  let last: string | undefined, mutation: string | undefined, cached: Promise<Catalog> | undefined;
  let checked = false;
  let refreshing: Promise<string> | undefined;
  async function call(name: string, input: string | null): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]*$/.test(name))
      throw new CliError("Invalid operation name.");
    if (!checked && opts.project && name !== "get_project")
      await call("get_project", "{}");
    const current = supplied ? null : local.read();
    if (
      current &&
      (current.origin !== base || current.clientId !== initial?.clientId)
    )
      throw new CliError("The signed-in session changed.");
    const token = current
      ? await (refreshing ??= accessToken(current, local).finally(() => {
          refreshing = undefined;
        }))
      : supplied;
    const path =
      "/api/v1/agent" +
      (input ? "/" + name : opts.legacy ? "?include=legacy" : "");
    if (opts.verbose) console.error(name + " on " + base);
    let response: Response;
    try {
      response = await fetch(base + path, {
        method: input ? "POST" : "GET",
        body: input,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
      });
    } catch {
      throw new CliError(
        "No response. Check the connection and operation history before retrying.",
        8,
        "OUTCOME_UNKNOWN",
      );
    }
    const id = response.headers.get("X-Neatseo-Receipt");
    if (id) {
      last = id;
      if (response.ok && response.headers.get("X-Neatseo-Write") === "true")
        mutation = id;
      if (opts.receipt) console.error("Receipt " + id);
    }
    const data: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const value = (data as { code?: string })?.code;
      const code =
        value && /^[A-Z_]{1,80}$/.test(value) ? value : "REQUEST_FAILED";
      const status = response.status,
        retry = response.headers.get("retry-after");
      const explanation =
        code === "PROVIDER_CREDITS_EXHAUSTED"
          ? "The provider rejected the generation request for insufficient credits. The saved connection is unchanged."
          : code === "VALIDATION_FAILED"
            ? "Provider verification failed. Check the credential and access to the assigned models."
            : status === 409
              ? "Read the latest version before retrying."
              : undefined;
      const parts = [
        `HTTP ${status} ${code}`,
        status === 401 && "Sign in again with neatseo login.",
        code === "INSUFFICIENT_SCOPE" &&
          "Use neatseo login --scopes to request the required permission.",
        status === 429 && retry && `Retry after ${retry} seconds.`,
        explanation,
      ];
      throw new CliError(
        parts.filter(Boolean).join("\n"),
        status === 401
          ? 3
          : status === 403
            ? 4
            : status === 409
              ? 5
              : status === 429 || status >= 500
                ? 7
                : 2,
        code,
      );
    }
    if (data === undefined)
      throw new CliError(
        "Unrecognized response. Check the operation history.",
        8,
        "OUTCOME_UNKNOWN",
      );
    if (name === "get_project" || name === "rename_project") {
      const p = object(data);
      if (
        (active && p.id !== active.projectId) ||
        (name === "get_project" &&
          opts.project &&
          p.id !== opts.project &&
          p.name !== opts.project)
      )
        throw new CliError(
          "This credential belongs to a different project.",
          4,
          "PROJECT_MISMATCH",
        );
      if (active && typeof p.name === "string" && active.name !== p.name) {
        const current = preferences();
        const profile = current.profiles.find((v) => v.file === active.file);
        if (profile) {
          profile.name = p.name;
          config.save(current);
        }
      }
      checked = true;
    }
    return data;
  }
  return {
    base,
    call,
    session: local,
    receipt: () => mutation ?? last,
    catalog: () => (cached ??= call("list", null) as Promise<Catalog>),
  };
}
export async function signIn(
  url: string,
  scopes: string,
  launch: boolean,
  setup?: "workspace" | "project",
  projectId?: string,
) {
  if (Bun.env.NEATSEO_TOKEN)
    throw new CliError("Unset NEATSEO_TOKEN before interactive sign-in.");
  const file = "grant-" + crypto.randomUUID() + ".json",
    target = credentials(directory, file);
  const result = await login(url, scopes, launch, target, "/api/v1", setup);
  try {
    const session = connect({ url }, target);
    const project = object(await session.call("get_project", "{}"));
    if (projectId && projectId !== project.id)
      throw new CliError(
        "Select the requested project in the browser. No session was saved.",
        4,
        "PROJECT_MISMATCH",
      );
    const identity = (await session.call("get_identity", "{}")) as {
      accountId: string;
      name: string;
      scopes: string[];
    };
    const p = preferences();
    const entry: Profile = {
      projectId: String(project.id),
      workspaceId: String(project.workspaceId),
      name: String(project.name),
      origin: url,
      file,
    };
    const old = p.profiles.find(
      (v) => v.projectId === entry.projectId && v.origin === url,
    );
    if (old) {
      const prior = credentials(directory, old.file);
      await logout(prior.read(), prior);
    }
    config.save({
      ...p,
      active: file,
      profiles: [...p.profiles.filter((v) => v !== old), entry],
    });
    return {
      ...result,
      project,
      account: { id: identity.accountId, name: identity.name },
      scopes: identity.scopes,
    };
  } catch (e) {
    await logout(target.read(), target).catch(() => undefined);
    throw e;
  }
}
export async function signOut(connection: Connection) {
  if (Bun.env.NEATSEO_TOKEN)
    throw new CliError(
      "Unset the token environment variable and revoke access in Settings → Developer access.",
    );
  const p = preferences(),
    current = connection.session.read();
  const found = p.profiles.find(
    (v) => credentials(directory, v.file).read().clientId === current.clientId,
  );
  await logout(current, connection.session);
  if (found)
    config.save({
      ...p,
      active: p.active === found.file ? undefined : p.active,
      profiles: p.profiles.filter((v) => v !== found),
    });
  return { connected: false };
}
