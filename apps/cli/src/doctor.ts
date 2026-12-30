import { type Call, type Fields, type Flags, object } from "./client";
import { CliError } from "./session";
import { version } from "../package.json";

type Status = "pass" | "blocked" | "warning" | "unknown" | "skipped";
type Finding = {
  component: string;
  status: Status;
  required: boolean;
  detail: string;
  observedAt: string;
  next?: string;
};
const topics = [
  "providers",
  "github",
  "google",
  "automation",
  "visibility",
  "publishing",
  "skills",
];
const needs: Record<string, string[]> = {
  research: ["website", "model", "research", "workers"],
  writing: ["website", "model", "workers"],
  publishing: ["website", "github", "workers", "publishing"],
  tracking: ["google"],
  providers: ["model"],
  github: ["github"],
  google: ["google"],
  automation: ["workers", "automation"],
  visibility: ["visibility"],
};
const permissions: Record<string, string[]> = {
  research: ["research"],
  writing: ["automation","writer"],
  publishing: ["publication"],
  automation: ["automation"],
  visibility: ["checks"],
  tracking: ["setup"],
  google: ["setup"],
};
export const doctorCommands: Record<string, string> = {
  doctor:
    "Inspect setup and readiness. Use --live or --for research|writing|publishing|tracking",
  ...Object.fromEntries(
    topics.map((n) => [
      "doctor " + n,
      "Diagnose " + n + " access and readiness",
    ]),
  ),
};
function row(v: unknown): Fields {
  return v && typeof v === "object" && !Array.isArray(v) ? object(v) : {};
}
function rows(v: unknown): Fields[] {
  return Array.isArray(v) ? v.map(row) : [];
}

