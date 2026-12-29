import { githubWebhook } from "./setup-github-webhook";
import { createWorkflows } from "./workflows";
import { readApiConfig, readAuthConfig, readGoogleConfig } from "@repo/config";
import { slackInteractions } from "./slack-routes";
import { mailWebhooks } from "./mail-webhooks";
import {
  deliveryConfig,
  dispatchAssessments,
  dispatchNotifications,
  readSlackConfig,
  workflowProvider,
} from "@repo/db";
import { providerWebhooks } from "./provider-webhooks";
import { siteIngest } from "./site-event-routes";
import { createApp } from "./app";
import { dispatchMonitor } from "./dispatch";
import { authRoutes } from "./auth-routes";
import { openApiDatabases } from "./databases";
import { createAuth } from "./auth";

export const config = readApiConfig(process.env);
export const databases = openApiDatabases(config);
export const database = databases.interactive;
export const auth = createAuth(readAuthConfig(process.env), database);
const notifications = deliveryConfig(
  process.env,
  auth.options.baseURL,
  config.PROVIDER_VAULT_KEY,
);
const slack = readSlackConfig(process.env);
const dispatchers = [
  dispatchMonitor("assessments", () =>
    dispatchAssessments(databases.jobs, config.PROVIDER_VAULT_KEY),
  ),
  dispatchMonitor("reports", () =>
    dispatchNotifications(databases.jobs, notifications),
  ),
];
export const workflows = createWorkflows(
  databases,
  config.PROVIDER_VAULT_KEY,
  process.env,
  workflowProvider,
  ...dispatchers,
);
export default createApp(config.BUILD_REVISION, database, ...dispatchers)
  .use("*", async (c, next) => {
    await next();
    if (
      !/^\/api\/(?:v1|mcp|webhooks|integrations)(?:\/|$)/.test(c.req.path) ||
      !workflows.jobs ||
      !c.res.ok ||
      !["POST", "PATCH", "PUT", "DELETE"].includes(c.req.method)
    )
      return;
    void workflows
      .jobs()
      .catch(() =>
        console.warn(JSON.stringify({ event: "job_signal_failed" })),
      );
  })
  .all("/api/inngest", (c) => workflows.handle(c.req.raw))
  .route(
    "/api/webhooks/slack",
    slackInteractions(database, slack, config.PROVIDER_VAULT_KEY),
  )
  .route(
    "/api/webhooks/resend",
    mailWebhooks(database, process.env.RESEND_WEBHOOK_SECRET),
  )
  .route(
    "/api/webhooks/github",
    githubWebhook(database, process.env, workflows),
  )
  .route("/api/ingest", siteIngest(database))
  .route(
    "/api/webhooks",
    providerWebhooks(database, config.OPENAI_WEBHOOK_SECRET),
  )
  .route(
    "/",
    authRoutes(
      auth,
      database,
      config.PROVIDER_VAULT_KEY,
      readGoogleConfig(process.env),
      slack,
      { email: notifications.email, slack: notifications.slack },
      workflows,
    ),
  );
