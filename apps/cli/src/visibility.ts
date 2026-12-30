import {
  type SpendQuote,
  type VisibilityData,
  type VisibilitySample,
  questionEdit,
  questionImport,
  visibilitySetInput,
} from "@repo/contracts";
import { automation } from "./automation";
import { type Fields, type Flags, type Call } from "./client";
import {
  client,
  fields,
  integer,
  requireValue,
  select,
  version,
  type Client,
} from "./editorial-common";
import { CliError } from "./session";

export const visibilityCommands: Record<string, string> = {
  "visibility setup": "get_visibility_setup",
  "visibility channels": "get_visibility_channels",
  "visibility questions generate": "generate_visibility_questions",
  "visibility questions suggestions": "get_visibility_discovery",
  "visibility questions list": "get_visibility_setup",
  "visibility questions show": "get_visibility_questions",
  "visibility questions import": "import_visibility_questions",
  "visibility questions edit": "edit_visibility_question",
  "visibility questions save": "save_visibility_set",
  "visibility plan": "plan_visibility",
  "visibility run": "run_visibility",
  "visibility status": "get_visibility_runs",
  "visibility results": "get_visibility",
  "visibility answers": "get_visibility_run",
  "visibility citations": "get_visibility",
  "visibility competitors": "get_visibility",
  "visibility schedule": "create_visibility_schedule",
  "visibility pause": "change_visibility_schedule",
  "visibility resume": "change_visibility_schedule",
  "visibility gaps": "get_citation_gaps",
  "visibility gap": "get_citation_gaps",
  "visibility evidence": "get_citation_gaps",
  "visibility improve": "decide_citation_gap",
  "visibility analyze": "decide_citation_gap",
  "visibility monitor": "decide_citation_gap",
  "visibility dismiss": "decide_citation_gap",
  "visibility outcomes": "get_citation_outcomes",
};
function list(input: unknown) {
  const items = Array.isArray(input)
    ? input
    : requireValue(input, "a comma-separated list").split(",");
  const result = items.map((i) => requireValue(i, "a nonempty value"));
  if (!result.length || new Set(result).size !== result.length)
    throw new CliError("Provide a nonempty list of distinct values.");
  return result;
}
function key(api: Client, k: unknown) {
  if (k === undefined && !api.confirmed) return crypto.randomUUID();
  return requireValue(k, "--request-key from the preview");
}
async function questions(api: Client, path: string[], v: Fields) {
  const [action, id] = path;
  const { confirm: _c, dryRun: _d, ...args } = v;
  const operation = visibilityCommands["visibility questions " + action]!;
  if (path.length > 2 || (id && !["edit", "show"].includes(action!)))
    throw new CliError("Unexpected question arguments.");
  if (action === "generate") {
    select(v, ["purpose", "requestKey", "confirm", "dryRun"]);
    const purpose = v.purpose ?? "initial";
    if (!["initial", "refresh"].includes(String(purpose)))
      throw new CliError("Choose initial or refresh.");
    return api.mutate(
      operation,
      { purpose, requestKey: key(api, v.requestKey), confirm: true },
      "Uses the project model and can incur provider charges. Existing questions and schedules stay unchanged.",
    );
  }
  if (action === "list" || action === "show" || action === "suggestions") {
    if (action === "suggestions") {
      select(v, []);
      return api.get(operation);
    }
    select(
      v,
      action === "list" ? ["set", "status", "offset", "limit"] : ["set"],
    );
    if (id || v.set) {
      select(v, ["set"]);
      return api.get("get_visibility_questions", {
        id: requireValue(id ?? v.set, "--set"),
      });
    }
    if (action === "show")
      throw new CliError("Supply a saved question set ID.");
    if (Object.keys(v).length) return api.get("list_prompts", v);
    const { sets, suggestions, catalog } = await api.get<Fields>(operation);
    return { sets, suggestions, catalog };
  }
  const data =
    action === "save"
      ? visibilitySetInput.safeParse(args.set ?? args)
      : action === "edit"
        ? questionEdit.safeParse(args.edit ?? args)
        : questionImport.safeParse(args);
  if (!data.success)
    throw new CliError(
      "Check " +
        data.error.issues
          .slice(0, 4)
          .map((i) => i.path.join(".") + " " + i.message)
          .join(", ") +
        ". Use neatseo describe " +
        operation +
        ".",
    );
  const input =
    action === "save"
      ? { set: data.data }
      : action === "edit"
        ? { id: requireValue(id, "the question ID"), edit: data.data }
        : data.data;
  return api.mutate(
    operation,
    { ...input, confirm: true },
    action === "save"
      ? "Update tracked brands and save this exact question set. No checks will run."
      : "Update the question library. Existing sets stay unchanged.",
  );
}

