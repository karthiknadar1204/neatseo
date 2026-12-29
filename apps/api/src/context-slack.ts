import type { ContextRead } from "@repo/contracts";
import { z } from "zod/mini";
import { ReadError, type Client, type ReadOptions } from "./context-readers";

type Selection = {
  hostname: string;
  team?: string;
  channel: string;
  ts: string | null;
  url: string;
};
type Snapshot = Extract<ContextRead, { passages: unknown }>;
type Passage = Snapshot["passages"][number];
const api = "https://slack.com/api/";
const id = z.string().check(z.minLength(1), z.maxLength(256));
const timestamp = z.string().check(z.regex(/^\d{10}\.\d{6}$/));
const account = z.object({
  ok: z.literal(true),
  url: z.string(),
  team_id: z.string().check(z.regex(/^T[A-Z0-9]+$/)),
  team: id,
  user_id: id,
  user: id,
});
const channel = z.object({
  ok: z.literal(true),
  channel: z.object({
    id: z.string().check(z.regex(/^C[A-Z0-9]+$/)),
    name: id,
    is_channel: z.literal(true),
    is_private: z.literal(false),
    is_im: z.optional(z.literal(false)),
    is_mpim: z.optional(z.literal(false)),
    is_group: z.optional(z.literal(false)),
    context_team_id: z.optional(id),
  }),
});
const message = z.object({
  ts: timestamp,
  channel: z.optional(id),
  thread_ts: z.optional(timestamp),
  reply_count: z.optional(z.int().check(z.gte(0))),
  user: z.nullish(id),
  subtype: z.optional(z.string()),
  hidden: z.optional(z.boolean()),
  text: z.optional(z.string()),
});
type Message = z.infer<typeof message>;
const listing = z.object({
  ok: z.literal(true),
  messages: z.array(message),
  has_more: z.optional(z.boolean()),
  is_limited: z.optional(z.boolean()),
  response_metadata: z.optional(
    z.object({ next_cursor: z.optional(z.string()) }),
  ),
});

class Incomplete extends Error {}

const checkpoint = z.object({
  selection: z.string(),
  started: z.number(),
  pages: z.array(
    z.object({
      root: z.nullable(timestamp),
      messages: z.array(message),
      cursor: z.nullable(z.string()),
    }),
  ),
});
type Checkpoint = z.infer<typeof checkpoint>;

export function slackCheckpoint(
  raw: string | null | undefined,
  selection: string,
  now: number,
): Checkpoint {
  const empty = { selection, started: now, pages: [] };
  if (!raw) return empty;
  try {
    const stored = checkpoint.parse(JSON.parse(raw));
    const age = now - stored.started;
    return stored.selection === selection && age >= 0 && age < 3600000
      ? stored
      : empty;
  } catch {
    return empty;
  }
}

export function slackConversation(
  scope: Selection,
  identity: unknown,
  info: unknown,
) {
  const auth = account.parse(identity);
  const connection = URL.parse(auth.url);
  const selected = channel.safeParse(info).data?.channel;
  if (
    !selected ||
    selected.id !== scope.channel ||
    (selected.context_team_id && selected.context_team_id !== auth.team_id) ||
    !connection ||
    connection.protocol !== "https:" ||
    !/^[a-z0-9-]+\.slack\.com$/.test(connection.hostname) ||
    (scope.team
      ? scope.team !== auth.team_id
      : scope.hostname !== connection.hostname)
  )
    throw new ReadError({ status: "denied" });
  return {
    team: auth.team_id,
    channel: selected.id,
    name: selected.name,
    origin: connection.origin,
    accountId: auth.team_id + ":" + auth.user_id,
    account: auth.user + " · " + auth.team,
  };
}
type Conversation = ReturnType<typeof slackConversation>;

