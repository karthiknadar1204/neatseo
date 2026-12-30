import { z } from "zod";
import {
  templateLanguages,
  pageTemplateCommand,
  pageTemplatePreview,
  namedTemplateCommand,
  outlineChange,
} from "@repo/contracts";
import { ownerPageRevisions } from "./owner-pages";
import {
  articleService,
  setupService,
  pageTemplateService,
  WorkspaceError,
} from "@repo/db";
import {
  operation,
  mutation,
  none,
  type AgentContext,
} from "./agent-definition";

function templates(c: AgentContext) {
  return pageTemplateService(c.database, c.actor, {
    workspaceId: c.workspaceId,
    projectId: c.projectId,
  });
}
export const editorialOperations = [
  operation(
    "get_page_history",
    "Read the latest 100 article releases and verified edit snapshots for a URL. Supply a history ID to inspect the source for comparison or a new controlled change.",
    z.strictObject({ url: z.url(), id: z.uuid().optional() }),
    "publication",
    async (c, { url, id }) => {
      const scope = { workspaceId: c.workspaceId, projectId: c.projectId };
      const releases = await articleService(
        c.database,
        c.actor,
        scope,
        c.vaultKey,
      ).pageHistory(url, id);
      const past = await ownerPageRevisions(
        setupService(c.database, c.actor, scope),
        url,
        id,
        process.env,
      );
      const rows = [
        ...past,
        ...releases.rows.map((r) => ({
          ...r,
          origin: "article",
          at: r.verifiedAt,
        })),
      ]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, 100);
      return { url, rows };
    },
  ),
  operation(
    "get_templates",
    "Read approved site templates, named versions, language defaults, source examples and usage. Inspect a saved format without buying generation.",
    none,
    "editorial",
    async (c) => ({
      ...(await templates(c).list()),
      languages: templateLanguages,
    }),
  ),
  mutation(
    "preview_template",
    "Choose a format with the project model. Confirm the expense and reuse the request ID when retrying.",
    z.strictObject({ preview: pageTemplatePreview, confirm: z.literal(true) }),
    "editorial",
    (c, { preview }) => templates(c).preview(preview, c.vaultKey),
  ),
  mutation(
    "change_template",
    "Approve a structural template or lock a reviewed outline. Use a fresh template version and explicit owner approval.",
    z.strictObject({ change: pageTemplateCommand, confirm: z.literal(true) }),
    "editorial",
    (c, { change }) => templates(c).change(change),
  ),
  mutation(
    "manage_template",
    "Save a new named version, approve it or set a language default. Use the previous version and default from get_templates. Changing a default affects future articles.",
    z.strictObject({ change: namedTemplateCommand, confirm: z.literal(true) }),
    "editorial",
    (c, { change }) => templates(c).named(change),
  ),
  mutation(
    "change_outline",
    "Edit sections and evidence mappings, approve a reviewed outline, or generate its draft. Generation uses the approved provider configuration and can incur costs. Use the latest updatedAt. Approving the outline alone never starts generation.",
    z.strictObject({
      id: z.uuid(),
      updatedAt: z.iso.datetime(),
      change: outlineChange,
      confirm: z.literal(true),
    }),
    "editorial",
    async (c, { id, updatedAt, change }) => {
      const generate = change.action === "generate";
      if (
        generate &&
        (!c.workflows?.article || (await c.workflows.health()) !== "ready")
      )
        throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
      const result = await articleService(
        c.database,
        c.actor,
        { workspaceId: c.workspaceId, projectId: c.projectId },
        c.vaultKey,
      ).outline(id, updatedAt, change);
      if (generate)
        await c.workflows?.article?.(c.projectId).catch(() => undefined);
      return result;
    },
  ),
];
