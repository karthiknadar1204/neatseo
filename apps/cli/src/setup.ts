import {
  googlePropertySetup,
  googleSitemapSubmission,
  inventoryEdit,
  normalizeWebsite,
  reconcileWorkflow,
  type SetupStep,
  type SitemapHealth,
} from "@repo/contracts";
import { type Fields, type Call } from "./client";
import {
  client,
  type Client,
  select,
  version,
  integer,
  requireValue,
  watch,
  pagination,
  fields,
} from "./editorial-common";
import { CliError } from "./session";
import { preferenceCommands, preferencesCommand } from "./setup-preferences";

export const setupCommands: Record<string, string> = {
  "workspace create":
    "Create a workspace in the browser, add a website and review access. Use --no-open to print the link.",
  "project create":
    "Add a website to a workspace and review project access in the browser. Use --no-open to print the link.",
  "project show": "get_project",
  "project rename": "rename_project",
  "team list": "get_project_team",
  "access list": "get_project_access",
  "access revoke": "Review the selected grant in project access settings",
  "setup status": "get_setup",
  "setup resume": "get_setup",
  "setup activate": "activate_project",
  "site add": "attach_site",
  "site inspect": "inspect_site",
  "site profile": "get_site_profile",
  "site profile edit": "edit_site_profile",
  "site profile generate": "generate_site_profile",
  "site profile reconcile": "reconcile_site_profile",
  "site verify": "get_domain_proof",
  "site scan": "rescan_site",
  "site scan cancel": "cancel_inventory",
  "site scan retry": "rescan_site",
  "site pages": "get_pages",
  "site audit": "get_site_audit",
  "github connect": "Review GitHub installation in the browser",
  "github repos": "list_setup_repositories",
  "github select": "select_setup_repository",
  "github inspect": "get_setup_repository",
  "github permissions": "get_setup_repository",
  "github content-path": "get_blog_store",
  "github rescan": "rescan_blog_store",
  "sandbox build": "build_setup_repository",
  "sandbox status": "get_setup_repository",
  "sandbox preview": "get_setup_repository",
  "sandbox logs": "get_setup_repository",
  "google connect": "Authorize Search Console or Analytics in the browser",
  "google status": "get_google_status",
  "google properties": "list_google_properties",
  "google search-console select": "select_google_property",
  "google search-console setup": "setup_google_property",
  "google analytics select": "select_google_property",
  "google sync": "sync_google_property",
  "sitemap inspect": "get_sitemap",
  "sitemap submit": "submit_sitemap",
  ...preferenceCommands,
};
const switches = new Set([
  "check",
  "replace",
  "confirmGithub",
  "keyStdin",
  "noOpen",
  "live",
  "planner",
  "requireSources",
  "internalLinks",
  "latinSlugs",
  "review",
  "reset",
]);
function inputs(flags: Map<string, string | undefined>, input: Fields) {
  const result = { ...input };
  const rest = new Map(flags);
  for (const [flag, value] of flags) {
    const name = flag.replace(/-([a-z])/g, (_, x: string) => x.toUpperCase());
    if (!switches.has(name)) continue;
    if (
      Object.hasOwn(result, name) ||
      (value !== undefined && value !== "true" && value !== "false")
    )
      throw new CliError("Use --" + flag + " once with a boolean value.");
    result[name] = value !== "false";
    rest.delete(flag);
  }
  const all = fields(rest, result);
  for (const name of ["maxFigures", "installationId", "repositoryId"])
    if (name in all) all[name] = integer(all[name], name);
  for (const name of [
    "delegate",
    "disabledTypes",
    "disabledBlocks",
    "mergeIdeaIds",
  ])
    if (typeof all[name] === "string")
      all[name] = all[name].split(",").map((s) => s.trim());
  return all;
}
type State = {
  workspaceId: string;
  projectId: string;
  step: SetupStep;
  active: boolean;
  review: boolean;
  canActivate: boolean;
  revision: string;
  activationPublishing: string;
  url: string | null;
  github: string;
  google: string;
};
function link(base: string, state: State, path: string, step?: string) {
  const address = new URL(path, base);
  address.searchParams.set("workspace", state.workspaceId);
  address.searchParams.set("project", state.projectId);
  if (step) address.searchParams.set("step", step);
  return address.href;
}
function progress(base: string, state: State, step: SetupStep) {
  if (state.active && step === "activate")
    return {
      continueAt: link(base, state, "/dashboard"),
      next: "Setup is complete. Run neatseo status to inspect active work.",
    };
  const steps: Record<SetupStep, string> = {
    website: state.url
      ? "Run neatseo site verify to inspect the ownership challenge, or choose a verification method in the browser."
      : "Run neatseo site add <url> to check your site, or add the website in the browser.",
    github:
      "Review GitHub access in the browser. Run neatseo github inspect to check the repository.",
    google:
      "Connect Google in the browser. Run neatseo google status to inspect reporting access.",
    providers: "Run neatseo providers list to check connected providers.",
    activate: "Review the policy and run neatseo setup activate for a preview.",
  };
  return { continueAt: link(base, state, "/start", step), next: steps[step] };
}
export async function setupProgress(call: Call, base: string) {
  const state = await client(call, {}).get<State>("get_setup");
  return { step: state.step, ...progress(base, state, state.step) };
}
async function resume(api: Client, command: string, v: Fields, base: string) {
  const controls = ["watch", "timeout"];
  if (command === "setup activate")
    select(v, ["confirm", "revision", "automation", "monitoring", "dryRun"]);
  else if (command === "access revoke") select(v, ["id"]);
  else select(v, controls);
  const read = () => api.get<State>("get_setup");
  const state = await read();
  if (command === "setup activate") {
    if (!state.canActivate)
      throw new CliError("Finish setup first. Run neatseo setup resume.");
    const revision = version(
      state.revision,
      v.revision,
      "revision",
      api.confirmed,
    );
    return api.mutate(
      "activate_project",
      {
        revision,
        firstResearch: true,
        automation: v.automation,
        monitoring: v.monitoring,
        confirm: true,
      },
      v.automation
        ? "Enable recurring tasks. Check prior approval, provider charges and publishing policy."
        : "Start one research run using the project keys. This does not enable new schedules.",
      {
        existing: {
          active: state.active,
          review: state.review,
          publishing: state.activationPublishing,
        },
      },
      "Review and repeat with --revision " + revision + " --confirm.",
    );
  }
  if (command === "access revoke") {
    const id = requireValue(v.id, "a grant ID from neatseo access list");
    const { grants } = await api.get<{
      grants: { id: string; clientName: string; revokedAt: string | null }[];
    }>("get_project_access");
    const grant = grants.find((g) => g.id === id && !g.revokedAt);
    if (!grant)
      throw new CliError("Select an active grant from neatseo access list.");
    return {
      action: "owner_review",
      url: link(base, state, "/settings/agents") + "#grant-" + grant.id,
      id,
      client: grant.clientName,
      next: "Confirm the exact client in Developer access. Run neatseo access list to check revocation.",
    };
  }
  const step =
    command === "github connect"
      ? "github"
      : command === "google connect"
        ? "google"
        : state.step;
  const next = progress(base, state, step);
  if (v.watch === true) {
    console.error("Continue in the browser at " + next.continueAt);
    const latest = await watch(
      read,
      (current) =>
        step === "github"
          ? current.github === "ready"
          : step === "google"
            ? current.google === "ready"
            : current.step !== step || current.active,
      true,
      v.timeout,
    );
    if ("timedOut" in latest) return { ...latest, continueAt: next.continueAt };
    return { ...latest, ...progress(base, latest, latest.step) };
  }
  return { ...state, ...next };
}
type Proof = {
  status: string;
  checking: boolean;
  challenge?: { id: string; method: string } | null;
  lastError?: string | null;
};
async function verify(api: Client, v: Fields) {
  select(v, [
    "method",
    "hostname",
    "check",
    "watch",
    "timeout",
    "replace",
    "dryRun",
    "confirm",
  ]);
  if (v.method && (v.check || v.watch))
    throw new CliError(
      "Publish the challenge first. Then run site verify --check or --watch.",
    );
  const site = await api.get<{ hostname: string } | null>("inspect_site");
  if (!site) throw new CliError("Add the website first.");
  const hostname = requireValue(
    v.hostname ?? site.hostname,
    "a verified project domain",
  );
  const read = () => api.get<Proof>("get_domain_proof", { hostname });
  const current = await read();
  if (current.status === "verified") return current;
  if (v.method) {
    if (!["dns", "file"].includes(String(v.method)))
      throw new CliError("Choose dns or file.");
    if (
      current.challenge &&
      current.challenge.method !== v.method &&
      current.status !== "expired" &&
      v.replace !== true
    )
      throw new CliError(
        "Switching methods invalidates the current value. Repeat with --replace to issue a different challenge.",
      );
    if (v.dryRun)
      return { hostname, method: v.method, current: current.status };
    return api.get("issue_domain_proof", {
      hostname,
      method: v.method,
      replace: v.replace,
    });
  }
  if (!v.watch && !v.check) return current;
  if (!current.challenge || current.status === "expired")
    throw new CliError(
      "Issue a fresh challenge with site verify --method dns or --method file.",
    );
  const id = current.challenge.id;
  if (v.dryRun) return current;
  const check = () => api.get<Proof>("check_domain_proof", { hostname, id });
  const requested = current.checking ? current : await check();
  if (!v.watch) return requested;
  let nextCheck = Date.now() + 60000;
  return watch(
    async () => {
      const p = await read();
      if (p.status === "verified" || p.status === "expired") return p;
      if (p.challenge?.id !== id)
        throw new CliError(
          "The verification challenge changed. Review the new value.",
        );
      if (!p.checking && Date.now() >= nextCheck) {
        nextCheck = Date.now() + 60000;
        return check();
      }
      return p;
    },
    (p) =>
      ["verified", "expired"].includes(p.status) ||
      p.lastError === "unavailable",
    true,
    v.timeout,
  );
}
async function inventory(
  api: Client,
  command: string,
  v: Fields,
  argument: string | undefined,
) {
  if (command === "site verify") return verify(api, v);
  if (command === "site add") {
    select(v, ["url", "confirm", "confirmGithub", "dryRun"]);
    const url = normalizeWebsite(
      requireValue(argument ?? v.url, "a public website address"),
    )?.href;
    if (!url) throw new CliError("Use a valid public website URL.");
    return api.get("attach_site", {
      url,
      confirm: api.confirmed,
      confirmGithub: v.confirmGithub,
    });
  }
  if (command === "site pages" || command === "site audit")
    return api.get(setupCommands[command]!, pagination(v));
  if (command === "site scan" || command === "site scan retry") {
    select(v, ["confirm", "dryRun", "watch", "timeout"]);
    const started = await api.mutate(
      "rescan_site",
      { confirm: true },
      "Request a new inventory or reuse a recent one.",
    );
    if (!api.confirmed || !v.watch) return started;
    return watch(
      () => api.get<{ status: string }>("get_site_audit", { limit: 1 }),
      (data) => !["running", "queued"].includes(data.status),
      true,
      v.timeout,
    );
  }
  if (command === "site profile" || command === "site inspect") {
    select(v, []);
    return api.get(setupCommands[command]!);
  }
  select(v, [
    "confirm",
    "dryRun",
    "id",
    ...(command === "site profile edit"
      ? ["profile"]
      : command === "site profile reconcile"
        ? ["responseId"]
        : []),
  ]);
  const scan = await api.get<{ id: string | null; profile: Fields | null }>(
    "get_site_profile",
  );
  const firstEdit = command === "site profile edit" && scan.id === null;
  if (firstEdit && (argument || v.id != null))
    throw new CliError("The inventory changed. Run neatseo site profile.");
  if (!firstEdit && !scan.id)
    throw new CliError("No inventory yet. Run neatseo site scan.");
  const id = firstEdit
    ? null
    : version(scan.id ?? undefined, argument ?? v.id, "id", api.confirmed);
  if (
    command === "site profile edit" &&
    !inventoryEdit.safeParse({ id, profile: v.profile }).success
  )
    throw new CliError(
      "Supply a complete profile in a JSON file. Review neatseo describe edit_site_profile.",
    );
  if (
    command === "site profile reconcile" &&
    !reconcileWorkflow.safeParse({ responseId: v.responseId }).success
  )
    throw new CliError(
      "Supply --response-id from the original provider response.",
    );
  const effects: Record<string, string> = {
    "site profile generate":
      "Generate the business profile using your connected model. Provider charges may apply.",
    "site profile edit":
      "Lock this reviewed profile against automatic replacement.",
    "site profile reconcile": "Reconcile the previous provider response.",
    "site scan cancel": "Stop this inventory scan.",
  };
  return api.mutate(
    setupCommands[command]!,
    { id, confirm: true, profile: v.profile, responseId: v.responseId },
    effects[command]!,
    {},
    firstEdit
      ? "Review the initial profile and repeat with --confirm."
      : "Review and repeat with --id " + id + " --confirm.",
  );
}
async function repository(
  api: Client,
  command: string,
  v: Fields,
  base: string,
  argument?: string,
) {
  const read = () =>
    api.get<Fields>("get_setup_repository", {
      live: command === "github permissions" || v.live === true,
    });
  if (command === "github repos") {
    select(v, []);
    return api.get("list_setup_repositories");
  }
  if (command === "github select") {
    select(v, [
      "installationId",
      "repositoryId",
      "fullName",
      "confirm",
      "expectedSha",
      "dryRun",
    ]);
    const current = await read();
    const repository = current.repository as { sha: string } | undefined;
    const expectedSha = version(
      repository?.sha,
      v.expectedSha,
      "expected-sha",
      api.confirmed,
    );
    return api.mutate(
      "select_setup_repository",
      {
        installationId: v.installationId,
        repositoryId: v.repositoryId,
        fullName: v.fullName,
        expectedSha,
        confirm: true,
      },
      "Change the selected repository and build a fresh baseline.",
      {},
      "Review and repeat with --expected-sha " + expectedSha + " --confirm.",
    );
  }
  if (command === "github content-path") {
    select(v, ["path", "reset", "confirm", "dryRun"]);
    if (!argument && !v.path && !v.reset) return api.get("get_blog_store");
    if ((v.reset && argument) || (v.reset && v.path))
      throw new CliError("Use a path or --reset.");
    return api.mutate(
      "set_content_path_hint",
      { path: v.reset ? "" : (argument ?? v.path), confirm: true },
      "Inspect this directory and resume eligible drafts.",
    );
  }
  if (command === "github rescan") {
    select(v, ["confirm", "dryRun", "planner"]);
    return api.mutate(
      "rescan_blog_store",
      { confirm: true, planner: v.planner },
      "Rescan the repository. Enabling the planner sends selected source excerpts to the model.",
    );
  }
  if (command === "sandbox build") {
    select(v, ["confirm", "watch", "timeout", "dryRun"]);
    const response = await api.mutate(
      "build_setup_repository",
      { confirm: true },
      "Build the current branch in the configured sandbox.",
    );
    if (!v.watch || !api.confirmed) return response;
  } else select(v, ["live", "watch", "timeout"]);
  const result = await watch(
    read,
    (row) => row.status !== "checking",
    v.watch,
    v.timeout,
  );
  if ("timedOut" in result) return result;
  if (command === "sandbox preview" && Array.isArray(result.captures))
    return {
      ...result,
      captures: result.captures.map((item) => ({
        ...item,
        buildUrl: new URL(item.buildUrl, base).href,
        liveUrl: item.liveUrl ? new URL(item.liveUrl, base).href : null,
      })),
    };
  if (command === "sandbox logs") {
    const { rows } = await api.get<{ rows: Fields[] }>("get_content_activity", {
      limit: 100,
    });
    return {
      status: result.status,
      review: result.review,
      events: rows.filter(
        (item) => item.stage === "repository" || item.stage === "setup",
      ),
      note: "Repository inspection and activity are retained. Raw shell output is not exposed.",
    };
  }
  return result;
}
async function reporting(api: Client, command: string, v: Fields) {
  if (command === "google properties") {
    select(v, ["service", "grantId"]);
    const { grants } = await api.get<{
      grants: { id: string; services: string[]; reconnect: boolean }[];
    }>("get_google_status");
    const options = grants.filter(
      (row) => !row.reconnect && (!v.grantId || v.grantId === row.id),
    );
    if (options.length !== 1)
      throw new CliError(
        "Choose one active grant from google status with --grant-id.",
      );
    const grant = options[0]!;
    const services = grant.services.filter(
      (s) => !v.service || v.service === s,
    );
    if (!services.length)
      throw new CliError(
        "This grant does not include that service. Use google connect.",
      );
    return Promise.all(
      services.map((service) =>
        api.get("list_google_properties", { grantId: grant.id, service }),
      ),
    );
  }
  if (command === "google status" || command === "sitemap inspect") {
    select(v, []);
    return api.get(setupCommands[command]!);
  }
  if (command === "google search-console setup") {
    select(v, ["confirm", "dryRun", "request", "grantId", "siteUrl"]);
    if (v.request !== undefined && (v.grantId || v.siteUrl))
      throw new CliError("Use a JSON request or --grant-id and --site-url.");
    const parsed = googlePropertySetup.safeParse(
      v.request ?? { grantId: v.grantId, siteUrl: v.siteUrl },
    );
    if (!parsed.success)
      throw new CliError(
        "Supply --grant-id from google status and --site-url from setup status.",
      );
    const request = parsed.data;
    const [state, google] = await Promise.all([
      api.get<State>("get_setup"),
      api.get<{
        grants: {
          id: string;
          services: string[];
          reconnect: boolean;
          setupAccess: boolean;
        }[];
        links: { grantId: string; property: { service: string } }[];
      }>("get_google_status"),
    ]);
    if (!state.url || state.url !== request.siteUrl)
      throw new CliError(
        "Use the exact current website URL from setup status.",
      );
    const grant = google.grants.find((g) => g.id === request.grantId);
    if (!grant || grant.reconnect || !grant.services.includes("search"))
      throw new CliError(
        "Choose an active Search Console grant from google status.",
      );
    const linked = google.links.find((l) => l.property.service === "search");
    if (linked && linked.grantId !== grant.id)
      throw new CliError(
        "Search Console uses a different grant. Check google status.",
      );
    return api.mutate(
      "setup_google_property",
      { request, confirm: true },
      request.confirmation
        ? "Confirm the reviewed GitHub destination for the verification file."
        : "Check for an existing Search Console property. A verification file requires a separate confirmation.",
      { linked: !!linked, setupAccess: grant.setupAccess },
    );
  }
  if (command === "sitemap submit") {
    select(v, ["sitemap", "linkId", "confirm", "dryRun"]);
    const parsed = googleSitemapSubmission.safeParse({
      linkId: v.linkId,
      sitemap: v.sitemap,
    });
    if (!parsed.success || !parsed.data.sitemap)
      throw new CliError(
        "Supply --link-id from google status and --sitemap from sitemap inspect.",
      );
    const current = await api.get<SitemapHealth>("get_sitemap");
    if (current.sitemap !== parsed.data.sitemap)
      throw new CliError(
        "The sitemap URL has changed. Run neatseo sitemap inspect.",
      );
    if (current.pending || !current.stale)
      return {
        dryRun: !api.confirmed,
        held: true,
        reason: current.pending
          ? "Google is processing the previous submission."
          : "The sitemap is up to date. No submission is needed.",
        current,
      };
    if (!current.canSubmit) {
      const reason =
        "Sitemap submission requires a verified site, owner access and Google setup permission. Check neatseo doctor google.";
      if (api.confirmed) throw new CliError(reason, 4);
      return { dryRun: true, held: true, reason, current };
    }
    return api.mutate(
      "submit_sitemap",
      { ...parsed.data, confirm: true },
      "Submit this exact URL to Search Console.",
      { current },
    );
  }
  if (command === "google sync") {
    select(v, ["linkId", "confirm", "dryRun", "watch", "timeout"]);
    const linkId = requireValue(v.linkId, "--link-id from google status");
    async function status() {
      const { links } = await api.get<{
        links: { id: string; status: string; lastSyncedAt?: string }[];
      }>("get_google_status");
      const link = links.find((row) => row.id === linkId);
      if (!link)
        throw new CliError("This link is unavailable. Check google status.");
      return link;
    }
    const current = await status();
    const pending = current.status === "syncing" || current.status === "queued";
    const requested = pending
      ? { requested: false, existing: true, linkId, current }
      : await api.mutate(
          "sync_google_property",
          { linkId, confirm: true },
          "Request a reporting import.",
          { current },
        );
    if (!api.confirmed || !v.watch) return requested;
    return watch(
      status,
      (row) =>
        row.status === "failed" ||
        (row.status === "ready" &&
          (pending || row.lastSyncedAt !== current.lastSyncedAt)),
      true,
      v.timeout,
    );
  }
  select(v, ["confirm", "grantId", "id", "streamId", "dryRun"]);
  const service =
    command === "google analytics select" ? "analytics" : "search";
  if (service === "search" && v.streamId !== undefined)
    throw new CliError("A stream ID applies only to Google Analytics.");
  return api.mutate(
    "select_google_property",
    {
      service,
      grantId: requireValue(v.grantId, "--grant-id from google status"),
      id: requireValue(v.id, "--id from google properties"),
      streamId:
        service === "analytics"
          ? requireValue(v.streamId, "--stream-id from google properties")
          : undefined,
      confirm: true,
    },
    "Connect the matching property and start its import.",
  );
}

