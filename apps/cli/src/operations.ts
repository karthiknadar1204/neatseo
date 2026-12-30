import { CliError } from "./session";

type Field = {
  type?: string;
  items?: { type?: string };
  anyOf?: unknown[];
  oneOf?: unknown[];
};

type Operation = {
  name: string;
  description: string;
  scope: string;
  write: boolean;
  inputSchema: { properties?: Record<string, Field> };
};

export type Catalog = {
  operations: Operation[];
  projectId?: string;
  workspaceId?: string;
  scopes?: string[];
};

export function lookup(catalog: Catalog, name: string) {
  const tool = catalog.operations.find((entry) => entry.name === name);
  if (!tool)
    throw new CliError(
      "Operation unavailable. Run neatseo tools to see your permissions or neatseo tools --legacy to include archived operations.",
    );
  return tool;
}

export function menu({ operations }: Catalog) {
  if (!operations.length)
    return "No operations available. Check your project permissions.\n";
  const width = Math.max(...operations.map((entry) => entry.name.length));
  return [...operations]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, description, scope, write }) => {
      const summary = description.split(/(?<=\.)\s/, 1)[0];
      const mode = write ? "write" : "read";
      return (
        name.padEnd(width) +
        "  " +
        mode.padEnd(5) +
        "  " +
        scope.padEnd(13) +
        "  " +
        summary +
        "\n"
      );
    })
    .join("");
}

function value(name: string, raw: string | undefined, field: Field) {
  if (field.type === "boolean") {
    if (raw === undefined || raw === "true") return true;
    if (raw === "false") return false;
    throw new CliError("--" + name + " requires true or false.");
  }
  if (raw === undefined) throw new CliError("--" + name + " needs a value.");
  if (field.type === "integer" || field.type === "number") {
    const number = Number(raw);
    if (
      !raw.trim() ||
      !Number.isFinite(number) ||
      (field.type === "integer" && !Number.isSafeInteger(number))
    )
      throw new CliError("--" + name + " requires a valid " + field.type + ".");
    return number;
  }
  if (
    field.type === "array" &&
    field.items?.type === "string" &&
    !raw.trimStart().startsWith("[")
  )
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  if (
    field.type === "array" ||
    field.type === "object" ||
    field.anyOf ||
    field.oneOf
  ) {
    try {
      return JSON.parse(raw);
    } catch {
      throw new CliError("Provide JSON for --" + name + ".");
    }
  }
  return raw;
}

export function flaggedInput(
  operation: Operation,
  flags: Map<string, string | undefined>,
  input: Record<string, unknown>,
) {
  const fields = operation.inputSchema.properties ?? {};
  for (const [key, raw] of flags) {
    if (!Object.hasOwn(fields, key))
      throw new CliError(
        "Unknown argument. Run neatseo describe " +
          operation.name +
          " to see accepted inputs.",
      );
    if (Object.hasOwn(input, key))
      throw new CliError(
        "Provide --" + key + " separately or in --json, only once.",
      );
    input[key] = value(key, raw, fields[key]!);
  }
  return input;
}
