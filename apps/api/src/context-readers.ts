import type { ContextProvider, ContextRead } from "@repo/contracts";
import { z } from "zod/mini";

const notionId =
  /(?:^|-)([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const timestamp = /^\d{10}\.\d{6}$/;

export function contextLocation(provider: ContextProvider, link: string) {
  if (link.length > 2048 || /[\s\\]/u.test(link)) return null;
  const url = URL.parse(link);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password
  )
    return null;
  const { pathname, hostname } = url;
  if (provider === "google-docs" && hostname === "docs.google.com") {
    const id =
      /^\/document\/(?:u\/\d+\/)?d\/([\w-]{10,256})(?:\/(?:edit|view|preview|mobilebasic))?\/?$/.exec(
        pathname,
      )?.[1];
    return id
      ? {
          provider,
          id,
          url: "https://docs.google.com/document/d/" + id + "/edit",
        }
      : null;
  }
  if (
    provider === "notion" &&
    /^(?:[a-z0-9-]+\.)?notion\.(?:so|site)$/.test(hostname)
  ) {
    const name = pathname.replace(/\/$/, "").split("/").at(-1);
    const id = name?.match(notionId)?.[1]?.replaceAll("-", "").toLowerCase();
    return id ? { provider, id, url: "https://www.notion.so/" + id } : null;
  }
  if (provider === "slack" && /^[a-z0-9-]+\.slack\.com$/.test(hostname)) {
    const parts = /^\/archives\/(C[A-Z0-9]+)\/p(\d{10})(\d{6})\/?$/.exec(
      pathname,
    );
    const channel = parts?.[1];
    if (!channel || !parts) return null;
    const ts = url.searchParams.get("thread_ts") ?? parts[2] + "." + parts[3];
    if (
      !timestamp.test(ts) ||
      (url.searchParams.get("cid") ?? channel) !== channel
    )
      return null;
    return {
      provider,
      hostname,
      channel,
      ts,
      url: url.origin + "/archives/" + channel + "/p" + ts.replace(".", ""),
    };
  }
  return null;
}

type Scope = NonNullable<ReturnType<typeof contextLocation>>;
type Failure = Extract<ContextRead, { retryAfter?: number }>;
const denied = { status: "denied" } as const;
const missing = { status: "missing" } as const;
const retry = { status: "retry" } as const;

class ReadError extends Error {
  constructor(readonly result: Failure) {
    super(result.status);
  }
}

export function contextReadFailure(
  status: number,
  reason: string,
  retryAfter: string | null,
): Failure {
  if (
    status === 429 ||
    status >= 500 ||
    /quota|rate[_ ]?limit|resource_exhausted/i.test(reason)
  ) {
    const seconds = Number(retryAfter);
    return Number.isSafeInteger(seconds) && seconds > 0
      ? { status: "retry", retryAfter: seconds }
      : retry;
  }
  if (status === 404 || status === 410 || reason === "thread_not_found")
    return missing;
  if (
    status === 401 ||
    status === 403 ||
    [
      "account_inactive",
      "invalid_auth",
      "not_authed",
      "token_expired",
      "token_revoked",
      "missing_scope",
      "not_in_channel",
      "no_permission",
      "channel_not_found",
      "team_access_not_granted",
      "not_allowed_token_type",
    ].includes(reason)
  )
    return denied;
  return retry;
}

const failure = z.object({
  error: z.union([
    z.string(),
    z.object({
      status: z.optional(z.string()),
      errors: z.optional(z.array(z.object({ reason: z.string() }))),
    }),
  ]),
});

type Client = (url: string) => Promise<unknown>;

export function checkedContextPayload(
  status: number,
  data: unknown,
  retryAfter: string | null,
) {
  const error = failure.safeParse(data).data?.error;
  if (status < 200 || status >= 300 || error) {
    const reason =
      typeof error === "string"
        ? error
        : (error?.errors?.[0]?.reason ?? error?.status ?? "");
    throw new ReadError(contextReadFailure(status, reason, retryAfter));
  }
  if (!data || Buffer.byteLength(JSON.stringify(data)) > 8 * 1024 * 1024)
    throw new ReadError(retry);
  return data;
}

export function contextText(text: string) {
  return text
    .replace(/\p{Cs}/gu, "�")
    .replaceAll("\0", "")
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      "[redacted]",
    )
    .replace(
      /\b(?:gh[pousr]_|github_pat_|xox[baprs]-|xoxe[.-]|sk-|[rs]k_(?:live|test)_|whsec_|AIza|AKIA|ntn_|nrt_|ya29\.)[a-zA-Z0-9_.-]{12,}|\beyJ[\w-]{10,}\.[\w-]+\.[\w-]+|\bBearer\s+[\w./=+-]+/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:client[_-]?secret|refresh[_-]?token|access[_-]?token|password|api[_-]?key|authorization)["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
      "[redacted]",
    );
}
type Success = Extract<ContextRead, { passages: unknown }>;
const id = z.string().check(z.minLength(1), z.maxLength(256));
const label = z.nullish(z.string());

