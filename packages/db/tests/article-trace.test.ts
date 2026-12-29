import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { defaultAutomationModel, type ModelTask } from "@repo/contracts";
import { claimQuestions } from "../src/editorial-judge-claims";
import { readModelAttempt } from "../src/model-provider";
import { modelSections } from "../src/provider-trace-model";

function sections(task: ModelTask, step: string, text: string) {
  const route = {
    ...defaultAutomationModel,
    connectionId: randomUUID(),
    version: 1,
  };
  const attempt = readModelAttempt(
    route,
    task,
    200,
    {
      id: "resp_" + randomUUID(),
      model: route.model,
      object: "response",
      status: "completed",
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text, annotations: [] }],
        },
      ],
      usage: {
        input_tokens: 120,
        output_tokens: 40,
        total_tokens: 160,
        input_tokens_details: { cached_tokens: 0 },
      },
    },
    270,
  );
  expect(attempt.failure).toBeNull();
  const result = modelSections(task, attempt, null, step, [attempt]);
  expect(JSON.stringify(result)).not.toMatch(
    /private|<svg|connectionId|instructions/i,
  );
  return result;
}

test("Saved claim traces show the reviewed sentence and only the passages chosen by the reviewer", () => {
  const claim = "The service is open on Sundays.";
  const url = "https://example.org/hours?branch=4";
  const task = claimQuestions(
    [
      {
        id: "f1",
        own: false,
        quote: "Private unselected passage",
        url: "https://example.org/other",
      },
      { id: "f2", own: false, quote: "Open every Sunday", url },
    ],
    {
      raw: claim,
      section: "Visiting hours",
      start: 0,
      text: claim,
      figures: [],
      links: [url],
    },
  );
  const result = sections(
    task,
    "review-claim",
    JSON.stringify({
      answers: {
        support: { choice: "p1" },
        conflict: { choice: "none" },
        reasoning: { noul: 0.05 },
        contradiction: { noul: 0.01 },
      },
    }),
  );
  expect(result[0]?.items).toContainEqual({ label: "Claim", value: claim });
  expect(result[1]?.items[0]).toMatchObject({
    label: "Supporting passage",
    value: "Open every Sunday",
    url,
  });
  expect(result[1]?.items[0]?.detail).toMatch(/^Confidence \d+(?:\.\d)?%$/);
  expect(result[1]?.items[1]?.value).toBe("None selected");
});

test("Sentence selection reports both sides of the factual claim threshold", () => {
  const task: ModelTask = {
    kind: "judge",
    state: { sentences: ["Opening hours vary.", "Come in."] },
    questions: {
      claim_0: { type: "noul", instructions: "Private criterion" },
      claim_1: { type: "noul", instructions: "Private criterion" },
    },
  };
  const result = sections(
    task,
    "review-selection",
    JSON.stringify({
      answers: { claim_0: { noul: 0.5 }, claim_1: { noul: 0.49 } },
    }),
  );
  expect(result[0]?.items).toMatchObject([
    { label: "Opening hours vary.", value: "Selected for fact-checking" },
    { label: "Come in.", value: "No fact check selected" },
  ]);
});

test("Draft, repair and image traces contain headings and accessible descriptions only", () => {
  const task: ModelTask = {
    kind: "generate",
    state: { title: "Class guide", article: "Private draft" },
    format: "text",
    instructions: "Private guidance",
    search: false,
    maxOutputTokens: 1200,
  };
  const draft = sections(
    task,
    "draft",
    "# Class guide\nPrivate lead\n## Schedule\nPrivate paragraph\n\n```\n## Private code\n```",
  );
  expect(draft[1]?.items).toEqual([
    { label: "Class guide", value: "Title" },
    { label: "Schedule", value: "Section" },
  ]);
  const edit = sections(
    {
      ...task,
      state: {
        targets: [
          { id: "section_1", heading: "Schedule", text: "Private text" },
        ],
      },
    },
    "review-patch",
    "@@section_1\nPrivate suggested change",
  );
  expect(edit[0]?.items[0]?.label).toBe("Schedule");
  const cover = sections(
    { ...task, format: "svg" },
    "cover",
    "<svg><title>A school calendar</title><text>Private</text></svg>",
  );
  expect(cover[1]?.items[0]?.value).toBe("A school calendar");
  const figure = sections(
    task,
    "figures",
    "=== FIGURE\nSECTION: 1\nALT: Calendar showing class dates\n<svg>Private</svg>",
  );
  expect(figure[1]?.items[0]?.label).toBe("Calendar showing class dates");
});
