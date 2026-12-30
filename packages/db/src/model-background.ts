import {
  matchesRoute,
  monitoringEndpoint,
  monitoringId,
  object,
  type ModelAttempt,
  type ModelEffort,
  type ModelPin,
  type ModelTask,
} from "@repo/contracts";
import { modelPayload, readModelAttempt, unconfirmed } from "./model-provider";

const validId = (id: string | null): id is string =>
  id !== null && /^resp_[a-zA-Z0-9_-]{1,200}$/.test(id);

export type PendingResponse = ModelAttempt & {
  responseId: string;
  status: 202;
  failure: "uncertain";
};

export function isPending(
  attempt: ModelAttempt | undefined,
): attempt is PendingResponse {
  return (
    attempt?.route.supplier === "openai" &&
    attempt.status === 202 &&
    attempt.failure === "uncertain" &&
    attempt.usage === null &&
    validId(attempt.responseId)
  );
}

export function readBackgroundAttempt(
  route: ModelPin,
  task: ModelTask,
  responseId: string | null,
  status: number | null,
  data: unknown,
  durationMs: number,
): ModelAttempt {
  const blank = unconfirmed(route, durationMs, status === 202 ? null : status);
  if (
    route.supplier !== "openai" ||
    (responseId !== null && !validId(responseId))
  )
    return blank;
  const unknown = { ...blank, responseId };
  if (status === null || status < 200 || status >= 300) {
    if (!responseId && status !== null)
      return readModelAttempt(route, task, status, data, durationMs);
    if (
      responseId &&
      (status === null ||
        [408, 409, 425, 429].includes(status) ||
        status >= 500)
    )
      return { ...unknown, status: 202 };
    return unknown;
  }
  if (!object(data)) return responseId ? { ...unknown, status: 202 } : blank;
  const search = task.kind === "generate" && task.search;
  const id = monitoringId({ ...route, search }, data);
  if (
    typeof id !== "string" ||
    !validId(id) ||
    (responseId && id !== responseId) ||
    typeof data.model !== "string" ||
    !matchesRoute(route, data.model)
  )
    return unknown;
  if (data.status === "queued" || data.status === "in_progress")
    return { ...blank, responseId: id, status: 202 };
  const result = readModelAttempt(route, task, status, data, durationMs);
  return result.failure === "uncertain" ? { ...blank, responseId: id } : result;
}

type Request =
  | { method: "POST"; effort: ModelEffort; requestId: string; retry: boolean }
  | { method: "GET"; responseId: string };

async function requestBackground(
  route: ModelPin,
  task: ModelTask,
  key: string,
  request: Request,
  timeoutMs: number,
): Promise<ModelAttempt> {
  const endpoint = monitoringEndpoint(route.supplier, route.model, key);
  if (
    !key ||
    route.supplier !== "openai" ||
    !endpoint ||
    (request.method === "GET" && !validId(request.responseId))
  )
    return unconfirmed(route, 0, null);

  const id = request.method === "GET" ? request.responseId : null;
  const url = new URL(endpoint.url);
  if (id) {
    url.pathname += "/" + id;
    if (task.kind === "generate" && task.search)
      url.searchParams.set("include[]", "web_search_call.action.sources");
  }
  const start = Date.now();
  let status: number | null = null;
  let data: unknown;
  try {
    const response = await fetch(url, {
      method: request.method,
      headers: {
        ...endpoint.headers,
        ...(request.method === "POST" && {
          "Content-Type": "application/json",
          "X-Client-Request-Id": request.requestId,
        }),
      },
      ...(request.method === "POST" && {
        body: JSON.stringify({
          ...modelPayload(route, task, request.effort, request.retry),
          background: true,
          store: false,
        }),
      }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    data = await response.json();
  } catch {
    data = null;
  }
  const result = readBackgroundAttempt(
    route,
    task,
    id,
    status,
    data,
    Date.now() - start,
  );
  return JSON.stringify(result).includes(key)
    ? unconfirmed(route, result.durationMs, null)
    : result;
}

export function submitBackground(
  route: ModelPin,
  task: ModelTask,
  effort: ModelEffort,
  key: string,
  requestId: string,
  retry: boolean,
  timeoutMs: number,
) {
  return requestBackground(
    route,
    task,
    key,
    { method: "POST", effort, requestId, retry },
    timeoutMs,
  );
}

export function retrieveBackground(
  route: ModelPin,
  task: ModelTask,
  key: string,
  responseId: string,
  timeoutMs: number,
) {
  return requestBackground(
    route,
    task,
    key,
    { method: "GET", responseId },
    timeoutMs,
  );
}
