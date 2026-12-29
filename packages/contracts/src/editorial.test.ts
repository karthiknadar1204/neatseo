import { expect, test } from "bun:test";
import { articleCommand } from "./articles";
const version = {
  id: crypto.randomUUID(),
  updatedAt: new Date().toISOString(),
};
test("editorial actions address a specific draft version and reject overposting", () => {
  for (const action of ["verify", "approve", "discard"] as const) {
    const command = { action, ...version };
    expect(articleCommand.parse(command)).toEqual(command);
    expect(articleCommand.safeParse({ action, id: version.id }).success).toBe(
      false,
    );
    expect(articleCommand.safeParse({ ...command, score: 100 }).success).toBe(
      false,
    );
  }
  expect(
    articleCommand.safeParse({ ...version, action: "restore", revision: 0 })
      .success,
  ).toBe(false);
});
test("reviewer feedback is bounded and tied to a specific revision", () => {
  const command = {
    ...version,
    action: "rewrite" as const,
    feedback: "  Lead with an example.  ",
  };
  expect(articleCommand.parse(command)).toEqual({
    ...command,
    feedback: "Lead with an example.",
  });
  for (const change of [
    { feedback: "   " },
    { feedback: "x".repeat(2001) },
    { feedback: "bad\0value" },
    { requestedBy: crypto.randomUUID() },
    { updatedAt: undefined },
    { approve: true },
  ]) {
    expect(articleCommand.safeParse({ ...command, ...change }).success).toBe(
      false,
    );
  }
});
test("an article edit is limited to the manuscript, FAQ and metadata", () => {
  const edit = {
    ...version,
    action: "edit" as const,
    title: "Guide",
    description: "How to read the results",
    markdown: "An article. ".repeat(15).trim(),
    faq: [],
  };
  expect(articleCommand.parse(edit)).toEqual(edit);
  for (const change of [
    { title: "First\nSecond" },
    { title: "A".repeat(201) },
    { description: "B".repeat(321) },
    { markdown: "short" },
    { markdown: "a".repeat(200001) },
    { citations: [] },
    { editorial: { state: "approved" } },
  ]) {
    expect(articleCommand.safeParse({ ...edit, ...change }).success).toBe(
      false,
    );
  }
});

test("publication consent binds a repository and rejects implicit merging or injected branches", () => {
  const consent = {
    action: "publishing" as const,
    installationId: 19,
    repositoryId: 33,
    branch: "release",
  };
  for (const mode of ["manual", "request", "merge"] as const)
    expect(articleCommand.parse({ ...consent, mode })).toEqual({
      ...consent,
      mode,
    });
  for (const input of [
    consent,
    { ...consent, mode: "enabled" },
    { ...consent, mode: "request", autoMerge: true },
    { ...consent, mode: "manual", branch: "" },
    { ...consent, mode: "merge", installationId: 0 },
  ])
    expect(articleCommand.safeParse(input).success).toBe(false);
  const command = {
    ...version,
    build: crypto.randomUUID(),
    action: "publish" as const,
    autoMerge: false,
  };
  expect(articleCommand.parse(command)).toEqual(command);
  expect(articleCommand.safeParse({ ...command, branch: "main" }).success).toBe(
    false,
  );
});
