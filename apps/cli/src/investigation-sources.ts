import {
  investigationPlan,
  researchFinding,
  type InvestigationPlan,
} from "@repo/contracts";
import { CliError } from "./session";

type Sources = InvestigationPlan["sources"];
const reportSources: Sources = ["openseo", "public", "import"];

export function researchSources(value: unknown): Sources {
  if (value === undefined || value === "auto")
    return [
      "search-console",
      "inventory",
      "dataforseo",
      "visibility",
      ...reportSources,
    ];
  const list = typeof value === "string" ? value.split(",") : value;
  const parsed = investigationPlan.shape.sources.safeParse(
    Array.isArray(list)
      ? list.map((s) => (typeof s === "string" ? s.trim() : s))
      : list,
  );
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length)
    throw new CliError(
      "Choose --sources auto or a list of distinct sources from " +
        researchFinding.shape.source.options.join(", ") +
        ".",
    );
  return parsed.data;
}

export function requiresReport(sources: Sources) {
  return sources.every((source) => reportSources.includes(source));
}
