"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarClock,
  CircleCheck,
  ChevronDown,
  ListChecks,
  Plus,
  Sparkles,
  UsersRound,
} from "lucide-react";
import {
  can,
  questionSet,
  visibilitySetup,
  type QuestionSet,
  type VisibilitySetup,
  type Workspace,
} from "@repo/contracts";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useMutation } from "../dashboard/mutation";
import { time } from "../dashboard/providers/format";
import { trackLabels } from "./planner-fields";
import { QuestionEditor } from "./planner-questions";
import { Discovery, useProposal } from "./planner-discovery";
import { ChannelPlan } from "./planner-channels";
import { Schedules, type PrepareMonitoring } from "./planner-schedules";

type Props = {
  base: string;
  path: string;
  role: Workspace["role"];
  scheduled: boolean;
  onSaved: () => void;
  onboarding?: "add" | "edit" | "manage";
  prepare?: PrepareMonitoring;
};
type Panel =
  | "discover"
  | "sets"
  | "schedules"
  | "questions"
  | "identity"
  | "plan"
  | "submitted";
const labels: Record<Panel, [string, string]> = {
  discover: [
    "Set up AI monitoring",
    "Find the questions your buyers ask, then track how often assistants recommend you.",
  ],
  sets: [
    "Plan a check",
    "Choose a saved set or create one. Review channels and costs before you run a check.",
  ],
  questions: [
    "Buyer questions",
    "Choose what to ask. You can edit the suggestions or write your own.",
  ],
  identity: [
    "Brand matching",
    "Confirm which names and websites count as mentions and citations.",
  ],
  plan: [
    "Choose channels",
    "Choose a market and channel to preview the cost. Recurring checks are optional.",
  ],
  schedules: [
    "Check schedules",
    "Only active schedules run automatically. Review timing, costs and past checks here.",
  ],
  submitted: [
    "Check queued",
    "Results appear in AI visibility as answers arrive.",
  ],
};

export function Planner(props: Props) {
  const [panel, setPanel] = useState<"discover" | "sets" | "schedules" | null>(
    null,
  );
  const owner = can(props.role, "spend");
  const proposal = useProposal(props.path, owner, panel);
  if (!can(props.role, "sites.manage")) return null;
  return (
    <>
      {!props.onboarding && can(props.role, "schedules.manage") && (
        <Button variant="outline" onClick={() => setPanel("schedules")}>
          <CalendarClock />
          Schedules
        </Button>
      )}
      {!props.onboarding && (
        <Button variant="outline" onClick={() => setPanel("sets")}>
          <ListChecks />
          Plan a check
        </Button>
      )}
      {props.onboarding && owner ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setPanel(props.onboarding === "manage" ? "schedules" : "sets")
          }
        >
          <CalendarClock />
          {props.onboarding === "manage"
            ? "Manage schedules"
            : props.onboarding === "edit"
              ? "Edit plan"
              : "Set up monitoring"}
        </Button>
      ) : (
        owner && (
          <Button onClick={() => setPanel("discover")}>
            <Sparkles />
            {proposal?.status === "completed"
              ? "Review suggestions"
              : "Set up monitoring"}
          </Button>
        )
      )}
      <DetailSheet
        open={!!panel}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        {panel && (
          <Session
            key={props.base}
            {...props}
            initial={panel}
            proposal={proposal}
            close={() => setPanel(null)}
          />
        )}
      </DetailSheet>
    </>
  );
}

