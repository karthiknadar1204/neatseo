const reportTools = [
  "list_projects",
  "get_project_context",
  "list_reports",
  "get_report",
];
const researchTools = [
  ...reportTools,
  "research_keywords",
  "get_keyword_metrics",
  "get_serp_results",
];

function toolName(item: unknown) {
  const name =
    item && typeof item === "object" && "name" in item ? item.name : item;
  if (typeof name !== "string") return;
  if (researchTools.includes(name)) return name;
  return /^(?:mcp__codex_apps__openseo_|mcp__openseo__|openseo__?)([a-z][a-z0-9_]*)$/i.exec(
    name,
  )?.[1];
}

function projectCount(value: unknown) {
  if (!Array.isArray(value)) return;
  const ids = new Set<string>();
  for (const item of value) {
    const id = typeof item === "string" ? item : (item?.projectId ?? item?.id);
    if (typeof id !== "string" || !id.trim()) return;
    ids.add(id.trim());
  }
  return ids.size;
}

const next = {
  unknown:
    "Provide the host's tools, authorized flag and matchingProjects array via --json -.",
  absent:
    "Use saved evidence or import a permitted export with neatseo research import.",
  "check permissions":
    "Check the host's OpenSEO permissions before reading reports.",
  "check project":
    "Provide matching project IDs for this workspace, site, path and market.",
  "choose project":
    "Select one authorized project for the exact site, path and market.",
  "no matching project":
    "Use a permitted export or independent research. Creating a project requires separate approval.",
  limited: "Check the missing tools before requesting additional evidence.",
  "reported available":
    "Inspect matching saved reports and import permitted evidence before requesting new data.",
};

export function openSeoDiagnostic(input: Record<string, unknown>) {
  const tools = Array.isArray(input.tools)
    ? new Set(input.tools.map(toolName).filter(Boolean))
    : undefined;
  const missing = researchTools.filter((tool) => !tools?.has(tool));
  const projects = projectCount(input.matchingProjects);
  function status() {
    if (!tools) return "unknown";
    if (!tools.size) return "absent";
    if (input.authorized !== true) return "check permissions";
    if (projects === undefined) return "check project";
    if (!projects) return "no matching project";
    if (projects > 1) return "choose project";
    return missing.length ? "limited" : "reported available";
  }
  const result = status();
  return {
    optional: true,
    status: result,
    missing,
    reportsAvailable:
      input.authorized === true &&
      projects === 1 &&
      reportTools.every((tool) => tools?.has(tool)),
    freshLookupsAvailable: result === "reported available",
    source: "Host-reported capabilities only. No network or billing probe.",
    next: next[result],
  };
}
