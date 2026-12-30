import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  contextCommand,
  contextPreviewRequest,
  contextProvider,
  resourceId,
  type ContextConnection,
  type ContextPreview,
  type ContextProvider,
  type ContextCommand,
  type ContextPreviewRequest,
  type ContextRead,
  type BusinessContext,
} from "@repo/contracts";
import { businessContext, WorkspaceError, type Database } from "@repo/db";
import { Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { z } from "zod/mini";
import { id, json } from "./validation";
import {
  connectionActive,
  contextProviders,
  hasDrive,
  hasComments,
  disconnectContext,
  readContext,
  startContextConnection,
} from "./context-composio";
import type { Identity } from "./google-routes";
import type { WorkflowControl } from "./workflows";

type Attempt = ContextConnection & {
  provider: ContextProvider;
  state: string;
  expires: number;
  ready: boolean;
};
type Selection = ContextConnection & {
  provider: ContextProvider;
  state: string;
  account?: string;
  locations?: Set<string>;
};
type Variables = Identity & {
  workspaceId: string;
  projectId: string;
  store: ReturnType<typeof businessContext>;
  attempt?: Attempt;
  cookieName: string;
  binding: string;
};
const lifetime = 600;
function sign(key: string, value: unknown) {
  return createHmac("sha256", key)
    .update(JSON.stringify(value))
    .digest("base64url");
}
function unavailable(): never {
  throw new WorkspaceError(409, "CONTEXT_UNAVAILABLE");
}
function pending(
  { attempt }: Pick<Variables, "attempt">,
  provider: ContextProvider,
) {
  if (
    !attempt?.ready ||
    provider !== attempt.provider ||
    attempt.expires <= Date.now()
  )
    throw new WorkspaceError(409, "CONTEXT_PREVIEW_EXPIRED");
  return attempt;
}
async function selectionFor(
  vars: Pick<Variables, "store" | "attempt" | "binding">,
  provider: ContextProvider,
  sourceId?: string,
): Promise<Selection> {
  if (!sourceId) {
    await vars.store.authorize();
    return pending(vars, provider);
  }
  const saved = await vars.store.authorize({ provider, sourceId });
  if (!saved) unavailable();
  return {
    ...saved.grant,
    provider,
    account: saved.account,
    locations: saved.locations,
    state: sign(vars.binding, [provider, sourceId, saved.grant]),
  };
}
function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function list(data: BusinessContext, attempt: Attempt | undefined) {
  if (data.canConnect) {
    data.providers = contextProviders(process.env);
    data.driveAvailable = hasDrive(process.env);
    data.drive = attempt?.drive;
    data.commentsAvailable = hasComments(process.env);
    data.comments = attempt?.comments;
  }
  if (data.canConnect && attempt?.ready) data.pending = attempt.provider;
  if (data.canConnect && attempt && !attempt.ready)
    data.authorizing = attempt.provider;
  return data;
}
export function release(connections: ContextConnection[]) {
  return Promise.all(
    connections.map(({ userId, accountId }) =>
      disconnectContext(process.env, userId, accountId).catch(() => {
        console.warn(JSON.stringify({ event: "context_disconnect_failed" }));
      }),
    ),
  );
}
function previewProof(
  binding: string,
  attempt: Selection,
  url: string,
  result: Extract<ContextRead, { passages: unknown }>,
  expires: number,
  descendants: boolean | undefined,
) {
  return (
    expires +
    "." +
    sign(binding, [
      expires,
      attempt.state,
      !!descendants,
      url,
      {
        ...result,
        cursor: null,
        requests: undefined,
        commentsSince: undefined,
      },
    ])
  );
}
async function read(
  attempt: Selection,
  urls: string[],
  descendants: boolean | undefined,
) {
  if (descendants && attempt.provider !== "notion")
    throw new WorkspaceError(400, "INVALID_INPUT");
  const unique = [...new Set(urls)];
  const load = async (url: string) => {
    const result = await readContext(
      process.env,
      attempt.provider,
      url,
      attempt.userId,
      attempt.accountId,
      { drive: attempt.drive, comments: attempt.comments, descendants },
    );
    return { url, result };
  };
  if (attempt.provider !== "notion") return Promise.all(unique.map(load));
  const rows = [];
  for (const url of unique) rows.push(await load(url));
  return rows;
}
type PreviewSession = Pick<Variables, "store" | "attempt" | "binding">;
export function contextAgentSession(
  store: Variables["store"],
  key: string | undefined,
  identity: {
    workspaceId: string;
    projectId: string;
    actor: { id: string };
    grantId?: string;
    grantedScopes?: string[];
  },
): PreviewSession {
  if (
    !identity.grantId ||
    !identity.grantedScopes?.includes("context") ||
    !identity.grantedScopes.includes("sources") ||
    !identity.grantedScopes.includes("setup")
  )
    throw new WorkspaceError(403, "FORBIDDEN");
  if (!key) unavailable();
  return {
    store,
    binding: sign(key, [
      "context-agent",
      identity.workspaceId,
      identity.projectId,
      identity.actor.id,
      identity.grantId,
    ]),
  };
}
export async function previewSources(
  vars: PreviewSession,
  input: ContextPreviewRequest,
): Promise<ContextPreview> {
  const { provider, urls, descendants, sourceId } = input;
  const attempt = await selectionFor(vars, provider, sourceId);
  const results = await read(attempt, urls, descendants);
  const expires = Date.now() + lifetime * 1000;
  const items = results.map(
    ({ url, result }): ContextPreview["items"][number] => {
      if (result.status === "unchanged") return { url, status: "retry" };
      if (result.status !== "ok")
        return {
          url,
          status: result.status,
          retryAfter: result.retryAfter,
          issues: "issues" in result ? result.issues : undefined,
        };
      if (attempt.account && attempt.account !== result.accountId)
        return { url, status: "denied" };
      if (attempt.locations?.has(result.externalId))
        return { url, status: "exists" };
      return {
        url,
        status: "ok",
        account: result.account,
        title: result.title,
        count: result.passages.length,
        feedback: result.passages.filter((p) => p.kind === "feedback").length,
        sample: result.passages
          .slice(0, 3)
          .map((p) => p.text)
          .join("\n")
          .slice(0, 500),
        proof: previewProof(
          vars.binding,
          attempt,
          url,
          result,
          expires,
          descendants,
        ),
      };
    },
  );
  return { items };
}
export async function saveSources(
  vars: PreviewSession,
  command: Extract<ContextCommand, { action: "connect" }>,
) {
  const { store, binding } = vars;
  const selection = await selectionFor(
    vars,
    command.provider,
    command.sourceId,
  );
  const results = await read(
    selection,
    command.items.map((i) => i.url),
    command.descendants,
  );
  const saved: Extract<ContextRead, { status: "ok" | "partial" }>[] = [];
  for (const { url, result } of results) {
    const expected = command.items.find((i) => i.url === url);
    const expires = Number(expected?.proof.split(".")[0]);
    if (
      result.status === "ok" &&
      expected &&
      expires > Date.now() &&
      equal(
        previewProof(
          binding,
          selection,
          url,
          result,
          expires,
          command.descendants,
        ),
        expected.proof,
      )
    )
      saved.push(result);
  }
  if (!saved.length) throw new WorkspaceError(409, "CONTEXT_CHANGED");
  const { userId, accountId } = selection;
  const linked = await store.connect(
    command.provider,
    {
      userId,
      accountId,
      drive: selection.drive,
      comments: selection.comments,
    },
    saved,
    command.sourceId,
  );
  await release(linked.released);
  return {
    skipped: results.length - saved.length,
    sourceIds: linked.sourceIds,
  };
}
export function contextRoutes(
  database: Database,
  key: string | undefined,
  origin: string,
  workflows: WorkflowControl | undefined,
) {
  const api = new Hono<{ Variables: Variables }>();
  const cookie = {
    httpOnly: true,
    secure: origin.startsWith("https:"),
    sameSite: "Lax",
    path: "/api/v1/workspaces",
  } as const;
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    const { workspaceId, actor, sessionId } = c.var;
    c.set(
      "store",
      businessContext(database, actor, { workspaceId, projectId }, key),
    );
    c.set("projectId", projectId);
    const cookieName = `neatseo_context_${projectId}`;
    c.set("cookieName", cookieName);
    if (key) {
      const binding = sign(key, [
        "context",
        workspaceId,
        projectId,
        actor.id,
        sessionId,
      ]);
      c.set("binding", binding);
      const signed = await getSignedCookie(c, binding, cookieName);
      if (signed) {
        const attempt: Attempt = JSON.parse(
          Buffer.from(signed, "base64url").toString(),
        );
        if (
          attempt.expires > Date.now() &&
          contextProvider.safeParse(attempt.provider).success
        )
          c.set("attempt", attempt);
      }
    }
    return next();
  });
  api.get("/", async (c) =>
    c.json(list(await c.var.store.get(), c.var.attempt)),
  );
  api.post(
    "/search",
    json(
      z.strictObject({
        query: z
          .string()
          .check(
            z.trim(),
            z.minLength(1),
            z.maxLength(256),
            z.regex(/^[^\0]+$/),
          ),
      }),
    ),
    async (c) => {
      const { matches, semanticAvailable } = await c.var.store.search(
        c.req.valid("json").query,
      );
      c.header("Cache-Control", "no-store");
      return c.json({ matches, semanticAvailable });
    },
  );
  api.post(
    "/authorize/:provider",
    json(
      z.strictObject({
        drive: z.optional(z.boolean()),
        comments: z.optional(z.boolean()),
      }),
    ),
    async (c) => {
      const { store, attempt, binding, cookieName } = c.var;
      await store.authorize();
      const provider = contextProvider.safeParse(c.req.param("provider")).data;
      if (!provider) return c.json({ code: "INVALID_INPUT" }, 400);
      const { drive, comments } = c.req.valid("json");
      if (comments && (!drive || !hasComments(process.env))) unavailable();
      if (
        drive &&
        (provider !== "google-docs" || (!comments && !hasDrive(process.env)))
      )
        unavailable();
      if (!contextProviders(process.env).includes(provider)) unavailable();
      if (attempt?.ready) throw new WorkspaceError(409, "CONTEXT_CHANGED");
      const state = randomUUID(),
        userId = randomUUID();
      const callback = new URL(
        c.req.path.replace(/\/authorize\/[^/]+$/, "/callback"),
        origin,
      );
      callback.searchParams.set("state", state);
      const { url, accountId } = await startContextConnection(
        process.env,
        provider,
        userId,
        callback.href,
        drive,
        comments,
      ).catch(unavailable);
      const next: Attempt = {
        provider,
        drive,
        comments,
        userId,
        accountId,
        state,
        ready: false,
        expires: Date.now() + lifetime * 1000,
      };
      await setSignedCookie(
        c,
        cookieName,
        Buffer.from(JSON.stringify(next)).toString("base64url"),
        binding,
        { ...cookie, maxAge: lifetime },
      );
      if (attempt) await release([attempt]);
      return c.json({ url });
    },
  );
  api.get("/callback", async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const { attempt, store, binding, workspaceId, projectId, cookieName } =
      c.var;
    const back = new URL("/settings/business-context", origin);
    back.search = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
      tab: "sources",
    }).toString();
    const failure = () => c.redirect(back.href + "&connectionFailed=1", 303);
    if (!attempt || attempt.ready || attempt.state !== c.req.query("state"))
      return failure();
    await store.authorize();
    const { provider, userId, accountId } = attempt;
    if (c.req.query("status") === "failed" || c.req.query("error")) {
      deleteCookie(c, cookieName, cookie);
      await release([attempt]);
      return c.req.query("error") === "access_denied"
        ? c.redirect(back.href + "&cancelled=1", 303)
        : failure();
    }
    const returned = c.req.query("connected_account_id");
    if (returned && returned !== accountId) return failure();
    const active = await connectionActive(
      process.env,
      provider,
      userId,
      accountId,
      attempt.drive,
      attempt.comments,
    );
    if (!active) {
      deleteCookie(c, cookieName, cookie);
      await release([attempt]);
      return failure();
    }
    const next = {
      ...attempt,
      ready: true,
      expires: Date.now() + lifetime * 1000,
    };
    await setSignedCookie(
      c,
      cookieName,
      Buffer.from(JSON.stringify(next)).toString("base64url"),
      binding,
      { ...cookie, maxAge: lifetime },
    );
    return c.redirect(back.href + "&connect=" + provider, 303);
  });
  api.post("/preview", json(contextPreviewRequest), async (c) => {
    return c.json(await previewSources(c.var, c.req.valid("json")));
  });
  api.post("/", json(contextCommand), async (c) => {
    const command = c.req.valid("json");
    const { store, attempt, cookieName } = c.var;
    if (command.action === "refresh")
      return c.json(list(await store.refresh(), attempt));
    if (command.action === "review")
      return c.json(
        list(
          await store.review(command.id, command.decision, command.detail),
          attempt,
        ),
      );
    if (command.action === "statement")
      return c.json(
        list(
          await store.statement(command.text, command.reason, command.id),
          attempt,
        ),
      );
    if (command.action === "cancel") {
      await store.authorize();
      deleteCookie(c, cookieName, cookie);
      if (attempt) await release([attempt]);
      return c.json(list(await store.get(), undefined));
    }
    if (command.action === "connect") {
      const { skipped } = await saveSources(c.var, command);
      if (!command.sourceId) deleteCookie(c, cookieName, cookie);
      const data = list(
        await store.get(),
        command.sourceId ? attempt : undefined,
      );
      return c.json({ ...data, skipped });
    }
    const { id, action } = command;
    let dispatch = action === "resume" || action === "sync";
    if (action === "processing")
      dispatch = await store.processing(id, command.route, command.discussions);
    else await release(await store.control(id, action));
    if (dispatch) {
      await workflows
        ?.context?.(id)
        .catch(() =>
          console.warn(JSON.stringify({ event: "context_delivery_deferred" })),
        );
    }
    return c.json(list(await store.get(), attempt));
  });
  return api;
}
