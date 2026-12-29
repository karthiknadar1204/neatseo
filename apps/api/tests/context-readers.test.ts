import { expect, test } from "bun:test";
import {
  contextLocation,
  contextReadFailure,
  contextText,
  notionFeedback,
  notionBatch,
  notionBlock,
} from "../src/context-readers";
import { readContext } from "../src/context-composio";

test("unresolved comments and replies retain distinct stable identities and remain feedback", () => {
  const page = crypto.randomUUID();
  const discussion = crypto.randomUUID();
  const first = {
    object: "comment",
    id: crypto.randomUUID(),
    parent: { type: "page_id", page_id: page },
    discussion_id: discussion,
    rich_text: [{ plain_text: "Launch on " }, { plain_text: "Friday?" }],
  };
  const reply = {
    ...first,
    id: crypto.randomUUID(),
    rich_text: [{ plain_text: "Only for beta testers." }],
  };
  const [a, b] = notionFeedback(page, [first, reply, reply]);
  expect(a).toEqual({
    location: [page, discussion, first.id].join("/").replaceAll("-", ""),
    text: "Launch on Friday?",
    kind: "feedback",
  });
  expect(b).toEqual({
    location: [page, discussion, reply.id].join("/").replaceAll("-", ""),
    text: "Only for beta testers.",
    kind: "feedback",
  });
  expect(
    notionFeedback(page, [{ ...reply, original_content_deleted: true }]),
  ).toEqual([]);
  expect(
    notionFeedback(page, [{ ...first, rich_text: reply.rich_text }])[0]
      ?.location,
  ).toEqual(a?.location);
  expect(() =>
    notionFeedback(page, [first, { ...first, rich_text: reply.rich_text }]),
  ).toThrow("Incomplete Notion page");
});

test("Notion block replies must belong to the requested location and include all content fields", () => {
  const block = crypto.randomUUID();
  const item = {
    object: "comment",
    id: crypto.randomUUID(),
    parent: { type: "block_id", block_id: block },
    discussion_id: crypto.randomUUID(),
    rich_text: [{ plain_text: "Fix the numbers." }],
  };
  expect(notionFeedback(block.replaceAll("-", ""), [item])[0]?.kind).toBe(
    "feedback",
  );
  expect(() => notionFeedback(crypto.randomUUID(), [item])).toThrow(
    "Incomplete Notion page",
  );
  expect(() =>
    notionFeedback(block, [{ ...item, rich_text: undefined }]),
  ).toThrow("Incomplete Notion page");
});

test("Notion traversal excludes linked pages, database content, archived blocks and synced copies", () => {
  const page = crypto.randomUUID();
  const node = {
    parent: { type: "page_id", page_id: page },
    id: crypto.randomUUID(),
    has_children: true,
  };
  for (const type of ["child_page", "child_database", "link_to_page"])
    expect(notionBlock(page, { ...node, type })).toBeNull();
  expect(
    notionBlock(page, {
      ...node,
      type: "synced_block",
      synced_block: {
        synced_from: { type: "block_id", block_id: crypto.randomUUID() },
      },
    }),
  ).toBeNull();
  expect(
    notionBlock(page, { ...node, type: "paragraph", in_trash: true }),
  ).toBeNull();
  const table = {
    ...node,
    type: "table_row",
    table_row: { cells: [[{ plain_text: "Tier" }], [{ plain_text: "Beta" }]] },
  };
  expect(notionBlock(page, table)?.text).toBe("Tier | Beta");
  expect(() => notionBlock(crypto.randomUUID(), table)).toThrow(
    "Incomplete Notion page",
  );
});

test("Notion listings reject partial provider results, missing cursors and repeated cursors", () => {
  const next = crypto.randomUUID();
  const first = { results: [], has_more: true, next_cursor: next };
  const last = { results: [], has_more: false, next_cursor: null };
  expect(notionBatch(first, null, new Set()).cursor).toBe(next);
  expect(notionBatch(last, next, new Set([next])).cursor).toBeNull();
  expect(() =>
    notionBatch(
      { ...last, request_status: { type: "incomplete" } },
      null,
      new Set(),
    ),
  ).toThrow("Incomplete Notion page");
  expect(() =>
    notionBatch({ ...first, next_cursor: null }, null, new Set()),
  ).toThrow("Incomplete Notion page");
  expect(() => notionBatch(first, next, new Set([next]))).toThrow(
    "Incomplete Notion page",
  );
});

