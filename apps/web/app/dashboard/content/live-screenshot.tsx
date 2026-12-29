"use client";

import type { ArticleDetail } from "@repo/contracts";
import { Expand, ImageOff, RefreshCw } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { time } from "../providers/format";

type Shot = { jpeg: string; capturedAt: string };

function Capture({
  endpoint,
  article,
}: {
  endpoint: string;
  article: ArticleDetail;
}) {
  const [attempt, setAttempt] = useState(0);
  const [shot, setShot] = useState<Shot | null>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(endpoint + (attempt ? "?refresh=1" : ""), {
        cache: "no-store",
        signal: controller.signal,
      });
      const result = response.ok ? await response.json() : null;
      if (!controller.signal.aborted) setShot(result?.shot ?? null);
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setShot(null);
    });
    return () => controller.abort();
  }, [endpoint, attempt]);

  const pending = shot === undefined;
  const title = article.title || article.keyword;
  const image = shot && (
    <Image
      unoptimized
      src={"data:image/jpeg;base64," + shot.jpeg}
      width={1280}
      height={800}
      alt={"Live website screenshot of " + title}
      className="size-full object-contain"
      onError={() => setShot(null)}
    />
  );

  return (
    <figure
      className="min-w-0 space-y-1"
      aria-label="Live website screenshot"
      aria-busy={pending}
    >
      {shot ? (
        <Dialog>
          <DialogTrigger
            aria-label="Enlarge live screenshot"
            className="group relative block aspect-[8/5] w-full cursor-zoom-in overflow-hidden rounded-xl border focus-visible:ring-2 focus-visible:ring-ring"
          >
            {image}
            <span className="absolute right-2 bottom-2 rounded-md border bg-background/90 p-1.5 text-foreground shadow-sm transition-colors group-hover:bg-background">
              <Expand className="size-4" />
            </span>
          </DialogTrigger>
          <DialogContent className="max-h-[95dvh] overflow-y-auto sm:max-w-[min(95vw,1312px)]">
            <DialogTitle className="pr-8">Live website screenshot</DialogTitle>
            <DialogDescription className="sr-only">
              {title} · {time(shot.capturedAt)}
            </DialogDescription>
            <div className="overflow-auto rounded-lg border">
              <div className="min-w-3xl">{image}</div>
            </div>
          </DialogContent>
        </Dialog>
      ) : pending ? (
        <Skeleton className="aspect-[8/5] w-full rounded-xl" />
      ) : (
        <div className="flex aspect-[8/5] flex-col justify-center gap-2 rounded-xl border bg-muted/30 p-5 text-sm">
          <ImageOff className="size-5 text-muted-foreground" />
          <p className="font-medium">Screenshot unavailable</p>
          {article.preview?.excerpt && (
            <p className="line-clamp-3 text-muted-foreground">
              {article.preview.excerpt}
            </p>
          )}
        </div>
      )}
      <figcaption className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status">
          {pending
            ? "Capturing live page…"
            : shot
              ? "Live page · " + time(shot.capturedAt)
              : "Live website"}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={
            pending
              ? "Capturing live screenshot"
              : shot
                ? "Refresh live screenshot"
                : "Retry live screenshot"
          }
          disabled={pending}
          onClick={() => {
            setShot(undefined);
            setAttempt((count) => count + 1);
          }}
        >
          <RefreshCw className={pending ? "animate-spin" : ""} />
        </Button>
      </figcaption>
    </figure>
  );
}

export function LiveScreenshot({
  path,
  article,
}: {
  path: string;
  article: ArticleDetail;
}) {
  const { live } = article;
  if (live?.status !== "live" || !live.verifiedAt) return null;
  const endpoint = path + "/" + article.id + "/live-screenshot";
  return (
    <Capture
      key={endpoint + live.url + live.verifiedAt}
      endpoint={endpoint}
      article={article}
    />
  );
}
