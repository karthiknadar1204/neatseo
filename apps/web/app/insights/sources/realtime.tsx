"use client";

import { googleRealtime, type GoogleRealtime } from "@repo/contracts";
import { Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type Reading = GoogleRealtime | "unavailable" | "restricted" | "reconnect";

async function load(path: string, signal: AbortSignal): Promise<Reading> {
  const response = await fetch(path, { signal, cache: "no-store" });
  if (response.status === 403 || response.status === 401) return "restricted";
  if (response.status === 409) return "reconnect";
  if (!response.ok) return "unavailable";
  return googleRealtime.parse(await response.json());
}

export function Realtime({ path }: { path: string }) {
  const [reading, setReading] = useState<Reading>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    async function refresh() {
      if (document.hidden || loading) return;
      clearTimeout(timer);
      loading = true;
      const latest = await load(path, controller.signal).catch(
        () => "unavailable" as const,
      );
      if (controller.signal.aborted) return;
      setReading(latest);
      if (latest === "restricted" || latest === "reconnect") return;
      loading = false;
      timer = setTimeout(refresh, 60_000);
    }
    timer = setTimeout(refresh, 0);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [path]);

  if (reading === "restricted") return null;
  const data = typeof reading === "object" ? reading : undefined;
  return (
    <Card
      role="region"
      aria-label="GA4 Realtime"
      className="grid grid-cols-1 items-center gap-4 px-5 sm:grid-cols-[1fr_auto] sm:gap-8"
    >
      <div className="grid gap-1">
        <h2 className="flex items-center gap-2">
          <Radio aria-hidden className="size-4 text-primary" />
          GA4 Realtime
        </h2>
        <p className="text-xs text-muted-foreground">
          Last 30 minutes
          {data && (
            <>
              {" "}
              · Updated{" "}
              <time dateTime={data.measuredAt}>
                {new Date(data.measuredAt).toLocaleTimeString("en", {
                  hour: "numeric",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </time>
            </>
          )}
        </p>
      </div>
      {typeof reading === "string" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {reading === "reconnect"
            ? "Check your Google Analytics connection in Settings."
            : "Live data is unavailable. Retrying in a minute."}
        </p>
      ) : (
        <dl
          className="grid grid-cols-2 gap-6 tabular-nums sm:gap-10"
          aria-live="polite"
          aria-busy={!data}
        >
          {(
            [
              ["Active users", data?.activeUsers],
              ["Page views", data?.views],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-medium">
                {value === undefined ? (
                  <Skeleton className="mt-1 h-6 w-10" />
                ) : (
                  value.toLocaleString("en")
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
