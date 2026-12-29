import { SQL } from "bun";
import { Pool } from "pg";
import { recordDisconnect } from "./checkpoint";

export type Endpoint = { hostname: string; port: number };

export function connect(url: string, max: number) {
  const target = new URL(url);
  return new SQL(url, {
    max,
    connectionTimeout: 5,
    idleTimeout: 20,
    maxLifetime: 300,
    prepare: false,
    tls: {
      serverName: target.hostname,
      rejectUnauthorized: target.searchParams.get("sslmode") === "verify-full",
    },
  });
}

export function connectRuntime(url: string, max: number, endpoint?: Endpoint) {
  const target = new URL(url);
  const rejectUnauthorized =
    target.searchParams.get("sslmode") === "verify-full";
  target.search = "";
  if (endpoint) {
    target.hostname = endpoint.hostname;
    target.port = String(endpoint.port);
  }
  const pool = new Pool({
    connectionString: target.href,
    max,
    keepAlive: true,
    keepAliveInitialDelayMillis: 5000,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 20000,
    query_timeout: 17_000,
    maxLifetimeSeconds: 300,
    ssl: { rejectUnauthorized },
  });
  const seen = new WeakSet<Error>();
  function disconnected(error: Error) {
    if (seen.has(error)) return;
    seen.add(error);
    recordDisconnect(error);
    console.warn(
      JSON.stringify({
        event: "database_disconnect",
        code: (error as NodeJS.ErrnoException).code,
        waiting: pool.waitingCount,
        active: pool.totalCount - pool.idleCount,
      }),
    );
  }
  pool.on("error", disconnected);
  pool.on("connect", (client) => {
    client.on("error", disconnected);
  });
  return pool;
}
