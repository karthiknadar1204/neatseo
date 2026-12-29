import {
  matchesResearchMarket,
  type Schedule,
  type SetupState,
  type Workspace,
} from "@repo/contracts";
import { Radar, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Planner } from "../ai-visibility/planner";
import {
  cadence,
  type MonitoringPlan,
} from "../ai-visibility/planner-schedules";
import { localDate, time, usd } from "../dashboard/providers/format";
import { projectAPI, setupPath } from "./paths";
import { marketLabel } from "./preferences";

type Summary = Pick<
  Schedule,
  | "status"
  | "nextDueAt"
  | "timing"
  | "capMicros"
  | "monthlyLimitMicros"
  | "targets"
>;
export type MonitoringStatus = {
  items: Summary[] | null;
  role: Workspace["role"];
  scheduled: boolean;
};

function Price({ perRun, limit }: { perRun: number; limit: number | null }) {
  return (
    <p className="font-medium tabular-nums">
      {usd(perRun)} estimated per check
      {limit !== null && (
        <span className="font-normal text-muted-foreground">
          {" "}
          · {usd(limit)} monthly limit
        </span>
      )}
    </p>
  );
}

export function Monitoring({
  site,
  status,
  plan,
  select,
  expired,
}: {
  site: SetupState;
  status: MonitoringStatus;
  plan?: MonitoringPlan;
  select: (plan?: MonitoringPlan) => void;
  expired: boolean;
}) {
  const router = useRouter();
  const { items, role, scheduled } = status;
  const refresh = () => router.refresh();
  const active = items?.filter((s) => s.status === "active") ?? [];
  const managing = active.length > 0 || (site.active && !!items?.length);
  const next = active[0];
  const held = !active.length && !!items?.length;
  const pending = plan && !site.active;
  const sameMarket = plan?.quote.coverage.some(
    (row) =>
      !row.reason &&
      row.count > 0 &&
      matchesResearchMarket(
        site.preferences,
        row.market,
        plan.quote.plan.language,
      ),
  );
  return (
    <section
      aria-label="AI visibility"
      className="grid min-w-0 gap-3 border-y py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Radar className="size-4 text-muted-foreground" />
          <h2 className="text-base font-medium">AI visibility</h2>
          <Badge variant={expired ? "destructive" : "secondary"}>
            {pending
              ? expired
                ? "Quote expired"
                : "Included at launch"
              : next
                ? "Active"
                : held
                  ? "Paused"
                  : "Optional"}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {pending && (
            <Button size="sm" variant="ghost" onClick={() => select()}>
              Remove
            </Button>
          )}
          {!items ? (
            <Button size="sm" variant="outline" onClick={refresh}>
              <RefreshCw /> Retry
            </Button>
          ) : (
            <Planner
              base={setupPath(site)}
              path={projectAPI(site)}
              role={role}
              scheduled={scheduled}
              onboarding={managing ? "manage" : pending ? "edit" : "add"}
              prepare={site.active || managing ? undefined : select}
              onSaved={refresh}
            />
          )}
        </div>
      </div>
      {!items ? (
        <p role="alert">
          Couldn’t load AI schedules. You can still start SEO alone.
        </p>
      ) : next ? (
        <div className="grid gap-1">
          {active.length > 1 ? (
            <p>{active.length} schedules are already active.</p>
          ) : (
            <>
              <p>{next.targets.join(", ")}</p>
              <Price perRun={next.capMicros} limit={next.monthlyLimitMicros} />
              {next.nextDueAt && (
                <p>
                  Next check {localDate(next.nextDueAt, next.timing.timeZone)}
                </p>
              )}
            </>
          )}
          {!site.active && (
            <p className="text-muted-foreground">
              Launching SEO keeps your existing schedules unchanged.
            </p>
          )}
        </div>
      ) : pending ? (
        <div role="status" className="grid gap-1">
          <p>
            {plan.quote.targets.map((t) => t.assistant).join(", ")} ·{" "}
            {plan.quote.plan.markets.join(", ")}
          </p>
          <p className="text-muted-foreground">
            First check at launch · {cadence(plan.input.timing)} at{" "}
            {plan.input.timing.time} {plan.input.timing.timeZone}
          </p>
          <Price
            perRun={plan.quote.cost.total}
            limit={plan.input.monthlyLimitMicros}
          />
          {site.preferences.country && site.preferences.language && (
            <p className="text-[13px]">
              {sameMarket
                ? `Only repeated gaps for ${marketLabel(site.preferences)} can guide SEO research.`
                : `These checks will appear in AI visibility only. To guide SEO research, include ${marketLabel(site.preferences)} in your plan.`}
            </p>
          )}
          {expired ? (
            <p className="text-destructive">
              Edit the plan for a new quote or remove it to start SEO alone.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Quote valid until {time(plan.quote.expiresAt)}.{" "}
              {!scheduled && "Launching enables background checks. "}
              {plan.input.discoverQuestions &&
                "Your writing model suggests new questions weekly at an additional cost."}
            </p>
          )}
        </div>
      ) : (
        <p className="max-w-[65ch] text-muted-foreground">
          {held ? "Paused checks stay off until you resume them. " : ""}
          Ask AI assistants the same buyer questions over time. Repeated gaps
          can guide topic research and writing. Review costs before starting.
        </p>
      )}
    </section>
  );
}
