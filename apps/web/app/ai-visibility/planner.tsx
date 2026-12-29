"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  CircleCheck,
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
import { QuestionEditor } from "./planner-questions";
import { Discovery, useProposal } from "./planner-discovery";
import { ChannelPlan } from "./planner-channels";
import { Schedules } from "./planner-schedules";

type Props = {
  base: string;
  path: string;
  role: Workspace["role"];
  scheduled: boolean;
  onSaved: () => void;
  onboarding?: boolean;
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
    "Choose the questions to measure. You’ll see the cost before anything runs.",
  ],
  questions: [
    "Buyer questions",
    "Choose the wording buyers would use. Only the question and run settings go to the assistant.",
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
    "See what runs next, review skipped checks and manage recurring spend.",
  ],
  submitted: [
    "Check queued",
    "Results appear in AI visibility as answers arrive.",
  ],
};

export function MonitoringSetup(props: Omit<Props, "onSaved" | "onboarding">) {
  const router = useRouter();
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border p-4 text-sm">
      <div className="grid min-w-48 flex-1 gap-1">
        <h2 className="font-medium">AI visibility · Optional</h2>
        <p className="text-muted-foreground">
          See which assistants recommend your business. Review questions and
          costs separately from publishing.
        </p>
      </div>
      <Planner {...props} onboarding onSaved={() => router.refresh()} />
    </section>
  );
}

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
      {owner && (
        <Button
          variant={props.onboarding ? "outline" : "default"}
          onClick={() => setPanel("discover")}
        >
          <Sparkles />
          {proposal?.status === "completed"
            ? "Review suggestions"
            : "Set up monitoring"}
        </Button>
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
    if (next === "sets") automate(false);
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
    go(saved && owner ? "plan" : "sets");
    refresh();
    onSaved();
  }
  function choose(id: string, action: "plan" | "questions" | "automate") {
    mutation.run(async () => {
      const response = await fetch(path + "/prompt-sets/" + id, {
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok)
        throw new Error("Could not open this set. Refresh and try again.");
      setSet(questionSet.parse(await response.json()));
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
            panel !== "discover" && (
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
            {panel === "plan" && automated
              ? "Review monitoring"
              : labels[panel][0]}
          </SheetTitle>
        </div>
        <SheetDescription>
          {panel === "plan" && automated
            ? "We selected channels from your verified connections. Check the timing and costs before starting."
            : labels[panel][1]}
        </SheetDescription>
      </DetailHeader>
      <DetailBody key={panel} className="text-sm">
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
            automated={automated}
            base={base}
            path={path}
            set={set}
            scheduled={scheduled}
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
            path={path}
            setup={setup}
            proposal={proposal}
            save={save}
          />
        ) : panel === "sets" ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" onClick={() => go("identity")}>
                <UsersRound />
                Brand & competitors
              </Button>
              <Button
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
              const rows = setup.sets.filter((item) => item.track === track);
              return (
                <section key={track} className="grid gap-2">
                  <h3 className="font-medium">
                    {track === "monitoring"
                      ? "Fixed baseline"
                      : "Exploratory questions"}
                  </h3>
                  <p className="text-muted-foreground text-xs">
                    {track === "monitoring"
                      ? "Repeat a saved version to compare the same questions over time."
                      : "Try different wording or topics in a separate set."}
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
                            <div className="flex items-center gap-2 font-medium">
                              Set {row.version} · {row.count}{" "}
                              {row.count === 1 ? "question" : "questions"}{" "}
                              {!i && <Badge variant="secondary">Latest</Badge>}
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {row.actorName} · {time(row.createdAt)}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            {!i && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={mutation.pending}
                                onClick={() => choose(row.id, "questions")}
                              >
                                Edit copy
                              </Button>
                            )}
                            {owner && track === "monitoring" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={mutation.pending}
                                onClick={() => choose(row.id, "automate")}
                              >
                                Automate
                              </Button>
                            )}
                            {owner && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={mutation.pending}
                                onClick={() => choose(row.id, "plan")}
                              >
                                Plan check
                              </Button>
                            )}
                          </div>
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
