import { createHash } from "node:crypto";
import type {
  ContextBaseline,
  ContextNotionState,
  ContextRead,
} from "@repo/contracts";
import { z } from "zod/mini";
import {
  ReadError,
  contextText,
  type Client,
  type ReadOptions,
} from "./context-readers";

type Snapshot = Extract<ContextRead, { passages: unknown }>;
type Passage = Snapshot["passages"][number];
const api = "https://api.notion.com/v1/";
const id = z.string().check(z.minLength(1), z.maxLength(256));
const label = z.nullish(z.string());
const compact = (value: string) => value.replaceAll("-", "").toLowerCase();
const uuid = z
  .string()
  .check(
    z.regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i),
  );
const text = z.object({
  plain_text: z.string(),
  href: label,
  type: z.optional(id),
});
const richText = z.array(text);
type RichText = z.infer<typeof richText>;
const parent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("page_id"), page_id: uuid }),
  z.object({ type: z.literal("block_id"), block_id: uuid }),
  z.object({
    type: z.literal("data_source_id"),
    data_source_id: uuid,
    database_id: z.optional(uuid),
  }),
  z.object({ type: z.literal("workspace"), workspace: z.literal(true) }),
]);
const base = {
  id: uuid,
  parent,
  in_trash: z.boolean(),
  archived: z.optional(z.boolean()),
  last_edited_time: z.iso.datetime(),
  created_by: z.object({ id }),
};
const property = z.looseObject({ id, type: id });
const page = z.object({
  ...base,
  object: z.literal("page"),
  properties: z.record(z.string(), property),
});
const database = z.object({
  ...base,
  object: z.literal("database"),
  title: richText,
  data_sources: z.array(z.object({ id: uuid, name: z.string() })),
});
const selection = z.discriminatedUnion("object", [page, database]);
type Selection = z.infer<typeof selection>;
const block = z.looseObject({
  id: uuid,
  type: id,
  parent,
  has_children: z.boolean(),
  in_trash: z.optional(z.boolean()),
  archived: z.optional(z.boolean()),
});
const body = z.object({
  rich_text: z.optional(richText),
  caption: z.optional(richText),
  cells: z.optional(z.array(richText)),
  synced_from: z.optional(z.unknown()),
  checked: z.optional(z.boolean()),
  url: label,
  has_column_header: z.optional(z.boolean()),
});
const comment = z.object({
  object: z.literal("comment"),
  id: uuid,
  parent,
  discussion_id: uuid,
  rich_text: richText,
  original_content_deleted: z.optional(z.boolean()),
});
const listing = z.object({
  results: z.array(z.unknown()),
  has_more: z.boolean(),
  next_cursor: z.nullable(id),
  request_status: z.optional(z.object({ type: z.literal("complete") })),
});

class PartialPage extends Error {
  constructor(readonly cursor: string | null) {
    super("Incomplete Notion page");
  }
}

const pageUrl = (pageId: string) => "https://www.notion.so/" + compact(pageId);
function belongsTo(item: z.infer<typeof parent>, target: string) {
  if (item.type === "block_id")
    return compact(item.block_id) === compact(target);
  return item.type === "page_id" && compact(item.page_id) === compact(target);
}
function plain(parts: RichText) {
  return parts.map((part) => part.plain_text).join("");
}
function links(parts: RichText) {
  const links = parts.flatMap(({ href, plain_text }) => {
    const url = href && URL.parse(href);
    if (
      !url ||
      url.username ||
      url.password ||
      !["http:", "https:"].includes(url.protocol)
    )
      return [];
    return [{ text: plain_text, url: url.href }];
  });
  return links.length ? { links } : {};
}

function discussionPassage(
  discussionId: string,
  messageId: string,
  reply: boolean,
  text: string,
  links: Passage["links"],
): Passage {
  return {
    location: discussionId + "/" + messageId,
    text,
    kind: "feedback",
    stage: "discussion",
    discussionId,
    messageId,
    ...(reply && { reply }),
    ...(links && { links }),
  };
}

