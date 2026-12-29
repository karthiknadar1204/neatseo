import type { ProviderTarget, QuestionSet, SpendQuote } from "@repo/contracts";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { observations, route, usd } from "../dashboard/providers/format";

export async function loadPlan(path: string, signal?: AbortSignal) {
  const response = await fetch(path, {
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok)
    throw new Error("Could not load this check. Retry or refresh the page.");
  return response.json();
}

export function searchLabel(t: ProviderTarget) {
  return t.search ? "Search on" : "Search off";
}

export function QuotedRoutes({
  quote,
  set,
}: {
  quote: SpendQuote;
  set: QuestionSet;
}) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-1 rounded-lg bg-muted/60 p-4">
        <span className="text-xs text-muted-foreground">
          Estimated per run · {observations(quote.eligible)}
        </span>
        <div className="text-2xl font-medium tabular-nums">
          {usd(quote.cost.total)}
        </div>
        <span className="text-xs text-muted-foreground">
          Collection {usd(quote.cost.observation)} · Models{" "}
          {usd(quote.cost.input + quote.cost.output)} · Search{" "}
          {usd(quote.cost.search)}
        </span>
        <span className="text-xs text-muted-foreground">
          Optional assessments are off. They require separate approval.
        </span>
      </div>
      <Accordion multiple>
        {quote.coverage.map((row) => {
          const target = quote.targets.find((t) => t.id === row.targetId)!;
          const connection =
            quote.targetConnections?.[row.targetId]?.masked ??
            quote.connectionMask;
          return (
            <AccordionItem key={row.market + row.targetId}>
              <AccordionTrigger>
                <span className="grid flex-1 gap-1">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    {target.assistant} · {row.market} · {searchLabel(target)}{" "}
                    <span>{row.reason ? "Excluded" : usd(row.cost.total)}</span>
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {route(target)} · {target.model} · {connection}
                  </span>
                  <span className="text-xs font-normal">
                    {row.reason ??
                      set.count +
                        " × " +
                        quote.plan.repeats +
                        " = " +
                        observations(row.count)}
                  </span>
                </span>
              </AccordionTrigger>
              <AccordionContent>
                <ol className="grid list-decimal gap-1 pl-5">
                  {set.questions.map((q) => (
                    <li key={q.id}>
                      {q.text} ·{" "}
                      {row.reason ? "Excluded" : quote.plan.repeats + "×"}
                    </li>
                  ))}
                </ol>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </div>
  );
}
