import type { SetupState, SetupStep } from "@repo/contracts";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  CircleDashed,
  CircleAlert,
  GitBranch,
  Globe2,
  KeyRound,
  CalendarClock,
} from "lucide-react";
import Image from "next/image";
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
    <aside aria-label="Project setup" className="grid min-w-0 gap-4 lg:gap-6">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 lg:grid-cols-1 lg:gap-4">
        <Image
          alt=""
          src="/beacon.svg"
          unoptimized
          width={720}
          height={336}
          className="hidden w-full rounded-xl lg:block"
        />
        <div className="min-w-0">
          <p
            className="truncate text-lg font-semibold tracking-tight"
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
        <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground lg:border-t lg:pt-5">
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
        <div aria-hidden className="flex gap-1 lg:hidden">
          {steps.map(({ id }) => (
            <span
              key={id}
              className={cn(
                "h-1 flex-1 rounded-full bg-muted",
                status[id].ok ? "bg-chart-3" : step === id && "bg-chart-1",
              )}
            />
          ))}
        </div>
        <nav
          id="setup-navigation"
          aria-label="Setup steps"
          className={cn(!expanded && "hidden lg:block")}
        >
          <ol className="grid gap-1">
            {navigation.map(({ id, label }) => {
              const active = step === id;
              const done = status[id].ok;
              const Icon = icons[id];
              const Indicator = done
                ? Check
                : warning[id]
                  ? CircleAlert
                  : CircleDashed;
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
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted",
                      active && "bg-secondary hover:bg-secondary",
                    )}
                  >
                    <Icon
                      aria-hidden
                      className={cn(
                        "size-[18px] shrink-0 text-muted-foreground",
                        active && "text-chart-1",
                      )}
                    />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-sm font-medium">{label}</span>
                      <span
                        className="truncate text-xs text-muted-foreground"
                        id={"setup-" + id}
                      >
                        {guidance(site, id)}
                      </span>
                    </div>
                    <Indicator
                      aria-hidden
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground",
                        done ? "text-chart-3" : warning[id] && "text-chart-4",
                      )}
                    />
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
