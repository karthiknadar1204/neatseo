import { expect, test } from "bun:test";
import {
  notionBatch,
  notionBranches,
  notionFeedback,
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