export function slackPage(raw: unknown, seen: ReadonlySet<string>) {
  const page = listing.safeParse(raw).data;
  if (!page) throw new Incomplete("Slack returned an unreadable page.");
  const cursor = page.response_metadata?.next_cursor || null;
  if (page.is_limited)
    throw new Incomplete(
      "Slack limits access to older history. Select an accessible thread instead.",
    );
  if ((page.has_more && !cursor) || (cursor && seen.has(cursor)))
    throw new Incomplete("Slack did not return a complete history.");
  return { messages: page.messages, cursor };
}

function stage(text: string): NonNullable<Passage["stage"]> {
  const statement = text.trim().toLowerCase();
  if (
    /\b(beta|early access|private preview|invite[- ]only|pilot)\b/.test(
      statement,
    )
  )
    return "beta";
  if (
    /\?|\b(propos(?:e|ed|al|ing)|suggest(?:ed|ion)?|could|should|idea|what if)\b/.test(
      statement,
    )
  )
    return "proposal";
  if (
    /\b(plans? to|planned|planning|roadmap|scheduled|will|aiming|target(?:ing)?|next week|tomorrow|upcoming)\b/.test(
      statement,
    )
  )
    return "plan";
  if (
    /\b(?:is|are) now (?:generally available|publicly available|(?:available|live) (?:for|to) (?:everyone|all (?:users|customers)))\b/.test(
      statement,
    ) &&
    !/[<>"]|\b(not|no|never|if|only|except|internal|limited|until|draft|might|maybe|unless|pending|would|may|but|soon)\b/.test(
      statement,
    )
  )
    return "release";
  return "discussion";
}

function active(message: Message) {
  return (
    !message.hidden &&
    !["tombstone", "message_deleted"].includes(message.subtype ?? "")
  );
}

export function slackPassages(
  conversation: Conversation,
  root: string,
  messages: Message[],
): Passage[] {
  const { team, channel: channelId, origin } = conversation;
  const unique = new Map<string, Message>();
  for (const item of messages) {
    if (
      (item.channel && item.channel !== channelId) ||
      (item.thread_ts ?? item.ts) !== root
    )
      throw new Incomplete("Slack returned a message outside this thread.");
    const existing = unique.get(item.ts);
    if (
      existing &&
      (existing.text !== item.text || active(existing) !== active(item))
    )
      throw new Incomplete("A Slack message changed during this read.");
    unique.set(item.ts, item);
  }
  const first = unique.get(root);
  if (
    !first ||
    (first.reply_count !== undefined && first.reply_count > unique.size - 1)
  )
    throw new Incomplete("Some Slack replies were unavailable.");
  const passages: Passage[] = [];
  for (const item of [...unique.values()].sort((a, b) =>
    a.ts.localeCompare(b.ts),
  )) {
    if (
      !active(item) ||
      !item.text?.trim() ||
      (item.subtype &&
        ![
          "me_message",
          "file_share",
          "thread_broadcast",
          "reply_broadcast",
          "bot_message",
        ].includes(item.subtype))
    )
      continue;
    const url = new URL(
      "/archives/" + channelId + "/p" + item.ts.replace(".", ""),
      origin,
    );
    if (item.ts !== root) url.searchParams.set("thread_ts", root);
    passages.push({
      location: [team, channelId, item.ts].join(":"),
      threadRoot: root,
      structure: item.ts === root ? "Slack message" : "Slack reply",
      text: item.text,
      url: url.href,
      stage: stage(item.text),
    });
  }
  if (passages.some((p) => p.stage !== "release")) {
    for (const passage of passages) {
      if (passage.stage === "release") passage.stage = "discussion";
    }
  }
  return passages;
}

async function history(
  get: Client,
  selected: Conversation,
  root: string | null,
  state: Checkpoint,
) {
  const method = root ? "conversations.replies" : "conversations.history";
  const query = new URLSearchParams({
    channel: selected.channel,
    limit: "200",
  });
  if (root) query.set("ts", root);
  const saved = state.pages.filter((page) => page.root === root);
  const seen = new Set(
    saved.flatMap((page) => (page.cursor ? [page.cursor] : [])),
  );
  const messages = saved.flatMap((page) => page.messages);
  let cursor = saved.at(-1)?.cursor;
  while (cursor !== null) {
    if (cursor) query.set("cursor", cursor);
    const page = slackPage(await get(api + method + "?" + query), seen);
    cursor = page.cursor;
    messages.push(...page.messages);
    state.pages.push({ root, ...page });
    if (messages.length > 2000 || seen.size >= 200)
      throw new Incomplete(
        "This history is too large. Select an individual thread.",
      );
    if (cursor) seen.add(cursor);
  }
  return messages;
}

