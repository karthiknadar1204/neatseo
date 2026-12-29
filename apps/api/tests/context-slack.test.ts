import { expect, test } from "bun:test";
import {
  checkedContextPayload,
  contextLocation,
  ReadError,
} from "../src/context-readers";
import {
  slackCheckpoint,
  slackConversation,
  slackPage,
  slackPassages,
} from "../src/context-slack";

const team = "T123456";
const channel = "C123456";
const root = "1701234567.123456";
const reply = "1701234568.654321";
const workspace = "https://studio.slack.com";
const selection = contextLocation(
  "slack",
  workspace + "/archives/" + channel + "/p" + root.replace(".", ""),
);
if (selection?.provider !== "slack")
  throw new Error("Cannot select this thread");

const account = {
  ok: true,
  url: workspace + "/",
  team_id: team,
  user_id: "U123456",
  user: "author",
  team: "Studio",
};
const room = {
  id: channel,
  name: "announcements",
  is_channel: true,
  is_private: false,
  is_im: false,
  is_mpim: false,
};
const current = slackConversation(selection, account, {
  ok: true,
  channel: room,
});
const first = {
  ts: root,
  text: "Could we launch this next week?",
  reply_count: 1,
};
const answer = {
  ts: reply,
  thread_ts: root,
  text: "Only for beta customers.",
  reactions: [{ name: "thumbsup" }],
};

test("Slack access is tied to the selected public channel and workspace", () => {
  for (const change of [
    { id: "C987654" },
    { id: "D987654" },
    { is_private: true },
    { is_im: true },
    { is_mpim: true },
    { is_group: true },
    { is_channel: false },
    { context_team_id: "T987654" },
  ]) {
    expect(() =>
      slackConversation(selection, account, {
        ok: true,
        channel: { ...room, ...change },
      }),
    ).toThrow(ReadError);
  }
  expect(() =>
    slackConversation(
      selection,
      { ...account, url: "https://other.slack.com/" },
      { ok: true, channel: room },
    ),
  ).toThrow(ReadError);
  const client = { ...selection, hostname: "app.slack.com", team, ts: null };
  expect(
    slackConversation(client, account, { ok: true, channel: room }),
  ).toEqual(current);
  expect(() =>
    slackConversation({ ...client, team: "T987654" }, account, {
      ok: true,
      channel: room,
    }),
  ).toThrow(ReadError);
});

test("Slack history pagination keeps each reply once and updates the original location on an edit or deletion", () => {
  const start = slackPage(
    {
      ok: true,
      messages: [first],
      has_more: true,
      response_metadata: { next_cursor: "page-2" },
    },
    new Set(),
  );
  const page = slackPage(
    { ok: true, messages: [first, answer], has_more: false },
    new Set(["page-2"]),
  );
  const before = slackPassages(current, root, [
    ...start.messages,
    ...page.messages,
  ]);
  expect(before).toHaveLength(2);
  expect(before[0]).toMatchObject({
    stage: "discussion",
    threadRoot: root,
    location: team + ":" + channel + ":" + root,
  });
  expect(before[1]).toMatchObject({
    stage: "discussion",
    threadRoot: root,
    location: team + ":" + channel + ":" + reply,
  });
  expect(before[1]?.url).toBe(
    workspace +
      "/archives/" +
      channel +
      "/p" +
      reply.replace(".", "") +
      "?thread_ts=" +
      root,
  );
  expect(JSON.stringify(before)).not.toContain("thumbsup");
  const edited = slackPassages(current, root, [
    first,
    { ...answer, text: "We plan to launch in June." },
  ]);
  expect(edited[1]?.location).toBe(before[1]?.location);
  expect(edited[1]?.stage).toBe("discussion");
  expect(edited[1]?.text).toBe("We plan to launch in June.");
  const deleted = slackPassages(current, root, [
    { ...first, reply_count: 0 },
    { ...answer, subtype: "tombstone" },
  ]);
  expect(deleted).toEqual(before.slice(0, 1));
});

test("Incomplete histories and unrelated replies cannot produce a current snapshot", () => {
  for (const items of [
    [first],
    [first, { ...answer, thread_ts: reply }],
    [first, { ...answer, channel: "C999999" }],
    [first, answer, { ...answer, text: "Different version" }],
  ]) {
    expect(() => slackPassages(current, root, items)).toThrow();
  }
  const base = { ok: true, messages: [first] };
  expect(() => slackPage({ ...base, is_limited: true }, new Set())).toThrow(
    "older history",
  );
  expect(() => slackPage({ ...base, has_more: true }, new Set())).toThrow(
    "complete history",
  );
  expect(() =>
    slackPage(
      { ...base, response_metadata: { next_cursor: "again" } },
      new Set(["again"]),
    ),
  ).toThrow("complete history");
});

test("Slack announcements and proposals stay unclassified until authorized analysis", () => {
  for (const text of [
    "The export is now available to everyone.",
    "La exportación ya está disponible para todos.",
    "すべてのユーザーがエクスポートできるようになりました。",
    "Could we launch this next week?",
    "Et si on lançait la fonctionnalité demain ?",
    "This is not yet available.",
    "Draft copy: the export is now available to everyone.",
    "決定前の案です。",
    "The annual plan includes ten seats.",
  ]) {
    const [item] = slackPassages(current, root, [{ ts: root, text }]);
    expect(item).toMatchObject({ text, stage: "discussion" });
    expect(item).not.toHaveProperty("approved");
    expect(item).not.toHaveProperty("publicText");
  }
});

test("Slack preserves corrections in chronological order without inferring publication", () => {
  const release = "The export is now available to everyone.";
  for (const correction of [
    "Limited to beta users.",
    "Only for paying customers.",
    "We plan to release publicly later.",
    "Is it ready?",
    "Corrección: solo está disponible en el plan de pago.",
    "対象は招待されたユーザーのみです。",
  ]) {
    const { messages } = slackPage(
      {
        ok: true,
        messages: [
          { ...answer, text: correction },
          { ...first, text: release, user: account.user_id },
        ],
      },
      new Set(),
    );
    const thread = slackPassages(current, root, messages);
    expect(thread.map((p) => p.text)).toEqual([release, correction]);
    expect(thread.map((p) => p.stage)).toEqual(["discussion", "discussion"]);
    expect(thread.map((p) => p.threadRoot)).toEqual([root, root]);
  }
});

test("Retrying a rate-limited read retains progress only for its selected account, channel and thread", () => {
  const key = [current.accountId, team, channel, root].join(":");
  const start = Date.now();
  const state = slackCheckpoint(null, key, start);
  state.pages.push({ root, messages: [first], cursor: "page-2" });
  const serialized = JSON.stringify(state);
  expect(slackCheckpoint(serialized, key, start + 60000)).toEqual(state);
  expect(
    slackCheckpoint(serialized, key + "-other", start + 60000).pages,
  ).toEqual([]);
  expect(slackCheckpoint(serialized, key, start + 86400000).pages).toEqual([]);
  expect(slackCheckpoint("invalid", key, start).pages).toEqual([]);
  expect(() =>
    checkedContextPayload(429, { ok: false, error: "ratelimited" }, "75"),
  ).toThrow(
    expect.objectContaining({
      result: { status: "retry", quota: true, retryAfter: 75 },
    }),
  );
});
