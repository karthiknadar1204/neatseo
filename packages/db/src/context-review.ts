import { randomUUID } from "node:crypto";
import type { ContextDetail, ContextFactState } from "@repo/contracts";
import type { Decision } from "./context-facts";
import type { FactRow } from "./context-schema";
import {
  invalid,
  rejectChange,
  reviewTimes,
  sameRoute,
  separated,
} from "./context-relations";

export function decideFact(
  row: FactRow,
  rows: FactRow[],
  relation: ContextDetail | undefined,
  command: Decision,
  now: Date,
): FactRow[] {
  if (["feedback", "provided", "withdrawn", "superseded"].includes(row.status))
    rejectChange();
  const { actor, decision, detail: input = {} } = command;
  const paired = relation?.relatedId ?? row.detail?.relatedId;
  if (input.comparedId !== paired) rejectChange();
  const other = paired
    ? rows.find((r) => r.id === paired && !r.retiredAt)
    : undefined;
  if (paired && !other) rejectChange();
  if (!input.reason && decision !== "approve" && decision !== "reject")
    invalid();
  if (input.proposal && decision !== "correct") invalid();
  if (decision === "correct" && !input.proposal && !input.publicText) invalid();
  const accepting = !["request", "reject", "withdraw"].includes(decision);
  if (accepting && row.detail?.discussion && !input.publicText?.trim())
    invalid();
  if (input.publicText || input.route) {
    if (
      !input.publicText ||
      !sameRoute(input.route, command.route) ||
      !accepting
    )
      invalid();
  }
  const detail: ContextDetail = {
    ...row.detail,
    ...relation,
    ...input,
    discussion: row.detail?.discussion,
    decision,
    reviewedBy: actor.id,
    relatedId: accepting ? undefined : paired,
    reason: input.reason,
    comparedId: paired,
    publicText: input.publicText,
    route: input.route,
    proposal:
      decision === "correct"
        ? (input.proposal ?? input.publicText)
        : row.detail?.proposal,
  };
  if (
    accepting &&
    (detail.uncertain || row.detail?.uncertain) &&
    decision !== "correct" &&
    decision !== "keep"
  )
    invalid();
  if (accepting) detail.uncertain = false;
  if (decision === "keep" && (!other || !separated(detail, other.detail ?? {})))
    invalid();
  const status: ContextFactState =
    decision === "reject"
      ? "rejected"
      : decision === "withdraw"
        ? "withdrawn"
        : decision === "request"
          ? "requested"
          : reviewTimes(detail, now);
  const version = (
    old: FactRow,
    status: ContextFactState,
    data: ContextDetail,
  ): FactRow => ({
    ...old,
    id: randomUUID(),
    previous: old.id,
    status,
    detail: data,
    createdAt: now,
    reviewer: actor.name,
    reviewerId: actor.id,
    decidedAt: now,
  });
  const result = [version(row, status, detail)];
  const relationType = relation?.relationship ?? row.detail?.relationship;
  if (
    !accepting ||
    decision === "keep" ||
    !other ||
    (relationType !== "updated" && relationType !== "conflicting")
  )
    return result;
  if (
    status === "scheduled" &&
    other.status !== "approved" &&
    other.status !== "scheduled"
  )
    invalid();
  const scheduled = status === "scheduled";
  if (
    scheduled &&
    other.detail?.effectiveFrom &&
    Date.parse(other.detail.effectiveFrom) >= Date.parse(detail.effectiveFrom!)
  )
    invalid();
  result.push(
    version(other, scheduled ? other.status : "superseded", {
      ...other.detail,
      comparedId: row.id,
      reason: input.reason,
      reviewedBy: actor.id,
      effectiveUntil: scheduled ? detail.effectiveFrom : now.toISOString(),
      timeZone: detail.timeZone ?? "UTC",
      relationship: "updated",
      relatedId: undefined,
    }),
  );
  return result;
}
