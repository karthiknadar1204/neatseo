"use client";

import { can, type Project, type Workspace } from "@repo/contracts";
import { Check, ChevronsUpDown, Plus, Settings2 } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { portfolio } from "./dashboard/paths";
import { projectHref, websiteList } from "./routes";

function Website({ site, name }: { site: Project; name: string }) {
  return (
    <>
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-semibold text-background uppercase"
      >
        {Array.from(name)[0]}
      </span>
      <span className="grid min-w-0 flex-1 text-left leading-5">
        <span className="truncate text-[13px] font-semibold text-foreground">
          {name}
        </span>
        {site.hostname && (
          <span className="truncate text-[11px] font-normal text-muted-foreground">
            {site.hostname}
          </span>
        )}
      </span>
    </>
  );
}

export function WebsiteSwitcher({
  workspace,
  project,
  choices,
  path,
  pending,
  navigate,
  close,
}: {
  workspace: Workspace;
  project: Project;
  choices: Project[];
  path: string;
  pending: boolean;
  navigate: (href: string) => void;
  close: () => void;
}) {
  const label = project.company || project.name;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        className={buttonVariants({
          variant: "ghost",
          className:
            "h-14 w-full min-w-0 justify-start gap-2.5 rounded-xl border-border bg-card px-2.5 shadow-xs",
        })}
        aria-label={"Switch website, " + label}
        title={project.hostname ?? project.name}
      >
        <Website site={project} name={label} />
        <ChevronsUpDown className="size-4 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align="start"
        sideOffset={6}
        className="w-72 max-w-[calc(100vw-1.5rem)] p-1.5"
      >
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {workspace.name}
        </p>
        <div className="max-h-[44dvh] overflow-y-auto">
          {choices.map((site) => {
            const href = projectHref(
              portfolio(workspace.id) + "&project=" + site.id,
              path,
            );
            return (
              <DropdownMenuItem
                key={site.id}
                className="cursor-pointer gap-2.5 p-2"
                nativeButton={false}
                render={
                  <Link
                    href={href}
                    prefetch={false}
                    onNavigate={(event) => {
                      event.preventDefault();
                      navigate(href);
                    }}
                  />
                }
              >
                <Website site={site} name={site.company || site.name} />
                {project.id === site.id && <Check aria-label="Selected" />}
              </DropdownMenuItem>
            );
          })}
        </div>
        <DropdownMenuSeparator />
        {can(workspace.role, "projects.create") && (
          <DropdownMenuItem
            className="cursor-pointer gap-2 p-2"
            nativeButton={false}
            render={
              <Link
                prefetch={false}
                onNavigate={close}
                href={"/start?new=1&workspace=" + workspace.id}
              />
            }
          >
            <Plus />
            Add website
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="cursor-pointer gap-2 p-2"
          nativeButton={false}
          render={
            <Link
              prefetch={false}
              onNavigate={close}
              href={websiteList(workspace.id, project.id)}
            />
          }
        >
          <Settings2 />
          Manage websites
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