const slackMessage = z.object({
  ts: z.string().check(z.regex(timestamp)),
  thread_ts: z.optional(z.string()),
  user: label,
  reply_count: z.optional(z.number()),
  text: z.string(),
});

async function readSlack(
  scope: Extract<Scope, { provider: "slack" }>,
  get: Client,
): Promise<ContextRead> {
  const { channel, ts, url, hostname } = scope;
  const api = "https://slack.com/api/";
  const auth = z
    .object({
      ok: z.literal(true),
      url: z.string(),
      team_id: id,
      user_id: id,
      team: id,
      user: id,
    })
    .parse(await get(api + "auth.test"));
  if (URL.parse(auth.url)?.hostname !== hostname) return denied;
  const info = z
    .object({
      ok: z.literal(true),
      channel: z.object({
        id,
        name: id,
        is_im: z.boolean(),
        is_mpim: z.boolean(),
        is_private: z.boolean(),
      }),
    })
    .parse(await get(api + "conversations.info?channel=" + channel));
  if (
    info.channel.id !== channel ||
    info.channel.is_im ||
    info.channel.is_mpim ||
    info.channel.is_private
  )
    return denied;
  const thread = z
    .object({
      ok: z.literal(true),
      messages: z.array(slackMessage),
      has_more: z.optional(z.boolean()),
      response_metadata: z.optional(
        z.object({ next_cursor: z.optional(z.string()) }),
      ),
    })
    .parse(
      await get(
        api +
          "conversations.replies?channel=" +
          channel +
          "&ts=" +
          ts +
          "&limit=100",
      ),
    );
  const [root, ...replies] = thread.messages;
  if (!root || root.ts !== ts || replies.some((m) => m.thread_ts !== ts))
    return retry;
  const cursor = thread.response_metadata?.next_cursor || null;
  const incomplete =
    root.reply_count !== undefined && root.reply_count > replies.length;
  return {
    status: thread.has_more || cursor || incomplete ? "partial" : "ok",
    cursor,
    url,
    author: root.user ?? null,
    externalId: [auth.team_id, channel, ts].join(":"),
    title:
      "#" +
      info.channel.name +
      " · " +
      new Date(Number(ts) * 1000).toISOString().slice(0, 16).replace("T", " ") +
      " UTC",
    accountId: auth.team_id + ":" + auth.user_id,
    account: auth.user + " · " + auth.team,
    modifiedAt: null,
    passages: thread.messages.map((m) => ({ location: m.ts, text: m.text })),
  };
}

const richText = z.array(z.object({ plain_text: z.string() }));
const notionApi = "https://api.notion.com/v1/";
const notionListLimit = 60;
const notionUuid = z
  .string()
  .check(
    z.regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i),
  );
const notionPage = z.object({
  id: notionUuid,
  in_trash: z.boolean(),
  last_edited_time: z.iso.datetime(),
  created_by: z.object({ id }),
  properties: z.record(z.string(), z.unknown()),
});
const parent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("page_id"), page_id: notionUuid }),
  z.object({ type: z.literal("block_id"), block_id: notionUuid }),
]);
const block = z.looseObject({
  id: notionUuid,
  type: id,
  parent,
  has_children: z.boolean(),
  in_trash: z.optional(z.boolean()),
});
const comment = z.object({
  object: z.literal("comment"),
  id: notionUuid,
  parent,
  discussion_id: notionUuid,
  rich_text: richText,
  original_content_deleted: z.optional(z.boolean()),
});
const listing = z.object({
  results: z.array(z.unknown()),
  has_more: z.boolean(),
  next_cursor: z.nullable(id),
  request_status: z.optional(z.object({ type: z.literal("complete") })),
});
const compact = (value: string) => value.replaceAll("-", "").toLowerCase();

class PartialPage extends Error {
  constructor(readonly cursor: string | null) {
    super("Incomplete Notion page");
  }
}

function belongsTo(item: z.infer<typeof parent>, target: string) {
  return (
    compact(item.type === "block_id" ? item.block_id : item.page_id) ===
    compact(target)
  );
}

