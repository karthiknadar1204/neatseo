import {
  questionImport,
  questionEdit,
  scheduleInput,
  scheduleAction,
  visibilityDiscoveryRequest,
  visibilityQuery,
  visibilitySetInput,
} from "@repo/contracts";
import {
  checkService,
  discoverVisibility,
  googleService,
  libraryService,
  recentQuestionDiscovery,
  reportService,
  workflowService,
  WorkspaceError,
} from "@repo/db";
import { z } from "zod";
import {
  type AgentContext,
  operation,
  mutation,
  destructiveMutation,
  scope,
  none,
} from "./agent-definition";
import { projectRealtime } from "./google-routes";

function project(c: AgentContext) {
  return { workspaceId: c.workspaceId, projectId: c.projectId };
}
function jobs(c: AgentContext) {
  return workflowService(c.database, c.actor, project(c));
}
function checks(c: AgentContext) {
  return checkService(...scope(c), c.vaultKey);
}
const confirmation = { confirm: z.literal(true) };
export const monitoringOperations = [
  operation(
    "get_identity",
    "Identify the account, effective permissions and selected project of this grant.",
    none,
    "read",
    async (c) => ({
      ...project(c),
      name: c.actor.name,
      accountId: c.actor.id,
      scopes: c.grantedScopes,
    }),
  ),
  operation(
    "get_realtime",
    "Read GA4 realtime activity for the currently linked, matching web stream.",
    none,
    "read",
    (c) =>
      projectRealtime(
        ...scope(c),
        googleService(...scope(c), c.vaultKey),
        c.reporting,
      ),
  ),
  operation(
    "get_jobs",
    "List recent provider jobs and workflow service health. Read other activity with get_content_activity.",
    none,
    "read",
    async (c) => ({
      service: (await c.workflows?.health()) ?? "disabled",
      ...(await jobs(c).history()),
    }),
  ),
  destructiveMutation(
    "control_job",
    "Cancel or retry an eligible provider job. A retry can use project credits.",
    z.strictObject({
      id: z.uuid(),
      action: z.enum(["cancel", "retry"]),
      ...confirmation,
    }),
    "automation",
    async (c, { id, action }) => {
      if (action === "cancel") {
        const job = await jobs(c).cancel(id);
        await c.workflows?.cancel(job.id).catch(() => undefined);
        return job;
      }
      if (
        !c.vaultKey ||
        !c.workflows ||
        (await c.workflows.health()) !== "ready"
      )
        throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
      const job = await jobs(c).retry(id);
      await c.workflows.dispatch(job.id).catch(() => undefined);
      return { id: job.id };
    },
  ),
  operation(
    "get_visibility",
    "Return the dashboard's AI observations, coverage, trends, samples, citations and gaps. Filter by target, question type, market and period.",
    z.strictObject(visibilityQuery.shape),
    "read",
    (c, input) => reportService(...scope(c), c.vaultKey).visibility(input),
  ),
  operation(
    "get_visibility_setup",
    "Read buyer question sets, tracked brands and website defaults for planning.",
    none,
    "read",
    (c) => libraryService(...scope(c)).visibilitySetup(),
  ),
  operation(
    "get_visibility_discovery",
    "Inspect recent generated monitoring suggestions and their status.",
    none,
    "read",
    (c) => recentQuestionDiscovery(c.database, c.actor, project(c)),
  ),
  mutation(
    "generate_visibility_questions",
    "Generate questions using the approved project's model after cost consent. Keep requestKey for recovery.",
    z.strictObject({ ...visibilityDiscoveryRequest.shape, ...confirmation }),
    "prompts",
    (c, { requestKey, purpose }) =>
      discoverVisibility(
        c.database,
        c.actor,
        project(c),
        c.vaultKey,
        requestKey,
        purpose,
      ),
  ),
  mutation(
    "import_visibility_questions",
    "Validate and import draft questions into this library.",
    z.strictObject({ ...questionImport.shape, ...confirmation }),
    "prompts",
    (c, { questions }) =>
      libraryService(...scope(c)).importQuestions(questions),
  ),
  mutation(
    "edit_visibility_question",
    "Edit a question. Previously saved sets remain versioned.",
    z.strictObject({ id: z.uuid(), edit: questionEdit, ...confirmation }),
    "prompts",
    (c, { id, edit }) => libraryService(...scope(c)).edit(id, edit),
  ),
  mutation(
    "save_visibility_set",
    "Save a reviewed question set and brand identity against the exact setup revision.",
    z.strictObject({ set: visibilitySetInput, ...confirmation }),
    "prompts",
    (c, { set }) => libraryService(...scope(c)).saveVisibilitySet(set),
  ),
  operation(
    "get_visibility_schedules",
    "See AI monitoring schedules, recent slots and project access. Reading does not activate them.",
    none,
    "read",
    async (c) => ({
      schedules: await checks(c).schedules(),
      settings: await checks(c).settings(),
    }),
  ),
  destructiveMutation(
    "create_visibility_schedule",
    "Create a recurring paid schedule from an approved quote. Confirm the specific cadence and monthly limit.",
    z.strictObject({ schedule: scheduleInput, ...confirmation }),
    "checks",
    (c, { schedule }) => checks(c).createSchedule(schedule),
  ),
  destructiveMutation(
    "change_visibility_schedule",
    "Pause, cancel or resume the selected schedule. Resume authorizes future purchases under the supplied ceiling.",
    z.strictObject({ id: z.uuid(), change: scheduleAction, ...confirmation }),
    "checks",
    (c, { id, change }) => checks(c).updateSchedule(id, change),
  ),
];
