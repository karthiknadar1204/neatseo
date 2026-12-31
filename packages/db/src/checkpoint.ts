import { setTimeout as delay } from "node:timers/promises";

const disconnects = new WeakSet<Error>();

export function recordDisconnect(error: Error) {
  disconnects.add(error);
}

const connectionErrors = new Set([
  "25P03",
  "57P01",
  "57P02",
  "57P03",
  "EAI_AGAIN",
  "ENOTFOUND",
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ETIMEDOUT",
]);

function classify(error: unknown, connectionsOnly: boolean): string | null {
  if (!(error instanceof Error)) return null;
  const code = "code" in error ? String(error.code) : "";
  if (/^08[A-Z0-9]{3}$/.test(code) || connectionErrors.has(code)) return code;
  if (disconnects.has(error)) return "database disconnect";
  if (!connectionsOnly) {
    if (["40001", "40P01", "55P03"].includes(code)) return code;
    if (code === "57014" && /statement timeout/i.test(error.message))
      return code;
    if (/^Query read timeout/i.test(error.message))
      return "connection or query timeout";
  }
  if (
    /^(Connection terminated|Connection closed unexpectedly|Client has encountered a connection error|Client was closed and is not queryable|timeout exceeded when trying to connect|timeout expired$)/i.test(
      error.message,
    )
  )
    return "connection or query timeout";
  return classify(error.cause, connectionsOnly);
}

export function databaseFailure(error: unknown) {
  return classify(error, false);
}

export function connectionFailure(error: unknown) {
  return classify(error, true) !== null;
}

export function temporaryDatabaseError(error: unknown): boolean {
  return databaseFailure(error) !== null;
}

export async function saveReceipt<T>(save: () => PromiseLike<T>) {
  for (const backoff of [250, 1000]) {
    try {
      return await save();
    } catch (error) {
      if (!temporaryDatabaseError(error)) throw error;
      await delay(backoff);
    }
  }
  return await save();
}
