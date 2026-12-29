import { expect, test } from "bun:test";
import { driveDiscussionScan } from "../src/context-doc-comments";
import {
  documentCheckpoint,
  documentSync,
  driveCheckpointFailure,
  driveChangePage,
  driveSync,
  googleDocument,
  selectedDriveFile,
} from "../src/context-docs";
import {
  checkedContextPayload,
  contextLocation,
  sourcePassages,
} from "../src/context-readers";

const exampleId = crypto.randomUUID();
const url = "https://docs.google.com/document/d/" + exampleId + "/edit";
const selection = contextLocation(
  "google-docs",
  url + "?tab=t.a#heading=h.first",
);
if (selection?.provider !== "google-docs") throw new Error("Missing selection");
const selected = selection;
const other = crypto.randomUUID();
const text = (content: string) => ({ textRun: { content } });
const paragraph = (content: string) => ({
  paragraph: { elements: [text(content)] },
});
const row = (values: string[], header: boolean) => ({
  tableCells: values.map((value) => ({ content: [paragraph(value)] })),
  tableRowStyle: { tableHeader: header },
});
const child = {
  tabId: "t.b",
  title: "Rates",
  documentTab: {
    body: {
      content: [
        {
          paragraph: {
            paragraphStyle: { namedStyleType: "HEADING_2", headingId: "h.us" },
            elements: [text("United States")],
          },
        },
        {
          paragraph: {
            bullet: { nestingLevel: 1 },
            elements: [
              {
                textRun: {
                  content: "Taxes",
                  textStyle: { link: { url: "https://billing.example.org/" } },
                },
              },
              text(" are extra."),
            ],
          },
        },
        {
          table: {
            tableRows: [
              row(["Plan", "Cost"], true),
              row(["Annual", "$20"], false),
            ],
          },
        },
      ],
    },
  },
};
const root = {
  tabId: "t.a",
  title: "Plans",
  documentTab: { body: { content: [paragraph("Current plans")] } },
  childTabs: [child],
};
const document = {
  documentId: exampleId,
  title: "Subscriptions",
  suggestionsViewMode: "PREVIEW_WITHOUT_SUGGESTIONS",
  tabs: [root],
  comments: [{ content: "Raise the price to $49." }],
};

const readAt = Date.now();
const modifiedTime = new Date(readAt - 60_000).toISOString();
const accountId = crypto.randomUUID();
const current = {
  status: "unchanged" as const,
  accountId,
  externalId: selected.id,
  modifiedAt: modifiedTime,
  cursor: crypto.randomUUID(),
};
function selectedBody() {
  const doc = googleDocument(selected, document);
  if (doc.status !== "ok") throw new Error("Missing accepted text");
  return {
    ...current,
    ...doc,
    status: "ok" as const,
    url: selected.url,
    account: accountId,
    author: null,
  };
}
const reply = {
  id: crypto.randomUUID(),
  modifiedTime,
  deleted: false,
  content: "I agree.",
};
const thread = {
  id: crypto.randomUUID(),
  content: "Please check this.",
  deleted: false,
  resolved: false,
  modifiedTime,
  replies: [reply],
};
function imported(comments: unknown[]) {
  const scan = driveDiscussionScan(selected, undefined, readAt);
  scan.accept(checkedContextPayload(200, { comments }, null));
  const result = scan.finish(selectedBody(), accountId);
  if (result.status !== "ok") throw new Error("Incomplete Drive import");
  return { ...result, passages: sourcePassages(result.passages) };
}

test("Google comments and complete reply lists are read only on the selected file and stay separate from the document", () => {
  const scan = driveDiscussionScan(selected, undefined, readAt);
  const url = new URL(scan.next()!);
  expect(url.origin + url.pathname).toBe(
    "https://www.googleapis.com/drive/v3/files/" + selected.id + "/comments",
  );
  expect(url.searchParams.has("startModifiedTime")).toBe(false);
  expect(url.searchParams.get("includeDeleted")).toBe("true");
  expect(url.searchParams.get("fields")).toContain("replies(");
  expect(url.searchParams.get("fields")).not.toContain("author");
  const next = crypto.randomUUID();
  scan.accept({ comments: [thread], nextPageToken: next });
  expect(new URL(scan.next()!).searchParams.get("pageToken")).toBe(next);
  expect(() => scan.finish(selectedBody(), accountId)).toThrow("Incomplete");
  const edited = {
    ...reply,
    modifiedTime: new Date(readAt).toISOString(),
    content: "Check the source.",
  };
  const update = {
    ...thread,
    modifiedTime: edited.modifiedTime,
    replies: [edited, reply, edited],
  };
  scan.accept({ comments: [update, thread, update] });
  expect(scan.next()).toBeNull();
  const doc = selectedBody();
  const result = scan.finish(doc, accountId);
  if (result.status !== "ok") throw new Error("Missing document");
  expect(result.commentsSince).toBe(new Date(readAt).toISOString());
  expect(result.passages.slice(0, doc.passages.length)).toEqual(doc.passages);
  const shared = {
    kind: "feedback",
    stage: "discussion",
    discussionId: selected.id + "/" + thread.id,
    url: selected.url,
  };
  expect(result.passages.slice(doc.passages.length)).toMatchObject([
    { ...shared, messageId: thread.id, text: thread.content },
    { ...shared, messageId: reply.id, reply: true, text: edited.content },
  ]);
});