test("canonical selections can be checked again without sharing query strings or fragments", () => {
  const doc = "https://docs.google.com/document/d/1abCD_ef0123-xx/edit";
  const page = "https://www.notion.so/96b0b292ea544958b30314e605ee2567";
  const root = "https://acme.slack.com/archives/CAB0123/p1701234567654321";
  const selections = [
    [
      "slack",
      "https://acme.slack.com/archives/C123456/",
      "https://acme.slack.com/archives/C123456",
    ],
    [
      "slack",
      "https://app.slack.com/client/T1234/C123456",
      "https://app.slack.com/client/T1234/C123456",
    ],
    [
      "google-docs",
      "https://docs.google.com/document/u/2/d/1abCD_ef0123-xx/edit?usp=sharing#heading=h.chapter",
      doc,
    ],
    [
      "notion",
      "https://acme.notion.site/Handbook-96B0B292-EA54-4958-B303-14E605EE2567?source=copy_link",
      page,
    ],
    [
      "slack",
      "https://acme.slack.com/archives/CAB0123/p1701234900000001?thread_ts=1701234567.654321&cid=CAB0123",
      root,
    ],
  ] as const;
  for (const [provider, input, canonical] of selections) {
    const selected = contextLocation(provider, input);
    expect(selected?.url).toBe(canonical);
    expect(contextLocation(provider, canonical)).toEqual(selected);
  }
});

test("invalid hosts, credentials, channel scopes and unsupported Google files never start a provider read", async () => {
  const token = crypto.randomUUID();
  const unsafe = [
    [
      "google-docs",
      "https://docs.google.com:8443/document/d/1abcde_987654/edit",
    ],
    [
      "google-docs",
      "https://" + token + "@docs.google.com/document/d/1abcde_987654/edit",
    ],
    ["google-docs", "https://docs.google.com/document/d/e/2PACX-123/pub"],
    [
      "google-docs",
      "https://docs.google.com/spreadsheets/d/12345678901234/edit",
    ],
    [
      "google-docs",
      "https://docs.google.com.attacker.invalid/document/d/123456789012345/edit",
    ],
    ["slack", "https://acme.slack.com/archives/D123456/p1701234567654321"],
    ["slack", "https://acme.slack.com/archives/G123456/p1701234567654321"],
    [
      "slack",
      "https://acme.slack.com/archives/C123456/p1701234567654321?cid=C567897",
    ],
    [
      "slack",
      "https://acme.slack.com/archives/C123456/p1701234567654321?thread_ts=not-a-time",
    ],
    ["slack", "https://acme.slack.com/archives/C123456?thread_ts=123"],
    [
      "slack",
      "https://acme.slack.com.evil.invalid/archives/C123456/p1701234567654321",
    ],
    ["notion", "http://notion.so/96b0b292ea544958b30314e605ee2567"],
    ["notion", "https://othernotion.so/96b0b292ea544958b30314e605ee2567"],
    [
      "notion",
      "https://www.notion.so/search?q=96b0b292ea544958b30314e605ee2567",
    ],
    ["notion", "https://www.notion.so/" + token + "/../unrelated"],
  ] as const;
  for (const [provider, url] of unsafe)
    expect(await readContext({}, provider, url, "owner", token)).toEqual({
      status: "invalid",
    });
  expect(
    await readContext(
      {},
      "google-docs",
      "https://docs.google.com/document/d/1abcde_987654/edit",
      "owner",
      token + "\nInjected: 1",
    ),
  ).toEqual({ status: "invalid" });
});

test("passages suppress credentials and preserve ordinary multilingual copy", () => {
  const suffix = crypto.randomUUID();
  for (const prefix of [
    "xoxp-",
    "ntn_",
    "ya29.",
    "password: ",
    "Authorization: Bearer ",
  ]) {
    const clean = contextText("試験 ✅ " + prefix + suffix);
    expect(clean).toContain("試験 ✅");
    expect(clean).not.toContain(suffix);
  }
});

test("temporary provider errors and rate limits cannot retire a selection", () => {
  expect(contextReadFailure(403, "userRateLimitExceeded", "13")).toEqual({
    status: "retry",
    quota: true,
    retryAfter: 13,
  });
  expect(contextReadFailure(429, "", "2")).toEqual({
    status: "retry",
    quota: true,
    retryAfter: 2,
  });
  expect(contextReadFailure(200, "ratelimited", null)).toEqual({
    quota: true,
    status: "retry",
  });
  expect(contextReadFailure(503, "", "n/a")).toEqual({ status: "retry" });
  expect(contextReadFailure(200, "unknown_provider_error", null)).toEqual({
    status: "retry",
  });
});

test("definitive access failures and removed selections are distinguished", () => {
  for (const status of [401, 403])
    expect(contextReadFailure(status, "", null)).toEqual({ status: "denied" });
  for (const reason of [
    "token_revoked",
    "missing_scope",
    "channel_not_found",
    "not_in_channel",
  ])
    expect(contextReadFailure(200, reason, null)).toEqual({ status: "denied" });
  expect(contextReadFailure(200, "thread_not_found", null)).toEqual({
    status: "missing",
  });
  expect(contextReadFailure(404, "NOT_FOUND", null)).toEqual({
    status: "missing",
  });
});
