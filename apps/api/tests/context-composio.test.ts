import { expect, test } from "bun:test";
import {
  connectionActive,
  contextProviders,
  contextScopesAllowed,
  disconnectContext,
  hasComments,
  hasDrive,
  readContext,
  startContextConnection,
} from "../src/context-composio";

test("a managed connection needs the project key and each provider's own auth configuration", () => {
  const key = crypto.randomUUID();
  const slack = { COMPOSIO_SLACK_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID() };
  expect(contextProviders({})).toEqual([]);
  expect(contextProviders({ ...slack, COMPOSIO_API_KEY: key })).toEqual([]);
  const docs = {
    ...slack,
    COMPOSIO_GOOGLE_DOCS_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID(),
    COMPOSIO_NOTION_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID(),
  };
  expect(contextProviders(docs)).toEqual([]);
  expect(contextProviders({ ...docs, COMPOSIO_API_KEY: key })).toEqual([
    "notion",
    "google-docs",
  ]);
  expect(
    contextProviders({
      COMPOSIO_API_KEY: key,
      COMPOSIO_GOOGLE_DOCS_AUTH_CONFIG_ID: "../invalid",
      COMPOSIO_NOTION_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID(),
    }),
  ).toEqual(["notion"]);
});

test("Drive tracking requires a separate configuration and an explicit read-only grant", () => {
  const config = "ac_" + crypto.randomUUID();
  const env = { COMPOSIO_GOOGLE_DOCS_AUTH_CONFIG_ID: config };
  expect(hasDrive(env)).toBeFalse();
  expect(
    hasDrive({ ...env, COMPOSIO_GOOGLE_DRIVE_AUTH_CONFIG_ID: " " + config }),
  ).toBeFalse();
  expect(
    hasDrive({
      ...env,
      COMPOSIO_GOOGLE_DRIVE_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID(),
    }),
  ).toBeTrue();
  const docs = ["documents.readonly", "userinfo.email"];
  const grant = {
    scopes: [
      ...docs,
      "https://www.googleapis.com/auth/drive.metadata.readonly",
    ],
  };
  expect(contextScopesAllowed("google-docs", grant)).toBeFalse();
  expect(contextScopesAllowed("google-docs", grant, true)).toBeTrue();
  expect(
    contextScopesAllowed("google-docs", { scopes: docs }, true),
  ).toBeFalse();
  expect(
    contextScopesAllowed(
      "google-docs",
      { scopes: [...grant.scopes, "drive.readonly"] },
      true,
    ),
  ).toBeFalse();
});

test("comments require a separate, explicitly selected Drive read-only grant", () => {
  const docs = crypto.randomUUID();
  const drive = crypto.randomUUID();
  const env = {
    COMPOSIO_GOOGLE_DOCS_AUTH_CONFIG_ID: docs,
    COMPOSIO_GOOGLE_DRIVE_AUTH_CONFIG_ID: drive,
  };
  for (const id of [docs, drive, "", "../invalid"])
    expect(
      hasComments({ ...env, COMPOSIO_GOOGLE_COMMENTS_AUTH_CONFIG_ID: id }),
    ).toBeFalse();
  expect(
    hasComments({
      ...env,
      COMPOSIO_GOOGLE_COMMENTS_AUTH_CONFIG_ID: crypto.randomUUID(),
    }),
  ).toBeTrue();
  const credentials = {
    scopes: [
      "documents.readonly",
      "userinfo.email",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
  };
  expect(
    contextScopesAllowed("google-docs", credentials, true, true),
  ).toBeTrue();
  expect(contextScopesAllowed("google-docs", credentials, true)).toBeFalse();
  expect(
    contextScopesAllowed("google-docs", credentials, false, true),
  ).toBeFalse();
  expect(contextScopesAllowed("notion", undefined, true, true)).toBeFalse();
  for (const extra of [
    "documents",
    "drive",
    "drive.file",
    "drive.metadata.readonly",
  ])
    expect(
      contextScopesAllowed(
        "google-docs",
        { ...credentials, user_scopes: [extra] },
        true,
        true,
      ),
    ).toBeFalse();
});

test("only read-only document grants can start a connection", () => {
  const docs = [
    "https://www.googleapis.com/auth/documents.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
  ];
  expect(contextScopesAllowed("google-docs", { scopes: docs })).toBeTrue();
  expect(
    contextScopesAllowed("google-docs", { scopes: "openid " + docs.join(" ") }),
  ).toBeTrue();
  expect(
    contextScopesAllowed("google-docs", {
      scopes: [...docs, "https://www.googleapis.com/auth/drive"],
    }),
  ).toBeFalse();
  expect(
    contextScopesAllowed("google-docs", {
      scopes: "documents,drive,userinfo.email",
    }),
  ).toBeFalse();
  expect(contextScopesAllowed("google-docs", undefined)).toBeFalse();
  expect(contextScopesAllowed("notion", undefined)).toBeTrue();
  expect(
    contextScopesAllowed("notion", { scopes: "insert_content" }),
  ).toBeFalse();
});

test("unsafe callbacks and missing owner bindings are rejected before a remote request", async () => {
  const env = {
    COMPOSIO_API_KEY: crypto.randomUUID(),
    COMPOSIO_NOTION_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID(),
  };
  const owner = crypto.randomUUID();
  const connection = "ca_" + crypto.randomUUID();
  for (const callback of [
    "http://example.com/callback",
    "https://x@y.example/callback",
    "file:///tmp/return",
    "https://example.com/oauth#grant",
  ]) {
    await expect(
      startContextConnection(env, "notion", owner, callback),
    ).rejects.toThrow("Context connection unavailable");
  }
  expect(await connectionActive(env, "notion", "", connection)).toBeFalse();
  await expect(disconnectContext(env, "", connection)).rejects.toThrow(
    "Context connection unavailable",
  );
  await expect(disconnectContext(env, owner, "../invalid")).rejects.toThrow(
    "Context connection unavailable",
  );
  const url =
    "https://www.notion.so/" + crypto.randomUUID().replaceAll("-", "");
  expect(await readContext(env, "notion", url, "", connection)).toEqual({
    status: "invalid",
  });
  expect(await readContext({}, "notion", url, owner, connection)).toEqual({
    status: "retry",
  });
});
