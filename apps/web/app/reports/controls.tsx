"use client";

import { Printer, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useMutation } from "../dashboard/mutation";
import { useRefresh } from "../dashboard/refresh";

export function DeliveryProgress() {
  useRefresh(true, 6000);
  return (
    <span role="status" className="text-xs font-normal text-muted-foreground">
      Updating delivery status…
    </span>
  );
}

export function PrintReport() {
  return (
    <Button size="sm" variant="outline" onClick={() => window.print()}>
      <Printer aria-hidden />
      Print
    </Button>
  );
}

export function RefreshReports({ endpoint }: { endpoint: string }) {
  const { pending, run, error } = useMutation();
  const [done, setDone] = useState(false);
  const router = useRouter();
  return (
    <>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() =>
          run(async (send) => {
            setDone(false);
            await send(endpoint + "/refresh", "POST", {});
            router.refresh();
            setDone(true);
          })
        }
      >
        <RefreshCw
          aria-hidden
          className={pending ? "motion-safe:animate-spin" : ""}
        />
        {pending ? "Refreshing…" : "Refresh reports"}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : (
        done &&
        !pending && (
          <p role="status" className="text-xs text-chart-3">
            Up to date
          </p>
        )
      )}
    </>
  );
}