export async function doctor(
  path: string[],
  flags: Flags,
  base: string,
  call: Call | undefined,
) {
  const topic = path[1],
    task = flags.get("for") ?? topic,
    live = flags.has("live");
  if (
    path.length > 2 ||
    (topic && !topics.includes(topic)) ||
    (task && !Object.hasOwn(needs, task)) ||
    (flags.has("for") && !flags.get("for")) ||
    [...flags.keys()].some((k) => !["live", "for"].includes(k)) ||
    flags.get("live") !== undefined ||
    (topic && flags.has("for"))
  )
    throw new CliError(
      "Use doctor [area] [--live] or doctor --for research|writing|publishing|tracking.",
    );
  const findings: Finding[] = [];
  const add = (
    component: string,
    status: Status,
    detail: string,
    next?: string,
    observedAt?: unknown,
    required?: boolean,
  ) => {
    findings.push({
      component,
      status,
      detail,
      required: required ?? (task ? needs[task]!.includes(component) : false),
      observedAt:
        typeof observedAt === "string" ? observedAt : new Date().toISOString(),
      ...(next && status !== "pass" ? { next: "neatseo " + next } : {}),
    });
  };
  add("cli", "pass", "Version " + version + " · Bun " + Bun.version);
  const probes = await Promise.all(
    ["live", "ready"].map(async (path) => {
      try {
        const res = await fetch(base + "/api/health/" + path, {
          redirect: "error",
          signal: AbortSignal.timeout(6500),
        });
        return (
          res.ok &&
          ((await res.json()) as { service?: string }).service === "api"
        );
      } catch {
        return false;
      }
    }),
  );
  add("api", probes[0] ? "pass" : "blocked", base, "doctor", undefined, true);
  add(
    "database",
    probes[1] ? "pass" : "unknown",
    probes[1]
      ? "API readiness passed."
      : "Database or service readiness unavailable.",
    "doctor",
    undefined,
    true,
  );
  const check = async (
    op: string,
    component: string,
    fix: string,
    params: Fields = {},
  ) => {
    if (!call) return;
    try {
      return await call(op, JSON.stringify(params));
    } catch (e) {
      const err = e instanceof CliError ? e : null;
      add(
        component,
        err?.status === 4 ? "skipped" : "unknown",
        err?.message ?? "Access check failed.",
        err?.status === 3 ? "login" : fix,
      );
    }
  };
  const project = await check("get_project", "session", "login");
  if (!project)
    add(
      "session",
      "blocked",
      "Project access is required for account checks.",
      "login",
      undefined,
      true,
    );
  else {
    const p = row(project);
    add("session", "pass", String(p.name) + " · " + String(p.id));
    const identity = row(
      await check("get_identity", "permissions", "permissions"),
    );
    const scopes = Array.isArray(identity.scopes) ? identity.scopes : [];
    const needed = (task && permissions[task]) || [];
    const missing = needed.filter((s) => !scopes.includes(s));
    add(
      "permissions",
      missing.length ? "blocked" : scopes.length ? "pass" : "unknown",
      missing.length
        ? "Grant needs " + missing.join(", ") + " access."
        : scopes.join(", ") || "No scope information returned.",
      needed.length ? "login --scopes " + [...new Set([...scopes,...needed])].join(",") : "permissions",
      undefined,
      !!needed.length,
    );
    const scope = new Set(task ? needs[task] : Object.values(needs).flat());
    const include = (...keys: string[]) => keys.some((k) => scope.has(k));
    const [
      state,
      auto,
      jobs,
      research,
      google,
      visibility,
      connections,
      health,
      articles,
    ] = await Promise.all([
      check("get_setup", "website", "setup status"),
      include("automation", "publishing", "workers") &&
        check("get_automation", "automation", "automation status"),
      include("workers") && check("get_jobs", "workers", "jobs list"),
      include("research") &&
        check("get_research", "research", "research status"),
      include("google") &&
        check("get_google_status", "google", "google status"),
      include("visibility") &&
        check("get_visibility_schedules", "visibility", "visibility status"),
      include("research", "model", "visibility", "publishing") &&
        check("get_provider_connections", "providers", "providers list", {diagnostics:true}),
      live &&
        include("model", "research", "visibility", "publishing") &&
        check(
          "get_provider_health",
          "provider access",
          "login --scopes credentials",
        ),
      include("workers", "publishing") &&
        scopes.includes("writer") &&
        check("get_articles", "articles", "articles list", { limit: 25 }),
    ]);
    const setup = row(state),
      providers = row(setup.providers);
    if (state && include("website")) {
      const ok = !!setup.verified && setup.inventory === "ready";
      add(
        "website",
        ok ? "pass" : "blocked",
        [
          setup.url ?? "No website",
          setup.verified ? "verified" : "ownership missing",
          setup.inventory ?? "no inventory",
        ].join(" · "),
        setup.url
          ? setup.verified
            ? "site audit"
            : "site verify --check"
          : "site add <url>",
      );
    }
    if (state && include("github"))
      add(
        "github",
        setup.github === "ready" ? "pass" : "blocked",
        "Repository and sandbox · " + String(setup.github ?? "missing"),
        "github inspect",
      );
    const list = rows(row(connections).connections).filter((item)=>item.status!=="revoked");
    const roles = row(row(row(connections).models).effective);
    const requiredRoles =
      task === "writing"
        ? ["writer", "planner", "extractor", "judge"]
        : task === "research"
          ? ["researcher","judge"]
          : task === "publishing"
            ? ["patcher"]
            : [];
    const requiredSearch = task === "visibility" || task === "research";
    const search = list.find((item) => item.supplier === "dataforseo" && item.status === "verified");
    const results = list.map((item) => {
      const supplier = String(item.supplier);
      const matches = (r:Fields) => r.id === item.id && r.version===item.version;
      const probe = rows(health).find(matches);
      const issue = rows(row(connections).issues).find(matches);
      const evidence = probe?.status==="blocked" || !issue || (probe?.status==="pass" && issue.status!=="blocked") ? probe : issue;
      const status = item.status !== "verified" ? "blocked" : (evidence?.status as Status | undefined) ?? (live ? "unknown" : "pass");
      add(
        "provider " + supplier,
        status,
        String(evidence?.detail ??
            "Saved status · " + item.status + (live ? ". No authorized live probe." : ". Use --live to check access.")),
        status === "blocked" && item.status==="verified"
          ? "providers rotate " + item.id + " --key-stdin"
          : "providers list",
        evidence ? evidence.observedAt : item.updatedAt,
        task === "providers" || (requiredSearch && item===search) || (!task && status === "blocked"),
      );
      return {item,status};
    });
    if (requiredRoles.length) {
      const missing=requiredRoles.filter((role)=>{
        const route=row(roles[role]);
        return ![row(route.primary),row(route.fallback)].some((pin)=>results.some(({item,status})=>item.id===pin.connectionId && item.version===pin.version && (status==="pass"||status==="warning")));
      });
      add("model",!connections?"unknown":missing.length?"blocked":"pass",
        missing.length?"No confirmed route for " + missing.join(", ") + ".":"Required model routes are available.",
        "models roles",undefined,true);
    } else if (state && include("model"))
      add(
        "model",
        providers.model ? "pass" : "blocked",
        providers.model ? "Saved model routes are configured." : "Some model roles need configuration.",
        "models roles",
      );
    if (requiredSearch && !search)
      add(
        "provider dataforseo",
        connections?"blocked":"unknown",
        "No verified DataForSEO connection.",
        "providers connect dataforseo --key-stdin",
        undefined,
        true,
      );
    for (const article of rows(row(articles).rows).filter(
      (a) => !a.superseded,
    )) {
      const failure =
        article.liveReason ?? article.publicationReason ?? article.nativeReason;
      const progress = ["running", "queued"].includes(
        String(article.nativeStatus),
      );
      const stopped = ["parked", "failed"].includes(String(article.status));
      if (failure || progress || stopped) {
        const reason = progress
          ? "Preview " + article.nativeStatus
          : (failure ?? article.reason ?? article.step);
        add(
          "article " + article.id,
          progress ? "warning" : "blocked",
          String(reason),
          stopped
            ? "articles issues " + article.id
            : "publish status " + article.id,
          article.updatedAt,
          task === "publishing" && !!failure && !progress,
        );
      }
    }
    if (research) {
      const r = row(research),
        blocks = row(r.readiness).blockers;
      const recent = rows(r.runs)[0];
      add(
        "research",
        Array.isArray(blocks) && blocks.length ? "blocked" : "pass",
        Array.isArray(blocks) && blocks.length
          ? blocks.join(", ")
          : "Latest research · " + String(recent?.status ?? "not started"),
        "research status",
        recent?.createdAt,
      );
      if (recent?.status === "failed")
        add(
          "research run",
          "warning",
          String(recent.reason ?? "Inspect the latest run."),
          "research history",
          recent.createdAt,
        );
    }
    if (jobs) {
      const service = row(jobs),
        queue = row(service.queue);
      add(
        "workers",
        service.service !== "ready"
          ? "blocked"
          : Number(queue.wedged) > 0
            ? "warning"
            : "pass",
        "Inngest " +
          String(service.service) +
          " · " +
          String(queue.inFlight ?? 0) +
          " running · " +
          String(queue.wedged ?? 0) +
          " stalled",
        "jobs list",
      );
    }
    if (auto) {
      const c = row(row(auto).content);
      if (include("automation"))
        add(
          "automation",
          c.paused || !c.enabled ? "warning" : "pass",
          String(c.pauseReason ?? c.reason ?? "No current hold.") +
            " Next start " +
            String(c.nextAt ?? "unscheduled"),
          "automation explain",
          c.asOf,
        );
      if (include("publishing"))
        add(
          "publishing",
          row(auto).publishing ? "pass" : "blocked",
          "Release policy · " +
            String(row(auto).publishing ?? "unconfigured") +
            ". Each revision needs its own build and checks.",
          "settings publishing",
        );
    }
    if (google)
      for (const service of ["search", "analytics"]) {
        const g = rows(row(google).links).find(
          (l) => row(l.property).service === service,
        );
        const ok = !!g && !g.error && g.status === "ready";
        add(
          service === "search" ? "google" : "analytics",
          ok ? "pass" : service === "search" ? "blocked" : "warning",
          service + " · " + String(g?.error ?? g?.status ?? "disconnected"),
          "google connect",
          g?.lastSyncedAt,
        );
      }
    if (visibility) {
      const s = row(row(visibility).settings);
      add(
        "visibility",
        s.customerReady ? "pass" : "blocked",
        s.customerReady
          ? "Saved question sets can be checked."
          : "Review channel eligibility.",
        "visibility channels",
      );
      add(
        "schedule",
        s.scheduleReady ? "pass" : "warning",
        String(s.scheduleBlocked ?? "Scheduling available."),
        "schedules list",
      );
    }
  }
  if (task && project)
    for (const requirement of needs[task]!)
      if (!findings.some((f) => f.component === requirement))
        add(
          requirement,
          "unknown",
          "Readiness could not be checked.",
          "doctor --for " + task,
        );
  const ready = !findings.some(
    (f) => f.required && f.status !== "pass" && f.status !== "warning",
  );
  return {
    ready,
    task: task ?? "overview",
    server: base,
    project: row(project).id,
    live,
    findings,
    next: [...new Set(findings.flatMap((f) => (f.next ? [f.next] : [])))],
  };
}
