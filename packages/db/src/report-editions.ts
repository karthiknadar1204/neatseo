import type { ReportEdition } from "@repo/contracts";
import type { reportEditions } from "./notification-schema";

export type Edition = typeof reportEditions.$inferSelect;
export function snapshot(row: Edition): ReportEdition {
  return {
    ...row.data,
    id: row.id,
    groupId: row.groupId,
    revision: row.revision,
    startedAt: row.startedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function safeCell(value: string | number | boolean | null) {
  const text = String(value ?? "");
  const safe = /^[\s\uFEFF]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)
    ? "'" + text
    : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function editionCsv(report: ReportEdition) {
  const header = [
    "Report ID",
    "Group ID",
    "Revision",
    "Started at",
    "Created at",
    "Partial",
    "Total",
    "Answered",
    "Mentions",
    "Owned citations",
    "Check ID",
    "Question",
    "Assistant",
    "Model",
    "Search",
    "Outcome",
    "Mentioned",
    "Owned citation",
  ];
  return (
    [
      header,
      ...report.targets.map((t) => [
        report.id,
        report.groupId,
        report.revision,
        report.startedAt,
        report.createdAt,
        report.partial,
        report.total,
        report.answered,
        report.mentioned,
        report.cited,
        t.checkId,
        t.question,
        t.assistant,
        t.model,
        t.search,
        t.outcome,
        t.mentioned,
        t.cited,
      ]),
    ]
      .map((row) => row.map(safeCell).join(","))
      .join("\r\n") + "\r\n"
  );
}