export function notionFeedback(target: string, items: unknown[]): Passage[] {
  const entries = new Map<string, Passage>();
  const discussions = new Set<string>();
  for (const value of items) {
    const parsed = comment.safeParse(value);
    if (!parsed.success || !belongsTo(parsed.data.parent, target))
      throw new PartialPage(null);
    const item = parsed.data;
    const discussionId = compact(target) + "/" + compact(item.discussion_id);
    const messageId = compact(item.id);
    const location = discussionId + "/" + messageId;
    const reply = discussions.has(discussionId);
    discussions.add(discussionId);
    if (item.original_content_deleted) continue;
    const text = plain(item.rich_text);
    if (entries.has(location) && entries.get(location)?.text !== text)
      throw new PartialPage(null);
    if (text.trim() && !entries.has(location))
      entries.set(
        location,
        discussionPassage(
          discussionId,
          messageId,
          reply,
          text,
          links(item.rich_text).links,
        ),
      );
  }
  return [...entries.values()];
}

function blockAt(target: string, raw: unknown) {
  const parsed = block.safeParse(raw);
  if (!parsed.success || !belongsTo(parsed.data.parent, target))
    throw new PartialPage(null);
  return parsed.data;
}
function blockContent(item: z.infer<typeof block>) {
  if (
    item.in_trash ||
    item.archived ||
    ["child_page", "child_database", "link_to_page"].includes(item.type)
  )
    return null;
  if (item.type === "unsupported") throw new PartialPage(null);
  const data = body.safeParse(item[item.type]).data;
  if (!data) throw new PartialPage(null);
  if (item.type === "synced_block" && data.synced_from !== null) return null;
  const cells = data.cells ?? (data.rich_text ? [data.rich_text] : []);
  const parts = cells.flat();
  if (data.caption) parts.push(...data.caption);
  if (data.url) parts.push({ plain_text: data.url, href: data.url });
  const content = [
    cells.map(plain).join(" | "),
    plain(data.caption ?? []),
    data.url,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    id: item.id,
    key: compact(item.id),
    structure: item.type,
    hasChildren: item.has_children,
    header: data.has_column_header,
    text:
      data.checked === undefined
        ? content
        : (data.checked ? "[x] " : "[ ] ") + content,
    ...links(parts),
  };
}
export function notionBlock(target: string, raw: unknown) {
  return blockContent(blockAt(target, raw));
}

type Address = { url: string; headingPath: string[] };
type Branch =
  | {
      kind: "child_page" | "child_database";
      key: string;
      headingPath: string[];
    }
  | {
      kind: "block";
      key: string;
      address: Address;
      passage: Passage;
      hasChildren: boolean;
      header: boolean;
    };
export function notionBranches(
  target: string,
  blocks: unknown[],
  scope: {
    pageId: string;
    headingPath: string[];
    descendants: boolean;
    header: boolean;
  },
) {
  const result: Branch[] = [];
  const headings: string[] = [];
  let columns: string | undefined;
  for (const raw of blocks) {
    const item = blockAt(target, raw);
    if (item.archived || item.in_trash) continue;
    const path = () => [...scope.headingPath, ...headings.filter(Boolean)];
    if (item.type === "child_page" || item.type === "child_database") {
      if (scope.descendants)
        result.push({
          kind: item.type,
          key: compact(item.id),
          headingPath: path(),
        });
      continue;
    }
    const content = blockContent(item);
    if (!content) continue;
    const { key, structure, text, links, hasChildren, header } = content;
    const level = /^heading_([123])$/.exec(structure)?.[1];
    if (level) {
      headings.length = Number(level) - 1;
      headings.push(text);
    }
    const headingPath = path();
    if (scope.header && structure === "table_row") {
      if (columns) headingPath.push(columns);
      else columns = text;
    }
    const address = { headingPath, url: pageUrl(scope.pageId) + "#" + key };
    result.push({
      kind: "block",
      key,
      hasChildren,
      header: !!header,
      address,
      passage: {
        location: item.id,
        text,
        structure,
        ...address,
        ...(links ? { links } : {}),
      },
    });
  }
  return result;
}

