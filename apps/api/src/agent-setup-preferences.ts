import { createHash } from "node:crypto";
import {
  connectionInput,
  rotateInput,
  verifyInput,
  versionInput,
  modelSettings,
  writerSettings,
  setupEdit,
  githubArticleCommand,
  type SetupPreferences,
} from "@repo/contracts";
import {
  articleService,
  projectModels,
  setupService,
  spendingService,
  WorkspaceError,
} from "@repo/db";
import { z } from "zod";
import {
  destructiveMutation,
  none,
  operation,
  scope,
  type AgentContext,
} from "./agent-definition";

const site = ({ projectId, workspaceId }: AgentContext) => ({
  projectId,
  workspaceId,
});
const articles = (c: AgentContext) =>
  articleService(c.database, c.actor, site(c), c.vaultKey);
const models = (c: AgentContext) => projectModels(c.database, c.actor, site(c));
const credentials = (c: AgentContext) =>
  spendingService(...scope(c), c.vaultKey).credentials;
const approved = { confirm: z.literal(true) };
const connection = { id: z.uuid(), ...approved };
const version = z.string().regex(/^[a-f0-9]{64}$/);
function revision(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function check(current: unknown, expected: string) {
  if (revision(current) !== expected)
    throw new WorkspaceError(409, "STALE_REVISION");
}
const editorialShape = {
  author: setupEdit.shape.author,
  houseRules: setupEdit.shape.houseRules,
  disabledTypes: setupEdit.shape.disabledTypes,
  disabledBlocks: setupEdit.shape.disabledBlocks,
  review: setupEdit.shape.review,
};
function editorial(p: SetupPreferences) {
  return {
    author: p.author ?? null,
    houseRules: p.houseRules,
    disabledTypes: p.disabledTypes,
    disabledBlocks: p.disabledBlocks,
    review: p.review,
  };
}
export const preferenceOperations = [
  operation(
    "get_provider_health",
    "Check provider account metadata without generating text, submitting a search or saving changes.",
    none,
    "credentials",
    (c) => credentials(c).health(),
  ),
  operation(
    "get_provider_connections",
    "List masked project connections, verified capabilities, and effective model routes. Uses saved metadata only.",
    z.strictObject({ diagnostics: z.boolean().optional() }),
    "read",
    async (c, {diagnostics}) => {
      const [connections, routing, issues] = await Promise.all([
        credentials(c).list(),
        models(c).routing(),
        diagnostics ? credentials(c).issues() : undefined,
      ]);
      return {
        ...(issues && {issues}),
        connections: connections.map(
          ({
            id,
            projectId,
            supplier,
            version,
            masked,
            status,
            verifiedModels,
            updatedAt,
          }) => ({
            id,
            projectId,
            supplier,
            version,
            masked,
            status,
            verifiedModels,
            updatedAt,
          }),
        ),
        models: routing,
      };
    },
  ),
  destructiveMutation(
    "add_provider_key",
    "Add an unverified provider credential. Use protected terminal input only. Never supply secrets through an agent.",
    z.strictObject({ ...connectionInput.shape, ...approved }),
    "credentials",
    async (c, { supplier, key }) => credentials(c).add({ supplier, key }),
  ),
  destructiveMutation(
    "rotate_provider_key",
    "Verify and replace this credential at its current version. Verification can consume provider credits. Use protected terminal input only.",
    z.strictObject({ ...rotateInput.shape, ...connection }),
    "credentials",
    async (c, { id, key, targetId, version }) =>
      credentials(c).rotate(id, { key, version, targetId }),
  ),
  destructiveMutation(
    "verify_provider_key",
    "Verify this exact connection version. The supplier may charge for verification. Eligible setup jobs can resume.",
    z.strictObject({ ...verifyInput.shape, ...connection }),
    "credentials",
    async (c, { id, version, targetId }) =>
      credentials(c).verify(id, { version, targetId }),
  ),
  destructiveMutation(
    "remove_provider_key",
    "Revoke this project credential. Jobs that need this connection will be blocked.",
    z.strictObject({ ...versionInput.shape, ...connection }),
    "credentials",
    async (c, { id, version }) => credentials(c).revoke(id, { version }),
  ),
  destructiveMutation(
    "set_model_routes",
    "Replace the approved project model routes at the current version. May resume pending setup.",
    z.strictObject({ settings: modelSettings, ...approved }),
    "credentials",
    async (c, { settings }) => models(c).save(settings),
  ),
  operation(
    "get_project_preferences",
    "Get the active author, house rules, writing, illustration, review, language and publishing settings with revision guards.",
    none,
    "read",
    async (c) => {
      const service = setupService(c.database, c.actor, site(c));
      const [pref, { settings: writer, publishing }] = await Promise.all([
        service.preferences(),
        articles(c).dashboard(),
      ]);
      const rules = editorial(pref);
      return {
        editorial: rules,
        country: pref.country,
        language: pref.language,
        writer,
        publishing,
        versions: {
          editorial: revision(rules),
          writer: revision(writer),
          publishing: revision(publishing),
        },
      };
    },
  ),
  destructiveMutation(
    "update_writer_preferences",
    "Set the approved writing and design settings for future articles at the given revision.",
    z.strictObject({
      expected: version,
      settings: writerSettings,
      ...approved,
    }),
    "automation",
    async (c, { expected, settings }) => {
      const service = articles(c);
      const { settings: old } = await service.dashboard();
      check(old, expected);
      return {
        writer: (await service.change({ action: "settings", settings }, old))
          .settings,
      };
    },
  ),
  destructiveMutation(
    "update_editorial_preferences",
    "Patch the named editorial settings at the given revision. Disabling review enables automatic approval for future successful reviews.",
    z.strictObject({
      expected: version,
      changes: z.strictObject(editorialShape),
      ...approved,
    }),
    "editorial",
    async (c, { expected, changes }) => {
      if (!Object.keys(changes).length)
        throw new WorkspaceError(400, "INVALID_INPUT");
      const service = setupService(c.database, c.actor, site(c));
      const old = editorial(await service.preferences());
      check(old, expected);
      await service.edit(changes, old);
      return { editorial: editorial(await service.preferences()) };
    },
  ),
  destructiveMutation(
    "update_release_preferences",
    "Change the GitHub policy for the selected repository only. Automatic merge can change the live website.",
    z.strictObject({
      expected: version,
      mode: z.enum(["manual", "request", "merge"]),
      mergeIdeaIds: z.array(z.uuid()).optional(),
      ...approved,
    }),
    "publication",
    async (c, { expected, mode, mergeIdeaIds }) => {
      const service = articles(c);
      const { publishing: old } = await service.dashboard();
      check(old, expected);
      if (!old) throw new WorkspaceError(409, "NATIVE_REPOSITORY");
      const { installationId, repositoryId, branch } = old;
      const request = githubArticleCommand.safeParse({
        action: "publishing",
        mode,
        mergeIdeaIds,
        installationId,
        repositoryId,
        branch,
      });
      if (!request.success) throw new WorkspaceError(400, "INVALID_INPUT");
      return {
        publishing: (await service.change(request.data, old)).publishing,
      };
    },
  ),
];
