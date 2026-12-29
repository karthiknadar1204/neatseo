import type { DatabaseConfig } from "@repo/config";
import { openDatabase, type Database } from "@repo/db";

export type ApiDatabases = {
  interactive: Database;
  jobs: Database;
};

export function openApiDatabases(config: DatabaseConfig) {
  const total = config.DATABASE_POOL_MAX;
  // With fewer than three connections, sharing avoids serializing background jobs.
  const reservation = total < 3 ? 0 : Math.floor(total / 2);
  const jobs = openDatabase({
    ...config,
    DATABASE_POOL_MAX: total - reservation,
  });
  const interactive = reservation
    ? openDatabase({ ...config, DATABASE_POOL_MAX: reservation })
    : jobs;
  return {
    interactive,
    jobs,
    async close() {
      await Promise.all([
        jobs.close(),
        interactive !== jobs && interactive.close(),
      ]);
    },
  };
}
