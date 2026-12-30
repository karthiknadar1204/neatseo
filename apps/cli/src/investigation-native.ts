import {
  keywordLocations,
  resourceId,
  type ResearchDashboard,
  type ResearchReport,
  type KeywordHistory,
} from "@repo/contracts";
import {
  type Client,
  type Fields,
  select,
  integer,
  requireValue,
  watch,
  jsonObject,
  diff,
  render,
  version,
} from "./editorial-common";
import { CliError } from "./session";

export const nativeResearchCommands = {
  "research status": "get_research",
  "research history": "get_research_history",
  "research notes": "get_research_notes",
  "research resume": "resume_research",
  "keywords list": "get_rankings",
  "keywords inspect": "get_rankings",
  "keywords track": "track_keywords",
  "keywords untrack": "untrack_keywords",
  "keywords discover": "keyword_ideas",
  "keywords related": "keyword_ideas",
  "keywords results": "get_keyword_results",
  serp: "check_serp",
  "competitors research": "get_rankings",
  "trends discover": "change_discovery",
};

function once(...args: unknown[]) {
  const present = args.filter((x) => x !== undefined);
  if (present.length > 1)
    throw new CliError("Provide the same argument only once.");
  return present[0];
}
function terms(value: unknown) {
  return (
    Array.isArray(value)
      ? value
      : requireValue(value, "a query or comma-separated keywords").split(",")
  ).map((term) => requireValue(term, "a keyword"));
}
function uuid(value: unknown) {
  const parsed = resourceId.safeParse(value);
  if (!parsed.success) throw new CliError("Supply a valid run or note ID.");
  return parsed.data;
}
function selected(v: Fields) {
  const market = once(v.market, v.country);
  if (market === undefined && v.language === undefined) return {};
  const requested = requireValue(market, "--market").toLowerCase();
  const location = Object.entries(keywordLocations).find(([k, d]) =>
    [k, d.label, d.country].some((x) => x.toLowerCase() === requested),
  );
  if (!location) throw new CliError("Unsupported market.");
  const language = requireValue(v.language, "--language").toLowerCase();
  if (!location[1].languages.includes(language))
    throw new CliError("Unsupported language for this market.");
  return { country: location[0], language };
}

async function research(
  action: string,
  arg: string | undefined,
  v: Fields,
  api: Client,
) {
  const { get, mutate } = api;
  const key = once(arg, v.id, v.run);
  if (action === "notes") {
    select(v, ["idea", "id", "notes", "expected", "confirm", "dryRun"]);
    const suggestion_id = v.idea === undefined ? undefined : uuid(v.idea);
    if (key !== undefined && (suggestion_id || v.notes !== undefined))
      throw new CliError(
        "Choose --id for reading, or --idea for an attached note.",
      );
    const prior = await get<{
      found: boolean;
      notes?: unknown;
      updated_at?: string;
    }>("get_research_notes", {
      id: key ? uuid(key) : undefined,
      suggestion_id,
    });
    if (v.notes === undefined) return prior;
    const notes = jsonObject(v.notes);
    if (suggestion_id && prior.found)
      version(prior.updated_at, v.expected, "expected", api.confirmed);
    return mutate(
      "save_research_notes",
      {
        suggestion_id,
        notes,
        confirm: true,
        ...(suggestion_id && { expected: prior.updated_at ?? null }),
      },
      "Save a research note for this site.",
      {
        diff: diff(
          render(suggestion_id ? (prior.notes ?? {}) : {}),
          render(notes),
        ),
        expected: prior.updated_at,
      },
    );
  }
  if (action === "resume") {
    select(v, ["run", "id", "finishedAt", "confirm", "dryRun"]);
    const id = uuid(key);
    const { run } = await get<{ run: ResearchReport }>("get_research", {
      id,
      limit: 1,
    });
    if (!run.canResume || !run.finishedAt)
      throw new CliError(
        "This run has no recoverable checkpoint. Inspect research status.",
        6,
        "RESEARCH_NOT_READY",
      );
    version(run.finishedAt, v.finishedAt, "finished-at", api.confirmed);
    return mutate(
      "resume_research",
      { id, finishedAt: run.finishedAt, confirm: true },
      "Resume unfinished provider work. Provider charges may apply.",
      { step: run.step, reason: run.reason },
    );
  }
  select(v, ["run", "id", "limit", "offset", "watch", "timeout"]);
  const limit = v.limit === undefined ? 25 : integer(v.limit, "limit");
  const offset = v.offset === undefined ? 0 : integer(v.offset, "offset");
  if (!limit || limit > 100)
    throw new CliError("Choose a limit from 1 to 100.");
  if (key !== undefined) {
    const id = uuid(key);
    return watch(
      () => get<{ run: ResearchReport }>("get_research", { id, limit, offset }),
      (res) => !["running", "queued"].includes(res.run.status),
      v.watch,
      v.timeout,
    );
  }
  if (v.watch) throw new CliError("Supply a run ID to watch.");
  if (action === "history") return get("get_research_history", {offset, limit});
  const { runs, readiness, schedule } =
    await get<ResearchDashboard>("get_research");
  return {
        readiness,
        schedule,
        current:
          runs.find((row) => ["running", "queued"].includes(row.status)) ??
          null,
        latest: runs[0] ?? null,
      };
}

