import {
  directedBrief,
  researchShortlist,
  investigationImport,
  investigationPlan,
  investigationRun,
  matchesInvestigation,
  type CurrentUser,
} from "@repo/contracts";
import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { contentIdeas, researchNotes as notes } from "./content-schema";
import type { Database } from "./index";
import { verifiedSite } from "./inventory";
import { day } from "./keyword-rules";
import { spendingAccess } from "./provider-access";
import { matches } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

const fields = {
  id: notes.id,
  suggestion_id: notes.ideaId,
  notes: notes.notes,
  created_at: notes.createdAt,
  updated_at: notes.updatedAt,
};

export function researchNoteService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  async function current(tx: Tx) {
    const site = await verifiedSite(tx, scope);
    if (!site) throw new WorkspaceError(409, "SITE_UNVERIFIED");
    const same = and(matches(scope, notes), eq(notes.site, site.url));
    return { site: site.url, same, loose: and(same, isNull(notes.ideaId)) };
  }
  function read(ideaId: string | undefined, id?: string) {
    return access("spend.read", async (tx) => {
      const { same, loose } = await current(tx);
      if (id) {
        if (ideaId) throw new WorkspaceError(400, "INVALID_INPUT");
        const [entry] = await tx
          .select(fields)
          .from(notes)
          .where(and(same, eq(notes.id, id)));
        if (!entry) return {found:false};
        const result = investigationRun.safeParse(entry.notes);
        if(!result.success) return {found:true,...entry};
        const {plan,findings,usage}=result.data;
        return {found:true,...entry,candidates:researchShortlist(plan,findings,usage==="public")};
      }
      if (ideaId) {
        const [entry] = await tx
          .select(fields)
          .from(notes)
          .where(and(same, eq(notes.ideaId, ideaId)));
        return entry
          ? { found: true, ...entry }
          : {
              found: false,
              suggestion_id: ideaId,
              note: "No research notes have been saved for this idea.",
            };
      }
      const recent = await tx
        .select(fields)
        .from(notes)
        .where(loose)
        .orderBy(desc(notes.createdAt), desc(notes.id))
        .limit(5);
      return { found: recent.length > 0, notes: recent };
    });
  }
  function save(
    ideaId: string | undefined,
    value: Record<string, unknown>,
    expected?: string | null,
  ) {
    return access("spend.write", async (tx) => {
      const { site, loose, same } = await current(tx);
      const chars = JSON.stringify(value).length;
      if (chars > 64_000)
        throw new WorkspaceError(400, "RESEARCH_NOTES_TOO_LARGE");
      const schema =
        value.kind === "neatseo.brief.v1"
          ? directedBrief
          : value.kind === "neatseo.plan.v1"
            ? investigationPlan
            : value.kind === "neatseo.import.v1"
              ? investigationImport
              : value.kind === "neatseo.run.v1"
                ? investigationRun
                : null;
      if (schema) {
        const parsed = schema.safeParse(value);
        if (!parsed.success)
          throw new WorkspaceError(400, "INVALID_RESEARCH_NOTE");
        const data = parsed.data;
        const project = data.kind === "neatseo.run.v1" ? data.plan : data;
        if (
          project.site !== site ||
          project.projectId !== projectId ||
          (ideaId && data.kind !== "neatseo.brief.v1") ||
          (data.kind === "neatseo.import.v1" &&
            Date.parse(data.observedAt) > Date.now())
        )
          throw new WorkspaceError(400, "INVALID_RESEARCH_NOTE");
        if (data.kind === "neatseo.run.v1") {
          const records = await tx
            .select({ id: notes.id, value: notes.notes })
            .from(notes)
            .where(
              and(loose, inArray(notes.id, [data.planId, ...data.reportIds])),
            );
          const saved = new Map(records.map((r) => [r.id, r.value]));
          if (
            !isDeepStrictEqual(saved.get(data.planId), data.plan) ||
            data.findings.some((f) => Date.parse(f.observedAt) > Date.now())
          )
            throw new WorkspaceError(409, "RESEARCH_PLAN_CHANGED");
          const imported = data.reportIds.flatMap((id) => {
            const report = investigationImport.safeParse(saved.get(id));
            if (
              !report.success ||
              !matchesInvestigation(data.plan, report.data) ||
              (report.data.usage !== "public" && data.usage === "public") ||
              (data.plan.freshSince &&
                Date.parse(report.data.observedAt) <
                  Date.parse(data.plan.freshSince))
            )
              throw new WorkspaceError(409, "RESEARCH_REPORT_CHANGED");
            return report.data.findings;
          });
          if (
            data.findings.some(
              (f) =>
                ["openseo", "public", "import"].includes(f.source) &&
                !imported.some((row) => isDeepStrictEqual(row, f)),
            )
          )
            throw new WorkspaceError(409, "RESEARCH_REPORT_CHANGED");
        }
        if (data.kind === "neatseo.brief.v1") {
          const [entry] = await tx
            .select({ value: notes.notes })
            .from(notes)
            .where(and(loose, eq(notes.id, data.runId)));
          const saved = investigationRun.safeParse(entry?.value);
          if (!saved.success || saved.data.usage !== "public")
            throw new WorkspaceError(409, "RESEARCH_BRIEF_MISMATCH");
          const { plan, findings } = saved.data;
          if (
            data.topic !== plan.topic ||
            data.country !== plan.country ||
            data.language !== plan.language ||
            data.stopAfter !== plan.stopAfter ||
            ["plan", "evidence"].includes(plan.stopAfter) ||
            (ideaId &&
              (plan.stopAfter === "brief" ||
                (data.recommendation &&
                  !["create", "improve"].includes(data.recommendation) &&
                  !(data.recommendation === "repair" && data.target)))) ||
            data.evidence.some(
              (row) => !findings.some((f) => isDeepStrictEqual(row, f)),
            )
          )
            throw new WorkspaceError(409, "RESEARCH_BRIEF_MISMATCH");
        }
        value = data;
      }
      const now = new Date();
      if (ideaId) {
        const [idea] = await tx
          .select({ id: contentIdeas.id, keyword: contentIdeas.keyword })
          .from(contentIdeas)
          .where(
            and(
              matches(scope, contentIdeas),
              eq(contentIdeas.site, site),
              eq(contentIdeas.id, ideaId),
            ),
          );
        const selected = required(idea);
        const [prior] = await tx
          .select({
            updatedAt: notes.updatedAt,
            id: notes.id,
            kind: sql<string>`${notes.notes}->>'kind'`,
            equal: sql<boolean>`${notes.notes}=${JSON.stringify(value)}::jsonb`,
          })
          .from(notes)
          .where(and(same, eq(notes.ideaId, ideaId)));
        if (
          value.kind === "neatseo.brief.v1" &&
          String(value.keyword).trim().toLowerCase() !==
            selected.keyword.trim().toLowerCase()
        )
          throw new WorkspaceError(409, "RESEARCH_BRIEF_MISMATCH");
        if (prior?.equal)
          return {
            id: prior.id,
            saved: true,
            reused: true,
            suggestion_id: ideaId,
            chars,
          };
        if (
          (expected !== undefined ||
            prior?.kind === "neatseo.brief.v1" ||
            value.kind === "neatseo.brief.v1") &&
          expected !== (prior?.updatedAt.toISOString() ?? null)
        )
          throw new WorkspaceError(409, "RESEARCH_NOTES_CHANGED");
        if (prior && +prior.updatedAt >= +now)
          now.setTime(+prior.updatedAt + 1);
      } else {
        if (expected !== undefined)
          throw new WorkspaceError(400, "INVALID_INPUT");
        if (schema) {
          const [duplicate] = await tx
            .select({ id: notes.id })
            .from(notes)
            .where(and(loose, eq(notes.notes, value)))
            .limit(1);
          if (duplicate)
            return { id: duplicate.id, saved: true, reused: true, chars };
          if (value.kind === "neatseo.import.v1") {
            const [conflict] = await tx
              .select({ id: notes.id })
              .from(notes)
              .where(
                and(
                  loose,
                  sql`${notes.notes} @> ${JSON.stringify({ kind: value.kind, source: value.source, reportId: value.reportId })}::jsonb`,
                ),
              )
              .limit(1);
            if (conflict)
              throw new WorkspaceError(409, "RESEARCH_REPORT_CHANGED");
          }
        }
        const previous = await tx
          .select({ at: notes.createdAt })
          .from(notes)
          .where(loose)
          .orderBy(asc(notes.createdAt))
          .limit(200);
        if (previous.length >= 200)
          throw new WorkspaceError(409, "RESEARCH_NOTES_FULL");
        let until = 0;
        let count = 0;
        for (const { at } of previous) {
          if (+at >= until) {
            until = +at + day;
            count = 0;
          }
          count++;
        }
        if (+now < until && count >= 50)
          throw new WorkspaceError(429, "RESEARCH_NOTES_DAILY_LIMIT");
      }
      const [entry] = await tx
        .insert(notes)
        .values({
          ...scope,
          site,
          ideaId,
          notes: value,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [notes.workspaceId, notes.projectId, notes.ideaId],
          set: { notes: value, updatedAt: now },
        })
        .returning({ id: notes.id });
      return {
        id: required(entry).id,
        saved: true,
        ...(ideaId && { suggestion_id: ideaId }),
        chars,
      };
    });
  }
  return { read, save };
}
