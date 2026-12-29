import { expect, test } from "bun:test";
import { args, loginScopes } from "../src/args";

test("login defaults to read, preserves existing scope names and adds only requested access", () => {
  expect(loginScopes(undefined)).toBe("read");
  expect(loginScopes("writer,editorial writer")).toBe("read writer editorial");
  expect(loginScopes("read,prompts,checks")).toBe("read prompts checks");
  expect(() => loginScopes("read,admin")).toThrow("Supported scopes");
});

test("operation arguments stay separate from CLI options and delegated commands", () => {
  const operation = args([
    "get_content",
    "--limit=3",
    "--offset",
    "1",
    "--json",
    '{"status":"approved"}',
    "--receipt",
    "--out",
    "queue.json",
  ]);
  expect(operation.positionals).toEqual(["get_content"]);
  expect(operation.values).toEqual({
    json: '{"status":"approved"}',
    receipt: true,
    out: "queue.json",
  });
  expect(Object.fromEntries(operation.flags)).toEqual({
    limit: "3",
    offset: "1",
  });
  const command = [
    "local-writer",
    "--watch",
    "--url",
    "private",
    "--legacy",
    "--confirm",
  ];
  const writer = args(["writer", "--watch", "--", ...command]);
  expect(writer.values).toEqual({ watch: true });
  expect(writer.positionals).toEqual(["writer", ...command]);
  expect(writer.flags.size).toBe(0);
});
