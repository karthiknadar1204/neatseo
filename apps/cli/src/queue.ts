import {
  contentCommand,
  type ContentDashboard,
  type ContentItem,
  type ContentStatus,
  type Improvement,
  type ResearchDashboard,
  type TopicEvidence,
} from "@repo/contracts";
import {
  type Call,
  type Client,
  type Fields,
  client,
  fields,
  integer,
  requireValue,
  select,
  version,
} from "./editorial-common";
import { CliError } from "./session";

const changes = {
  approve: [
    "approve",
    ["pending"],
    "Approve this proposal. An enabled publishing schedule can select it.",
  ],
  reject: [
    "dismiss",
    ["approved", "pending", "parked", "failed"],
    "Dismiss this topic. A reserve may replace it.",
  ],
  park: [
    "park",
    ["approved"],
    "Set this topic aside. A reserve may replace it.",
  ],
  restore: ["restore", ["parked"], "Return this topic to the approved queue."],
  prioritize: [
    "front",
    ["approved"],
    "Move this topic to the front. Eligibility and timing checks still apply.",
  ],
  retry: [
    "retry",
    ["failed"],
    "Retry the owner's topic check with current site data. Provider charges may apply.",
  ],
  release: [
    "release",
    ["scheduled"],
    "Release the reserved topic and pause scheduling.",
  ],
} satisfies Record<string, [string, ContentStatus[], string]>;

export const queueCommands: Record<string, string> = {
  "queue list": "get_content",
  "queue next": "get_content",
  "queue explain": "get_content",
  "queue calendar": "get_content",
  "queue add": "propose_suggestion",
  "queue check": "change_content",
  "queue start": "change_content",
  "queue reorder": "change_content",
  "queue refill": "run_research",
  ...Object.fromEntries(
    Object.keys(changes).map((key) => ["queue " + key, "change_content"]),
  ),
  opportunities: "get_research",
  "opportunities gaps": "get_citation_gaps",
  improvements: "get_improvements",
  "improvements queue": "queue_improvement",
  "internal-links": "get_improvements",
};

type QueuePage = Omit<ContentDashboard, "items"> & {
  rows: ContentItem[];
  total: number;
  byStatus: Partial<Record<ContentStatus, number>>;
  next: ContentItem | null;
  evidence?: TopicEvidence;
};
type Research = Pick<ResearchDashboard, "readiness" | "schedule" | "runs">;
const consent = ["confirm", "dryRun"];
const page = ["offset", "limit"];
function range(v: Fields) {
  return {
    limit: v.limit === undefined ? undefined : integer(v.limit, "limit"),
    offset: v.offset === undefined ? undefined : integer(v.offset, "offset"),
  };
}
function read(api: Client, options: Fields) {
  return api.get<QueuePage>("get_content", options);
}

async function inspect(
  api: Client,
  action: string,
  arg: string | undefined,
  v: Fields,
) {
  if (action === "list") {
    select(v, ["status", ...page]);
    return read(api, { status: arg ?? v.status ?? "all", ...range(v) });
  }
  if (action === "calendar") {
    select(v, page);
    const { rows, schedule, nextId, total, counts } = await read(api, {
      status: "approved",
      ...range(v),
    });
    return {
      schedule,
      nextId,
      counts,
      total,
      rows: rows.map(
        ({ id, title, keyword, expectedAt, blocked, selectionReason }) => ({
          id,
          title,
          keyword,
          expectedAt,
          blocked,
          selectionReason,
        }),
      ),
    };
  }
  select(v, ["id", "history"]);
  const id = arg ?? v.id;
  let data = await read(api, id ? { id } : { limit: 1 });
  if (!id && action === "explain" && data.nextId)
    data = await read(api, { id: data.nextId });
  const { schedule, counts, next, nextId, priority, disabledTypes, evidence } =
    data;
  const item =
    id || (action === "explain" && data.evidence) ? data.rows[0] : next;
  const summary = { schedule, counts, nextId, priority, disabledTypes };
  if (!item) return { ...summary, next: null };
  const history = v.history
    ? await api.get("get_articles", { ideaId: item.id })
    : undefined;
  return {
    ...summary,
    item,
    evidence,
    history,
    selected: item.id === nextId,
    priorityScore: {
      formula: "monthly searches / (1 + difficulty / 20)",
      monthlySearches: item.volume,
      difficulty: item.difficulty,
      usedDifficulty: item.difficulty ?? 50,
      score: item.score,
      reason: item.selectionReason ?? item.priorityReason ?? item.reason,
    },
    destination: item.destination ?? item.improvement?.url ?? null,
    measurement:
      item.source === "agent"
        ? "Submitted estimates"
        : item.volume === null
          ? "No search volume recorded"
          : "Recorded demand",
  };
}