test("Removing Google discussion access or losing the saved title forces a fresh document read", () => {
  const previous = imported([thread]);
  const options = {
    drive: true,
    comments: true,
    previous,
    cursor: current.cursor,
  };
  expect(documentSync(accountId, exampleId, options, readAt).kind).toBe(
    "drive",
  );
  expect(
    documentSync(accountId, exampleId, { ...options, comments: false }, readAt)
      .kind,
  ).toBe("full");
  expect(
    documentSync(
      accountId,
      exampleId,
      { ...options, previous: { ...previous, title: undefined } },
      readAt,
    ).kind,
  ).toBe("full");
  expect(documentSync(accountId, other, options, readAt).kind).toBe("denied");
});

test("An overlapping Google comments scan advances its own timestamp without rewriting unchanged content", () => {
  const previous = imported([thread]);
  const later = readAt + 3_600_000;
  for (const comments of [[], [thread], [thread, thread]]) {
    const scan = driveDiscussionScan(selected, previous, later);
    const start = new URL(scan.next()!).searchParams.get("startModifiedTime");
    if (!start) throw new Error("Missing discussion time filter");
    expect(Date.parse(start)).toBeLessThan(readAt);
    scan.accept({ comments });
    expect(scan.finish(current, accountId)).toEqual({
      ...current,
      commentsSince: new Date(later).toISOString(),
    });
  }
});

test("A new document revision still imports only changed discussions until full reconciliation", () => {
  const previous = imported([thread]);
  const scan = driveDiscussionScan(selected, previous, readAt + 600_000);
  expect(
    new URL(scan.next()!).searchParams.has("startModifiedTime"),
  ).toBeTrue();
  const other = {
    ...thread,
    id: crypto.randomUUID(),
    content: "New thread",
    replies: [],
  };
  scan.accept({ comments: [other] });
  const doc = selectedBody();
  const result = scan.finish({ ...doc, title: "Edited" }, accountId);
  if (result.status !== "ok") throw new Error("Missing updated body");
  expect(result.title).toBe("Edited");
  expect(result.incremental).toBeTrue();
  expect(result.reusedBody).toBeUndefined();
  expect(result.passages.filter((p) => p.kind)).toHaveLength(3);
  expect(result.passages.filter((p) => !p.kind)).toEqual(doc.passages);
});

test("Google thread edits, replies, deletions, resolution and reopening are independent of body changes", () => {
  const removed = { ...thread, id: crypto.randomUUID() };
  const resolved = { ...thread, id: crypto.randomUUID() };
  const untouched = {
    ...thread,
    id: crypto.randomUUID(),
    content: "Longer review. ".repeat(330),
    replies: [],
  };
  const previous = imported([thread, removed, resolved, untouched]);
  const scan = driveDiscussionScan(selected, previous, readAt + 1000);
  const added = {
    ...reply,
    id: crypto.randomUUID(),
    content: "Use the newer source.",
  };
  scan.accept({
    comments: [
      { id: removed.id, modifiedTime, deleted: true },
      { ...resolved, resolved: true },
      {
        ...thread,
        content: "Edited.",
        replies: [{ ...reply, content: undefined, deleted: true }, added],
      },
    ],
  });
  const changed = scan.finish(current, accountId);
  if (changed.status !== "ok") throw new Error("Expected a discussion update");
  expect(changed.incremental).toBe(true);
  expect(changed.passages.filter((p) => !p.kind)).toEqual(
    previous.passages.filter((p) => !p.kind),
  );
  const messages = changed.passages.filter((p) => p.kind);
  expect(messages.map((m) => m.text).sort()).toEqual(
    ["Edited.", added.content, untouched.content].sort(),
  );
  expect(messages.find((m) => m.messageId === added.id)?.reply).toBe(true);
  const reopened = driveDiscussionScan(selected, changed, readAt + 2000);
  reopened.accept({
    comments: [
      {
        ...resolved,
        replies: [{ ...reply, action: "reopen", content: undefined }],
      },
    ],
  });
  const final = reopened.finish(current, accountId);
  if (final.status !== "ok") throw new Error("Expected reopened discussion");
  expect(
    final.passages
      .filter((p) => p.discussionId === selected.id + "/" + resolved.id)
      .map((p) => p.text),
  ).toEqual([resolved.content]);
});

