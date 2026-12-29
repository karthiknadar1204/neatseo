"use client";

import type { VisibilityInsight } from "@repo/contracts";
import { Radar } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { time } from "../dashboard/providers/format";
import type { SavedAnswer } from "./evidence";

const Evidence = dynamic(() => import("./evidence").then((m) => m.Evidence));

export function ResearchContext({
  insights,
  path,
  base,
}: {
  insights: VisibilityInsight[];
  path: string;
  base: string;
}) {
  const [selected, inspect] = useState<SavedAnswer>();
  const router = useRouter();
  return (
    <section aria-label="AI visibility context" className="min-w-0 text-sm">
      <Accordion>
        <AccordionItem className="rounded-lg border bg-muted/25 px-3 last:border-b">
          <AccordionTrigger className="gap-2 py-3 text-left text-sm">
            <span className="flex items-center gap-2">
              <Radar className="size-4 shrink-0 text-primary" />
              AI visibility · {insights.length}{" "}
              {insights.length === 1 ? "question" : "questions"}
            </span>
          </AccordionTrigger>
          <AccordionContent className="text-[13px] leading-relaxed">
            <p className="max-w-[65ch] text-muted-foreground">
              These gaps help guide topic selection and writing. Factual
              claims still need independent sources.
            </p>
            <ul className="divide-y">
              {insights.map((row) => (
                <li
                  key={row.id}
                  className="grid min-w-0 gap-1 py-3 last:pb-0 wrap-anywhere"
                >
                  <p className="font-medium">{row.question}</p>
                  <p className="text-muted-foreground">
                    {row.assistant}{" "}
                    {row.signals.includes("wrong-page")
                      ? "cited a different page on your site"
                      : "cited a competitor and left out your site"}{" "}
                    in repeated checks.
                  </p>
                  {row.omission && <p>{row.omission}</p>}
                  <div className="flex flex-wrap gap-x-4">
                    {row.answers?.map((answer, i) => (
                      <Button
                        key={answer.checkId}
                        size="sm"
                        variant="link"
                        className="px-0 text-xs"
                        title={time(answer.createdAt)}
                        onClick={() =>
                          inspect({ ...answer, question: row.question })
                        }
                      >
                        Answer {i + 1}
                      </Button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {selected && (
        <Evidence
          key={selected.checkId}
          saved={selected}
          path={path}
          base={base}
          close={() => inspect(undefined)}
          reload={() => router.refresh()}
        />
      )}
    </section>
  );
}
