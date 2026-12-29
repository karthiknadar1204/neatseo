import { expect, test } from "bun:test";
import {
  connectionActive,
  contextProviders,
  contextScopesAllowed,
  disconnectContext,
  hasDrive,
  readContext,
  startContextConnection,
} from "../src/context-composio";

test("a managed connection needs the project key and each provider's own auth configuration", () => {
  const key = crypto.randomUUID();
  const slack = { COMPOSIO_SLACK_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID() };
  expect(contextProviders({})).toEqual([]);
  expect(contextProviders(slack)).toEqual([]);
  expect(contextProviders({ ...slack, COMPOSIO_API_KEY: key })).toEqual([
    "slack",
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

test("only read-only document and public-channel grants can start a connection", () => {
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
  expect(
    contextScopesAllowed("slack", {
      user_scopes: "channels:history,channels:read",
    }),
  ).toBeTrue();
  expect(
    contextScopesAllowed("slack", {
      scopes: "channels:history,channels:read,im:history",
    }),
  ).toBeFalse();
  expect(
    contextScopesAllowed("slack", {
      scopes: "chat:write",
      user_scopes: "channels:history,channels:read",
    }),
  ).toBeFalse();
  expect(
    contextScopesAllowed("slack", { scopes: "channels:read" }),
  ).toBeFalse();
  expect(contextScopesAllowed("notion", undefined)).toBeTrue();
  expect(
    contextScopesAllowed("notion", { scopes: "insert_content" }),
  ).toBeFalse();
});

test("unsafe callbacks and missing owner bindings are rejected before a remote request", async () => {
  const env = {
    COMPOSIO_API_KEY: crypto.randomUUID(),
    COMPOSIO_SLACK_AUTH_CONFIG_ID: "ac_" + crypto.randomUUID(),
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
      startContextConnection(env, "slack", owner, callback),
    ).rejects.toThrow("Context connection unavailable");
  }
  expect(await connectionActive(env, "slack", "", connection)).toBeFalse();
  await expect(disconnectContext(env, "", connection)).rejects.toThrow(
    "Context connection unavailable",
  );
  await expect(disconnectContext(env, owner, "../invalid")).rejects.toThrow(
    "Context connection unavailable",
  );
  const url = "https://acme.slack.com/archives/CAB0123/p1701234567654321";
  expect(await readContext(env, "slack", url, "", connection)).toEqual({
    status: "invalid",
  });
  expect(await readContext({}, "slack", url, owner, connection)).toEqual({
    status: "retry",
  });
});
