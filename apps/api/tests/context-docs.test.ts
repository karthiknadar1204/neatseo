import { expect, test } from "bun:test";
import {
  documentCheckpoint,
  documentSync,
  driveCheckpointFailure,
  driveChangePage,
  driveSync,
  googleDocument,
  selectedDriveFile,
} from "../src/context-docs";
import { checkedContextPayload, contextLocation } from "../src/context-readers";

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