export function notionFeedback(
  target: string,
  items: unknown[],
): Success["passages"] {
  const entries = new Map<string, Success["passages"][number]>();
  for (const value of items) {
    const parsed = comment.safeParse(value);
    if (!parsed.success || !belongsTo(parsed.data.parent, target))
      throw new PartialPage(null);
    const item = parsed.data;
    if (item.original_content_deleted) continue;
    const location = [target, item.discussion_id, item.id]
      .map(compact)
      .join("/");
    const text = item.rich_text.map((t) => t.plain_text).join("");
    if (entries.has(location) && entries.get(location)?.text !== text)
      throw new PartialPage(null);
    if (text.trim())
      entries.set(location, { location, text, kind: "feedback" });
  }
  return [...entries.values()];
}

const notionBody = z.object({
  rich_text: z.optional(richText),
  cells: z.optional(z.array(richText)),
  synced_from: z.optional(z.unknown()),
});

export function notionBlock(target: string, raw: unknown) {
  const parsed = block.safeParse(raw);
  if (!parsed.success || !belongsTo(parsed.data.parent, target))
    throw new PartialPage(null);
  const item = parsed.data;
  if (
    item.in_trash ||
    ["child_page", "child_database", "link_to_page"].includes(item.type)
  )
    return null;
  if (item.type === "unsupported") throw new PartialPage(null);
  const body = notionBody.safeParse(item[item.type]).data;
  if (!body) throw new PartialPage(null);
  if (item.type === "synced_block" && body.synced_from !== null) return null;
  const cells = body.cells ?? (body.rich_text ? [body.rich_text] : []);
  return {
    id: item.id,
    key: compact(item.id),
    hasChildren: item.has_children,
    text: cells
      .map((cell) => cell.map((t) => t.plain_text).join(""))
      .join(" | "),
  };
}

export function notionBatch(
  raw: unknown,
  cursor: string | null,
  seen: ReadonlySet<string>,
) {
  const parsed = listing.safeParse(raw);
  if (!parsed.success) throw new PartialPage(cursor);
  const { results, has_more, next_cursor } = parsed.data;
  if (
    has_more !== Boolean(next_cursor) ||
    (next_cursor && seen.has(next_cursor))
  )
    throw new PartialPage(cursor);
  return { items: results, cursor: next_cursor };
}

function notionLists(get: Client) {
  let remaining = notionListLimit;
  let bytes = 0;
  async function list(kind: "comments" | "blocks", target: string) {
    const path =
      kind === "comments"
        ? "comments?block_id=" + target + "&"
        : "blocks/" + target + "/children?";
    const items: unknown[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      if (--remaining < 0) throw new PartialPage(cursor);
      const query =
        "page_size=100" +
        (cursor ? "&start_cursor=" + encodeURIComponent(cursor) : "");
      const raw = await get(notionApi + path + query);
      bytes += Buffer.byteLength(JSON.stringify(raw));
      if (bytes > 8 * 1024 * 1024) throw new PartialPage(cursor);
      const batch = notionBatch(raw, cursor, seen);
      items.push(...batch.items);
      if (items.length > 2000) throw new PartialPage(cursor);
      cursor = batch.cursor;
      if (cursor) seen.add(cursor);
    } while (cursor);
    return items;
  }
  return { list, available: () => remaining };
}

async function notionContent(pageId: string, get: Client) {
  const { list, available } = notionLists(get);
  const targets = new Set([compact(pageId)]);
  const passages: Success["passages"] = [];
  async function visit(target: string) {
    for (const raw of await list("blocks", target)) {
      const selected = notionBlock(target, raw);
      if (!selected) continue;
      const { key, id, text, hasChildren } = selected;
      if (targets.has(key)) throw new PartialPage(null);
      targets.add(key);
      if (targets.size > available()) throw new PartialPage(null);
      if (text.trim()) passages.push({ location: id, text });
      if (hasChildren) await visit(key);
    }
  }
  try {
    await visit(pageId);
    const ids = [...targets];
    for (let offset = 0; offset < ids.length; offset += 3) {
      if (ids.length - offset > available()) throw new PartialPage(null);
      const batch = await Promise.allSettled(
        ids
          .slice(offset, offset + 3)
          .map(async (key) => notionFeedback(key, await list("comments", key))),
      );
      const denied = batch.find(
        (r) =>
          r.status === "rejected" &&
          r.reason instanceof ReadError &&
          r.reason.result.status === "denied",
      );
      if (denied?.status === "rejected") throw denied.reason;
      for (const result of batch) {
        if (result.status === "rejected") throw result.reason;
        passages.push(...result.value);
      }
    }
    return { status: "ok" as const, passages, cursor: null };
  } catch (error) {
    if (error instanceof ReadError && error.result.status !== "missing")
      throw error;
    if (!(error instanceof PartialPage || error instanceof ReadError))
      throw error;
    return {
      status: "partial" as const,
      passages: [],
      cursor: error instanceof PartialPage ? error.cursor : null,
    };
  }
}

