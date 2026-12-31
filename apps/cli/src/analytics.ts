import {
  notificationSettings,
  notificationThreshold,
  notificationThresholdMin,
  notificationThresholdMax,
} from "@repo/contracts";
import {
  client,
  fields,
  select,
  requireValue,
  jsonObject,
  type Call,
  type Fields,
  type Client,
} from "./editorial-common";
import { CliError } from "./session";

export const analyticsCommands: Record<string, string> = {
  "analytics overview": "get_search_performance",
  "analytics search": "get_search_performance",
  "analytics live": "get_live_search_performance",
  "analytics queries": "get_search_performance",
  "analytics pages": "get_search_performance",
  "analytics traffic": "get_project_traffic",
  "analytics realtime": "get_realtime",
  rankings: "get_rankings",
  "rankings history": "get_rankings",
  "performance article": "get_article_performance",
  "performance compare": "get_article_performance",
  "indexing status": "get_indexing_status",
  "indexing inspect": "inspect_indexing",
  "reports overview": "get_period_report",
  "reports weekly": "get_period_report",
  "reports monthly": "get_period_report",
  "reports generate": "get_period_report",
  "reports export": "get_period_report",
  "notifications list": "get_notifications",
  "notifications settings": "get_notification_settings",
  "notifications history": "get_notifications",
  "notifications refresh": "refresh_notifications",
  "costs breakdown": "get_cost_breakdown",
  costs: "get_cost_breakdown",
};

function options(flags: Map<string, string | undefined>, input: Fields) {
  const safe = new Map(flags);
  const booleans = [
    "explain",
    "live",
    "archive",
    "inherit",
    "preview",
    "alerts",
    "slack",
    "email",
  ];
  for (const key of booleans)
    if (safe.has(key) && safe.get(key) === undefined) safe.set(key, "true");
  const v = fields(safe, input);
  for (const key of booleans) {
    if (v[key] === "true" || v[key] === "false") v[key] = v[key] === "true";
    if (v[key] !== undefined && typeof v[key] !== "boolean")
      throw new CliError("Use true or false for --" + key + ".");
  }
  return v;
}

async function notice(api: Client, v: Fields) {
  const { settings, inherit, confirm: _, dryRun: __, ...options } = v;
  const updates = settings == null ? {} : jsonObject(settings);
  if (
    Object.hasOwn(options, "threshold") &&
    Object.hasOwn(updates, "threshold")
  )
    throw new CliError("Provide the alert threshold only once.");
  select(options, [
    "threshold",
    "frequency",
    "email",
    "slack",
    "alerts",
    "timeZone",
    "quietStart",
    "quietEnd",
  ]);
  const state = await api.get<{
    settings: Fields;
    inherited: boolean;
    available: Fields;
    recipients: Fields;
  }>("get_notification_settings");
  if (!inherit && settings === undefined && Object.keys(options).length === 0)
    return state;
  if (
    ((inherit || settings === null) && Object.keys(options).length) ||
    (inherit && settings !== undefined)
  )
    throw new CliError("Choose --inherit or specific notification settings.");
  for (const key of ["quietStart", "quietEnd"])
    if (options[key] === "off") options[key] = null;
  const next = { ...state.settings, ...updates, ...options };
  if (next.threshold === "off") delete next.threshold;
  if (next.threshold !== undefined) {
    const value = next.threshold;
    const threshold = notificationThreshold.safeParse(
      typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
    );
    if (!threshold.success)
      throw new CliError(
        `Use --threshold with a whole percentage from ${notificationThresholdMin} to ${notificationThresholdMax} or off.`,
      );
    next.threshold = threshold.data;
  }
  const changes =
    inherit || settings === null ? null : notificationSettings.safeParse(next);
  if (changes && !changes.success)
    throw new CliError(
      "Check frequency, time zone, channels and quiet hours. Set both quiet hours to off to remove them.",
    );
  const expected = { settings: state.settings, inherited: state.inherited };
  return api.mutate(
    "set_notification_settings",
    { settings: changes?.data ?? null, expected, confirm: true },
    "Change personal delivery settings for this project. Enabled channels can send future reports and alerts.",
    { available: state.available, recipients: state.recipients },
  );
}