async function plan(api: Client, v: Fields, execute: boolean) {
  select(v, [
    "set",
    "setId",
    "repeatCheckId",
    "market",
    "markets",
    "repeats",
    "channels",
    "dryRun",
  ]);
  if ((v.set && v.setId) || (v.market && v.markets))
    throw new CliError("Provide each option once.");
  const setId = v.set ?? v.setId;
  const markets = v.market ?? v.markets;
  if (v.repeatCheckId !== undefined) {
    select(v, ["repeatCheckId", "dryRun"]);
    requireValue(v.repeatCheckId, "a check ID from visibility outcomes");
  }
  const body = {
    setId,
    repeatCheckId: v.repeatCheckId,
    markets: markets ? list(markets) : undefined,
    channels:
      v.channels && v.channels !== "all" ? list(v.channels) : v.channels,
    repeats:
      v.repeats !== undefined ? integer(v.repeats, "repeats") : undefined,
  };
  if (!setId && !v.repeatCheckId && (execute || markets || v.channels || v.repeats))
    throw new CliError("Choose --set from visibility questions list or --repeat-check-id from visibility outcomes.");
  if (!execute || v.dryRun) return api.get("get_visibility_channels", body);
  const result = await api.get<{ quote: SpendQuote | null }>(
    "plan_visibility",
    body,
  );
  return {
    ...result,
    next: result.quote?.eligible
      ? "neatseo visibility run --quote " +
        result.quote.id +
        " --request-key " +
        crypto.randomUUID() +
        " --dry-run"
      : "Check blocked channels and supported markets.",
  };
}
async function run(api: Client, v: Fields) {
  if (!v.quote && !v.quoteId) {
    if (api.confirmed)
      throw new CliError(
        "Review a visibility plan and supply --quote and --request-key.",
      );
    return plan(api, v, true);
  }
  select(v, [
    "quote",
    "quoteId",
    "requestKey",
    "setVersion",
    "channels",
    "approvedEligible",
    "confirm",
    "dryRun",
  ]);
  const quote = await api.get<SpendQuote>("get_visibility_quote", {
    id: requireValue(v.quote ?? v.quoteId, "--quote"),
  });
  if (
    v.setVersion !== undefined &&
    integer(v.setVersion, "set version") !== quote.setVersion
  )
    throw new CliError("Set version differs from the quote.");
  if (v.channels !== undefined) {
    const targets =
      v.channels === "all"
        ? (
            await api.get<{ channels: { id: string; selected: boolean }[] }>(
              "get_visibility_channels",
              {
                setId: quote.plan.setId,
                markets: quote.plan.markets,
                channels: "all",
              },
            )
          ).channels
            .filter((t) => t.selected)
            .map((t) => t.id)
        : list(v.channels);
    if (
      targets.length !== quote.plan.targetIds.length ||
      targets.some((t) => !quote.plan.targetIds.includes(t))
    )
      throw new CliError(
        "Selected channels differ from this quote. Review a new plan.",
      );
  }
  const eligible =
    v.approvedEligible === undefined
      ? undefined
      : integer(v.approvedEligible, "eligible observations");
  if (
    api.confirmed &&
    quote.planned !== quote.eligible &&
    eligible !== quote.eligible
  )
    throw new CliError(
      "Partial coverage. Review the plan and supply --approved-eligible " +
        quote.eligible +
        ".",
    );
  if (!quote.eligible)
    throw new CliError("There are no eligible observations.");
  return api.mutate(
    "run_visibility",
    {
      quoteId: quote.id,
      requestKey: key(api, v.requestKey),
      setVersion: quote.setVersion,
      approvedEligible: eligible,
      confirm: true,
    },
    "One paid run using the exact quoted question set and channels.",
    { quote },
  );
}