const option = z.object({ name: z.string() });
const date = z.object({ start: z.string(), end: label });
function propertyValue(prop: z.infer<typeof property>) {
  const raw = prop[prop.type];
  if (raw == null) return;
  switch (prop.type) {
    case "title":
    case "rich_text": {
      const parts = richText.parse(raw);
      return { text: plain(parts), ...links(parts) };
    }
    case "select":
    case "status":
      return { text: option.parse(raw).name };
    case "multi_select":
      return {
        text: z
          .array(option)
          .parse(raw)
          .map((o) => o.name)
          .join(", "),
      };
    case "date": {
      const value = date.parse(raw);
      return { text: [value.start, value.end].filter(Boolean).join(" – ") };
    }
    case "number":
      return { text: String(z.number().parse(raw)) };
    case "checkbox":
      return { text: String(z.boolean().parse(raw)) };
    case "url": {
      const url = z.string().parse(raw);
      return { text: url, ...links([{ plain_text: url, href: url }]) };
    }
  }
}

export function notionSelection(
  raw: unknown,
  target: string,
  owner:
    | { kind: "child"; id: string }
    | { kind: "entry"; id: string; database: string }
    | { kind: "root" },
) {
  const node = selection.parse(raw);
  if (compact(node.id) !== compact(target)) throw new PartialPage(null);
  if (node.archived || node.in_trash) return null;
  if (owner.kind === "child" && !belongsTo(node.parent, owner.id)) return null;
  if (owner.kind === "entry") {
    const p = node.parent;
    if (
      node.object !== "page" ||
      p.type !== "data_source_id" ||
      compact(p.data_source_id) !== compact(owner.id) ||
      (p.database_id && compact(p.database_id) !== compact(owner.database))
    )
      return null;
  }
  return node;
}

export function notionTitle(node: Selection) {
  if (node.object === "database")
    return plain(node.title) || "Untitled database";
  const prop = Object.values(node.properties).find((p) => p.type === "title");
  return (prop && propertyValue(prop)?.text) || "Untitled page";
}

