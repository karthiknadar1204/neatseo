import {
  can,
  websiteInventoryState,
  googleStatus,
  projects,
  providerState,
  qualification,
  schedules,
  resourceId,
  workspaces,
  type SetupState,
  type SetupSummary,
} from "@repo/contracts";
import {
  ArrowLeft,
  ArrowRight,
  ChartNoAxesCombined,
  GitBranch,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Brand } from "../brand";
import { account, read, request } from "../dashboard/api";
import { workspacePath, workspacesPath } from "../dashboard/paths";
import { websiteList } from "../routes";
import { RememberWebsite } from "../remember-website";
import { GoogleConnections } from "../dashboard/google";
import { Providers } from "../dashboard/providers";
import { Website } from "../dashboard/website";
import { Address } from "./address";
import { checkedWebsite } from "./website-check";
import { GithubProjects } from "./github";
import { setupPath, steps } from "./paths";
import { Setup } from "./setup";
import { BusinessSummary, type SiteSummary } from "./business";

async function checkSchedules(path: string) {
  const response = await request(path + "/schedules").catch(() => null);
  if (!response?.ok) return null;
  const parsed = schedules.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return null;
  return parsed.data
    .filter((row) => row.status !== "canceled")
    .map(
      ({
        status,
        nextDueAt,
        timing,
        capMicros,
        monthlyLimitMicros,
        targets,
      }) => ({
        status,
        nextDueAt,
        timing,
        capMicros,
        monthlyLimitMicros,
        targets,
      }),
    );
}

export const metadata = {
  title: "Website setup | Neatseo",
  robots: { index: false },
  referrer: "no-referrer",
};

type Query = {
  workspace?: string;
  project?: string;
  step?: string;
  resume?: string;
  check?: string;
  new?: string;
  github?: string;
  handoff?: string;
  google?: string;
};
async function savedAddress() {
  const response = await request("/api/v1/qualification");
  if (!response?.ok) return null;
  const result = qualification.safeParse((await response.json()).qualification);
  return result.success ? checkedWebsite(result.data) : null;
}

function dashboard(site: SetupSummary) {
  return (
    "/dashboard?" +
    new URLSearchParams({
      workspace: site.workspaceId,
      project: site.projectId,
    })
  );
}

function Frame({ back, children }: { back: string; children: ReactNode }) {
  const label =
    back === "/?home=1"
      ? "Back to home"
      : back.startsWith("/settings")
        ? "Websites"
        : "Open dashboard";
  return (
    <div className="min-h-svh">
      <header className="border-b">
        <div className="mx-auto flex min-h-16 max-w-[1184px] items-center justify-between gap-2 px-5 sm:px-10">
          <div className="flex items-center gap-4">
            <Link href="/?home=1" prefetch={false}>
              <Brand />
            </Link>
            <span className="hidden border-l pl-4 text-sm text-muted-foreground sm:inline">
              Website setup
            </span>
          </div>
          <Link
            prefetch={false}
            href={back}
            className={buttonVariants({
              variant: "ghost",
              size: "sm",
              className: "text-muted-foreground",
            })}
          >
            <ArrowLeft />
            {label}
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[1184px] px-5 py-6 sm:px-10 sm:py-10 lg:py-14">
        {children}
      </main>
    </div>
  );
}

function GettingStarted() {
  return (
    <>
      <Image
        alt=""
        src="/beacon.svg"
        width={720}
        height={336}
        unoptimized
        priority
        className="w-full rounded-2xl"
      />
      <aside className="order-last grid gap-4 border-t pt-6 lg:order-none lg:col-start-1 lg:row-start-2 lg:border-0 lg:pt-0">
        <h2 className="font-semibold">What you’ll need</h2>
        <ul className="grid gap-3 text-sm leading-relaxed text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-chart-1">
          <li className="flex gap-3">
            <ShieldCheck />
            Access to your DNS or website files
          </li>
          <li className="flex gap-3">
            <GitBranch />
            The GitHub repository for this website
          </li>
          <li className="flex gap-3">
            <ChartNoAxesCombined />A Google Search Console property
          </li>
          <li className="flex gap-3">
            <KeyRound />
            Your AI provider and DataForSEO credentials
          </li>
        </ul>
      </aside>
    </>
  );
}

