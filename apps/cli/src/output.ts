import { writeFile } from "node:fs/promises";
import { CliError } from "./session";
import type { Fields } from "./client";

export const formats = ["table", "json", "markdown", "csv"];
function safeText(s: string) {
  return s.replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\t" ? c : ""));
}
function cell(raw: unknown) {
  return raw === null || raw === undefined
    ? ""
    : typeof raw === "string"
      ? raw
      : JSON.stringify(raw);
}
function records(data: unknown): Fields[] {
  if (!Array.isArray(data))
    return data && typeof data === "object"
      ? Object.entries(data).map(([field, value]) => ({ field, value }))
      : [{ value: data }];
  return data.map((x) =>
    x && typeof x === "object" && !Array.isArray(x) ? x : { value: x },
  );
}
function csvCell(raw: unknown) {
  const value = cell(raw);
  return (
    '"' +
    (
      (typeof raw === "string" && /^(\s*[=+@-]|[\t\r\n])/.test(value)
        ? "'"
        : "") + value
    ).replaceAll('"', '""') +
    '"'
  );
}
function render(data: unknown, format: string) {
  if (format === "json") return JSON.stringify(data, null, 2) + "\n";
  if (typeof data === "string" && format !== "csv")
    return safeText(data).trimEnd() + "\n";
  const md = format === "markdown";
  const rows = records(data);
  const headers = Array.from(new Set(rows.flatMap(Object.keys)));
  if (format === "csv")
    return (
      [headers, ...rows.map((row) => headers.map((h) => row[h]))]
        .map((r) => r.map(csvCell).join(","))
        .join("\r\n") + "\r\n"
    );
  if (!rows.length) return "No records.\n";
  function text(x: unknown) {
    return safeText(cell(x)).replaceAll("\n", " ").replaceAll("\t", " ");
  }
  const table = [
    headers,
    ...rows.map((row) => headers.map((h) => text(row[h]))),
  ];
  if (md)
    return (
      [headers, headers.map(() => "---"), ...table.slice(1)]
        .map(
          (row) =>
            "| " +
            row
              .map((c) => c.replaceAll("|", "\\|").replaceAll("<", "&lt;"))
              .join(" | ") +
            " |",
        )
        .join("\n") + "\n"
    );
  if (headers.length > 6 || table.some((r) => r.some((v) => v.length > 112)))
    return safeText(JSON.stringify(data, null, 2)) + "\n";
  const widths = headers.map((_, ix) =>
    Math.max(...table.map((row) => row[ix]!.length)),
  );
  return (
    table
      .map((row) =>
        row
          .map((value, i) => value.padEnd(widths[i]!))
          .join("  ")
          .trimEnd(),
      )
      .join("\n") + "\n"
  );
}
export async function output(
  data: unknown,
  format: string,
  file?: string,
  receipt?: string,
) {
  const text = render(data, format);
  if (!file) {
    process.stdout.write(text);
    return;
  }
  try {
    await writeFile(file, text, { mode: 0o600, flag: "wx" });
  } catch {
    throw new CliError(
      "Result obtained but the export failed. " +
        (receipt
          ? "Run neatseo get_operation_history --id " +
            receipt +
            " before retrying."
          : "Check the export path."),
      8,
      "EXPORT_FAILED",
    );
  }
}