export function notionProperties(
  node: z.infer<typeof page>,
  headingPath: string[],
) {
  const passages: Passage[] = [];
  for (const [name, prop] of Object.entries(node.properties)) {
    if (prop.type === "title") continue;
    const value = propertyValue(prop);
    if (!value?.text.trim()) continue;
    passages.push({
      ...value,
      text: name + " · " + value.text,
      structure: "property",
      location: compact(node.id) + "/" + prop.id,
      url: pageUrl(node.id),
      headingPath,
    });
  }
  return passages;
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

export function notionPropertyParts(
  prop: z.infer<typeof property>,
  results: unknown[],
) {
  return results.map((value) => {
    const item = property.parse(value);
    if (item.type !== prop.type || item.id !== prop.id)
      throw new PartialPage(null);
    return text.parse(item[prop.type]);
  });
}

type Listing = "entries" | "comments" | "blocks" | { propertyId: string };
function listPath(kind: Exclude<Listing, "entries">, target: string) {
  if (kind === "blocks") return "blocks/" + target + "/children?";
  if (kind === "comments") return "comments?block_id=" + target + "&";
  const key = decodeURIComponent(kind.propertyId);
  if (!key || key === "." || key === ".." || /[/\\]/.test(key))
    throw new PartialPage(null);
  return "pages/" + target + "/properties/" + encodeURIComponent(key) + "?";
}

function notionLists(get: Client) {
  let bytes = 0;
  return async function list(kind: Listing, target: string) {
    const items: unknown[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const params = {
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      };
      const query =
        "page_size=100" +
        (cursor ? "&start_cursor=" + encodeURIComponent(cursor) : "");
      const raw =
        kind === "entries"
          ? await get(api + "data_sources/" + target + "/query", {
              ...params,
              sorts: [{ timestamp: "created_time", direction: "ascending" }],
            })
          : await get(api + listPath(kind, target) + query);
      bytes += Buffer.byteLength(JSON.stringify(raw));
      if (bytes > 8 * 1024 * 1024) throw new PartialPage(cursor);
      const batch = notionBatch(raw, cursor, seen);
      items.push(...batch.items);
      if (items.length > 2000) throw new PartialPage(cursor);
      cursor = batch.cursor;
      if (cursor) seen.add(cursor);
    } while (cursor);
    return items;
  };
}

async function rootSelection(
  get: Client,
  target: string,
  descendants: boolean,
) {
  let raw: unknown;
  try {
    raw = await get(api + "pages/" + target);
  } catch (error) {
    if (
      !descendants ||
      !(error instanceof ReadError) ||
      !["missing", "invalid"].includes(error.result.status)
    )
      throw error;
    raw = await get(api + "databases/" + target);
  }
  const root = notionSelection(raw, target, { kind: "root" });
  if (root?.object === "database" && !descendants)
    throw new ReadError({ status: "invalid" });
  return root;
}

type Page = z.infer<typeof page>;
type BlockRef = { key: string; passage?: Passage };
type PageScan = { blocks: BlockRef[]; reusable: boolean; depth: number };

function restoredBlocks(passages: ContextBaseline["passages"]) {
  const blocks = new Map<string, Passage>();
  for (const entry of passages) {
    const { url, text, structure, headingPath, links } = entry;
    if (entry.kind || !url?.includes("#") || !headingPath) continue;
    const [location, part] = entry.location.split(" · part ");
    if (
      !location ||
      !uuid.safeParse(location).success ||
      !url.endsWith("#" + compact(location))
    )
      continue;
    const saved = blocks.get(url);
    if (part && saved) {
      saved.text += text;
      continue;
    }
    blocks.set(url, {
      location,
      text,
      structure,
      headingPath,
      url,
      ...(links ? { links } : {}),
    });
  }
  return blocks;
}

function restoredFeedback(
  previous: ContextBaseline | undefined,
  unchanged: Set<string>,
  targets: Map<string, Address>,
) {
  const stored = new Map<string, Passage[]>();
  const affected = previous?.notionCommentTargets?.map(compact);
  if (!previous || !affected?.length || affected.some((id) => !targets.has(id)))
    return stored;
  const updated = new Set(affected);
  for (const id of unchanged)
    if (!updated.has(id) && targets.has(id)) stored.set(id, []);
  for (const entry of previous.passages) {
    if (entry.kind !== "feedback") continue;
    const [location, part] = entry.location.split(" · part ");
    const target = location?.split("/")[0];
    if (!target) return new Map<string, Passage[]>();
    const messages = stored.get(target);
    if (!messages) continue;
    const { discussionId, messageId, reply, text, links } = entry;
    const address = targets.get(target);
    if (
      !address ||
      address.url !== entry.url ||
      !discussionId ||
      !messageId ||
      location !== discussionId + "/" + messageId
    ) {
      stored.delete(target);
      continue;
    }
    const last = messages.at(-1);
    if (part && part !== "1") {
      if (last?.location !== location) stored.delete(target);
      else last.text += text;
      continue;
    }
    messages.push({
      ...discussionPassage(discussionId, messageId, !!reply, text, links),
      ...address,
    });
  }
  return stored;
}

export function notionPageCache(
  accountId: string,
  externalId: string,
  descendants: boolean,
  previous: ContextBaseline | undefined,
) {
  const notion: ContextNotionState = { descendants, pages: {} };
  const active =
    previous?.accountId === accountId &&
    previous.externalId === externalId &&
    previous.notion?.descendants === descendants
      ? previous
      : undefined;
  const indexed = restoredBlocks(active?.passages ?? []);
  const unchanged = new Set<string>();
  function version(node: Page, path: string[], blocks: BlockRef[]) {
    return createHash("sha256")
      .update(
        JSON.stringify([
          accountId,
          externalId,
          descendants,
          node.id,
          node.last_edited_time,
          node.parent,
          path,
          blocks.map(({ key, passage }) => [
            key,
            passage?.structure,
            passage && contextText(passage.text),
          ]),
        ]),
      )
      .digest("hex");
  }
  function save(node: Page, path: string[], blocks: BlockRef[]) {
    notion.pages[compact(node.id)] = {
      version: version(node, path, blocks),
      blocks: blocks.map((b) => b.key),
    };
  }
  function read(node: Page, path: string[]) {
    const pageId = compact(node.id);
    const prior = active?.notion?.pages?.[pageId];
    if (
      !Array.isArray(prior?.blocks) ||
      prior.blocks.some((key) => !uuid.safeParse(key).success)
    )
      return;
    const blocks = prior.blocks.map((key) => ({
      key,
      passage: indexed.get(pageUrl(pageId) + "#" + key),
    }));
    if (version(node, path, blocks) !== prior.version) return;
    unchanged.add(pageId);
    for (const block of blocks) unchanged.add(block.key);
    return blocks;
  }
  function feedback(targets: Map<string, Address>) {
    return restoredFeedback(active, unchanged, targets);
  }
  return { notion, read, save, feedback };
}

async function traverse(
  root: Selection,
  get: Client,
  cache: ReturnType<typeof notionPageCache>,
) {
  const { notion } = cache;
  const { descendants } = notion;
  let incremental = false;
  const list = notionLists(get);
  const eventIds = new Set<string>();
  const targets = new Map<string, Address>();
  const passages: Passage[] = [];
  const issues = new Set<string>();
  let withhold = false;
  let cursor: string | null = null;
  function register(key: string) {
    if (eventIds.has(key) || eventIds.size >= 2000) throw new PartialPage(null);
    eventIds.add(key);
  }
  async function branch(label: string, key: string, read: () => Promise<void>) {
    try {
      await read();
    } catch (error) {
      if (error instanceof ReadError) {
        if (error.result.status === "retry") throw error;
        if (
          error.result.status === "missing" ||
          error.result.status === "denied"
        )
          withhold = true;
      } else if (error instanceof PartialPage) cursor ??= error.cursor;
      else if (!(error instanceof z.core.$ZodError)) throw error;
      issues.add(label + " unavailable or incomplete · " + key);
    }
  }
  async function visitDatabase(node: z.infer<typeof database>, path: string[]) {
    for (const source of node.data_sources) {
      const sourceId = compact(source.id);
      register(sourceId);
      await branch("Database entries", sourceId, async () => {
        const rows = await list("entries", sourceId);
        for (const raw of rows) {
          const key = compact(z.object({ id: uuid }).parse(raw).id);
          const entry = notionSelection(raw, key, {
            kind: "entry",
            id: sourceId,
            database: node.id,
          });
          if (!entry) continue;
          await branch("Database page", key, () =>
            visit(entry, [...path, source.name]),
          );
        }
      });
    }
  }
  async function visitBlocks(
    pageId: string,
    target: string,
    headingPath: string[],
    header: boolean,
    scan: PageScan,
  ) {
    const items = notionBranches(target, await list("blocks", target), {
      pageId,
      headingPath,
      descendants,
      header,
    });
    for (const item of items) {
      const { key } = item;
      if (item.kind !== "block") {
        scan.reusable = false;
        const page = item.kind === "child_page";
        await branch(page ? "Page" : "Database", key, async () => {
          const raw = await get(api + (page ? "pages/" : "databases/") + key);
          const child = notionSelection(raw, key, {
            kind: "child",
            id: target,
          });
          if (!child) return;
          if (child.object !== (page ? "page" : "database"))
            throw new PartialPage(null);
          await visit(child, item.headingPath);
        });
        continue;
      }
      register(key);
      targets.set(key, item.address);
      const passage = item.passage.text.trim() ? item.passage : undefined;
      if (passage) passages.push(passage);
      else if (item.address.headingPath.length !== scan.depth)
        scan.reusable = false;
      scan.blocks.push({ key, passage });
      if (item.hasChildren)
        await branch("Nested blocks", key, () =>
          visitBlocks(pageId, key, item.address.headingPath, item.header, scan),
        );
    }
  }
  async function visit(node: Selection, path: string[]) {
    const key = compact(node.id);
    register(key);
    if (node.object === "page") {
      for (const prop of Object.values(node.properties)) {
        if (prop.type !== "title" && prop.type !== "rich_text") continue;
        const parts = richText.parse(prop[prop.type]);
        if (parts.filter((part) => part.type === "mention").length < 25)
          continue;
        prop[prop.type] = notionPropertyParts(
          prop,
          await list({ propertyId: prop.id }, key),
        );
      }
    }
    const headingPath = [...path, notionTitle(node)];
    if (node.object === "database") return visitDatabase(node, headingPath);
    targets.set(key, { headingPath, url: pageUrl(key) });
    passages.push(...notionProperties(node, headingPath));
    const reused = cache.read(node, headingPath);
    if (reused) {
      incremental = true;
      for (const { key: target, passage } of reused) {
        register(target);
        targets.set(target, {
          url: pageUrl(key) + "#" + target,
          headingPath: passage?.headingPath ?? headingPath,
        });
        if (passage) passages.push(passage);
      }
      cache.save(node, headingPath, reused);
      return;
    }
    const scan: PageScan = {
      blocks: [],
      reusable: true,
      depth: headingPath.length,
    };
    await visitBlocks(key, key, headingPath, false, scan);
    if (scan.reusable) cache.save(node, headingPath, scan.blocks);
  }

  await branch("Selection", compact(root.id), () => visit(root, []));
  const addresses = [...targets.entries()];
  const stored = cache.feedback(targets);
  for (let offset = 0; offset < addresses.length; offset += 3) {
    const comments = await Promise.all(
      addresses.slice(offset, offset + 3).map(async ([key, address]) => {
        const existing = stored.get(key);
        if (existing) return existing;
        let feedback: Passage[] = [];
        await branch("Comments", key, async () => {
          const entries = notionFeedback(key, await list("comments", key));
          feedback = entries.map((entry) => ({ ...entry, ...address }));
        });
        return feedback;
      }),
    );
    passages.push(...comments.flat());
  }
  return {
    passages: issues.size ? [] : passages,
    ...(issues.size ? {} : { notion, incremental }),
    eventIds: [...eventIds],
    issues: [...issues],
    withhold,
    cursor,
  };
}

export async function readNotion(
  scope: { id: string; url: string },
  get: Client,
  options: ReadOptions,
): Promise<ContextRead> {
  const auth = z
    .object({ id, name: label, bot: z.object({ workspace_name: label }) })
    .parse(await get(api + "users/me"));
  const descendants = options.descendants === true;
  if (
    options.previous &&
    (auth.id !== options.previous.accountId ||
      scope.id !== options.previous.externalId)
  )
    return { status: "denied" };
  const root = await rootSelection(get, scope.id, descendants);
  if (!root) return { status: "missing" };
  const cache = notionPageCache(
    auth.id,
    scope.id,
    descendants,
    options.previous,
  );
  const contents = await traverse(root, get, cache);
  return {
    ...contents,
    descendants,
    status: contents.issues.length ? "partial" : "ok",
    url: scope.url,
    title: notionTitle(root),
    accountId: auth.id,
    account:
      [auth.name, auth.bot.workspace_name].filter(Boolean).join(" · ") ||
      auth.id,
    externalId: scope.id,
    author: root.created_by.id,
    modifiedAt: root.last_edited_time,
  };
}
