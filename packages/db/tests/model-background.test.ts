import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import {
  defaultAutomationModel,
  defaultUtilityModel,
  type ModelPin,
  type ModelTask,
} from "@repo/contracts";
import { isPending, readBackgroundAttempt } from "../src/model-background";
import { nextAttempt } from "../src/model-provider";

const primary: ModelPin = {
  ...defaultAutomationModel,
  connectionId: randomUUID(),
  version: 1,
};
const fallback: ModelPin = { ...primary, ...defaultUtilityModel };
const task: ModelTask = {
  kind: "generate",
  instructions: "Draft a short introduction.",
  state: {},
  format: "text",
  search: false,
  maxOutputTokens: 200,
};
const response = { object: "response", id: "resp_123", model: primary.model };
const complete = {
  ...response,
  status: "completed",
  output: [
    {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: "Introduction", annotations: [] }],
    },
  ],
  usage: {
    input_tokens: 100,
    output_tokens: 20,
    total_tokens: 120,
    input_tokens_details: { cached_tokens: 0 },
  },
};

function read(id: string | null, status: number | null, body: unknown) {
  return readBackgroundAttempt(primary, task, id, status, body, 50);
}

test("a queued receipt survives a restart and only the matching completion records usage", () => {
  const queued = read(null, 200, { ...response, status: "queued" });
  expect(isPending(queued)).toBe(true);
  expect(queued).toMatchObject({
    responseId: response.id,
    status: 202,
    failure: "uncertain",
    usage: null,
    actualModel: null,
    text: null,
  });
  const pending = read(queued.responseId, 200, {
    ...response,
    status: "in_progress",
  });
  expect(isPending(pending)).toBe(true);
  const result = read(pending.responseId, 200, complete);
  expect(isPending(result)).toBe(false);
  expect(result).toMatchObject({
    responseId: response.id,
    actualModel: response.model,
    failure: null,
    usage: { inputTokens: 100, outputTokens: 20 },
    text: "Introduction",
  });
  expect(read(null, 200, complete)).toEqual(result);
});

test("transient retrieval failures preserve the handle without opening a second route", () => {
  for (const status of [null, 200, 408, 429, 500, 503]) {
    const result = read(response.id, status, null);
    expect(result.responseId).toBe(response.id);
    expect(isPending(result)).toBe(true);
    expect(
      nextAttempt(task, { primary, fallback, effort: "low" }, [result], 90000),
    ).toBeNull();
  }
  expect(isPending(read(null, null, null))).toBe(false);
  expect(isPending(read(null, 202, { ...response, status: "failed" }))).toBe(
    false,
  );
});

test("a denied or expired retrieval cannot become permission to send another paid request", () => {
  for (const status of [401, 403, 404, 410]) {
    const result = read(response.id, status, {
      error: { message: "Unavailable" },
    });
    expect(result).toMatchObject({
      failure: "uncertain",
      responseId: response.id,
      usage: null,
    });
    expect(isPending(result)).toBe(false);
    expect(
      nextAttempt(task, { primary, fallback, effort: "low" }, [result], 90000),
    ).toBeNull();
  }
  expect(read(null, 429, { error: { message: "Rate limited" } }).failure).toBe(
    "rejected",
  );
});

test("reject mismatched status responses, untrusted identifiers and other suppliers", () => {
  for (const body of [
    { ...complete, id: "resp_another" },
    { ...complete, model: fallback.model },
    { ...complete, object: "other" },
    { ...complete, usage: { ...complete.usage, total_tokens: 5000 } },
  ]) {
    expect(read(response.id, 200, body)).toMatchObject({
      responseId: response.id,
      failure: "uncertain",
      text: null,
      usage: null,
    });
  }
  for (const id of [
    "",
    "resp_../unsafe",
    "other_123",
    "resp_??",
    "resp_" + "1".repeat(201),
  ])
    expect(
      read(null, 200, { ...response, status: "queued", id }).responseId,
    ).toBeNull();
  const other = readBackgroundAttempt(
    { ...primary, supplier: "merge" },
    task,
    null,
    200,
    complete,
    50,
  );
  expect(other.failure).toBe("uncertain");
  expect(isPending(other)).toBe(false);
});
