import type { SetupState, SetupStep } from "@repo/contracts";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  CircleAlert,
  GitBranch,
  Globe2,
  KeyRound,
  CalendarClock,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { checks } from "./checks";
import { steps, setupPath } from "./paths";

const icons = {
  website: Globe2,
  github: GitBranch,
  google: ChartNoAxesCombined,
  providers: KeyRound,
  activate: CalendarClock,
};

function guidance(site: SetupState, step: SetupStep) {
  switch (step) {
    case "website":
      return site.verified ? "Domain verified" : "Verify your domain";
    case "github":
      if (site.github === "ready") return site.repository?.fullName;
      if (site.github === "checking") return "Checking the build";
      return site.repository ? "Review repository" : "Link a repository";
    case "google":
      return site.google === "ready"
        ? "Search Console linked"
        : "Connect Search Console";
    case "providers":
      if (site.providers.research && site.providers.model)
        return "Both accounts ready";
      if (site.providers.research) return "Set up AI";
      if (site.providers.model) return "Connect DataForSEO";
      return "Add your API keys";
    case "activate":
      if (site.active)
        return site.launch?.recurring
          ? "Publication progress"
          : "Research progress";
      return "Review permissions";
  }
}

export function Progress({
  step,
  site,
  status,
}: {
  step: SetupStep;
  site: SetupState;
  status: ReturnType<typeof checks>;
}) {
  const [expanded, setExpanded] = useState(false);
  const navigation = steps.map((item) =>
    item.id === "activate" && site.active
      ? { ...item, label: "Launch status" }
      : item,
  );
  const remaining = steps.filter(({ id }) => !status[id].ok);
  const name = site.preferences.company || site.name;
  const completed = steps.length - remaining.length;
  const heading = remaining.length
    ? completed + " of " + steps.length + " complete"
    : "Setup complete";
  const address = site.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const warning = {
    website: site.inspection === "failed",
    github: ["revoked", "mismatch", "changed", "read_only", "unknown"].includes(
      site.github,
    ),
    google: ["revoked", "mismatch", "unknown"].includes(site.google),
    providers: false,
    activate: site.launch?.status === "failed",
  };
  return (
    <aside
      aria-label="Project setup"
      className="grid min-w-0 gap-4 border-b pb-5 lg:sticky lg:top-8 lg:gap-6 lg:rounded-2xl lg:border-0 lg:bg-muted/55 lg:p-5 [@media(max-height:580px)]:static"
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 lg:grid-cols-1">
        <div className="min-w-0">
          <p
            className="truncate text-base font-semibold tracking-tight"
            title={name}
          >
            {name}
          </p>
          <a
            href={site.url}
            target="_blank"
            rel="noreferrer"
            className="mt-0.5 flex w-fit max-w-full items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
            title={site.url}
          >
            <span className="truncate">{address}</span>
            <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
          </a>
        </div>
        <Button
          aria-controls="setup-navigation"
          aria-expanded={expanded}
          variant="outline"
          size="sm"
          onClick={() => setExpanded(!expanded)}
          className="lg:hidden"
        >
          Setup steps <ChevronDown className={expanded ? "rotate-180" : ""} />
        </Button>
      </div>
      <div className="grid gap-2.5">
        <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground ">
          <span className="hidden font-medium text-foreground lg:block">
            Setup steps
          </span>
          <span className="lg:hidden">
            {navigation.find((s) => s.id === step)?.label}
          </span>
          <span
            role="status"
            className={cn(!remaining.length && "text-chart-3")}
          >
            {heading}
          </span>
        </div>
        <div aria-hidden className="flex gap-1">
          {steps.map(({ id }) => (
            <span
              key={id}
              className={cn(
                "h-1 flex-1 rounded-full bg-border",
                status[id].ok ? "bg-chart-3" : step === id && "bg-primary",
              )}
            />
          ))}
        </div>
        <nav
          id="setup-navigation"
          aria-label="Setup steps"
          className={cn(!expanded && "hidden lg:block")}
        >
          <ol className="grid gap-0.5 lg:-mx-2 lg:mt-2">
            {navigation.map(({ id, label }) => {
              const active = step === id;
              const done = status[id].ok;
              const Icon = done ? Check : warning[id] ? CircleAlert : icons[id];
              return (
                <li key={id} className="min-w-0">
                  <Link
                    prefetch={false}
                    href={setupPath(site, id)}
                    aria-label={label}
                    aria-current={active ? "step" : undefined}
                    aria-describedby={"setup-" + id}
                    onClick={() => setExpanded(false)}
                    className={cn(
                      "group flex min-w-0 items-center gap-3 rounded-lg px-2 py-3 hover:bg-muted lg:hover:bg-background",
                      active &&
                        "bg-primary/5 text-primary hover:bg-primary/10 lg:bg-background lg:shadow-xs",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-full bg-background text-muted-foreground ring-1 ring-border",
                        warning[id] && "bg-chart-4/10 text-chart-4 ring-0",
                        done && "bg-chart-3/10 text-chart-3 ring-0",
                        active && "bg-primary text-primary-foreground ring-0",
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-sm font-medium">{label}</span>
                      <span
                        className="truncate text-xs text-muted-foreground"
                        id={"setup-" + id}
                      >
                        {guidance(site, id)}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </aside>
  );
}
