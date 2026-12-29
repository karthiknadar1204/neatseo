"use client";

import {
  can,
  project,
  workspace,
  type Project,
  type Workspace,
} from "@repo/contracts";
import {
  ArrowRight,
  Building2,
  FolderOpen,
  LayoutDashboard,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { projectHref, websiteList } from "../routes";
import { Modal } from "./modal";
import { TrafficCollection } from "./collector";
import { ProjectSummary } from "./summary";
import { Website } from "./website";
import { useMutation } from "./mutation";
import { portfolio, workspacePath, workspacesPath } from "./paths";
import ui from "./workspace.module.css";
import styles from "./projects.module.css";

function Create({ parent }: { parent: Workspace | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useMutation();
  const kind = parent ? "project" : "workspace";
  const title = parent ? "Project name" : "Workspace name";

  return (
    <>
      <Button
        type="button"
        onClick={() => setOpen(true)}
        variant={parent ? "outline" : "ghost"}
        size={parent ? "default" : "icon-sm"}
        aria-label={"New " + kind}
        title={"New " + kind}
      >
        <Plus /> {parent && "New project"}
      </Button>
      {open && (
        <Modal
          title={"New " + kind}
          pending={pending}
          close={() => setOpen(false)}
        >
          <form
            className={ui.form}
            onSubmit={(event) => {
              event.preventDefault();
              const name = new FormData(event.currentTarget).get("name");
              run(async (write) => {
                const path = parent
                  ? workspacePath(parent.id) + "/projects"
                  : workspacesPath;
                const result = await write(path, "POST", { name });
                if (parent) {
                  setOpen(false);
                  router.refresh();
                  return;
                }
                const created = workspace.parse(await result.json());
                setOpen(false);
                router.push(websiteList(created.id));
              });
            }}
          >
            <label>
              {title}
              <Input
                placeholder={parent ? "Acme Analytics" : "Acme Studio"}
                name="name"
                type="text"
                maxLength={80}
                pattern=".*\S.*"
                required
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <Button type="submit" disabled={pending}>
              Create {kind}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}

export function WorkspacePicker({
  active,
  workspaces,
}: {
  active: Workspace;
  workspaces: Workspace[];
}) {
  const router = useRouter();
  const options = workspaces.map(({ id, name }) => ({
    value: id,
    label: name,
  }));
  return (
    <div className={styles.picker}>
      <Select
        items={options}
        value={active.id}
        onValueChange={(id) => {
          if (id && id !== active.id) router.push(websiteList(id));
        }}
      >
        <SelectTrigger
          aria-label="Workspace"
          title={active.name + " · " + active.role}
          className="min-w-0 flex-1"
        >
          <Building2 className="text-muted-foreground" />
          <SelectValue className="min-w-0 truncate" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {options.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                <span className="whitespace-normal wrap-anywhere">{label}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Create parent={null} />
    </div>
  );
}

export function ProjectList({
  workspace,
  projects,
}: {
  workspace: Workspace;
  projects: Project[];
}) {
  const owner = can(workspace.role, "projects.create");
  const dashboard = (id: string) => portfolio(workspace.id) + "&project=" + id;
  const create = owner && (
    <div className="flex flex-wrap justify-center gap-2">
      <Link
        className={buttonVariants()}
        prefetch={false}
        href={"/start?new=1&workspace=" + workspace.id}
      >
        Set up a website
      </Link>
      <Create parent={workspace} />
    </div>
  );
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-2">
          <h1>Websites</h1>
          {projects.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Select a website to manage its settings or open its dashboard.
            </p>
          )}
        </div>
        {projects.length > 0 && create}
      </div>
      {projects.length === 0 ? (
        <div className={styles.empty}>
          <div className={styles.art} aria-hidden="true">
            <FolderOpen size={34} strokeWidth={1.35} />
          </div>
          <h2>
            {owner ? "Set up your first website" : "No websites assigned"}
          </h2>
          <p>
            {owner
              ? "Connect a website to start research and publishing, or create a project to set up later."
              : "Ask the workspace owner to give you access to a website."}
          </p>
          {create}
        </div>
      ) : (
        <Card className="rounded-lg py-0">
          <ul className={styles.list}>
            {projects.map((item) => (
              <li key={item.id}>
                <Link
                  prefetch={false}
                  className={styles.project}
                  href={projectHref(dashboard(item.id), "/settings")}
                  aria-label={item.name}
                >
                  <span className={styles.tile} aria-hidden="true">
                    {Array.from(item.name)[0]}
                  </span>
                  <span className="min-w-0">
                    <strong>{item.name}</strong>
                    <span className={styles.hint}>
                      {item.hostname && item.hostname !== item.name
                        ? item.hostname
                        : "Brand settings"}
                    </span>
                  </span>
                </Link>
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={dashboard(item.id)}
                  prefetch={false}
                  aria-label={"Dashboard for " + item.name}
                >
                  <LayoutDashboard /> Dashboard
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

export function ProjectDetails({
  workspace,
  project: selected,
}: {
  workspace: Workspace;
  project: Project;
}) {
  const { run, pending, error } = useMutation();
  const router = useRouter();
  const query = useSearchParams();
  const showReport = query.get("report") === "website";
  const [saved, setSaved] = useState<Project>(selected);
  const [name, setName] = useState(selected.name);
  const [message, setMessage] = useState("");
  const path = `${workspacePath(workspace.id)}/projects/${selected.id}`;
  function rename() {
    setMessage("");
    run(async (write) => {
      const result = await write(path, "PATCH", { name });
      const value = project.parse(await result.json());
      setSaved(value);
      setName(value.name);
      router.refresh();
      setMessage("Changes saved.");
    });
  }

  const website = (
    <Website
      path={path}
      workspace={workspace}
      projectId={selected.id}
      showReport={showReport}
    />
  );
  if (showReport) return website;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1>{selected.hostname ? "General" : saved.name}</h1>
          <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
            {selected.hostname
              ? "Website identity and research settings for " +
                (selected.company || selected.hostname) +
                "."
              : "Website setup and project details."}
          </p>
        </div>
        {workspace.role === "owner" && (
          <Link
            prefetch={false}
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={
              "/start?workspace=" + workspace.id + "&project=" + selected.id
            }
          >
            Website setup <ArrowRight />
          </Link>
        )}
      </header>
      {website}
      {can(workspace.role, "projects.edit") && (
        <Card className="grid min-w-0 grid-cols-1 gap-3 p-4 sm:p-5">
          <form
            className={styles.rename}
            onSubmit={(event) => {
              event.preventDefault();
              rename();
            }}
          >
            <label className="text-sm font-medium">
              Project name
              <Input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setMessage("");
                }}
                maxLength={80}
                required
                disabled={pending}
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              disabled={pending || !name.trim() || name.trim() === saved.name}
            >
              Save changes
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">
            This name identifies the project in your workspace. Your public
            website stays unchanged.
          </p>
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
        </Card>
      )}
      {can(workspace.role, "connections.manage") &&
        query.get("collector") === "1" && (
          <TrafficCollection path={path + "/site-events"} />
        )}
      <Accordion>
        <AccordionItem value="advanced" className="border-t">
          <AccordionTrigger>Advanced settings</AccordionTrigger>
          <AccordionContent keepMounted>
            <div className={styles.summary}>
              <ProjectSummary path={path + "/summaries"} />
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
