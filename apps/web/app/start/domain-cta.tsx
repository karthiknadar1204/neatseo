"use client";

import { normalizeWebsite, qualification } from "@repo/contracts";
import { ArrowRight, Globe, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { checkedWebsite, type CheckedWebsite } from "./website-check";

export function useWebsiteCheck(
  initial: CheckedWebsite | null,
  complete: (result: CheckedWebsite) => void,
) {
  const id = useId();
  const [url, setUrl] = useState(initial?.site.url ?? "");
  const [result, setResult] = useState(initial);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  function edit() {
    setResult(null);
    setError("");
  }

  function check(address: string, confirmGithub: boolean) {
    edit();
    const parsed = normalizeWebsite(address);
    if (!parsed) {
      setError("Enter a public website address.");
      return;
    }
    start(async () => {
      try {
        const response = await fetch("/api/v1/qualification", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: parsed.href, confirmGithub }),
          redirect: "error",
        });
        if (response.status === 429) {
          setError("Please wait a minute before checking again.");
          return;
        }
        if (!response.ok) {
          setError(
            "We couldn’t check this website. Check the address and try again.",
          );
          return;
        }
        const site = qualification.parse((await response.json()).qualification);
        const checked = await checkedWebsite(site);
        setUrl(site.url);
        setResult(checked);
        complete(checked);
      } catch {
        setError("We couldn’t reach the website checker. Please try again.");
      }
    });
  }

  const input = {
    id,
    value: url,
    required: true,
    disabled: pending,
    maxLength: 2048,
    inputMode: "url",
    autoComplete: "url",
    autoCapitalize: "off",
    spellCheck: false,
    "aria-invalid": !!error,
    "aria-describedby": error ? id + "-error" : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setUrl(event.currentTarget.value);
      edit();
    },
  } as const;
  return { input, result, check, edit, pending, error };
}

export function DomainCta() {
  const router = useRouter();
  const { input, check, pending, error } = useWebsiteCheck(null, (result) => {
    router.push("/start?check=" + result.fingerprint);
  });

  return (
    <form
      className="mx-auto grid w-full min-w-0 max-w-xl gap-3"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        check(input.value, false);
      }}
    >
      <Label className="sr-only" htmlFor="get-started">
        Website URL
      </Label>
      <InputGroup className="h-[58px] rounded-xl border-white/20 bg-card p-1.5 shadow-lg ring-4 ring-white/[0.035] dark:bg-card">
        <InputGroupAddon className="pl-2.5 max-[375px]:hidden">
          <Globe className="size-[18px]" aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          {...input}
          id="get-started"
          className="h-11 scroll-mt-[38vh] md:text-base"
          placeholder="example.com"
        />
        <Button
          type="submit"
          size="lg"
          disabled={pending}
          className="h-11 gap-1.5 rounded-lg px-3 text-sm sm:gap-2 sm:px-5"
        >
          {pending ? (
            <>
              <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
              <span role="status">Checking…</span>
            </>
          ) : (
            <>
              Check website
              <ArrowRight aria-hidden className="max-[390px]:hidden" />
            </>
          )}
        </Button>
      </InputGroup>
      {error && (
        <p
          role="alert"
          id={input.id + "-error"}
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </form>
  );
}
