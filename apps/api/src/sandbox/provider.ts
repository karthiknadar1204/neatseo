import { resourceId } from "@repo/contracts";
import { agent37, discardAgent37 } from "./agent37";
import {
  cleanupSandbox,
  previewSite,
  runPreview,
  PreviewError,
  type PreviewCapture,
  type PreviewInput,
} from "./index";

type Env = Record<string, string | undefined>;

export function sandboxAuthorized(projectId: string, env: Env) {
  if (env.PUBLICATION_SANDBOX !== "agent37") return true;
  return (
    resourceId.safeParse(projectId).success &&
    !!env.AGENT37_ALLOWED_PROJECT_IDS?.split(",").some(
      (id) => id.trim().toLowerCase() === projectId.toLowerCase(),
    )
  );
}

function agentKey(env: Env) {
  const backend = env.PUBLICATION_SANDBOX;
  if (
    backend === "docker" ||
    (backend === undefined &&
      [undefined, "development", "test"].includes(env.NODE_ENV))
  )
    return null;
  const key = env.AGENT37_API_KEY?.trim();
  if (backend === "agent37" && key) return key;
  throw new PreviewError("SANDBOX_UNAVAILABLE");
}

export async function buildPreview(
  input: PreviewInput,
  env: Env,
  projectId: string,
): Promise<PreviewCapture[]> {
  const key = agentKey(env);
  if (!key) return previewSite(input);
  if (!sandboxAuthorized(projectId, env))
    throw new PreviewError("SANDBOX_UNAUTHORIZED");
  const remote = await agent37(input.id, key);
  try {
    return await runPreview(input, remote.docker);
  } finally {
    await remote.close();
  }
}

export async function discardPreview(id: string, env: Env) {
  const key = agentKey(env);
  if (!key) return cleanupSandbox(id);
  await discardAgent37(id, key);
}