test("A missing, invalid or future Google comment checkpoint triggers a complete list and clears absent discussions", () => {
  const previous = imported([thread]);
  for (const commentsSince of [
    undefined,
    "invalid",
    new Date(readAt + 1000).toISOString(),
  ]) {
    const scan = driveDiscussionScan(
      selected,
      { ...previous, commentsSince },
      readAt,
    );
    expect(new URL(scan.next()!).searchParams.has("startModifiedTime")).toBe(
      false,
    );
    scan.accept({ comments: [] });
    const result = scan.finish(current, accountId);
    if (result.status !== "ok")
      throw new Error("Expected absent comments to be removed");
    expect(result.passages).toEqual(previous.passages.filter((p) => !p.kind));
  }
});

test("Incomplete or ambiguous comment pages cannot advance a Google checkpoint", () => {
  const scan = driveDiscussionScan(selected, undefined, readAt);
  const first = { comments: [], nextPageToken: "repeat" };
  scan.accept(first);
  expect(() => scan.accept(first)).toThrow("Repeated");
  expect(() => scan.finish(selectedBody(), accountId)).toThrow();
  expect(() => imported([thread, { ...thread, content: "Conflict" }])).toThrow(
    "Ambiguous",
  );
  expect(imported([{ ...thread, resolved: undefined }]).passages).toEqual(
    imported([thread]).passages,
  );
  expect(() => imported([{ ...thread, content: undefined }])).toThrow(
    "Incomplete",
  );
  expect(() =>
    imported([{ ...thread, replies: [{ ...reply, content: undefined }] }]),
  ).toThrow("Incomplete");
  expect(() => imported([{ ...thread, replies: null }])).toThrow();
  const cleaned = imported([
    { ...thread, content: "api_key=example-test-key", replies: [] },
  ]);
  expect(cleaned.passages.at(-1)?.text).toBe("[redacted]");
});

test("A selected document keeps the accepted text, nested headings, tabs, list depth, tables and links across renames", () => {
  const result = googleDocument(
    selected,
    checkedContextPayload(200, document, null),
  );
  if (result.status !== "ok") throw new Error("Expected complete document");
  expect(result.passages.map((p) => p.text)).toEqual([
    "Current plans",
    "United States",
    "Taxes are extra.",
    "Plan | Cost",
    "Plan | Cost\nAnnual | $20",
  ]);
  expect(result.passages[2]).toMatchObject({
    headingPath: ["Plans", "Rates", "United States"],
    location: "t.b · 2",
    structure: "List item · level 2",
    links: [{ text: "Taxes", url: "https://billing.example.org/" }],
    url: url + "?tab=t.b#heading=h.us",
  });
  expect(googleDocument(selected, { ...document, title: "New name" })).toEqual({
    ...result,
    title: "New name",
  });
  expect(googleDocument(selected, { ...document, documentId: other })).toEqual({
    status: "denied",
  });
});

test("Incomplete or suggested content never silently replaces the selected document", () => {
  const inserted = {
    paragraph: {
      elements: [{ textRun: { content: "$49", suggestedInsertionIds: ["a"] } }],
    },
  };
  const brokenChild = {
    ...child,
    documentTab: { body: { content: [inserted] } },
  };
  for (const bad of [
    { ...document, tabs: [] },
    { ...document, tabs: [root, child] },
    { ...document, tabs: [root, { tabId: "t.missing" }] },
    { ...document, tabs: [{ ...root, childTabs: [brokenChild] }] },
    { ...document, suggestionsViewMode: "SUGGESTIONS_INLINE" },
    { ...document, suggestionsViewMode: "PREVIEW_SUGGESTIONS_ACCEPTED" },
    { ...document, suggestionsViewMode: undefined },
  ]) {
    expect(googleDocument(selected, bad)).toMatchObject({
      status: "partial",
      passages: [],
    });
  }
});

test("Google tab properties preserve the same nested path and heading links as inline metadata", () => {
  const nested = {
    tabProperties: {
      tabId: child.tabId,
      title: child.title,
      index: 0,
      parentTabId: root.tabId,
      nestingLevel: 1,
    },
    documentTab: child.documentTab,
  };
  const primary = {
    tabProperties: { tabId: root.tabId, title: root.title, index: 0 },
    documentTab: root.documentTab,
    childTabs: [nested],
  };
  expect(googleDocument(selected, { ...document, tabs: [primary] })).toEqual(
    googleDocument(selected, document),
  );
});

