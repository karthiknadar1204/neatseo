import { open, unlink } from "node:fs/promises";
import {
  siteBatch,
  siteIssue,
  siteReceipt,
  type SiteCollector,
} from "@repo/contracts";
import {
  client,
  fields,
  integer,
  requireValue,
  select,
  version,
  type Call,
  type Client,
  type Fields,
} from "./editorial-common";
import { CliError } from "./session";

export const trafficCommands: Record<string, string> = {
  "traffic collectors": "get_site_collectors",
  "traffic report": "get_site_traffic",
  "traffic import": "import_site_events",
  "traffic issue": "issue_site_collector",
  "traffic rotate": "issue_site_collector",
  "traffic revoke": "revoke_site_collector",
};

type Collectors = {
  collectors: SiteCollector[];
  dashboard: string;
  worker: string;
  endpoint: string;
};

async function issue(api: Client, input: Fields, file: string) {
  if (file === "-") throw new CliError("Choose a private file for --key-out.");
  const handle = await open(file, "wx", 0o600).catch(() => {
    throw new CliError("Choose a new writable file for --key-out.");
  });
  try {
    const { key } = await api.get<{ key: string }>(
      "issue_site_collector",
      input,
    );
    if (typeof key !== "string" || !/^ped_site_[A-Za-z0-9_-]{43}$/.test(key))
      throw new CliError(
        "Unexpected key response. Check traffic collectors before rotating.",
        8,
        "OUTCOME_UNKNOWN",
      );
    await handle.writeFile(key).catch(() => {
      throw new CliError(
        "The key was issued but could not be saved. Rotate it with a new --key-out path.",
        8,
        "EXPORT_FAILED",
      );
    });
  } catch (error) {
    await unlink(file).catch(() => undefined);
    throw error;
  } finally {
    await handle.close();
  }
}

async function logFile(path: string): Promise<unknown> {
  const file = path === "-" ? Bun.stdin : Bun.file(path);
  const limit = 10 * 1024 * 1024;
  if (file.size > limit)
    throw new CliError("Split log files into uploads of 10 MiB or less.");
  const text = await file.text();
  if (Buffer.byteLength(text) > limit)
    throw new CliError("Split log files into uploads of 10 MiB or less.");
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError("Use the JSON output from the traffic log converter.");
  }
}

async function importLogs(api: Client, data: unknown) {
  const batches = (Array.isArray(data) ? data : [data]).map((item) => {
    const parsed = siteBatch.safeParse(item);
    if (
      !parsed.success ||
      parsed.data.collection !== "logs" ||
      parsed.data.events.some((event) => event.confidence === "verified")
    )
      throw new CliError(
        "Use sanitized server log batches from the traffic log converter.",
      );
    return parsed.data;
  });
  const hostname = batches[0]?.hostname;
  if (!hostname || batches.some((batch) => batch.hostname !== hostname))
    throw new CliError("Choose log batches for a single domain.");
  if (!api.confirmed)
    return {
      dryRun: true,
      operation: "import_site_events",
      hostname,
      batches: batches.length,
      events: batches.reduce((sum, batch) => sum + batch.events.length, 0),
      gaps: batches.reduce((sum, batch) => sum + batch.gaps.length, 0),
      next: "Review the sanitized records, then repeat with --confirm.",
    };
  const total = { accepted: 0, duplicates: 0, gaps: 0 };
  for (const [index, batch] of batches.entries()) {
    try {
      const result = siteReceipt.safeParse(
        await api.get("import_site_events", { batch, confirm: true }),
      );
      if (
        !result.success ||
        result.data.accepted + result.data.duplicates + result.data.gaps !==
          batch.events.length + batch.gaps.length
      )
        throw new CliError(
          "Unexpected traffic import receipt.",
          8,
          "OUTCOME_UNKNOWN",
        );
      total.accepted += result.data.accepted;
      total.duplicates += result.data.duplicates;
      total.gaps += result.data.gaps;
    } catch (error) {
      if (!(error instanceof CliError) || !index) throw error;
      throw new CliError(
        `Imported ${index} of ${batches.length} batches. Retry with the same event IDs. ${error.message}`,
        error.status,
        error.code,
      );
    }
  }
  return total;
}

export async function traffic(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  base: string,
) {
  const verb = path[1];
  if (!Object.hasOwn(trafficCommands, path.join(" ")))
    throw new CliError("Choose a command from neatseo help traffic.");
  const v = fields(flags, verb === "import" ? {} : input);
  const api = client(call, v);
  if (verb === "report") {
    select(v, ["days", "from", "to", "timeZone", "limit", "offset"]);
    for (const key of ["days", "limit", "offset"])
      if (v[key] !== undefined) v[key] = integer(v[key], key);
    return api.get("get_site_traffic", v);
  }
  if (verb === "import") {
    select(v, ["file", "confirm", "dryRun"]);
    if (v.file && Object.keys(input).length)
      throw new CliError("Choose --file or --json.");
    return importLogs(
      api,
      v.file ? await logFile(requireValue(v.file, "--file")) : input,
    );
  }
  if (verb === "collectors") {
    select(v, []);
    const { collectors, dashboard, worker, endpoint } =
      await api.get<Collectors>("get_site_collectors");
    return {
      collectors,
      dashboard: new URL(dashboard, base).href,
      worker: new URL(worker, base).href,
      endpoint: new URL(endpoint, base).href,
    };
  }
  if (Object.hasOwn(input, "confirm") || Object.hasOwn(input, "keyOut"))
    throw new CliError("Supply --confirm and --key-out as command flags.");
  select(v, [
    "hostname",
    "confirm",
    "dryRun",
    ...(verb !== "issue" ? ["issuedAt"] : []),
    ...(verb !== "revoke" ? ["collection", "keyOut"] : []),
  ]);
  const hostname = requireValue(v.hostname, "--hostname");
  const { collectors } = await api.get<Collectors>("get_site_collectors");
  const current = collectors.find((c) => c.hostname === hostname);
  if (!current) throw new CliError("Choose a domain from traffic collectors.");
  if (verb === "issue" && current.collection)
    throw new CliError("A key is already active. Use traffic rotate.");
  const issuedAt =
    verb === "issue"
      ? null
      : version(
          current.issuedAt ?? undefined,
          v.issuedAt,
          "issued-at",
          api.confirmed,
        );
  const request = { hostname, issuedAt, confirm: true };
  if (verb === "revoke")
    return api.mutate(
      "revoke_site_collector",
      request,
      "Stop accepting new events for this domain immediately.",
      { collection: current.collection },
      "Repeat with --issued-at " + issuedAt + " --confirm.",
    );
  if (!current.verified) throw new CliError("Verify this domain first.");
  const result = siteIssue.shape.collection.safeParse(
    v.collection ?? current.collection,
  );
  if (!result.success)
    throw new CliError("Choose --collection worker or logs.");
  const collection = result.data;
  if (!api.confirmed)
    return {
      dryRun: true,
      operation: "issue_site_collector",
      hostname,
      collection,
      issuedAt,
      impact: issuedAt
        ? "The current key will stop working immediately. Update all senders."
        : "Enable traffic collection for this domain.",
      next:
        "Repeat with " +
        (issuedAt ? "--issued-at " + issuedAt + " " : "") +
        "--key-out <new-file> --confirm.",
    };
  const file = requireValue(flags.get("key-out"), "--key-out <new-file>");
  await issue(api, { ...request, collection }, file);
  return { hostname, collection, rotated: !!issuedAt, saved: true };
}
