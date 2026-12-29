import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Sparkles } from "lucide-react";
import {
  visibilityDiscovery,
  visibilityProposal,
  type QuestionSet,
  type VisibilityDiscovery,
  type VisibilityProposal,
  type VisibilitySetup,
} from "@repo/contracts";
import { DetailBody } from "@/components/ui/detail-sheet";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMutation } from "../dashboard/mutation";
import { QuestionEditor } from "./planner-questions";

const messages: Record<string, string> = {
  DISCOVERY_INVALID_OUTPUT:
    "No usable buyer questions came back. Check your website profile before generating again.",
  DISCOVERY_UNCERTAIN:
    "The provider hasn’t confirmed this request. Check provider activity before starting a new one.",
  DISCOVERY_RUNNING:
    "Your questions are still being prepared. You can reopen this panel later.",
  DISCOVERY_FAILED:
    "Your writing provider could not generate a plan. Check your connected model.",
  CONNECTION_UNAVAILABLE:
    "Connect and verify a writing model in Settings first.",
  REQUEST_CONFLICT:
    "A model request is in progress. Try again after it finishes.",
  STALE_REVISION:
    "The website or approved sources changed. Generate a new plan to use the latest information.",
};

export function useProposal(
  path: string,
  owner: boolean,
  panel: string | null,
) {
  const [last, update] = useState<VisibilityProposal | undefined>();
  useEffect(() => {
    if (!owner || panel) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function status() {
      try {
        const res = await fetch(path + "/visibility/discovery", {
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!res.ok) throw new Error();
        const row = visibilityProposal.parse(await res.json());
        if (controller.signal.aborted) return;
        update(row);
        if (row?.status === "running") timer = setTimeout(status, 6000);
      } catch {
        if (!controller.signal.aborted) update(null);
      }
    }
    void status();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, owner, panel]);
  return last;
}

export function Discovery({
  path,
  setup,
  proposal,
  save,
  forLaunch,
}: {
  path: string;
  setup: VisibilitySetup;
  proposal: VisibilityProposal | undefined;
  save: (set?: QuestionSet) => void;
  forLaunch?: boolean;
}) {
  const [plan, show] = useState<VisibilityDiscovery>();
  const [unavailable, setUnavailable] = useState(false);
  const { run, pending, error } = useMutation();
  const key = useRef<string | null>(null);
  const endpoint = path + "/visibility/discovery";
  const prior =
    proposal?.status === "completed" || proposal?.status === "running"
      ? proposal.requestKey
      : null;
  const [loading, wait] = useState(!!prior);
  useEffect(() => {
    if (!prior) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const options = {
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        } as const;
        if (proposal?.status === "running") {
          const status = await fetch(endpoint, options);
          if (!status.ok) throw new Error();
          const row = visibilityProposal.parse(await status.json());
          if (controller.signal.aborted) return;
          if (row?.requestKey !== prior) throw new Error();
          if (row.status === "running") {
            timer = setTimeout(read, 5000);
            return;
          }
          if (row.status !== "completed") throw new Error();
        }
        const response = await fetch(endpoint + "/" + prior, options);
        if (!response.ok) throw new Error();
        const result = visibilityDiscovery.parse(await response.json());
        if (!controller.signal.aborted) show(result);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      }
      if (!controller.signal.aborted) wait(false);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [prior, proposal, endpoint]);

  function generate() {
    key.current ??= crypto.randomUUID();
    const requestKey = key.current;
    run(async (send) => {
      const response = await send(
        endpoint,
        "POST",
        { requestKey, purpose: setup.sets.length ? "refresh" : "initial" },
        messages,
      );
      show(visibilityDiscovery.parse(await response.json()));
      key.current = null;
    });
  }
  if (pending || loading)
    return (
      <DetailBody role="status" className="gap-4">
        <p className="flex items-center gap-2 font-medium">
          <LoaderCircle className="size-4 animate-spin" />
          {pending
            ? "Finding buyer questions and competitors…"
            : "Opening your suggested questions…"}
        </p>
        <Skeleton className="h-20" />
        <Skeleton className="h-32" />
        <p className="text-muted-foreground">
          You can close this panel and return to your plan.
        </p>
      </DetailBody>
    );
  if (plan && (plan.suggestions.length || plan.candidates.length))
    return (
      <QuestionEditor
        path={path}
        setup={plan}
        automated
        monitoringOnly={forLaunch}
        candidates={plan.candidates}
        identityOnly={!plan.suggestions.length}
        saved={save}
      />
    );
  const refresh = !!setup.sets.length;
  return (
    <DetailBody className="gap-6">
      <section className="grid gap-2">
        <h3 className="font-medium">
          {setup.catalog.company} · {setup.catalog.market}
        </h3>
        <p className="text-muted-foreground">
          Your model will use public website details, search data and approved
          public facts to suggest buyer questions and competitors.
        </p>
        {refresh && (
          <p className="text-muted-foreground">
            Existing questions and schedules stay unchanged.
            {!forLaunch &&
              " To repeat an existing set, choose Plan a check → Schedule."}
          </p>
        )}
      </section>
      <ol className="grid divide-y rounded-xl border px-4">
        {[
          "Review the suggested questions and competitors",
          "Preview available channels and costs",
          forLaunch
            ? "Review your schedule before launch"
            : "Run once or start weekly monitoring",
        ].map((line, i) => (
          <li key={line} className="flex items-center gap-3 py-3">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs">
              {i + 1}
            </span>
            {line}
          </li>
        ))}
      </ol>
      {unavailable && <p role="alert">{messages.STALE_REVISION}</p>}
      {proposal?.status === "uncertain" && (
        <p role="alert">{messages.DISCOVERY_UNCERTAIN}</p>
      )}
      {proposal?.status === "failed" && (
        <p role="alert">{messages.DISCOVERY_FAILED}</p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {plan && (
        <p role="status">
          No new questions or competitors this time. Your current monitoring
          plan is unchanged.
        </p>
      )}
      <div className="grid gap-2">
        <Button onClick={generate}>
          <Sparkles />
          {refresh ? "Find new questions" : "Generate monitoring plan"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Your writing model suggests questions. DataForSEO collects answers
          only after you approve the checks.
        </p>
      </div>
    </DetailBody>
  );
}