async function selectedMessages(
  get: Client,
  selected: Conversation,
  ts: string | null,
  state: Checkpoint,
) {
  const messages = await history(get, selected, ts, state);
  if (ts) {
    const root = messages.find((item) => item.ts === ts);
    if (!root)
      throw new Incomplete("Slack did not return the selected parent message.");
    if (!active(root)) throw new ReadError({ status: "missing" });
    return {
      passages: slackPassages(selected, ts, messages),
      author: root.user ?? null,
    };
  }
  const passages: Passage[] = [];
  const visited = new Set<string>();
  for (const message of messages) {
    if (message.channel && message.channel !== selected.channel)
      throw new ReadError({ status: "denied" });
    if (message.thread_ts && message.thread_ts !== message.ts) continue;
    if (visited.has(message.ts) || !active(message)) continue;
    visited.add(message.ts);
    let thread = [message];
    if (message.reply_count) {
      try {
        thread = await history(get, selected, message.ts, state);
      } catch (error) {
        if (error instanceof ReadError && error.result.status === "missing")
          throw new Incomplete(
            "A thread moved or disappeared during this read.",
          );
        throw error;
      }
    }
    passages.push(...slackPassages(selected, message.ts, thread));
    if (passages.length > 2000)
      throw new Incomplete(
        "This history is too large. Select an individual thread.",
      );
  }
  return { passages, author: null };
}

export async function readSlack(
  scope: Selection,
  get: Client,
  options: ReadOptions,
): Promise<ContextRead> {
  const identity = account.parse(await get(api + "auth.test"));
  if (
    scope.team
      ? identity.team_id !== scope.team
      : URL.parse(identity.url)?.hostname !== scope.hostname
  )
    return { status: "denied" };
  const selected = slackConversation(
    scope,
    identity,
    await get(api + "conversations.info?channel=" + scope.channel),
  );
  const { team, channel, name, accountId } = selected;
  const { ts, url } = scope;
  const title =
    "#" +
    name +
    (ts
      ? " · " +
        new Date(Number(ts) * 1000)
          .toISOString()
          .slice(0, 16)
          .replace("T", " ") +
        " UTC"
      : "");
  const source = {
    externalId: ts ? [team, channel, ts].join(":") : [team, channel].join(":"),
    url,
    title,
    accountId,
    account: selected.account,
    modifiedAt: null,
  };
  const state = slackCheckpoint(
    options.cursor,
    [accountId, source.externalId].join(":"),
    Date.now(),
  );
  try {
    const result = await selectedMessages(get, selected, ts, state);
    return { ...source, ...result, status: "ok", cursor: null };
  } catch (error) {
    const partial: Snapshot = {
      ...source,
      author: null,
      status: "partial",
      cursor: null,
      passages: [],
    };
    if (error instanceof Incomplete)
      return { ...partial, issues: [error.message] };
    if (
      !(error instanceof ReadError) ||
      error.result.status !== "retry" ||
      !error.result.retryAfter
    )
      throw error;
    const cursor = state.pages.length ? JSON.stringify(state) : null;
    const oversized = cursor && Buffer.byteLength(cursor) > 1024 * 1024;
    return {
      ...partial,
      quota: error.result.quota,
      retryAfter: error.result.retryAfter,
      cursor: oversized ? null : cursor,
      issues: [
        oversized
          ? "Slack history exceeds this selection. Choose individual threads."
          : "Slack is limiting history requests. Try again after the provider delay.",
      ],
    };
  }
}
