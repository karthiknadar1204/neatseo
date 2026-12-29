import type { KeywordDashboard } from "@repo/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMutation } from "../mutation";
import { errors } from "../search/keywords/shared";
import { time, usd } from "./format";

const amount = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});

type Usage = Pick<
  KeywordDashboard,
  | "balance"
  | "balanceCheckedAt"
  | "projectCostMicros"
  | "readiness"
  | "canManage"
>;

export function ResearchUsage({ path }: { path: string }) {
  const { pending, error, run } = useMutation();
  const [usage, setUsage] = useState<Usage | null>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const {
          balance,
          balanceCheckedAt,
          projectCostMicros,
          readiness,
          canManage,
        }: KeywordDashboard = await response.json();
        if (!controller.signal.aborted)
          setUsage({
            balance,
            balanceCheckedAt,
            projectCostMicros,
            readiness,
            canManage,
          });
      } catch {
        if (!controller.signal.aborted) setUsage(null);
      }
    }
    void read();
    return () => controller.abort();
  }, [path, revision]);

  const reload = () => {
    setUsage(undefined);
    refresh((n) => n + 1);
  };
  if (usage === undefined)
    return (
      <Skeleton
        role="status"
        aria-label="Loading DataForSEO balance"
        className="h-5 w-48 max-w-full"
      />
    );
  if (!usage)
    return (
      <p role="alert">
        Couldn’t load usage.{" "}
        <Button variant="link" size="sm" onClick={reload}>
          Try again
        </Button>
      </p>
    );
  if (!usage.canManage) return <p>Account balance unavailable.</p>;
  return (
    <div className="grid gap-1 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
        <span>
          Account balance{" "}
          <strong className="font-medium text-foreground">
            {usage.balance === null
              ? "Unavailable"
              : amount.format(usage.balance)}
          </strong>
        </span>
        <span>
          Keyword costs for this site{" "}
          <strong className="font-medium text-foreground">
            {usd(usage.projectCostMicros)}
          </strong>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3">
        {usage.balanceCheckedAt && (
          <span>Checked {time(usage.balanceCheckedAt)}</span>
        )}
        {usage.readiness === "connection" ? (
          <span>Verify your DataForSEO credentials.</span>
        ) : (
          <Button
            variant="link"
            size="sm"
            className="h-auto px-0 text-foreground underline"
            disabled={pending}
            onClick={() =>
              run(async (send) => {
                await send(path + "/balance", "POST", {}, errors);
                reload();
              })
            }
          >
            {pending ? "Checking…" : "Check balance"}
          </Button>
        )}
      </div>
      {usage.readiness === "balance" && (
        <p className="text-chart-4">
          Insufficient credit for new keyword checks.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