async function readNotion(
  scope: Extract<Scope, { provider: "notion" }>,
  get: Client,
): Promise<ContextRead> {
  const auth = z
    .object({ id, name: label, bot: z.object({ workspace_name: label }) })
    .parse(await get(notionApi + "users/me"));
  const page = notionPage.parse(await get(notionApi + "pages/" + scope.id));
  if (compact(page.id) !== scope.id) return denied;
  if (page.in_trash) return missing;
  const title = z.object({ type: z.literal("title"), title: richText });
  const properties = Object.values(page.properties).map(
    (p) => title.safeParse(p).data,
  );
  const name = properties
    .find(Boolean)
    ?.title.map((t) => t.plain_text)
    .join("");
  return {
    ...(await notionContent(page.id, get)),
    url: scope.url,
    title: name || "Untitled page",
    accountId: auth.id,
    account:
      [auth.name, auth.bot.workspace_name].filter(Boolean).join(" · ") ||
      auth.id,
    externalId: scope.id,
    author: page.created_by.id,
    modifiedAt: page.last_edited_time,
  };
}

const content = z.array(z.unknown());
const tab = z.object({
  tabId: id,
  title: label,
  childTabs: z.optional(content),
  documentTab: z.object({ body: z.object({ content }) }),
});
const element = z.object({
  paragraph: z.optional(
    z.object({
      elements: z.array(
        z.object({ textRun: z.optional(z.object({ content: z.string() })) }),
      ),
    }),
  ),
  table: z.optional(
    z.object({
      tableRows: z.array(
        z.object({ tableCells: z.array(z.object({ content })) }),
      ),
    }),
  ),
});

function paragraphs(
  elements: unknown[],
  tabId: string,
  passages: Success["passages"],
) {
  for (const raw of elements) {
    const { paragraph, table } = element.parse(raw);
    if (paragraph) {
      const text = paragraph.elements
        .map((e) => e.textRun?.content)
        .join("")
        .trim();
      if (text)
        passages.push({
          location: tabId + " · " + (passages.length + 1),
          text,
        });
    }
    for (const row of table?.tableRows ?? []) {
      for (const cell of row.tableCells)
        paragraphs(cell.content, tabId, passages);
    }
  }
}

async function readDocs(
  scope: Extract<Scope, { provider: "google-docs" }>,
  get: Client,
): Promise<ContextRead> {
  const user = z
    .object({ sub: id, email: label, name: label })
    .parse(await get("https://openidconnect.googleapis.com/v1/userinfo"));
  const doc = z
    .object({ documentId: id, title: z.string(), tabs: content })
    .parse(
      await get(
        "https://docs.googleapis.com/v1/documents/" +
          scope.id +
          "?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS",
      ),
    );
  if (doc.documentId !== scope.id) return denied;
  if (!doc.tabs.length) return retry;
  const passages: Success["passages"] = [];
  const tabs = doc.tabs.slice();
  while (tabs.length) {
    const current = tab.parse(tabs.shift());
    paragraphs(current.documentTab.body.content, current.tabId, passages);
    if (current.childTabs) tabs.unshift(...current.childTabs);
  }
  return {
    status: "ok",
    cursor: null,
    url: scope.url,
    title: doc.title || "Untitled document",
    accountId: user.sub,
    account: user.email || user.name || user.sub,
    externalId: scope.id,
    author: null,
    modifiedAt: null,
    passages,
  };
}

export async function readContextLocation(
  scope: Scope,
  get: Client,
): Promise<ContextRead> {
  try {
    const result = await (scope.provider === "slack"
      ? readSlack(scope, get)
      : scope.provider === "notion"
        ? readNotion(scope, get)
        : readDocs(scope, get));
    if (!("passages" in result)) return result;
    result.passages = result.passages
      .map((p) => ({ ...p, text: contextText(p.text) }))
      .filter((p) => p.text.trim());
    result.title = contextText(result.title)
      .slice(0, 256)
      .replace(/\p{Cs}$/u, "");
    result.account = contextText(result.account)
      .slice(0, 256)
      .replace(/\p{Cs}$/u, "");
    if (
      result.passages.length > 2000 ||
      result.passages.reduce((n, p) => n + p.text.length, 0) > 200000
    )
      return { ...result, status: "partial", passages: [] };
    return result;
  } catch (error) {
    return error instanceof ReadError ? error.result : retry;
  }
}
