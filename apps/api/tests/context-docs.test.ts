import { expect, test } from "bun:test";
import {
  driveCheckpointFailure,
  driveChangePage,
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
