"use client";
import type { VisibilityGap, VisibilityQuery } from "@repo/contracts";
import { ChevronRight } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Placeholder } from "../dashboard/placeholders";
import { gapAction, gapStage } from "./gap-labels";

const GapReview = dynamic(() => import("./gap-review"), {
  loading: () => <Placeholder shape="rows" label="Opening review" />,
});

export function CitationGaps({
  gaps,
  path,
  base,
  query,
  owner,
  reload,
}: {
  gaps: VisibilityGap[];
  path: string;
  base: string;
  query: VisibilityQuery;
  owner: boolean;
  reload: () => void;
}) {
  const [selected, select] = useState<string | null>(null);
  const [limit, more] = useState(5);
  const [dismissed, showDismissed] = useState(false);
  const [notice, notify] = useState("");
  if (!gaps.length) return null;
  const rows = gaps.filter((g) => (g.stage === "dismissed") === dismissed);
  const gap = gaps.find((g) => g.id === selected);
  const hidden = dismissed ? rows.length : gaps.length - rows.length;
  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-3 text-sm"
      aria-label="Repeated gaps"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-medium">Repeated gaps</h2>
        {!!hidden && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              showDismissed(!dismissed);
              more(5);
            }}
          >
            {dismissed ? "Back to active gaps" : "Dismissed (" + hidden + ")"}
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">
        {dismissed
          ? "These findings were dismissed without changing your site."
          : "Two checks on the same channel missed your brand or the page you wanted cited."}
      </p>
      {notice && (
        <p role="status" className="text-primary">
          {notice}
        </p>
      )}
      {rows.length > 0 && (
        <Card className="min-w-0 gap-0 py-0">
          <ol className="divide-y">
            {rows.slice(0, limit).map((row) => {
              const first = row.samples[0];
              const page = row.url && URL.parse(row.url);
              return (
                <li key={row.id}>
                  <Button
                    variant="ghost"
                    className="group grid h-auto w-full grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-none px-4 py-4 text-left whitespace-normal sm:px-5"
                    onClick={() => {
                      notify("");
                      select(row.id);
                    }}
                  >
                    <span className="grid min-w-0 gap-1.5 wrap-anywhere">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <Badge
                          variant={
                            row.stage === "review" && !row.blocked
                              ? "default"
                              : "secondary"
                          }
                        >
                          {gapStage(row)}
                        </Badge>
                        {first && (
                          <span>
                            {first.assistant} · {first.market}
                          </span>
                        )}
                      </span>
                      <span className="text-[15px]">{row.question}</span>
                      <span className="text-[13px] font-normal text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {gapAction(row)}
                        </span>
                        {page && (
                          <>
                            {" "}
                            · {page.hostname}
                            {page.pathname}
                          </>
                        )}
                      </span>
                      <span className="line-clamp-2 text-[13px] font-normal text-muted-foreground">
                        {row.blocked || row.diagnosis?.change || row.reason}
                      </span>
                    </span>
                    <ChevronRight className="text-muted-foreground group-hover:text-foreground" />
                  </Button>
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      {limit < rows.length && (
        <Button variant="outline" onClick={() => more(limit + 5)}>
          Show more gaps ({rows.length - limit} left)
        </Button>
      )}
      {gap && (
        <GapReview
          key={gap.version}
          gap={gap}
          path={path}
          base={base}
          query={query}
          owner={owner}
          close={() => select(null)}
          saved={(message) => {
            select(null);
            notify(message);
            reload();
          }}
          reload={reload}
        />
      )}
    </section>
  );
}
