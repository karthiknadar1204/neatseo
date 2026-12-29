import { NativeFailure } from "@repo/db";
import { maxNativePasses, retryNative } from "../src/native/build";
import { preserveNavigation } from "../src/native/design";
import { expect, test } from "bun:test";
import { reapply } from "../src/publication/repair";
import { Unverified } from "../src/publication/changes";

test("Git combines separate edits and leaves the approved files intact", async () => {
  const path = "site/content/index.md";
  const before = "Index\n\nFeatures\n\nTopics\n";
  const current = before.replace("Index", "Articles");
  const patch = new Map([
    [path, before + "- Article\n"],
    ["site/new.md", "# Article"],
  ]);
  const result = await reapply(patch, new Map([[path, { before, current }]]));
  expect(result.get(path)).toBe(current + "- Article\n");
  expect(result.get("site/new.md")).toBe("# Article");
  expect(patch.get(path)).toBe(before + "- Article\n");
});

test("Git preserves concurrent article insertions at the same position", async () => {
  const before = "Latest\n\n- First\n";
  const current = before + "- Second\n";
  const path = "index.md";
  const result = await reapply(
    new Map([[path, before + "- Third\n"]]),
    new Map([[path, { before, current }]]),
  );
  expect(result.get(path)).toBe(current + "- Third\n");
});

test("A competing rewrite of the same passage requires review", async () => {
  const path = "page.md";
  const before = "# Existing\n";
  const current = "# Edited\n";
  const conflicts = new Map([[path, { before, current }]]);
  for (const proposed of ["# Another edit\n", before, current])
    await expect(
      reapply(new Map([[path, proposed]]), conflicts),
    ).rejects.toBeInstanceOf(Unverified);
});

test("repairs can correct new links but cannot remove the site's existing navigation", () => {
  const base = '<a href="/">Home</a><img src="/icon.svg"><a href="/">Back</a>';
  const draft = base + '<a href="/wrong">Guides</a>';
  expect(
    preserveNavigation(base, draft.replace("/wrong", "/guides")),
  ).toBeTrue();
  expect(
    preserveNavigation(base, draft.replace('href="/"', 'href="/new"')),
  ).toBeFalse();
  expect(
    preserveNavigation(base, draft.replace("icon.svg", "new.svg")),
  ).toBeFalse();
});

test("proposal corrections and browser repairs have independent limits across persisted checkpoints", () => {
  const first = {
    view: { repairs: 0, step: "", reason: null },
    diagnostics: [] as string[],
  };
  retryNative(first, "proposal", ["Invalid JSON"]);
  expect(first.view.repairs).toBe(1);
  retryNative(first, "proposal", ["File already exists"]);
  expect(first.view.repairs).toBe(2);
  const accepted: typeof first = JSON.parse(JSON.stringify(first));
  expect(() => retryNative(accepted, "proposal", ["Invalid edit"])).toThrow(
    NativeFailure,
  );
  expect(accepted.view.repairs).toBe(2);
  accepted.diagnostics.length = 0;
  retryNative(accepted, "preview", ["Content overflows"]);
  expect(accepted.view).toMatchObject({
    repairs: 3,
    proposalFailures: 2,
    reason: "Content overflows",
    step: "Repairing the preview · 1 of 2",
  });
  retryNative(accepted, "preview", ["Content overlaps"]);
  expect(accepted.view.repairs).toBe(4);
  expect(accepted.view.step).toBe("Repairing the preview · 2 of 2");
  expect(() => retryNative(accepted, "preview", ["Still clipped"])).toThrow(
    "Still clipped",
  );
  expect(accepted.view.repairs).toBe(4);
  expect(maxNativePasses).toBe(8);
});

test("older preview checkpoints keep their consumed browser repairs during a proposal correction", () => {
  const checkpoint = {
    view: { repairs: 1, step: "", reason: "Layout" },
    diagnostics: ["Layout"],
  };
  retryNative(checkpoint, "proposal", ["Wrong file", "Wrong file"]);
  expect(checkpoint.diagnostics).toEqual(["Wrong file", "Layout"]);
  expect(checkpoint.view.repairs).toBe(2);
  retryNative(checkpoint, "preview", ["Overflow"]);
  expect(checkpoint.view.repairs).toBe(3);
  expect(() => retryNative(checkpoint, "preview", ["Overflow"])).toThrow(
    NativeFailure,
  );
  retryNative(checkpoint, "proposal", ["Wrong file"]);
  expect(checkpoint.view.repairs).toBe(4);
  expect(() => retryNative(checkpoint, "proposal", ["Wrong file"])).toThrow(
    NativeFailure,
  );
});
