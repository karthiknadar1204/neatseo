import { createTwoFilesPatch } from "diff";
import { CliError } from "./session";
export type Call = (name: string, input: string | null) => Promise<unknown>;
export function requireValue(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new CliError("Supply " + field + ".");
  return value.trim();
}
export function integer(value: unknown, field: string) {
  const n = Number(value);
  if (value === "" || !Number.isSafeInteger(n) || n < 0)
    throw new CliError("Invalid " + field + ".");
  return n;
}
export function jsonObject(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new CliError("Expected a JSON object.");
  return value as Record<string, unknown>;
}
export async function readText(file: unknown) {
  const path = requireValue(file, "a file path");
  const data = path === "-" ? Bun.stdin : Bun.file(path);
  if (data.size > 1048576) throw new CliError("File exceeds the 1 MiB limit.");
  const text = await data.text().catch(() => {
    throw new CliError("Unable to read the input file.");
  });
  if (!text.trim() || text.length > 1048576)
    throw new CliError("The input file is empty or too large.");
  return text;
}
export function parseObject(text: string) {
  try {
    return jsonObject(JSON.parse(text));
  } catch {
    throw new CliError("Expected a valid JSON object.");
  }
}
export function diff(before: string, after: string) {
  const result = createTwoFilesPatch(
    "before",
    "after",
    before,
    after,
    undefined,
    undefined,
    { context: 3, maxEditLength: 5000 },
  );
  if (!result)
    throw new CliError(
      "These revisions differ too much for an inline comparison. Export them separately.",
    );
  return result;
}
export function render(value: unknown) {
  return JSON.stringify(value, null, 2) + "\n";
}
export type Fields = Record<string, unknown>;
const booleanFields = new Set([
  "savedOnly", "shadow", "ignoreDead", "watch", "dryRun", "confirm", "refresh",
  "outlineOnly", "outlineMarkdown", "history", "draftOnly", "writeNow", "locked",
]);
export function validateControls(input: Fields) {
  for (const key of booleanFields) {
    if (Object.hasOwn(input, key) && typeof input[key] !== "boolean")
      throw new CliError("Provide " + key + " as true or false in JSON.");
  }
  if (input.dryRun && input.confirm)
    throw new CliError("Choose either --dry-run or --confirm.");
}
export function fields(flags: Map<string, string | undefined>, input: Fields) {
  const values = { ...input };
  for (const [flag, value] of flags) {
    const key = flag.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    if (Object.hasOwn(values, key))
      throw new CliError("Duplicate input for --" + flag + ".");
    if (booleanFields.has(key)) {
      if (value !== undefined && value !== "true" && value !== "false")
        throw new CliError("Use true or false for --" + flag + ".");
      values[key] = value !== "false";
    } else values[key] = requireValue(value, "a value for --" + flag);
  }
  validateControls(values);
  return values;
}
export function select(input: Fields, allowed: string[]) {
  const extra = Object.keys(input).filter((key) => !allowed.includes(key));
  if (extra.length)
    throw new CliError("Unknown arguments: " + extra.join(", ") + ".");
}
export function client(call: Call, input: Fields) {
  const confirmed = input.confirm === true && input.dryRun !== true;
  const get = <T>(name: string, body: Fields = {}) =>
    call(name, JSON.stringify(body)) as Promise<T>;
  return {
    get,
    confirmed,
    async mutate(
      name: string,
      body: Fields,
      impact: string,
      review: Fields = {},
      next?: string,
    ) {
      if (!confirmed)
        return {
          dryRun: true,
          operation: name,
          input: body,
          impact,
          ...review,
          next: next ?? "Review the inputs and repeat with --confirm.",
        };
      return get(name, body);
    },
  };
}
export type Client = ReturnType<typeof client>;
export function version(
  saved: string | undefined,
  value: unknown,
  flag: string,
  confirmed: boolean,
) {
  if (!saved || (value !== undefined && saved !== value))
    throw new CliError(
      "The saved version has changed. Refresh and review before continuing.",
    );
  if (confirmed && value === undefined)
    throw new CliError(
      "Supply --" +
        flag +
        " " +
        saved +
        " after reviewing the current version.",
    );
  return saved;
}
export async function watch<T>(
  read: () => Promise<T>,
  ready: (v: T) => boolean,
  enabled: unknown,
  timeout: unknown,
) {
  const seconds = timeout === undefined ? 300 : integer(timeout, "timeout");
  if (seconds > 86400)
    throw new CliError("Timeout must be at most 86400 seconds.");
  const end = Date.now() + seconds * 1000;
  let data = await read();
  while (enabled === true && !ready(data) && Date.now() < end) {
    await Bun.sleep(Math.min(4000, Math.max(0, end - Date.now())));
    data = await read();
  }
  if (enabled === true && !ready(data))
    return {
      timedOut: true,
      latest: data,
      next: "Run the same status command again. Work continues on the server.",
    };
  return data;
}
export function pagination(v: Fields) {
  select(v, ["limit", "offset"]);
  return Object.fromEntries(
    Object.entries(v).map(([k, n]) => [k, integer(n, k)]),
  );
}
