import { expect, test } from "bun:test";
import { sourcePassages } from "../src/context-readers";
import {
  notionBatch,
  notionBranches,
  notionFeedback,
  notionPageCache,
  notionProperties,
  notionPropertyParts,
  notionSelection,
  notionTitle,
} from "../src/context-notion";

const compact = (key: string) => key.replaceAll("-", "");
function block(target: string, type: string, body: unknown) {
  return {
    object: "block",
    id: crypto.randomUUID(),
    parent: { type: "block_id", block_id: target },
    type,
    has_children: false,
    [type]: body,
  };
}
function page(parent: unknown) {
  return {
    id: crypto.randomUUID(),
    object: "page",
    parent,
    in_trash: false,
    last_edited_time: new Date().toISOString(),
    created_by: { id: crypto.randomUUID() },
    properties: {
      Name: {
        type: "title",
        id: "title",
        title: [{ plain_text: "Access policy" }],
      },
    },
  };
}

test("Nested blocks preserve headings, safe links, list order and the direct target even across batches", () => {
  const pageId = crypto.randomUUID();
  const scope = {
    pageId,
    headingPath: ["Policies"],
    descendants: false,
    header: false,
  };
  const heading = block(pageId, "heading_1", {
    rich_text: [{ plain_text: "Regions" }],
  });
  const first = block(pageId, "heading_2", {
    rich_text: [{ plain_text: "Europe" }],
  });
  const second = block(pageId, "heading_2", {
    rich_text: [{ plain_text: "Asia" }],
  });
  const link = {
    plain_text: "Regional terms",
    href: "https://example.org/terms",
  };
  const item = block(pageId, "numbered_list_item", {
    rich_text: [link, { plain_text: " apply", href: "javascript:bad()" }],
  });
  const logs = Array.from({ length: 95 }, () =>
    block(pageId, "paragraph", { rich_text: [{ plain_text: "Terms" }] }),
  );
  const cursor = crypto.randomUUID();
  const a = notionBatch(
    { results: [heading, first, ...logs], next_cursor: cursor, has_more: true },
    null,
    new Set(),
  );
  const b = notionBatch(
    { results: [item, second], next_cursor: null, has_more: false },
    a.cursor,
    new Set([cursor]),
  );
  const nodes = notionBranches(pageId, [...a.items, ...b.items], scope);
  expect(nodes).toHaveLength(99);
  expect(nodes.at(-2)).toMatchObject({
    kind: "block",
    passage: {
      text: "Regional terms apply",
      structure: "numbered_list_item",
      headingPath: ["Policies", "Regions", "Europe"],
      url: "https://www.notion.so/" + compact(pageId) + "#" + compact(item.id),
      links: [{ text: "Regional terms", url: link.href }],
    },
  });
  expect(nodes.at(-1)).toMatchObject({
    passage: { headingPath: ["Policies", "Regions", "Asia"] },
  });
  expect(() =>
    notionBatch(
      { results: [item], next_cursor: null, has_more: true },
      cursor,
      new Set(),
    ),
  ).toThrow();
  expect(() => notionBranches(crypto.randomUUID(), [item], scope)).toThrow();
});

test("Each table row retains the selected page, column headings and original block after an edit", () => {
  const pageId = crypto.randomUUID(),
    table = crypto.randomUUID();
  const scope = {
    pageId,
    headingPath: ["Price list"],
    descendants: false,
    header: true,
  };
  const cells = (...labels: string[]) => ({
    cells: labels.map((plain_text) => [{ plain_text }]),
  });
  const title = block(table, "table_row", cells("Tier", "Cost"));
  const row = block(table, "table_row", cells("Plus", "$10"));
  const original = notionBranches(table, [title, row], scope);
  const changed = notionBranches(
    table,
    [title, { ...row, table_row: cells("Plus", "$12") }],
    scope,
  );
  expect(original[1]).toMatchObject({
    passage: { location: row.id, text: "Plus | $10" },
  });
  expect(changed[1]).toMatchObject({
    passage: {
      location: row.id,
      text: "Plus | $12",
      headingPath: ["Price list", "Tier | Cost"],
    },
  });
});