async function research(api: Client, v: Fields) {
  select(v, ["request", "policy", ...consent]);
  const id = api.confirmed
    ? requireValue(v.request, "the --request ID from queue refill --dry-run")
    : v.request ?? crypto.randomUUID();
  const [{ readiness, schedule }, queue] = await Promise.all([
    api.get<Research>("get_research"),
    read(api, { limit: 1 }),
  ]);
  const policy = v.policy ?? schedule.policy;
  if (policy !== "default" && policy !== "v2")
    throw new CliError("Choose default or v2 for --policy.");
  const review = {
    readiness,
    counts: queue.counts,
    replenishment: queue.schedule.replenishment,
  };
  if (queue.schedule.cycle.activeResearch || readiness.blockers.length)
    return { held: true, ...review };
  return api.mutate(
    "run_research",
    {
      id,
      policy,
      shadow: false,
      ignoreDead: false,
      confirm: true,
    },
    "Run one paid research cycle. Eligible results can join the queue under the current scheduling policy.",
    review,
    "After reviewing provider usage, run neatseo queue refill --request " + id + " --policy " + policy + " --confirm. Reuse the same ID for retries.",
  );
}

async function opportunities(
  api: Client,
  action: string | undefined,
  v: Fields,
) {
  select(v, ["run", "id", ...page]);
  if (action === "gaps")
    return api.get("get_citation_gaps", { id: v.id, ...range(v) });
  const data = await api.get<Research>("get_research");
  const candidate = data.runs.find(
    (run) => !run.shadow && run.status === "completed",
  );
  const id = action ?? v.run ?? v.id ?? candidate?.id;
  if (!id) return { ...data, rows: [], total: 0 };
  const result = await api.get<Fields>("get_research", { id, ...range(v) });
  return { readiness: data.readiness, ...result };
}

async function improvements(api: Client, path: string[], v: Fields) {
  const [group, action, arg] = path;
  const enqueue = action === "queue";
  select(
    v,
    enqueue ? ["id", "url", "fingerprint", ...consent] : ["id", "url", ...page],
  );
  const id = enqueue
    ? requireValue(arg ?? v.id, "an improvement ID")
    : (action ?? v.id);
  const data = await api.get<{ rows: Improvement[] }>("get_improvements", {
    id,
    url: v.url,
    filter: group === "internal-links" ? "links" : undefined,
    ...range(v),
  });
  if (!enqueue) return data;
  const item = data.rows.find((row) => row.id === id);
  if (!item)
    throw new CliError(
      "That recommendation is no longer available. Refresh improvements and check the destination.",
    );
  if (item.blocked) return { held: true, item };
  return api.mutate(
    "queue_improvement",
    {
      id,
      fingerprint: version(
        item.fingerprint,
        v.fingerprint,
        "fingerprint",
        api.confirmed,
      ),
      confirm: true,
    },
    "Queue the existing page for an update using the saved publishing policy.",
    { item },
  );
}

