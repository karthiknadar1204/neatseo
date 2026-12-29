import { database, migration, workerDatabase } from "./database";
import { z } from "zod";

type Environment = Record<string, string | undefined>;

const revision = z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/);
const worker = workerDatabase.and(
  z.object({
    BUILD_REVISION: revision,
    WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(4010),
    CHECK_VAULT_KEY: z.string().base64().optional(),
  }),
);

export const checksRequested = "neatseo/checks.requested";
export const jobsRequested = "neatseo/jobs.requested";

export function allowWorkflowRequest(request: Request, dev: boolean) {
  const url = new URL(request.url);
  return (
    (!dev || local(url)) &&
    !request.headers.has("origin") &&
    url.pathname === "/api/inngest"
  );
}
function local(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
export function readInngestConfig(env: Environment) {
  const {
    INNGEST_EVENT_KEY: eventKey,
    INNGEST_SIGNING_KEY: signingKey,
    INNGEST_BASE_URL: baseUrl,
  } = env;
  const isDev = env.INNGEST_DEV === "1";
  if (!isDev && !eventKey && !signingKey && !baseUrl) return "disabled";
  if (!isDev && (!eventKey || !signingKey)) return "misconfigured";
  if (isDev && (eventKey || signingKey)) return "misconfigured";
  if (baseUrl) {
    const url = URL.parse(baseUrl);
    if (!url || url.username || url.password || url.hash || url.search)
      return "misconfigured";
    if (
      isDev
        ? !local(url) || !["http:", "https:"].includes(url.protocol)
        : url.protocol !== "https:"
    )
      return "misconfigured";
  }
  return { eventKey, signingKey, isDev, baseUrl };
}

const api = database.extend({
  OPENAI_WEBHOOK_SECRET: z.string().min(16).optional(),
  PROVIDER_VAULT_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
    .optional(),
  BUILD_REVISION: revision,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
});

const origin = z
  .url({ protocol: /^https?$/ })
  .transform((value) => new URL(value))
  .refine(
    (url) =>
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/",
  )
  .transform((url) => url.origin);

const web = z.object({
  API_ORIGIN: origin.default("http://127.0.0.1:4000"),
});

const auth = z.object({
  BETTER_AUTH_URL: origin.refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      ["localhost", "127.0.0.1"].includes(url.hostname)
    );
  }),
  BETTER_AUTH_SECRET: z.string().trim().min(32),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
});

function read<T>(schema: z.ZodType<T>, env: Environment): T {
  const result = schema.safeParse(env);
  if (result.success) return result.data;

  const keys = result.error.issues.map((issue) => issue.path.join("."));
  throw new Error(`Invalid configuration: ${keys.join(", ")}`);
}

export const readAuthConfig = (env: Environment) => read(auth, env);
export const readApiConfig = (env: Environment) => read(api, env);
export const readWorkerConfig = (env: Environment) => read(worker, env);
export const readWebConfig = (env: Environment) => read(web, env);
export type { DatabaseConfig } from "./database";
export const readDatabaseConfig = (env: Environment) => read(database, env);
export const readWorkerDatabaseConfig = (env: Environment) =>
  read(workerDatabase, env);
export const readMigrationConfig = (env: Environment) => read(migration, env);

export function readGoogleConfig(env: Environment) {
  const {
    GOOGLE_REPORTING_CLIENT_ID: id,
    GOOGLE_REPORTING_CLIENT_SECRET: secret,
  } = env;
  if (!id && !secret) return null;
  const schema = z.object({
    GOOGLE_REPORTING_CLIENT_ID: z.string().trim().min(1),
    GOOGLE_REPORTING_CLIENT_SECRET: z.string().trim().min(1),
  });
  const credentials = read(schema, env);
  const clientId = credentials.GOOGLE_REPORTING_CLIENT_ID;
  if (
    env.GOOGLE_CLIENT_ID &&
    clientId.split("-")[0] === env.GOOGLE_CLIENT_ID.split("-")[0]
  )
    throw new Error(
      "Google reporting requires a separate project from sign-in",
    );
  return { clientId, clientSecret: credentials.GOOGLE_REPORTING_CLIENT_SECRET };
}
