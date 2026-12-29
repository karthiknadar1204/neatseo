import { expect, test } from "bun:test";
import { sourcePassages } from "../src/context-readers";
import { googleDocument } from "../src/context-docs";

test("Section boundaries and Slack threads keep surrounding context separate from unrelated evidence", () => {
  const items = sourcePassages([
    { location: "a", headingPath: ["Billing"], text: "For annual plans only." },
    { location: "b", headingPath: ["Billing"], text: "The limit is 50." },
    {
      location: "c",
      headingPath: ["Support"],
      text: "Priority support is separate.",
    },
    {
      location: "d",
      threadRoot: "d",
      structure: "Slack message",
      text: "Is it released?",
    },
    {
      location: "e",
      threadRoot: "d",
      structure: "Slack reply",
      text: "No, still in beta.",
    },
    {
      location: "f",
      threadRoot: "f",
      structure: "Slack message",
      text: "New discussion.",
    },
  ]);
  expect(items.map((p) => p.surrounding)).toEqual([
    undefined,
    "For annual plans only.",
    undefined,
    "No, still in beta.",
    "Is it released?",
    undefined,
  ]);
});

test("Long sections preserve their exact text, locale and source anchor when split at sentences", () => {
  const id = "doc-a";
  const text = "L’accès reste limité. ".repeat(400).trim();
  const result = googleDocument(
    { id, url: "https://docs.google.com/document/d/" + id + "/edit" },
    {
      documentId: id,
      title: "Conditions",
      suggestionsViewMode: "PREVIEW_WITHOUT_SUGGESTIONS",
      tabs: [
        {
          tabId: "tab-a",
          title: "Offres",
          documentTab: {
            body: {
              content: [
                {
                  paragraph: {
                    elements: [
                      {
                        textRun: {
                          content: text,
                          textStyle: { locale: { language: "fr" } },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      ],
    },
  );
  if (result.status !== "ok") throw new Error(result.status);
  const parts = sourcePassages(result.passages);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.map((p) => p.text).join("")).toBe(text);
  expect(new Set(parts.map((p) => p.location)).size).toBe(parts.length);
  expect(
    parts.every(
      (p) =>
        p.language === "fr" &&
        p.url === result.passages[0]?.url &&
        p.text.length <= 4000,
    ),
  ).toBeTrue();
});
