"use client";

import type { SetupState, SetupStep } from "@repo/contracts";
import { ArrowRight, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useMutation } from "../dashboard/mutation";
import { useRefresh } from "../dashboard/refresh";
import { Progress } from "./progress";
import { Github } from "./github";
import { Activation } from "./activation";
import type { MonitoringStatus } from "./monitoring";
import { checks } from "./checks";
import { Preferences } from "./preferences";
import { projectHref } from "../routes";
import { projectAPI, setupPath, steps } from "./paths";

export function Setup({
  site,
  step,
  githubResult,
  monitoring,
  children,
}: {
  site: SetupState;
  step: SetupStep;
  githubResult?: string;
  monitoring?: MonitoringStatus;
  children: ReactNode;
}) {
  const router = useRouter();
  const index = steps.findIndex((s) => s.id === step);
  const current = steps[index]!;

  const status = checks(site);
  const { launch } = site;
  const { pending, error, run } = useMutation();
  function inspect() {
    run(async (send) => {
      await send(
        projectAPI(site) + "/setup/inspect",
        "POST",
        {},
        {
          SETUP_OFFLINE:
            "The website check is temporarily unavailable. Try again shortly.",
        },
      );
      router.refresh();
    });
  }
  const startCheck = useEffectEvent(inspect);
  const checked = site.inspection !== "missing";
  useEffect(() => {
    if (checked) return;
    const timer = setTimeout(() => startCheck(), 0);
    return () => clearTimeout(timer);
  }, [checked, site.projectId]);
  const working =
    (step !== "github" && site.github === "checking") ||
    site.inspection === "pending" ||
    (step !== "website" &&
      step !== "activate" &&
      site.inventory === "scanning") ||
    launch?.status === "queued" ||
    launch?.status === "running";
  const waiting = !!launch?.recurring && launch.status === "waiting";
  useRefresh(
    !pending && (working || waiting || (!checked && !error)),
    waiting ? 30000 : 5000,
  );
  const heading = status[step].ok ? current.complete : current;
  const next = steps.find(({ id }) => !status[id].ok);
  const overview = projectHref(setupPath(site), "/dashboard");
  return (
    <div className="grid min-w-0 items-start gap-7 lg:grid-cols-[17.5rem_minmax(0,1fr)] lg:gap-0">
      <Progress site={site} step={step} status={status} />
      <section
        aria-labelledby="setup-title"
        className="min-w-0 lg:ml-12 lg:self-stretch lg:border-l lg:pl-12 xl:ml-16 xl:pl-16"
      >
        <div className="grid min-w-0 gap-6 wrap-anywhere">
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1
                id="setup-title"
                className="text-2xl font-semibold tracking-[-0.045em] sm:text-[2rem]"
              >
                {heading.title}
              </h1>
              <div className="flex items-center gap-1">
                <Preferences site={site} />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  aria-label="Refresh setup"
                  title="Refresh setup"
                  onClick={() => router.refresh()}
                >
                  <RefreshCw />
                </Button>
              </div>
            </div>
            <p className="max-w-[62ch] leading-relaxed text-pretty text-muted-foreground">
              {heading.detail}
            </p>
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {site.inspection === "failed" && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
              role="alert"
            >
              Website check interrupted.
              <Button variant="outline" disabled={pending} onClick={inspect}>
                Retry check
              </Button>
            </div>
          )}
          {step === "github" && <Github site={site} result={githubResult} />}
          {children}
          {step === "activate" && (
            <Activation
              monitoring={monitoring}
              key={JSON.stringify([
                site.projectId,
                site.repository?.repositoryId,
                site.repository?.branch,
                site.activationPublishing,
              ])}
              site={site}
            />
          )}

          {status[step].ok && (
            <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-5">
              {next ? (
                <Link
                  prefetch={false}
                  href={setupPath(site, next.id)}
                  className={buttonVariants({ className: "min-h-10 px-5" })}
                >
                  {next.id === "activate"
                    ? "Review automation"
                    : "Continue to " + next.label}
                  <ArrowRight />
                </Link>
              ) : (
                <Link
                  prefetch={false}
                  href={overview}
                  className={buttonVariants({ className: "min-h-10 px-5" })}
                >
                  Go to overview <ArrowRight />
                </Link>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
