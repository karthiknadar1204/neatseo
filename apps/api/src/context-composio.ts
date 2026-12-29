import { Composio } from "@composio/core";
import {
  object,
  type ContextProvider,
  type ContextRead,
} from "@repo/contracts";
import {
  checkedContextPayload,
  contextReadFailure,
  ReadError,
  contextLocation,
  readContextLocation,
  type ReadOptions,
} from "./context-readers";

type Env = Record<string, string | undefined>;
const providers: ContextProvider[] = ["slack", "notion", "google-docs"];
const config = {
  slack: {
    key: "COMPOSIO_SLACK_AUTH_CONFIG_ID",
    toolkit: "slack",
    hosts: ["slack.com"],
  },
  notion: {
    key: "COMPOSIO_NOTION_AUTH_CONFIG_ID",
    toolkit: "notion",
    hosts: ["api.notion.com"],
  },
  "google-docs": {
    key: "COMPOSIO_GOOGLE_DOCS_AUTH_CONFIG_ID",
    toolkit: "googledocs",
    hosts: ["docs.googleapis.com", "openidconnect.googleapis.com"],
  },
};
const identifier = /^[\w-]{1,200}$/;
const driveKey = "COMPOSIO_GOOGLE_DRIVE_AUTH_CONFIG_ID";
export function hasDrive(env: Env) {
  return (
    identifier.test(env[driveKey]?.trim() ?? "") &&
    env[driveKey]?.trim() !== env[config["google-docs"].key]?.trim()
  );
}
const unavailable = () => new Error("Context connection unavailable");

export function contextProviders(env: Env): ContextProvider[] {
  if (!env.COMPOSIO_API_KEY?.trim()) return [];
  return providers.filter((p) =>
    identifier.test(env[config[p].key]?.trim() ?? ""),
  );
}

function sdk(env: Env) {
  const apiKey = env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) throw unavailable();
  return new Composio({
    apiKey,
    baseURL: "https://backend.composio.dev",
    allowTracking: false,
    disableVersionCheck: true,
    logLevel: "silent",
  });
}

export function contextScopesAllowed(
  provider: ContextProvider,
  credentials: Record<string, unknown> | undefined,
  drive?: boolean,
) {
  const scopes = [credentials?.scopes, credentials?.user_scopes]
    .flat()
    .flatMap((value) =>
      typeof value === "string" ? value.split(/[,\s]+/) : [],
    )
    .filter(Boolean);
  if (provider === "notion") return scopes.length === 0;
  if (provider === "slack") {
    const required = ["channels:read", "channels:history"];
    return (
      required.every((scope) => scopes.includes(scope)) &&
      scopes.every((scope) => required.includes(scope))
    );
  }
  const google = scopes.map((scope) =>
    scope.replace(/^https:\/\/www\.googleapis\.com\/auth\//, ""),
  );
  return (
    google.includes("drive.metadata.readonly") === !!drive &&
    google.includes("documents.readonly") &&
    (google.includes("userinfo.email") || google.includes("email")) &&
    google.every((s) =>
      [
        "documents.readonly",
        "drive.metadata.readonly",
        "userinfo.email",
        "email",
        "openid",
      ].includes(s),
    )
  );
}

async function authorizedConfig(
  client: Composio,
  env: Env,
  provider: ContextProvider,
  signal: AbortSignal,
  drive?: boolean,
) {
  if (drive && (provider !== "google-docs" || !hasDrive(env))) return null;
  const id = env[drive ? driveKey : config[provider].key]?.trim();
  if (!id || !identifier.test(id)) return null;
  const auth = await client.authConfigs.get(id, { signal });
  if (
    auth.status !== "ENABLED" ||
    auth.id !== id ||
    auth.authScheme !== "OAUTH2" ||
    (provider === "notion" && auth.isComposioManaged !== false) ||
    auth.toolkit.slug.toLowerCase() !== config[provider].toolkit ||
    !contextScopesAllowed(provider, auth.credentials, drive)
  )
    return null;
  return id;
}

export async function startContextConnection(
  env: Env,
  provider: ContextProvider,
  userId: string,
  callbackUrl: string,
  drive?: boolean,
): Promise<{ url: string; accountId: string }> {
  try {
    const callback = URL.parse(callbackUrl);
    if (
      !callback ||
      callback.username ||
      callback.password ||
      callback.hash ||
      !userId.trim() ||
      !(
        callback.protocol === "https:" ||
        (callback.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname))
      )
    )
      throw unavailable();
    const signal = AbortSignal.timeout(15_000);
    const client = sdk(env);
    const id = await authorizedConfig(client, env, provider, signal, drive);
    if (!id) throw unavailable();
    const request = await client.connectedAccounts.link(
      userId,
      id,
      { callbackUrl },
      { signal },
    );
    const url = URL.parse(request.redirectUrl ?? "");
    if (
      !url ||
      url.origin !== "https://connect.composio.dev" ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/link/") ||
      !identifier.test(request.id)
    )
      throw unavailable();
    return { url: url.href, accountId: request.id };
  } catch {
    throw unavailable();
  }
}

async function ownedAccount(
  client: Composio,
  userId: string,
  accountId: string,
  signal: AbortSignal,
) {
  if (!userId.trim() || !identifier.test(accountId)) return;
  const result = await client.connectedAccounts.list(
    { userIds: [userId], accountType: "PRIVATE" },
    { signal },
  );
  return result.items.find(
    (item) =>
      item.id === accountId && item.experimental?.accountType !== "SHARED",
  );
}