async function add(
  api: Client,
  action: string,
  arg: string | undefined,
  v: Fields,
) {
  select(v, [
    "keyword",
    "request",
    ...consent,
    ...(action === "add"
      ? ["title", "rationale", "volume", "difficulty"]
      : ["pageFormat"]),
  ]);
  const keyword = requireValue(arg ?? v.keyword, "a keyword");
  const id = v.request ?? crypto.randomUUID();
  if (action === "check")
    return change(
      api,
      { action: "suggest", keyword, id, format: v.pageFormat },
      "Run the owner's topic check using project credits. A successful check can enter the approved queue.",
    );
  const kd = v.difficulty === undefined ? undefined : Number(v.difficulty);
  if (kd !== undefined && (!Number.isFinite(kd) || kd < 0 || kd > 100))
    throw new CliError("Difficulty must be between 0 and 100.");
  return api.mutate(
    "propose_suggestion",
    {
      id,
      primary_keyword: keyword,
      title: v.title ?? keyword,
      rationale: v.rationale,
      volume: v.volume === undefined ? undefined : integer(v.volume, "volume"),
      kd,
    },
    "Save one pending suggestion. This does not purchase measurements or start writing.",
  );
}

function change(api: Client, command: Fields, impact: string, review?: Fields) {
  const parsed = contentCommand.safeParse(command);
  if (!parsed.success)
    throw new CliError(
      "Invalid queue input. Check " +
        parsed.error.issues
          .map((i) => i.path.join(".") || "the command fields")
          .join(", ") +
        ".",
    );
  return api.mutate(
    "change_content",
    { change: parsed.data, confirm: true },
    impact,
    review,
  );
}

export async function queue(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  _base: string,
): Promise<unknown> {
  const [group, action, arg] = path;
  const v = fields(flags, input);
  if (v.dryRun && v.confirm)
    throw new CliError("Choose either --dry-run or --confirm.");
  const api = client(call, v);
  if (
    path.length >
    (group === "queue" || (group === "improvements" && action === "queue")
      ? 3
      : 2)
  )
    throw new CliError("Unexpected arguments.");
  if (group === "opportunities") return opportunities(api, action, v);
  if (group === "improvements" || group === "internal-links")
    return improvements(api, path, v);
  if (group !== "queue" || !action)
    throw new CliError("Choose a queue command.");
  if (["list", "calendar", "next", "explain"].includes(action))
    return inspect(api, action, arg, v);
  if (action === "refill") return research(api, v);
  if (action === "check" || action === "add") return add(api, action, arg, v);
  if (action === "reorder") {
    select(v, ["ids", ...consent]);
    const raw = arg ?? v.ids;
    const ids =
      typeof raw === "string" ? raw.split(",").map((id) => id.trim()) : raw;
    return change(
      api,
      { action: "order", ids },
      "Move these approved topics to the front in this exact order. Other approved topics retain their relative order.",
    );
  }
  select(v, ["id", ...consent, ...(action === "start" ? ["writeNow"] : [])]);
  const id = requireValue(arg ?? v.id, "a topic ID");
  const { rows, schedule, nextId } = await read(api, { id });
  const item = rows[0];
  if (!item)
    throw new CliError("Refresh queue list and select an existing topic.");
  if (action === "start") {
    const immediate = v.writeNow === true;
    if (
      item.status !== "approved" ||
      nextId !== id ||
      schedule.paused ||
      schedule.busy ||
      (immediate ? !schedule.canWriteNow : schedule.startHold) ||
      item.blocked ||
      schedule.blockers.length
    )
      return { held: true, item, nextId, schedule };
    return change(
      api,
      {
        action: immediate ? "write-now" : "check",
        ideaId: id,
        direction: { draftOnly: true },
      },
      immediate
        ? "Spend provider credits to write the next approved draft now outside the schedule. Stop before publication."
        : "Check this topic and start an eligible draft using provider credits. Publication requires separate approval.",
      { item, schedule },
    );
  }
  if (!Object.hasOwn(changes, action))
    throw new CliError("Choose a supported queue command.");
  const [verb, statuses, impact]: [string, ContentStatus[], string] =
    changes[action as keyof typeof changes];
  if (
    !statuses.includes(item.status) ||
    (action === "retry" && item.source !== "owner")
  )
    throw new CliError(
      "This action is unavailable for the selected " + item.status + " topic.",
    );
  return change(api, { action: verb, id }, impact, { item });
}