test("Unselected Drive changes are ignored and only a complete page supplies a new checkpoint", () => {
  const unselected = { changes: [{ fileId: other }], nextPageToken: "second" };
  expect(driveChangePage(unselected, selected.id)).toEqual({
    kind: "more",
    token: "second",
    changed: false,
  });
  const final = {
    changes: [{ fileId: exampleId, removed: true }],
    newStartPageToken: "end",
  };
  expect(driveChangePage(final, selected.id)).toEqual({
    kind: "complete",
    token: "end",
    changed: true,
  });
  expect(() =>
    driveChangePage({ ...unselected, ...final }, selected.id),
  ).toThrow();
  expect(() => driveChangePage({ changes: [] }, selected.id)).toThrow();
});

test("An unavailable Drive checkpoint can restart once without marking the selected document as deleted", () => {
  for (const status of [404, 410, 403, 429]) {
    let failure: unknown;
    try {
      checkedContextPayload(status, {}, null);
    } catch (error) {
      failure = error;
    }
    if (status === 404 || status === 410) {
      expect(driveCheckpointFailure(failure, true)).toBeNull();
      expect(() => driveCheckpointFailure(failure, false)).toThrow("retry");
    } else {
      expect(() => driveCheckpointFailure(failure, true)).toThrow(
        status === 403 ? "denied" : "retry",
      );
    }
  }
});

test("A Docs-only checkpoint binds the accepted document revision, title and Google account without retaining the source fields", () => {
  const account = crypto.randomUUID();
  const at = Date.now();
  const version = { ...document, revisionId: crypto.randomUUID() };
  const cursor = documentCheckpoint(account, version, at);
  if (!cursor) throw new Error("Missing document checkpoint");
  const fields = {
    documentId: version.documentId,
    revisionId: version.revisionId,
    title: version.title,
  };
  expect(documentCheckpoint(account, fields, at)).toBe(cursor);
  for (const value of [account, exampleId, version.title, version.revisionId])
    expect(cursor).not.toContain(value);
  expect(documentCheckpoint(account, document, at)).toBeNull();
  expect(documentCheckpoint(other, fields, at)).not.toBe(cursor);
  for (const change of [
    { documentId: other },
    { title: "Renamed document" },
    { revisionId: crypto.randomUUID() },
  ])
    expect(documentCheckpoint(account, { ...fields, ...change }, at)).not.toBe(
      cursor,
    );
});

test("Only a current revision with its original account and baseline can skip a Docs-only download", () => {
  const account = crypto.randomUUID();
  const at = Date.now();
  const cursor = documentCheckpoint(
    account,
    { ...document, revisionId: other },
    at,
  );
  if (!cursor) throw new Error("Missing document checkpoint");
  const previous = {
    accountId: account,
    externalId: exampleId,
    modifiedAt: null,
    passages: [],
  };
  const options = { previous, cursor };
  const day = 24 * 60 * 60 * 1000;
  expect(documentSync(account, exampleId, options, at + day - 1)).toEqual({
    kind: "revision",
    cursor,
    at,
  });
  for (const time of [at - 1, at + day, at + day * 2])
    expect(documentSync(account, exampleId, options, time).kind).toBe("full");
  expect(documentSync(other, exampleId, options, at).kind).toBe("denied");
  expect(documentSync(account, other, options, at).kind).toBe("denied");
  for (const forceRead of [
    { cursor },
    { previous },
    { previous, cursor: "invalid" },
    { previous, cursor: "doc:invalid:revision" },
    { previous, cursor, drive: true },
  ])
    expect(documentSync(account, exampleId, forceRead, at).kind).toBe("full");
});

test("Drive only resumes an existing checkpoint for a selected document with a matching account, metadata and grant", () => {
  const account = crypto.randomUUID();
  const modifiedAt = new Date().toISOString();
  const previous = {
    accountId: account,
    externalId: exampleId,
    modifiedAt,
    passages: [],
  };
  const cursor = crypto.randomUUID();
  const options = { previous, cursor, drive: true };
  const now = Date.now();
  expect(documentSync(account, exampleId, options, now)).toEqual({
    kind: "drive",
    cursor,
    modifiedAt,
  });
  expect(documentSync(other, exampleId, options, now).kind).toBe("denied");
  expect(documentSync(account, other, options, now).kind).toBe("denied");
  for (const forceRead of [
    { drive: true, cursor },
    { drive: true, previous },
    { previous, cursor },
    { ...options, previous: { ...previous, modifiedAt: null } },
  ])
    expect(documentSync(account, exampleId, forceRead, now).kind).toBe("full");
});