test("Descendants require explicit inclusion and a currently valid parent, including after restoration", () => {
  const pageId = crypto.randomUUID();
  const scope = {
    pageId,
    headingPath: ["Main"],
    descendants: false,
    header: false,
  };
  const links = ["child_page", "child_database", "link_to_page"].map((kind) =>
    block(pageId, kind, {}),
  );
  expect(notionBranches(pageId, links, scope)).toEqual([]);
  expect(
    notionBranches(pageId, links, { ...scope, descendants: true }).map(
      (b) => b.kind,
    ),
  ).toEqual(["child_page", "child_database"]);
  const owner = { kind: "child", id: pageId } as const;
  const child = page({ type: "page_id", page_id: pageId });
  const moved = {
    ...child,
    parent: { type: "page_id", page_id: crypto.randomUUID() },
  };
  expect(notionSelection(child, child.id, owner)?.id).toBe(child.id);
  expect(notionSelection(moved, child.id, owner)).toBeNull();
  expect(
    notionSelection({ ...child, in_trash: true }, child.id, owner),
  ).toBeNull();
  expect(notionSelection(child, child.id, owner)?.id).toBe(child.id);
  expect(() => notionSelection(child, crypto.randomUUID(), owner)).toThrow();
});

test("Only database entries under the chosen source contribute business properties", () => {
  const source = crypto.randomUUID(),
    database = crypto.randomUUID();
  const row = page({
    type: "data_source_id",
    data_source_id: source,
    database_id: database,
  });
  const owner = { kind: "entry", id: source, database } as const;
  const full = {
    ...row,
    properties: {
      ...row.properties,
      Stage: { id: "stage", type: "status", status: { name: "Beta" } },
      Seats: { id: "seats", type: "number", number: 0 },
      Active: { id: "active", type: "checkbox", checkbox: false },
      People: {
        id: "owner",
        type: "people",
        people: [{ name: "Personal name" }],
      },
      Related: {
        id: "ref",
        type: "relation",
        relation: [{ id: crypto.randomUUID() }],
      },
    },
  };
  const selected = notionSelection(full, row.id, owner);
  if (!selected || selected.object !== "page") throw Error("Missing page");
  const path = ["Plans", notionTitle(selected)];
  const props = notionProperties(selected, path);
  expect(path).toEqual(["Plans", "Access policy"]);
  expect(props.map((s) => s.text)).toEqual([
    "Stage · Beta",
    "Seats · 0",
    "Active · false",
  ]);
  expect(props[0]?.location).toBe(compact(row.id) + "/stage");
  expect(
    notionSelection(full, row.id, { ...owner, database: crypto.randomUUID() }),
  ).toBeNull();
  expect(
    notionSelection(full, row.id, { ...owner, id: crypto.randomUUID() }),
  ).toBeNull();
});

test("A discussion and its replies remain feedback even when quoting an approved claim", () => {
  const target = crypto.randomUUID();
  const comment = {
    object: "comment",
    id: crypto.randomUUID(),
    parent: { type: "block_id", block_id: target },
    discussion_id: crypto.randomUUID(),
    rich_text: [{ plain_text: "Only annual plans include training." }],
  };
  const reply = {
    ...comment,
    id: crypto.randomUUID(),
    rich_text: [
      { plain_text: "See the agreement", href: "https://example.org/terms" },
    ],
  };
  const first = notionFeedback(target, [comment, reply, reply]);
  const edit = notionFeedback(target, [
    comment,
    { ...reply, rich_text: [{ plain_text: "Corrected." }] },
  ]);
  expect(first.map((p) => p.kind)).toEqual(["feedback", "feedback"]);
  expect(first[0]?.location).not.toBe(first[1]?.location);
  expect(first[1]?.links).toEqual([
    { text: "See the agreement", url: "https://example.org/terms" },
  ]);
  expect(edit[1]?.location).toBe(first[1]?.location);
  expect(edit[1]?.text).toBe("Corrected.");
  const other = {
    ...comment,
    id: crypto.randomUUID(),
    discussion_id: crypto.randomUUID(),
  };
  const batch = notionFeedback(target, [comment, comment, other, reply]);
  expect(batch.map((item) => item.reply ?? false)).toEqual([
    false,
    false,
    true,
  ]);
  expect(batch[0]?.discussionId).toBe(batch[2]?.discussionId);
  expect(batch[0]?.discussionId).not.toBe(batch[1]?.discussionId);
  expect(batch[2]?.messageId).toBe(compact(reply.id));
  expect(batch[2]?.stage).toBe("discussion");
});

