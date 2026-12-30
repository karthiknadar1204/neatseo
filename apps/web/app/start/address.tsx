"use client";

import {
  websiteIdentity,
  type Qualification,
  type SetupSummary,
} from "@repo/contracts";
import { ArrowRight, CircleCheck, Globe, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleSignIn } from "../google-sign-in";
import { useMutation } from "../dashboard/mutation";
import { setupPath } from "./paths";
import { portfolio } from "../dashboard/paths";
import { useWebsiteCheck } from "./domain-cta";
import type { CheckedWebsite } from "./website-check";
import { markSelection, openGithub } from "./github";

const diagnoses = {
  ready: "Website found",
  unknown:
    "We couldn’t confirm how this site is hosted. Is its code on GitHub?",
  unsupported:
    "This site may use a publishing platform that has no GitHub repository. Can you edit it through GitHub?",
  missing: "We couldn’t find a site here. Check the domain and folder.",
  moved:
    "This address redirects to a different domain. Check the destination before continuing.",
  blocked:
    "This website isn’t available for GitHub publishing. Check the public address and hosting platform.",
  folder:
    "Enter the full address, including the folder where your site is published.",
};

export function Findings({ result }: { result: Qualification }) {
  return (
    <div className="grid min-w-0 gap-1 rounded-lg border bg-muted/60 p-4 text-sm wrap-anywhere">
      <div className="flex items-start gap-2" role="status">
        {result.canContinue && (
          <CircleCheck
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-chart-3"
          />
        )}
        <strong>
          {result.canContinue
            ? result.company || diagnoses.ready
            : diagnoses[result.verdict]}
        </strong>
      </div>
      <div className="text-muted-foreground">
        {[
          result.framework || result.platform,
          result.host,
          result.hasBlog && "Blog detected",
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {result.signals.length > 0 && (
        <Accordion className="text-muted-foreground">
          <AccordionItem value="signals">
            <AccordionTrigger className="py-1 text-xs">
              How we identified this site
            </AccordionTrigger>
            <AccordionContent className="pt-1 pb-0 text-xs">
              <ul className="grid list-disc gap-1 pl-4">
                {result.signals.map((signal, index) => (
                  <li key={index}>{signal}</li>
                ))}
              </ul>
              <p className="mt-2">Detection confidence · {result.confidence}</p>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  );
}

export function Address({
  initial,
  checkExpired,
  resume,
  workspaceId,
  projectId,
  projectName,
  projects,
  handoff,
  onSaved,
}: {
  initial: CheckedWebsite | null;
  checkExpired: boolean;
  resume: boolean;
  workspaceId?: string;
  projectId?: string;
  projectName?: string;
  projects: SetupSummary[];
  handoff?: string;
  onSaved?: (project: SetupSummary) => void;
}) {
  const router = useRouter();
  const signedIn = !!workspaceId;
  const inputRef = useRef<HTMLInputElement>(null);
  const { pending: opening, run, error, clearError } = useMutation();
  const [expired, setExpired] = useState(checkExpired);
  const form = useWebsiteCheck(initial, (value) => {
    if (onSaved) {
      clearError();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("resume");
    url.searchParams.set("check", value.fingerprint);
    window.history.replaceState(null, "", url);
    setExpired(false);
    clearError();
  });
  const result = form.result?.site;
  const checked = result?.canContinue;
  const pending = opening || form.pending;
  const identity = result && websiteIdentity(result.url);
  const matches = identity
    ? projects.filter((p) => websiteIdentity(p.url) === identity)
    : [];
  function enter(value: string) {
    if (!workspaceId || matches.length > 1 || pending) return;
    run(async (send) => {
      const response = await send(
        "/api/v1/setup",
        "POST",
        {
          url: value,
          workspaceId: matches[0]?.workspaceId ?? workspaceId,
          projectId,
        },
        {
          QUALIFICATION_REQUIRED:
            "Your website check has expired. Check the address again.",
          PRIMARY_DOMAIN_SET:
            "This project already has a website. Reopen its setup from Websites.",
          SETUP_CHANGED:
            "The website changed. Refresh the page and check the address again.",
        },
      );
      const project: SetupSummary = await response.json();
      if (onSaved) return onSaved(project);
      if (handoff) {
        await openGithub(project, send, false, handoff);
        return;
      }
      if (!matches.length) markSelection(project, "created");
      router.replace(
        project.active
          ? portfolio(project.workspaceId) + "&project=" + project.projectId
          : setupPath(project),
      );
    });
  }
  const resumeSetup = useEffectEvent(enter);
  useEffect(() => {
    if (!resume || !signedIn || !initial?.site.canContinue) return;
    const timer = setTimeout(() => resumeSetup(initial.site.url), 0);
    return () => clearTimeout(timer);
  }, [resume, signedIn, initial]);

  if (
    resume &&
    signedIn &&
    initial?.site.canContinue &&
    matches.length <= 1 &&
    !error &&
    initial.fingerprint === form.result?.fingerprint
  ) {
    return (
      <div role="status" className="flex items-center gap-2 text-sm">
        <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
        {matches.length ? "Opening your website…" : "Saving your website…"}
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-5">
      {!handoff && (
        <div className="grid gap-2">
          <h1>{checked ? "Confirm your website" : "Add your website"}</h1>
          <p className="text-[15px] leading-relaxed text-pretty text-muted-foreground">
            {checked
              ? signedIn
                ? "Check the site details before continuing to your project."
                : "Sign in to save this website. You’ll verify ownership separately."
              : projectName
                ? "Enter the website you want to connect to " +
                  projectName +
                  "."
                : "Start with your public URL. Neatseo will check the site and guide you through setup."}
          </p>
        </div>
      )}
      <form
        className="grid min-w-0 gap-2.5"
        aria-busy={form.pending}
        onSubmit={(e) => {
          e.preventDefault();
          if (!checked && !pending) form.check(form.input.value, false);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={form.input.id}>Website address</Label>
          {checked && (
            <Button
              type="button"
              size="sm"
              variant="link"
              className="h-auto px-0 text-chart-1"
              disabled={pending}
              onClick={() => {
                form.edit();
                clearError();
                inputRef.current?.focus();
                inputRef.current?.select();
              }}
            >
              Change address
            </Button>
          )}
        </div>
        <div className="relative">
          <Globe
            className="absolute top-3.5 left-3.5 size-4 text-muted-foreground"
            aria-hidden
          />
          <Input
            {...form.input}
            ref={inputRef}
            readOnly={!!checked}
            className="h-11 pl-10 text-base read-only:text-muted-foreground sm:text-sm"
            placeholder="https://example.com"
            disabled={pending}
            onChange={(e) => {
              form.input.onChange(e);
              setExpired(false);
              clearError();
            }}
          />
        </div>
        {(expired || form.error) && (
          <p
            id={form.input.id + "-error"}
            role="alert"
            className="text-destructive"
          >
            {form.error ||
              "Your website check expired or changed in another tab. Check your website again."}
          </p>
        )}
        {expired && !handoff && projects.length > 0 && (
          <a
            href="#saved-websites"
            className={buttonVariants({
              variant: "link",
              className: "justify-self-start px-0 text-chart-1",
            })}
          >
            Choose a saved website <ArrowRight />
          </a>
        )}
        {!checked && (
          <Button
            type="submit"
            className="h-11"
            variant={result ? "outline" : "default"}
            disabled={pending || !form.input.value.trim()}
          >
            {pending && (
              <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
            )}
            {form.pending ? "Checking website…" : "Check website"}
            {!pending && <ArrowRight data-icon="inline-end" />}
          </Button>
        )}
      </form>
      {result && <Findings result={result} />}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result?.verdict === "moved" && result.destination && (
        <Button
          disabled={pending}
          className="h-auto py-2 whitespace-normal wrap-anywhere"
          onClick={() => form.check(result.destination!, false)}
        >
          Check {result.destination}
        </Button>
      )}
      {result &&
        !checked &&
        ["unknown", "unsupported"].includes(result.verdict) && (
          <Button
            disabled={pending}
            onClick={() => form.check(result.url, true)}
          >
            My website code is on GitHub
          </Button>
        )}
      {checked && matches.length > 1 && (
        <p role="status">
          This website belongs to multiple workspaces. Choose the project to
          resume {handoff ? "above" : "below"}.
        </p>
      )}
      {checked &&
        form.result &&
        matches.length <= 1 &&
        (signedIn ? (
          <Button
            className="h-11"
            onClick={() => enter(result.url)}
            disabled={pending}
          >
            {pending && <LoaderCircle className="motion-safe:animate-spin" />}
            {handoff
              ? "Continue to GitHub"
              : matches[0]?.active
                ? "Open dashboard"
                : matches.length
                  ? "Resume setup"
                  : "Continue setup"}
            <ArrowRight />
          </Button>
        ) : (
          <GoogleSignIn
            callbackURL={`/start?resume=1&check=${form.result.fingerprint}`}
          />
        ))}
      {!result && (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          If your site is in a folder, include it in the address.
        </p>
      )}
    </div>
  );
}