function Unavailable() {
  return (
    <Frame back="/dashboard">
      <div className="mx-auto grid max-w-md gap-4">
        <h1>Website setup unavailable</h1>
        <p className="text-muted-foreground">
          Check your access to this project or ask the workspace owner to finish
          setup. You can still use the dashboard.
        </p>
        <Link
          href="/dashboard"
          prefetch={false}
          className={buttonVariants({ variant: "outline" })}
        >
          Open dashboard
        </Link>
      </div>
    </Frame>
  );
}

export default async function Start({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const query = await searchParams;
  if (
    (query.workspace !== undefined &&
      !resourceId.safeParse(query.workspace).success) ||
    (query.project !== undefined &&
      (!query.workspace || !resourceId.safeParse(query.project).success))
  )
    notFound();
  const user = await account();
  const projectList =
    query.workspace && query.project
      ? workspacePath(query.workspace) + "/projects"
      : null;
  const path = projectList ? projectList + "/" + query.project : null;
  const refresh =
    query.step === "github"
      ? "?refresh=repository"
      : query.step === "google"
        ? "?refresh=google"
        : query.step === "website" || query.step === "providers"
          ? ""
          : "?refresh=1";
  const [available, list, response] = user
    ? await Promise.all([
        read(workspacesPath, workspaces),
        projectList ? request(projectList) : null,
        path ? request(path + "/setup" + refresh) : null,
      ])
    : [[], null, null];
  const workspace = user
    ? available.find(
        (w) =>
          w.role === "owner" &&
          (query.workspace ? w.id === query.workspace : w.personal),
      )
    : null;
  if (user && !workspace) return <Unavailable />;
  const selected = list?.ok
    ? projects.parse(await list.json()).find((p) => p.id === query.project)
    : null;
  if (
    query.project &&
    user &&
    (!selected || !response || (!response.ok && response.status !== 404))
  )
    return <Unavailable />;
  if (!response?.ok || !workspace || !selected || !path) {
    const saved = user ? await request("/api/v1/setup") : null;
    if (user && !saved?.ok) return <Unavailable />;
    const sites: SetupSummary[] = saved ? (await saved.json()).projects : [];
    const scopedSites = query.workspace
      ? sites.filter((s) => s.workspaceId === query.workspace)
      : sites;
    const savedCheck = await savedAddress();
    const checkExpired =
      query.check !== undefined && query.check !== savedCheck?.fingerprint;
    const initial = checkExpired ? null : savedCheck;
    if (
      user &&
      !query.project &&
      query.new !== "1" &&
      !initial &&
      !checkExpired &&
      !query.github
    ) {
      const previous = scopedSites[0];
      if (previous) redirect(setupPath(previous));
    }
    const returned = query.github === "install" || query.github === "updated";
    const handoff =
      workspace &&
      returned &&
      typeof query.handoff === "string" &&
      /^[\w-]{43}$/.test(query.handoff)
        ? query.handoff
        : undefined;
    return (
      <Frame back={workspace ? websiteList(workspace.id) : "/?home=1"}>
        <div className="mx-auto grid max-w-lg items-start gap-7 lg:mt-[5vh] lg:max-w-[62rem] lg:grid-cols-[1fr_1.03fr] lg:grid-rows-[auto_1fr] lg:gap-x-16 xl:gap-x-24">
          <GettingStarted />
          <div className="grid min-w-0 gap-6 wrap-anywhere lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {handoff && (
              <div className="grid gap-2">
                <h1>Connect GitHub to a website</h1>
                <p className="text-muted-foreground">
                  {scopedSites.length
                    ? "Choose a saved website or add a new one. GitHub will verify your access."
                    : "Add the website for this GitHub installation."}
                </p>
              </div>
            )}
            {query.github === "pending" && (
              <p role="status">
                Your organization needs to approve the request. Return to
                website setup and connect GitHub after approval.
              </p>
            )}
            {(query.github === "error" || (returned && !handoff)) && (
              <p role="alert" className="text-destructive">
                The GitHub link expired or authorization was interrupted.
                Connect GitHub again from website setup.
              </p>
            )}
            {handoff && scopedSites.length > 0 && (
              <GithubProjects
                handoff={handoff}
                sites={scopedSites.map((s) => ({
                  ...s,
                  workspace: available.find((w) => w.id === s.workspaceId)
                    ?.name,
                }))}
              />
            )}

            <Address
              key={initial?.fingerprint ?? "address"}
              projectName={selected?.name}
              checkExpired={checkExpired}
              initial={initial}
              resume={
                query.resume === "1" &&
                !!initial &&
                query.check === initial.fingerprint
              }
              workspaceId={workspace?.id}
              projectId={selected?.id}
              projects={scopedSites}
              handoff={handoff}
            />

            {!handoff && scopedSites.length > 0 && (
              <section
                id="saved-websites"
                className="grid min-w-0 grid-cols-1 gap-1 border-t pt-5"
                tabIndex={-1}
              >
                <h2 className="mb-1 text-sm text-muted-foreground">
                  Your websites
                </h2>
                {scopedSites.map((site) => (
                  <Link
                    key={site.projectId}
                    prefetch={false}
                    className="flex min-w-0 items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted"
                    href={site.active ? dashboard(site) : setupPath(site)}
                  >
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate">{site.name}</strong>
                      <span className="block truncate text-xs text-muted-foreground">
                        {available.find((w) => w.id === site.workspaceId)?.name}{" "}
                        · {site.url}
                      </span>
                    </span>
                    <span className="text-xs">
                      {site.active ? "Open dashboard" : "Resume setup"}
                    </span>
                    <ArrowRight className="size-4" />
                  </Link>
                ))}
              </section>
            )}
          </div>
        </div>
      </Frame>
    );
  }
  const owner = can(workspace.role, "spend");
  const scheduleRequest =
    owner && query.step === "activate" ? checkSchedules(path) : null;
  const site: SetupState = await response.json();
  const chosen = steps.find((step) => step.id === query.step)?.id;
  const step = chosen ?? site.step;
  let report: SiteSummary | null = null;
  let scansEnabled = false;
  if (site.verified && step === "website") {
    const { inventory, service } = await read(
      path + "/inventory",
      websiteInventoryState,
    );
    scansEnabled = service === "ready";
    if (inventory) {
      const {
        id,
        profile,
        profileStatus,
        profileError,
        profileLocked,
        status,
        processed,
        snapshot,
      } = inventory;
      report = {
        id,
        profile,
        profileStatus,
        profileError,
        profileLocked,
        status,
        processed,
        digest: snapshot?.digest ?? null,
      };
    }
  }
  return (
    <Frame back={dashboard(site)}>
      {user && (
        <RememberWebsite
          userId={user.id}
          workspaceId={site.workspaceId}
          projectId={site.projectId}
        />
      )}
      <Setup
        key={site.projectId + "-" + step}
        site={site}
        step={step}
        githubResult={query.github}
        monitoring={
          step === "activate" && owner
            ? {
                role: workspace.role,
                scheduled: selected.scheduled,
                items: await (scheduleRequest ?? checkSchedules(path)),
              }
            : undefined
        }
      >
        {step === "website" && !site.verified && (
          <Website
            path={path}
            workspace={workspace}
            projectId={selected.id}
            verificationOnly
          />
        )}
        {step === "website" && (
          <BusinessSummary
            site={site}
            report={report}
            scansEnabled={scansEnabled}
          />
        )}
        {step === "google" && (
          <GoogleConnections
            site={site}
            setup
            workspaceId={workspace.id}
            project={selected}
            status={await read(path + "/google", googleStatus)}
            result={query.google}
          />
        )}
        {step === "providers" && (
          <Providers
            readiness={site.providers}
            setup
            project={selected}
            workspace={workspace}
            state={await read(path + "/providers", providerState)}
            history={null}
          />
        )}
      </Setup>
    </Frame>
  );
}