function Session({
  base,
  path,
  role,
  scheduled,
  onSaved,
  initial,
  proposal,
  close,
  prepare,
  onboarding,
}: Props & {
  initial: "discover" | "sets" | "schedules";
  proposal: ReturnType<typeof useProposal>;
  close: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(initial);
  const [automated, automate] = useState(initial === "discover");
  const [resultHref, setResultHref] = useState<string>();
  const [setup, setSetup] = useState<VisibilitySetup>();
  const [set, setSet] = useState<QuestionSet>();
  const [preview, showPreview] = useState<QuestionSet>();
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);
  const mutation = useMutation();
  useEffect(() => {
    const controller = new AbortController();
    fetch(path + "/visibility/setup", {
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return visibilitySetup.parse(await r.json());
      })
      .then((data) => {
        if (!controller.signal.aborted) setSetup(data);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setProblem(
            "Could not load questions. Check the website profile and try again.",
          );
      });
    return () => controller.abort();
  }, [path, attempt]);
  const owner = can(role, "spend");
  function go(next: Panel) {
    if (next === "sets") {
      automate(false);
      showPreview(undefined);
    }
    mutation.clearError();
    setPanel(next);
  }
  function refresh() {
    setProblem("");
    setSetup(undefined);
    setAttempt((n) => n + 1);
  }
  function save(saved?: QuestionSet) {
    setSet(saved);
    if (prepare) automate(true);
    else if (saved?.questions[0]?.track === "experiment") automate(false);
    go(saved && owner ? "plan" : "sets");
    refresh();
    onSaved();
  }
  function choose(
    id: string,
    action: "plan" | "questions" | "automate" | "preview",
  ) {
    mutation.run(async () => {
      const response = await fetch(path + "/prompt-sets/" + id, {
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok)
        throw new Error("Could not open this set. Refresh and try again.");
      const selected = questionSet.parse(await response.json());
      if (action === "preview") return showPreview(selected);
      setSet(selected);
      automate(action === "automate");
      go(action === "automate" ? "plan" : action);
    });
  }
  return (
    <DetailContent>
      <DetailHeader>
        <div className="flex items-center gap-2">
          {panel !== "sets" &&
            panel !== "submitted" &&
            (panel !== "discover" || onboarding) &&
            (panel !== "schedules" || !onboarding) && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Back to question sets"
                disabled={mutation.pending}
                onClick={() => go("sets")}
              >
                <ArrowLeft />
              </Button>
            )}
          <SheetTitle>
            {panel === "sets" && onboarding
              ? "Set up AI monitoring"
              : panel === "plan" && automated
                ? "Review monitoring"
                : labels[panel][0]}
          </SheetTitle>
        </div>
        <SheetDescription>
          {panel === "sets" && onboarding
            ? "Choose saved buyer questions or create a set. You’ll see the cost before you start."
            : panel === "plan" && automated
              ? "Review your DataForSEO channels, timing and estimated costs before starting."
              : labels[panel][1]}
        </SheetDescription>
      </DetailHeader>
      <DetailBody
        key={panel}
        className={
          setup &&
          (panel === "questions" ||
            panel === "identity" ||
            panel === "discover")
            ? "flex flex-col gap-0 overflow-hidden p-0 text-sm sm:px-0"
            : "text-sm"
        }
      >
        {panel === "submitted" && resultHref ? (
          <div className="grid justify-items-start gap-4">
            <CircleCheck className="size-7 text-primary" />
            <p>
              Each observation is processed separately. You can close this panel
              while checks run.
            </p>
            <Link
              className={buttonVariants()}
              href={resultHref}
              onClick={close}
            >
              View results
            </Link>
          </div>
        ) : panel === "schedules" ? (
          <Schedules
            path={path}
            scheduled={scheduled}
            onSaved={onSaved}
            plan={() => go("sets")}
          />
        ) : panel === "plan" && set ? (
          <ChannelPlan
            prepare={
              prepare &&
              ((plan) => {
                prepare(plan);
                close();
              })
            }
            automated={automated}
            base={base}
            path={path}
            set={set}
            onSaved={onSaved}
            done={(href) => {
              onSaved();
              if (href) setResultHref(href);
              go(href ? "submitted" : "schedules");
            }}
          />
        ) : problem ? (
          <div role="alert">
            {problem}{" "}
            <Button variant="outline" onClick={refresh}>
              Retry
            </Button>
          </div>
        ) : !setup ? (
          <>
            <Skeleton className="h-20" />
            <Skeleton className="h-36" />
          </>
        ) : panel === "discover" ? (
          <Discovery
            forLaunch={!!prepare}
            path={path}
            setup={setup}
            proposal={proposal}
            save={save}
          />
        ) : panel === "sets" ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {onboarding && (
                <Button
                  onClick={() => {
                    automate(true);
                    go("discover");
                  }}
                >
                  <Sparkles />
                  {proposal?.status === "completed"
                    ? "Review suggestions"
                    : "Suggest questions with AI"}
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setSet(undefined);
                  go("identity");
                }}
              >
                <UsersRound />
                Brand & competitors
              </Button>
              <Button
                variant={onboarding ? "outline" : "default"}
                onClick={() => {
                  setSet(undefined);
                  go("questions");
                }}
              >
                <Plus />
                New question set
              </Button>
            </div>
            {(["monitoring", "experiment"] as const).map((track) => {
              if (onboarding && track === "experiment") return null;
              const rows = setup.sets.filter((item) => item.track === track);
              return (
                <section key={track} className="grid gap-2">
                  <h3 className="font-medium">{trackLabels[track]}</h3>
                  <p className="text-muted-foreground text-xs">
                    {track === "monitoring"
                      ? "Ask the same questions again to see how answers change."
                      : "Try new topics or wording. Results stay separate from your tracked questions."}
                  </p>
                  {!rows.length ? (
                    <p className="rounded-lg border border-dashed p-4 text-muted-foreground">
                      No saved questions yet.
                    </p>
                  ) : (
                    <div className="divide-y rounded-xl border">
                      {rows.map((row, i) => (
                        <div
                          key={row.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-4"
                        >
                          <div>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="-ml-2 font-medium"
                              aria-expanded={preview?.id === row.id}
                              disabled={mutation.pending}
                              onClick={() =>
                                preview?.id === row.id
                                  ? showPreview(undefined)
                                  : choose(row.id, "preview")
                              }
                            >
                              <ChevronDown
                                className={
                                  preview?.id === row.id ? "rotate-180" : ""
                                }
                              />{" "}
                              Set {row.version} · {row.count}{" "}
                              {row.count === 1 ? "question" : "questions"}{" "}
                              {!i && rows.length > 1 && (
                                <Badge variant="secondary">Latest</Badge>
                              )}
                            </Button>
                            <span className="block pl-5 text-xs text-muted-foreground">
                              {row.actorName} · {time(row.createdAt)}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {!i && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={mutation.pending}
                                onClick={() => choose(row.id, "questions")}
                              >
                                Edit a copy
                              </Button>
                            )}
                            {owner && track === "monitoring" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={mutation.pending}
                                onClick={() => choose(row.id, "automate")}
                              >
                                {onboarding ? "Use this set" : "Schedule"}
                              </Button>
                            )}
                            {owner && !onboarding && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={mutation.pending}
                                onClick={() => choose(row.id, "plan")}
                              >
                                Choose channels
                              </Button>
                            )}
                          </div>
                          {preview?.id === row.id && (
                            <ol className="grid w-full list-decimal gap-2 border-t pt-3 pl-5 text-sm">
                              {preview.questions.map((q) => (
                                <li key={q.id}>{q.text}</li>
                              ))}
                            </ol>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
            {!owner && <p>Only the workspace owner can run paid checks.</p>}
            {mutation.pending && <p role="status">Loading questions…</p>}
            {mutation.error && (
              <p role="alert" className="text-destructive">
                {mutation.error}
              </p>
            )}
          </>
        ) : (
          <QuestionEditor
            monitoringOnly={!!onboarding}
            path={path}
            setup={setup}
            initial={set}
            identityOnly={panel === "identity"}
            saved={save}
          />
        )}
      </DetailBody>
    </DetailContent>
  );
}
