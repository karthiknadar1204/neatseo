import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function refreshWhenVisible(
  load: () => void,
  delay: number,
  signal: AbortSignal,
) {
  function resume() {
    if (document.hidden || signal.aborted) return;
    document.removeEventListener("visibilitychange", resume);
    load();
  }
  return setTimeout(() => {
    if (signal.aborted) return;
    if (document.hidden)
      document.addEventListener("visibilitychange", resume, { signal });
    else load();
  }, delay);
}

export function useRefresh(active: boolean, interval: number) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  useEffect(() => {
    if (!active || refreshing) return;
    const timer = setInterval(() => {
      if (!document.hidden) start(() => router.refresh());
    }, interval);
    return () => clearInterval(timer);
  }, [active, interval, refreshing, router]);
}