export async function analytics(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  _base: string,
) {
  const [group, verb, id, ...rest] = path;
  const v = options(flags, input),
    api = client(call, v);
  const { explain, ...args } = v;
  const period = ["from", "to", "range"];
  if (
    rest.length ||
    (id &&
      !["rankings", "performance", "indexing", "notifications"].includes(
        group!,
      ))
  )
    throw new CliError("Unexpected positional arguments.");
  const decorate = async (
    name: string,
    payload: Fields,
    description: string,
  ) => {
    const result = await api.get<Fields>(name, payload);
    return explain
      ? { ...result, filters: payload, explanation: description }
      : result;
  };
  switch (group) {
    case "analytics": {
      if (verb === "live" || (verb === "search" && args.live === true)) {
        if (verb === "search") delete args.live;
        select(args, ["country", "device", "page", "from"]);
        if (args.from && !args.page)
          throw new CliError("Use --from with --page for a page report.");
        return decorate(
          "get_live_search_performance",
          args,
          args.page
            ? "Final Search Console clicks, impressions and queries for this page. The dashboard can reuse a recent report. Check checkedAt and the returned date range."
            : "The latest rolling 24 hours compared with the preceding 24 hours. Recent Search Console hours can be incomplete. Check asOf and the number of reported hours.",
        );
      }
      if (verb === "realtime") {
        select(args, []);
        return decorate(
          "get_realtime",
          {},
          "Live GA4 activity is separate from completed daily imports.",
        );
      }
      if (verb === "traffic") {
        select(args, period);
        return decorate(
          "get_project_traffic",
          args,
          "GA4 reports completed days in the property time zone. No linked property means no data. Referrals do not establish AI attribution.",
        );
      }
      select(args, [
        ...period,
        "country",
        "device",
        "section",
        "limit",
        "offset",
      ]);
      if (verb === "queries" || verb === "pages") args.section = verb;
      return decorate(
        "get_search_performance",
        args,
        "Search Console queries are observed searches, not targeted keywords. Dates use Pacific time. CTR is clicks divided by impressions, expressed as a fraction. Position is weighted by impressions only where a position is available. Rows without a position still contribute traffic. Null means unavailable. Partial reports or a limited property may omit data. Use --section pairs for query and page inputs.",
      );
    }
    case "rankings": {
      if (verb && verb !== "history")
        throw new CliError(
          "Use rankings history <keyword> or rankings --keyword <keyword>.",
        );
      select(args, ["days", "keyword", "country", "language"]);
      if (id) args.keyword = id;
      const result = await api.get<{ rows: Fields[] }>("get_rankings", args);
      return {
        ...result,
        rows: result.rows.map((row) => ({ ...row, change: row.cutoff_change })),
        ...(explain
          ? {
              explanation:
                "Change is the last position at or before the cutoff minus the latest in-window position. Window change uses the first in-window position. Positive values indicate improvement. Missing or inconclusive checks have no movement. Site-wide positions can reflect a different URL. Use performance article for exact-page results.",
            }
          : {}),
      };
    }
    case "performance": {
      const target = id ?? args.id;
      if (verb === "compare" && !target) {
        select(args, [...period, "country", "device", "limit", "offset"]);
        return decorate(
          "get_search_performance",
          { ...args, section: "releases" },
          "Use performance article <id> for tracking and source-specific before and after periods.",
        );
      }
      select(args, ["id"]);
      const report = await decorate(
        "get_article_performance",
        { id: requireValue(target, "an article ID") },
        "Updated pages compare the 28 preceding days with up to 28 complete days after publication in each source's time zone. Publication day is excluded. New pages have no prior comparison. Incomplete periods and missing baselines cannot establish a loss.",
      );
      return report.available === false
        ? { ...report, next: "neatseo publish status " + target }
        : report;
    }
    case "indexing": {
      const { url = id, savedOnly, ...paging } = args;
      if (verb === "inspect" && !savedOnly) {
        select(paging, []);
        return api.get("inspect_indexing", {
          url: requireValue(url, "the page URL"),
        });
      }
      select(paging, ["limit", "offset"]);
      return decorate(
        "get_indexing_status",
        { url, ...paging },
        "A manually recorded request is separate from a Google inspection. Only the Google verdict reports indexing.",
      );
    }
    case "notifications": {
      if (verb === "settings") {
        if (id)
          throw new CliError(
            "Use --frequency, --threshold, --email, --slack or --inherit.",
          );
        return notice(api, v);
      }
      if (verb === "refresh") {
        if (id) throw new CliError("No ID expected.");
        select(args, ["confirm", "dryRun"]);
        return api.mutate(
          "refresh_notifications",
          { confirm: true },
          "Refresh alerts. This can send messages to existing subscribers.",
        );
      }
      select(args, ["archive", "id"]);
      return api.get("get_notifications", {
        archive: verb === "history",
        ...args,
        ...(id ? { id } : {}),
      });
    }
    case "costs": {
      if (verb && verb !== "breakdown")
        throw new CliError("Use costs or costs breakdown.");
      select(args, ["from", "to", "days", "timeZone", "live", "period"]);
      const { period, ...query } = args;
      if (
        period !== undefined ||
        !(args.days || args.from || args.to || args.timeZone)
      ) {
        if (
          (period !== undefined && period !== "month") ||
          args.days ||
          args.from ||
          args.to ||
          args.timeZone
        )
          throw new CliError(
            "Use --period month for the current UTC accounting month or provide explicit dates.",
          );
        const to = new Date().toISOString().slice(0, 10);
        return api.get("get_cost_breakdown", {
          ...query,
          timeZone: "UTC",
          from: to.slice(0, 7) + "-01",
          to,
        });
      }
      return api.get("get_cost_breakdown", query);
    }
    case "reports": {
      const { preview, ...query } = args;
      select(query, ["from", "to", "days", "timeZone"]);
      if (verb === "weekly" || verb === "monthly") {
        if (query.from || query.to || query.days)
          throw new CliError(
            "Use reports overview --from and --to for a custom period.",
          );
        query.days = verb === "weekly" ? 7 : 30;
      }
      const report = await api.get<{ rows: Fields[] }>(
        "get_period_report",
        query,
      );
      return preview || verb === "generate" || verb === "export"
        ? report.rows
        : report;
    }
    default:
      throw new CliError("Unknown analytics command.");
  }
}