async function active(
  client: Composio,
  env: Env,
  provider: ContextProvider,
  userId: string,
  accountId: string,
  signal: AbortSignal,
  drive?: boolean,
) {
  const item = await ownedAccount(client, userId, accountId, signal);
  if (
    !item ||
    item.status !== "ACTIVE" ||
    item.isDisabled ||
    item.authConfig.isDisabled ||
    item.toolkit.slug.toLowerCase() !== config[provider].toolkit
  )
    return false;
  return (
    item.authConfig.id ===
    (await authorizedConfig(client, env, provider, signal, drive))
  );
}

export async function connectionActive(
  env: Env,
  provider: ContextProvider,
  userId: string,
  accountId: string,
  drive?: boolean,
): Promise<boolean> {
  try {
    return await active(
      sdk(env),
      env,
      provider,
      userId,
      accountId,
      AbortSignal.timeout(15_000),
      drive,
    );
  } catch {
    return false;
  }
}

export async function disconnectContext(
  env: Env,
  userId: string,
  accountId: string,
): Promise<void> {
  try {
    const client = sdk(env);
    const signal = AbortSignal.timeout(15_000);
    const item = await ownedAccount(client, userId, accountId, signal);
    if (
      !item ||
      !providers.some(
        (p) =>
          item.toolkit.slug.toLowerCase() === config[p].toolkit &&
          (env[config[p].key]?.trim() === item.authConfig.id ||
            (p === "google-docs" &&
              env[driveKey]?.trim() === item.authConfig.id)),
      )
    )
      throw unavailable();
    const { success } = await client.connectedAccounts.delete(item.id, {
      signal,
    });
    if (!success) throw unavailable();
  } catch {
    throw unavailable();
  }
}

export async function readContext(
  env: Env,
  provider: ContextProvider,
  url: string,
  userId: string,
  accountId: string,
  options?: ReadOptions,
): Promise<ContextRead> {
  const location = contextLocation(provider, url);
  if (!location || !userId.trim() || !identifier.test(accountId))
    return { status: "invalid" };
  let requests = 0;
  let revision = "";
  try {
    const client = sdk(env);
    const signal = AbortSignal.timeout(95_000);
    if (
      !(await active(
        client,
        env,
        provider,
        userId,
        accountId,
        signal,
        options?.drive,
      ))
    )
      return { status: "denied" };
    const snapshot = await readContextLocation(
      location,
      async (endpoint, body) => {
        const target = new URL(endpoint);
        const googleDrive =
          provider === "google-docs" &&
          options?.drive &&
          target.host === "www.googleapis.com" &&
          (target.pathname === "/drive/v3/changes" ||
            target.pathname === "/drive/v3/changes/startPageToken" ||
            (location.provider === "google-docs" &&
              target.pathname === "/drive/v3/files/" + location.id));
        const query =
          provider === "notion" &&
          /^\/v1\/data_sources\/[a-fA-F0-9-]+\/query$/.test(target.pathname);
        if (
          target.protocol !== "https:" ||
          target.username ||
          target.password ||
          (body && !query) ||
          (!googleDrive && !config[provider].hosts.includes(target.host))
        )
          throw unavailable();
        const parameters = Array.from(target.searchParams, ([name, value]) => ({
          in: "query" as const,
          name,
          value,
        }));
        const list =
          provider === "slack"
            ? [
                "/api/conversations.history",
                "/api/conversations.replies",
              ].includes(target.pathname)
            : provider === "notion"
              ? target.searchParams.has("page_size") || query
              : googleDrive && target.pathname === "/drive/v3/changes";
        const version = list ? revision || location.url : null;
        const checkpoint = await options?.pages?.read(endpoint, body, version);
        if (checkpoint?.page !== undefined) return checkpoint.page;
        if (!options?.pages) requests++;
        const result = await client.tools
          .proxyExecute(
            {
              connectedAccountId: accountId,
              userId,
              endpoint: target.origin + target.pathname,
              method:
                endpoint === "https://slack.com/api/auth.test" || query
                  ? "POST"
                  : "GET",
              body,
              parameters:
                provider === "notion"
                  ? [
                      ...parameters,
                      {
                        in: "header",
                        name: "Notion-Version",
                        value: "2025-09-03",
                      },
                    ]
                  : parameters,
            },
            { signal },
          )
          .catch((error: unknown) => {
            if (
              object(error) &&
              (error.status === 429 || error.status === 402)
            ) {
              const raw =
                error.headers instanceof Headers
                  ? error.headers.get("retry-after")
                  : object(error.headers)
                    ? error.headers["retry-after"]
                    : null;
              throw new ReadError(
                contextReadFailure(
                  429,
                  "quota",
                  typeof raw === "string" ? raw : null,
                ),
              );
            }
            throw error;
          });
        if (
          (result.status === 404 || result.status === 410) &&
          ["/v1/userinfo", "/v1/users/me", "/api/auth.test"].includes(
            target.pathname,
          )
        )
          throw unavailable();
        const headers = new Headers(result.headers);
        const data = checkedContextPayload(
          result.status,
          result.data,
          headers.get("retry-after"),
        );
        if (
          provider === "notion" &&
          !list &&
          object(data) &&
          typeof data.last_edited_time === "string"
        )
          revision += data.last_edited_time;
        if (checkpoint?.id) {
          const selected =
            googleDrive &&
            object(data) &&
            Array.isArray(data.changes) &&
            location.provider === "google-docs"
              ? {
                  ...data,
                  changes: data.changes.filter(
                    (c: unknown) => object(c) && c.fileId === location.id,
                  ),
                }
              : data;
          await options?.pages?.save(checkpoint.id, selected);
        }
        return data;
      },
      options ?? {},
    );
    return requests ? { ...snapshot, requests } : snapshot;
  } catch {
    return requests ? { status: "retry", requests } : { status: "retry" };
  }
}