test("A known comment webhook reuses only unaffected discussions on unchanged pages, including split replies", () => {
  const account = crypto.randomUUID();
  const item = page({ type: "workspace", workspace: true });
  const node = notionSelection(item, item.id, { kind: "root" });
  if (node?.object !== "page") throw Error("Missing root");
  const pageId = compact(item.id);
  const path = [notionTitle(node)];
  const url = "https://www.notion.so/" + pageId;
  const a = compact(crypto.randomUUID());
  const b = compact(crypto.randomUUID());
  const addresses = new Map([
    [pageId, { url, headingPath: path }],
    [a, { url: url + "#" + a, headingPath: path }],
    [b, { url: url + "#" + b, headingPath: path }],
  ]);
  const comment = {
    object: "comment",
    id: crypto.randomUUID(),
    parent: { type: "block_id", block_id: a },
    discussion_id: crypto.randomUUID(),
    rich_text: [{ plain_text: "How long?" }],
  };
  const reply = {
    ...comment,
    id: crypto.randomUUID(),
    rich_text: [{ plain_text: "An answer in detail. ".repeat(500) }],
  };
  const messages = notionFeedback(a, [comment, reply]).map((entry) => ({
    ...entry,
    ...addresses.get(a),
  }));
  const first = notionPageCache(account, pageId, false, undefined);
  first.save(node, path, [{ key: a }, { key: b }]);
  const scan = (selected: typeof node, notionCommentTargets?: string[]) => {
    const cache = notionPageCache(account, pageId, false, {
      accountId: account,
      externalId: pageId,
      modifiedAt: item.last_edited_time,
      passages: sourcePassages(messages),
      notion: first.notion,
      notionCommentTargets,
    });
    cache.read(selected, path);
    return cache.feedback(addresses);
  };
  const incremental = scan(node, [b]);
  expect(incremental.has(b)).toBe(false);
  expect(incremental.get(pageId)).toEqual([]);
  expect(incremental.get(a)).toEqual(messages);
  expect(scan(node, [pageId, a]).has(a)).toBe(false);
  expect(scan(node).size).toBe(0);
  expect(scan(node, []).size).toBe(0);
  expect(scan(node, [compact(crypto.randomUUID())]).size).toBe(0);
  const newer = {
    ...node,
    last_edited_time: new Date(
      Date.parse(item.last_edited_time) + 1000,
    ).toISOString(),
  };
  expect(scan(newer, [b]).size).toBe(0);
});

test("Rich text properties keep every supplied mention and reject another field's items", () => {
  const prop = { type: "rich_text", id: "field" };
  const items = Array.from({ length: 32 }, (_, i) => ({
    ...prop,
    object: "property_item",
    rich_text: { plain_text: String(i), type: "mention" },
  }));
  const parts = notionPropertyParts(prop, items);
  expect(parts).toHaveLength(32);
  expect(parts.at(-1)?.plain_text).toBe("31");
  expect(() =>
    notionPropertyParts(prop, [{ ...items[0], id: "other" }]),
  ).toThrow("Incomplete Notion page");
});

