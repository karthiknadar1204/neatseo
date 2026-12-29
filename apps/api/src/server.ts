import { warmContextEncoder } from "@repo/db";
import app, { config, databases } from "./index";

void warmContextEncoder().catch(() =>
  console.warn(JSON.stringify({ event: "context_keyword_search_only" })),
);

const server = Bun.serve({
  hostname: process.env.INNGEST_DEV === "1" ? "127.0.0.1" : undefined,
  port: config.API_PORT,
  fetch(request, server) {
    if (
      request.method === "POST" &&
      /\/business-context(?:\/preview)?$/.test(new URL(request.url).pathname)
    )
      server.timeout(request, 115);
    if (
      request.method === "POST" &&
      new URL(request.url).pathname === "/api/inngest"
    )
      server.timeout(request, 0);
    return app.fetch(request);
  },
  idleTimeout: 45,
});
console.log(
  JSON.stringify({
    service: "api",
    port: server.port,
    revision: config.BUILD_REVISION,
  }),
);

async function stop() {
  await server.stop();
  await databases.close();
  process.exit(0);
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