type Rankings = {
  country: string;
  language: string;
  domain: string | null;
  rows: { keyword: string; checks: KeywordHistory[] }[];
};
async function keywords(
  group: string,
  action: string,
  arg: string | undefined,
  v: Fields,
  api: Client,
) {
  const { get, mutate } = api;
  const allowed = ["market", "language", "country"];
  const market = selected(v);
  if (group === "keywords" && action === "results") {
    select(v, [...allowed, "receipts", "limit", "watch", "timeout"]);
    const receiptIds = terms(once(arg, v.receipts)).map(uuid);
    if (!receiptIds.length || receiptIds.length > 5)
      throw new CliError("Provide one to five receipt IDs.");
    return watch(
      () =>
        get<{ receipts: { status: string }[] }>("get_keyword_results", {
          ...market,
          receiptIds,
          ...(v.limit !== undefined && { limit: integer(v.limit, "limit") }),
        }),
      (data) =>
        data.receipts.every(
          (r) => !["queued", "pending", "running"].includes(r.status),
        ),
      v.watch,
      v.timeout,
    );
  }
  const term = once(arg, v.query, v.keyword);
  if (group === "competitors" || action === "list" || action === "inspect") {
    select(v, [
      ...allowed,
      "days",
      "query",
      "keyword",
      ...(group === "competitors" ? ["competitor"] : []),
    ]);
    const keyword =
      term !== undefined || action === "inspect"
        ? requireValue(term, "a keyword")
        : undefined;
    const result = await get<Rankings>("get_rankings", {
      ...market,
      keyword,
      days: v.days === undefined ? undefined : integer(v.days, "days"),
    });
    if (group !== "competitors") return result;
    const filter = v.competitor
      ? requireValue(v.competitor, "--competitor").toLowerCase()
      : undefined;
    const rows = result.rows.flatMap((row) =>
      row.checks.flatMap((check) =>
        check.competitors
          .filter((item) => !filter || item.domain.toLowerCase() === filter)
          .map((item) => ({
            keyword: row.keyword,
            checkedAt: check.checkedAt,
            depth: check.depth,
            ourPosition: check.position,
            ...item,
          })),
      ),
    );
    return {
      country: result.country,
      language: result.language,
      domain: result.domain,
      rows,
      coverage:
        "Saved comparisons for tracked competitors only. Use serp <query> to inspect other ranking URLs.",
    };
  }
  if (action === "track" || action === "untrack") {
    select(v, [
      ...allowed,
      "keyword",
      "query",
      "keywords",
      "confirm",
      "dryRun",
    ]);
    const raw = once(term, v.keywords);
    const track = action === "track";
    const keywords =
      Array.isArray(raw) && track
        ? raw.map((item) =>
            typeof item === "string" ? { keyword: item } : jsonObject(item),
          )
        : terms(raw).map((keyword) => (track ? { keyword } : keyword));
    if (!keywords.length) throw new CliError("Provide at least one keyword.");
    return mutate(
      track ? "track_keywords" : "untrack_keywords",
      { ...market, keywords, ...(!track && { confirm: true }) },
      track
        ? "Add terms to ranking checks. Existing schedules may purchase observations."
        : "Stop future checks for these terms. Keep past observations.",
    );
  }
  const serp = group === "serp";
  select(v, [
    ...allowed,
    "keyword",
    "query",
    "confirm",
    "dryRun",
    "approval",
    ...(serp || action === "discover" ? ["plan", "planId"] : []),
    ...(serp ? ["top"] : ["seeds", "seed", "limit"]),
  ]);
  const plan = once(v.plan, v.planId);
  const request = serp
    ? {
        keyword: requireValue(term, "a query"),
        top: v.top === undefined ? 10 : integer(v.top, "top"),
      }
    : {
        seeds: terms(once(term, v.seeds, v.seed)),
        related: action === "related",
        limit: v.limit === undefined ? 100 : integer(v.limit, "limit"),
      };
  if (
    "seeds" in request &&
    request.seeds &&
    (!request.seeds.length || request.seeds.length > 5)
  )
    throw new CliError("Provide one to five seeds per request.");
  const operation = serp ? "check_serp" : "keyword_ideas";
  const input = {
    ...market,
    ...request,
    ...(plan !== undefined && { planId: uuid(plan) }),
  };
  if (v.dryRun)
    return {
      operation,
      request: input,
      newCalls: [],
      costMicros: null,
    };
  if (v.confirm === true && !v.approval)
    throw new CliError(
      "Preview first. Use --json with the returned approval object and --confirm.",
    );
  if (v.approval && v.confirm !== true)
    throw new CliError("Review the quote and add --confirm.");
  const result = await get<Fields>(operation, {
    ...input,
    confirm: v.approval,
  });
  const { confirm, ...details } = result;
  if (details.status === "submitted" && Array.isArray(details.receiptIds)) {
    return {
      ...details,
      next: [
        "neatseo keywords results --receipts",
        details.receiptIds.join(","),
        "--country",
        details.country,
        "--language",
        details.language,
        "--limit",
        details.limit,
        "--watch",
      ].join(" "),
    };
  }
  return confirm
    ? {
        ...details,
        approval: confirm,
        next: "Review the quote, then provide its approval object via --json and add --confirm.",
      }
    : details;
}

export async function nativeResearch(path: string[], v: Fields, api: Client) {
  const [group, action] = path;
  const arg = group === "serp" ? action : path[2];
  if (!group || path.length > (group === "serp" ? 2 : 3))
    throw new CliError("Supply one quoted query or ID.");
  if (group === "research") return research(action!, arg, v, api);
  if (group === "trends") {
    if (arg)
      throw new CliError("Use trends discover or trends discover --confirm.");
    select(v, ["confirm", "dryRun"]);
    if (!api.confirmed)
      return {
        ...(await api.get<Fields>("get_discovery")),
        next: "Add --confirm to start a new paid trend scan.",
      };
    return api.get("change_discovery", {
      change: { action: "scan" },
      confirm: true,
    });
  }
  return keywords(group, action ?? "", arg, v, api);
}