function selectedRows(action: string, samples: VisibilitySample[]) {
  return samples.map((s) => ({
    check: s.checkId,
    run: s.run,
    target: s.target,
    question: s.question,
    market: s.market,
    answered: s.answered,
    ...(action === "citations"
      ? {
          capture: s.citations,
          pages: s.pages,
          owned: s.citations ? s.owned : null,
          expected: s.targetUrl,
          exact: s.citations && s.targetUrl ? s.exact : null,
        }
      : {
          mentions: s.answered ? s.mentions : null,
          competitors: s.competitors,
          ambiguous: s.ambiguous,
        }),
  }));
}
async function results(api: Client, action: string, v: Fields) {
  if (v.target && v.channel) throw new CliError("Choose one channel filter.");
  const { channel, run, ...rest } = v;
  const target = channel ?? v.target;
  if (run) {
    select(rest, [
      "setVersion",
      "from",
      "to",
      "question",
      "market",
      "target",
      "kind",
      "track",
    ]);
    const result = await api.get<{
      run: string;
      matched: number;
      progress: Fields;
      channels: Fields[];
      rows: (Fields & { assessment: VisibilitySample | null })[];
    }>("get_visibility_run", {
      ...rest,
      target,
      id: run,
      setVersion:
        v.setVersion !== undefined
          ? integer(v.setVersion, "set version")
          : undefined,
    });
    if (action === "status")
      return {
        run: result.run,
        progress: result.progress,
        matched: result.matched,
        channels: result.channels,
      };
    if (action === "answers" || action === "results") return result;
    const { rows, ...summary } = result;
    return {
      ...summary,
      rows: selectedRows(
        action,
        rows.flatMap((r) => (r.assessment ? [r.assessment] : [])),
      ),
      unassessed: rows.filter((r) => !r.assessment).map((r) => r.id),
    };
  }
  if (action === "answers")
    throw new CliError("Select a --run from visibility status.");
  if (action === "status") {
    select(v, ["limit", "offset"]);
    return api.get("get_visibility_runs", v);
  }
  select(rest, [
    "days",
    "market",
    "track",
    "kind",
    "target",
    "sources",
    ...(action === "outcomes" ? ["release"] : []),
  ]);
  if (action === "outcomes")
    return api.get("get_citation_outcomes", { ...rest, target });
  const data = await api.get<VisibilityData>("get_visibility", {
    ...rest,
    target,
    sources: v.sources ?? (action === "citations" ? "selected" : undefined),
  });
  if (action === "results") return data;
  return {
    from: data.from,
    to: data.to,
    selected: data.selected,
    rows: selectedRows(action, data.sourceSamples ?? data.samples),
    sources: action === "citations" ? data.sourceReport : undefined,
  };
}
export async function visibility(
  path: string[],
  flags: Flags,
  input: Fields,
  call: Call,
  base: string,
) {
  const [, action, id] = path;
  if (["schedule", "pause", "resume"].includes(action!))
    return automation(
      [
        "schedules",
        action === "schedule" ? "create" : action!,
        ...path.slice(2),
      ],
      flags,
      input,
      call,
      base,
    );
  const v = fields(flags, input);
  const api = client(call, v);
  if (action === "questions") return questions(api, path.slice(2), v);
  const detail = [
    "gap",
    "evidence",
    "analyze",
    "improve",
    "monitor",
    "dismiss",
  ].includes(action!);
  if (path.length > (detail ? 3 : 2))
    throw new CliError("Unexpected visibility arguments.");
  if (action === "setup") {
    select(v, []);
    return api.get("get_visibility_setup");
  }
  if (action === "gaps") {
    select(v, ["limit", "offset"]);
    return api.get("get_citation_gaps", v);
  }
  if (detail) {
    const gap = await api.get<Fields>("get_citation_gaps", {
      id: requireValue(id, "a gap ID"),
    });
    if (action === "gap" || action === "evidence") {
      select(v, []);
      return gap;
    }
    select(v, ["version", "confirm", "dryRun"]);
    const revision = version(
      String(gap.version),
      v.version,
      "version",
      api.confirmed,
    );
    return api.mutate(
      "decide_citation_gap",
      {
        id,
        version: revision,
        action: action === "improve" ? "queue" : action,
        confirm: true,
      },
      action === "analyze"
        ? "Compare cited pages using the project model. This can use credits."
        : action === "improve"
          ? "Queue only this proposed change under the current review policy."
          : "Update the decision without starting an article.",
      { gap },
    );
  }
  if (action === "channels" || action === "plan")
    return plan(api, v, action === "plan");
  if (action === "run") return run(api, v);
  return results(api, action!, v);
}
