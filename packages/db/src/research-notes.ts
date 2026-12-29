import type { CurrentUser } from "@repo/contracts";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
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
  function read(ideaId: string | undefined) {
    return access("spend.read", async (tx) => {
      const { same, loose } = await current(tx);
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
  function save(ideaId: string | undefined, value: Record<string, unknown>) {
    return access("spend.write", async (tx) => {
      const { site, loose } = await current(tx);
      const chars = JSON.stringify(value).length;
      if (chars > 64_000)
        throw new WorkspaceError(400, "RESEARCH_NOTES_TOO_LARGE");
      const now = new Date();
      if (ideaId) {
        const [idea] = await tx
          .select({ id: contentIdeas.id })
          .from(contentIdeas)
          .where(
            and(
              matches(scope, contentIdeas),
              eq(contentIdeas.site, site),
              eq(contentIdeas.id, ideaId),
            ),
          );
        required(idea);
      } else {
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
