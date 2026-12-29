"use client";

import { useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { optionalAccess, projectAccess } from "../permissions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useMutation } from "../../dashboard/mutation";
import { distinguishNames } from "../../dashboard/paths";

type ProjectChoice = {
  workspaceId: string;
  projectId: string;
  projectName: string;
  workspaceName: string;
};

export type Consent = {
  kind: "access";
  clientName: string;
  resource: string;
  redirectUri: string;
  scopes: string[];
  projects: ProjectChoice[];
};

function projectLabel(project: ProjectChoice) {
  return project.workspaceName + " / " + project.projectName;
}

function AccessDetails({
  consent,
  selected,
  select,
  scopes,
  setScopes,
}: {
  consent: Consent;
  selected: ProjectChoice | undefined;
  select: (item: ProjectChoice) => void;
  scopes: string[];
  setScopes: (scopes: string[]) => void;
}) {
  const requested = optionalAccess.filter(({ scope }) =>
    consent.scopes.includes(scope),
  );
  const options = distinguishNames(
    consent.projects.map((item) => ({
      id: item.projectId,
      name: projectLabel(item),
    })),
  ).map(({ id, name }) => ({ value: id, label: name }));
  return (
    <>
      <div className="grid gap-1 rounded-lg border bg-background p-3 text-[13px]">
        <span className="text-muted-foreground">Client callback address</span>
        <code className="text-xs">
          <bdi>{consent.redirectUri}</bdi>
        </code>
        <p className="text-muted-foreground">
          The client supplies its own name. Only continue if you started this
          request and trust the callback address.
        </p>
      </div>
      {options.length ? (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <Label htmlFor="project">Workspace and project</Label>
          <Select
            items={options}
            value={selected?.projectId ?? null}
            onValueChange={(value) => {
              const item = consent.projects.find((p) => p.projectId === value);
              if (item) select(item);
            }}
          >
            <SelectTrigger
              id="project"
              className="w-full min-w-0 data-[size=default]:h-9"
            >
              <SelectValue
                placeholder="Select one project"
                className="min-w-0 truncate"
              />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {options.map(({ value, label }) => (
                  <SelectItem key={value} value={value} className="py-2">
                    <span className="whitespace-normal wrap-anywhere">
                      {label}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p role="alert">
          You need to own a workspace with a project to grant access.
        </p>
      )}
      <section className="grid gap-2">
        <h2 className="text-sm">Project access</h2>
        <div className="flex gap-3 rounded-lg border bg-background p-3">
          <Check className="mt-0.5 size-4 shrink-0 text-chart-3" aria-hidden />
          <div className="grid gap-1">
            <span className="font-medium">{projectAccess.title}</span>
            <p className="text-[13px] text-muted-foreground">
              {projectAccess.detail}
            </p>
          </div>
        </div>
      </section>
      {requested.length > 0 && (
        <section className="grid gap-2">
          <h2 className="text-sm">Optional permissions</h2>
          <p className="text-[13px] text-muted-foreground">
            Leave these unchecked for read-only access. You can grant only the
            permissions you need.
          </p>
          <div className="divide-y rounded-lg border">
            {requested.map(({ scope, title, detail, legacy }) => (
              <Label
                key={scope}
                className="cursor-pointer items-start gap-3 p-3 leading-5 hover:bg-muted/50"
              >
                <Checkbox
                  className="mt-0.5"
                  checked={scopes.includes(scope)}
                  onCheckedChange={(on) =>
                    setScopes(
                      on
                        ? [...scopes, scope]
                        : scopes.filter((s) => s !== scope),
                    )
                  }
                />
                <span className="grid min-w-0 gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    {title}
                    {legacy && <Badge variant="secondary">Legacy</Badge>}
                  </span>
                  <span className="font-normal text-[13px] text-muted-foreground">
                    {detail}
                  </span>
                </span>
              </Label>
            ))}
          </div>
        </section>
      )}
      <p className="text-[13px] text-muted-foreground">
        Tokens last one hour. This connection can renew them for up to 30 days.
        Revoke access anytime in Settings → Developer access.
      </p>
    </>
  );
}

export function Authorize({
  request,
  consent,
  email,
}: {
  request: string;
  consent: Consent;
  email: string;
}) {
  const [selected, select] = useState<ProjectChoice | undefined>(
    consent.projects.length === 1 ? consent.projects[0] : undefined,
  );
  const [scopes, setScopes] = useState(["read"]);
  const { run, pending, error } = useMutation();
  function resolve(allow: boolean) {
    run(async (send) => {
      const response = await send("/api/v1/agents/consent", "POST", {
        request,
        workspaceId: selected?.workspaceId ?? null,
        projectId: selected?.projectId ?? null,
        allow,
        scopes: allow ? scopes : [],
      });
      const result = await response.json();
      const redirect = new URL(result.redirect);
      const expected = new URL(consent.redirectUri);
      if (
        redirect.origin !== expected.origin ||
        redirect.pathname !== expected.pathname
      )
        throw new Error("This request has an unexpected callback address.");
      return window.location.replace(redirect.href);
    });
  }
  return (
    <>
      <header className="grid gap-1">
        <p className="text-[13px] text-muted-foreground">
          Signed in as {email}
        </p>
        <h1>Review project access</h1>
        <p className="text-muted-foreground">
          <strong className="text-foreground">
            <bdi>{consent.clientName}</bdi>
          </strong>
          {" wants access to one website through " +
            (consent.resource.endsWith("/api/mcp") ? "MCP." : "the REST API.")}
        </p>
      </header>
      <fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-5">
        <AccessDetails
          consent={consent}
          selected={selected}
          select={(item) => {
            select(item);
            setScopes(["read"]);
          }}
          scopes={scopes}
          setScopes={setScopes}
        />
      </fieldset>
      <Separator />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span
          className="mr-auto text-[13px] text-muted-foreground"
          role="status"
        >
          {scopes.length === 1
            ? "Read only"
            : scopes.length -
              1 +
              " optional " +
              (scopes.length === 2 ? "permission" : "permissions")}
        </span>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => resolve(false)}
        >
          Deny
        </Button>
        <Button disabled={pending || !selected} onClick={() => resolve(true)}>
          {pending && <LoaderCircle className="motion-safe:animate-spin" />}
          Allow access
        </Button>
      </div>
    </>
  );
}