test("Drive needs both a clean change feed and unchanged file metadata before reusing any passages", () => {
  const now = Date.now();
  const modifiedTime = new Date(now).toISOString();
  const file = {
    id: exampleId,
    trashed: false,
    mimeType: "application/vnd.google-apps.document",
    modifiedTime,
  };
  const final = driveChangePage(
    { changes: [{ fileId: other }], newStartPageToken: "next" },
    exampleId,
  );
  expect(driveSync(file, exampleId, final.changed, modifiedTime)).toEqual({
    status: "unchanged",
    modifiedAt: modifiedTime,
  });
  expect(
    driveSync(
      { ...file, modifiedTime: modifiedTime.replace("Z", "+00:00") },
      exampleId,
      false,
      modifiedTime,
    ),
  ).toEqual({ status: "unchanged", modifiedAt: modifiedTime });
  expect(driveSync(file, exampleId, final.changed, null).status).toBe("ok");
  const edit = driveChangePage(
    { changes: [{ fileId: exampleId }], nextPageToken: "more" },
    exampleId,
  );
  expect(driveSync(file, exampleId, edit.changed, modifiedTime).status).toBe(
    "ok",
  );
  expect(
    driveSync(file, exampleId, false, new Date(now - 1).toISOString()).status,
  ).toBe("ok");
  expect(
    driveSync(file, exampleId, true, new Date(now + 1).toISOString()).status,
  ).toBe("retry");
  expect(driveSync(file, other, false, modifiedTime).status).toBe("denied");
  expect(
    driveSync({ ...file, trashed: true }, exampleId, false, modifiedTime)
      .status,
  ).toBe("missing");
  expect(() =>
    driveSync(
      { ...file, modifiedTime: undefined },
      exampleId,
      false,
      modifiedTime,
    ),
  ).toThrow();
});

test("Unknown inline text and suggested cells leave a nested tab incomplete", () => {
  for (const element of [
    { paragraph: { elements: [text("Available "), {}, text("today")] } },
    {
      table: {
        tableRows: [
          {
            tableCells: [
              {
                content: [paragraph("New pricing")],
                suggestedDeletionIds: ["change"],
              },
            ],
          },
        ],
      },
    },
  ]) {
    const nested = {
      ...child,
      documentTab: { body: { content: [element] } },
    };
    expect(
      googleDocument(selected, {
        ...document,
        tabs: [{ ...root, childTabs: [nested] }],
      }),
    ).toMatchObject({ status: "partial", passages: [] });
  }
});

test("Only a selected, accessible Google Doc passes the tracking check", () => {
  const file = {
    id: exampleId,
    trashed: false,
    mimeType: "application/vnd.google-apps.document",
    modifiedTime: new Date().toISOString(),
  };
  expect(selectedDriveFile(file, selected.id)).toEqual({
    status: "ok",
    modifiedAt: file.modifiedTime,
  });
  expect(
    selectedDriveFile({ ...file, trashed: true }, selected.id).status,
  ).toBe("missing");
  expect(selectedDriveFile({ ...file, id: other }, selected.id).status).toBe(
    "denied",
  );
  for (const type of ["spreadsheet", "presentation", "folder"]) {
    expect(
      selectedDriveFile(
        { ...file, mimeType: "application/vnd.google-apps." + type },
        selected.id,
      ).status,
    ).toBe("denied");
  }
});

test("Date and person chips preserve visible qualifications and internal links open the correct tab", () => {
  const clause = {
    paragraph: {
      elements: [
        {
          person: {
            personProperties: { name: "Contact", email: "other@example.org" },
          },
        },
        text(" can apply until "),
        {
          dateElement: {
            dateElementProperties: { displayText: "1 July 2028" },
          },
        },
        {
          textRun: {
            content: " for this plan",
            textStyle: { link: { heading: { tabId: "t.b", id: "h.us" } } },
          },
        },
      ],
    },
  };
  const result = googleDocument(selected, {
    ...document,
    tabs: [{ ...root, documentTab: { body: { content: [clause] } } }],
  });
  if (result.status !== "ok") throw new Error("Missing paragraph");
  expect(result.passages[0]).toMatchObject({
    text: "Contact can apply until 1 July 2028 for this plan",
    links: [{ url: url + "?tab=t.b#heading=h.us", text: "for this plan" }],
  });
  expect(JSON.stringify(result)).not.toContain("other@example.org");
});