export async function setup(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
  base: string,
): Promise<unknown> {
  const exact = path.join(" ");
  const command = Object.hasOwn(setupCommands, exact)
    ? exact
    : path.slice(0, -1).join(" ");
  if (!Object.hasOwn(setupCommands, command))
    throw new CliError("Choose a command from neatseo help " + path[0] + ".");
  const argument = exact === command ? undefined : path.at(-1);
  const named = [
    "project rename",
    "site add",
    "site profile edit",
    "site profile generate",
    "site profile reconcile",
    "site scan cancel",
    "github content-path",
    "providers verify",
    "providers remove",
    "providers rotate",
    "providers connect",
    "access revoke",
  ];
  if (argument && !named.includes(command))
    throw new CliError("Unexpected positional argument for " + command + ".");
  const v = inputs(flags, input),
    api = client(call, v);
  const [group, action] = path as [string, string];
  if (command === "project rename") {
    select(v, ["name", "confirm", "dryRun"]);
    return api.mutate(
      "rename_project",
      {
        name: requireValue(argument ?? v.name, "a project name"),
        confirm: true,
      },
      "Rename the current Neatseo project.",
    );
  }
  if (command === "access revoke" && argument) v.id = argument;
  if (
    command === "setup resume" ||
    command === "setup status" ||
    command === "setup activate" ||
    command === "access revoke" ||
    (command.endsWith(" connect") && ["google", "github"].includes(group))
  )
    return resume(api, command, v, base);
  if (group === "site") return inventory(api, command, v, argument);
  if (group === "github" || group === "sandbox")
    return repository(api, command, v, base, argument);
  if (group === "google" || group === "sitemap")
    return reporting(api, command, v);
  if (Object.hasOwn(preferenceCommands, command))
    return preferencesCommand(api, group, action, argument, v);
  if (command === "workspace create" || command === "project create")
    throw new CliError("Run neatseo init and choose Add website to continue.");
  select(v, []);
  return api.get(setupCommands[command]!);
}