test("An unchanged page reuses segmented blocks but keeps all comment addresses live", () => {
  const workspace = crypto.randomUUID();
  const item = page({ type: "workspace", workspace: true });
  const node = notionSelection(item, item.id, { kind: "root" });
  if (node?.object !== "page") throw Error("Missing root");
  const pageId = compact(item.id);
  const path = [notionTitle(node)];
  const plain = (plain_text: string) =>
    block(item.id, "paragraph", { rich_text: [{ plain_text }] });
  const long = "Chaque équipe conserve son propre historique. ".repeat(134);
  const blank = plain("");
  const paragraph = plain(long);
  const content = notionBranches(
    item.id,
    [plain("For editors."), paragraph, blank],
    {
      pageId,
      headingPath: path,
      descendants: false,
      header: false,
    },
  ).flatMap((b) =>
    b.kind === "block"
      ? [{ key: b.key, passage: b.passage.text ? b.passage : undefined }]
      : [],
  );
  const first = notionPageCache(workspace, pageId, false, undefined);
  expect(first.read(node, path)).toBeUndefined();
  first.save(node, path, content);
  expect(JSON.stringify(first.notion)).not.toContain("historique");
  const comment = {
    object: "comment",
    id: crypto.randomUUID(),
    parent: { type: "block_id", block_id: paragraph.id },
    discussion_id: crypto.randomUUID(),
    rich_text: [{ plain_text: "Review before sharing." }],
  };
  const feedback = notionFeedback(paragraph.id, [comment]).map((p) => ({
    ...p,
    url: content[1]!.passage!.url,
    headingPath: path,
  }));
  const passages = sourcePassages([
    ...content.flatMap((b) => (b.passage ? [b.passage] : [])),
    ...feedback,
  ]);
  expect(passages.length).toBeGreaterThan(3);
  const previous = {
    accountId: workspace,
    externalId: pageId,
    modifiedAt: item.last_edited_time,
    passages,
    notion: first.notion,
  };
  const cache = notionPageCache(workspace, pageId, false, previous);
  const restored = cache.read(node, path);
  expect(restored).toEqual(content);
  if (!restored) throw Error("Missing restored blocks");
  expect(restored.at(-1)?.key).toBe(compact(blank.id));
  const withNewFeedback = notionFeedback(paragraph.id, [
    { ...comment, rich_text: [{ plain_text: "Updated review." }] },
  ]);
  const result = sourcePassages([
    ...restored.flatMap((b) => (b.passage ? [b.passage] : [])),
    ...withNewFeedback,
  ]);
  expect(result.slice(0, -1)).toEqual(passages.slice(0, -1));
  expect(result.at(-1)?.text).toBe("Updated review.");
  expect(restored.some((b) => b.passage?.kind === "feedback")).toBe(false);
  expect(cache.read(node, ["Changed heading"])).toBeUndefined();
  expect(
    cache.read(
      {
        ...node,
        last_edited_time: new Date(
          Date.parse(item.last_edited_time) + 1000,
        ).toISOString(),
      },
      path,
    ),
  ).toBeUndefined();
  expect(
    notionPageCache(workspace, pageId, true, previous).read(node, path),
  ).toBeUndefined();
  expect(
    notionPageCache(crypto.randomUUID(), pageId, false, previous).read(
      node,
      path,
    ),
  ).toBeUndefined();
  expect(
    notionPageCache(workspace, crypto.randomUUID(), false, previous).read(
      node,
      path,
    ),
  ).toBeUndefined();
  expect(
    notionPageCache(workspace, pageId, false, {
      ...previous,
      passages: [],
    }).read(node, path),
  ).toBeUndefined();
  expect(
    notionPageCache(workspace, pageId, false, {
      ...previous,
      passages: passages.filter((p) => !p.location.endsWith(" · part 2")),
    }).read(node, path),
  ).toBeUndefined();
});

test("Each entry has its own version and moved pages or unverified memberships cannot reuse cached blocks", () => {
  const account = crypto.randomUUID();
  const selected = compact(crypto.randomUUID());
  const source = crypto.randomUUID();
  const rows = [
    page({ type: "data_source_id", data_source_id: source }),
    page({ type: "data_source_id", data_source_id: source }),
  ];
  const owner = { kind: "entry", id: source, database: selected } as const;
  const cache = notionPageCache(account, selected, true, undefined);
  const path = ["Services", "Offices"];
  const [a, b] = rows.map((row) => {
    const node = notionSelection(row, row.id, owner);
    if (!node || node.object !== "page") throw Error("Missing entry");
    cache.save(node, path, []);
    return node;
  });
  if (!a || !b) throw Error("Missing entries");
  const previous = {
    accountId: account,
    externalId: selected,
    modifiedAt: null,
    passages: [],
    notion: cache.notion,
  };
  const check = notionPageCache(account, selected, true, previous);
  expect(
    check.read(
      {
        ...a,
        parent: { type: "data_source_id", data_source_id: crypto.randomUUID() },
      },
      path,
    ),
  ).toBeUndefined();
  expect(check.read(b, path)).toEqual([]);
  check.save(b, path, []);
  expect(Object.keys(check.notion.pages)).toEqual([compact(b.id)]);
  expect(
    notionPageCache(account, selected, true, undefined).read(b, path),
  ).toBeUndefined();
});
