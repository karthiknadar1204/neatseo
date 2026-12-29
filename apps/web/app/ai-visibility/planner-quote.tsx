import {
  estimatedInputTokens,
  supplierLabels,
  type ProviderTarget,
  type QuestionSet,
  type SpendQuote,
} from "@repo/contracts";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { observations, time, usd } from "../dashboard/providers/format";
import { visibilityRoute } from "./channel";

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
  compact,
  saved,
}: {
  quote: SpendQuote;
  set: QuestionSet;
  compact?: boolean;
  saved?: boolean;
}) {
  if (saved) {
    const providers = [...new Set(quote.targets.map((t) => t.supplier))];
    const mixed = providers.some((supplier) => supplier !== "dataforseo");
    return (
      <div className="grid gap-2 rounded-lg border px-3 pt-3">
        <p className="font-medium">
          {providers.map((supplier) => supplierLabels[supplier]).join(" · ")}
        </p>
        {mixed && (
          <p className="text-xs text-muted-foreground">
            This schedule keeps its original providers. Plan a new check to use
            only DataForSEO for answers.
          </p>
        )}
        <Accordion>
          <AccordionItem>
            <AccordionTrigger>Saved questions and costs</AccordionTrigger>
            <AccordionContent>
              <RouteDetails quote={quote} set={set} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    );
  }
  const apps = quote.targets.filter((t) => t.channel === "app");
  const models = quote.targets.filter((t) => t.channel === "api");
  const estimate = models.length > 0 && (
    <p className="text-xs text-muted-foreground">
      Model costs vary with tokens and web searches. The market guides search
      results. The model’s location is unconfirmed.
    </p>
  );
  const details = (
    <p className="text-xs text-muted-foreground">
      Quote valid until {time(quote.expiresAt)}.
      {models.length > 0 && (
        <>
          {" "}
          Estimated input tokens per response
          {" · "}
          {models
            .map(
              (target) =>
                target.assistant +
                " " +
                estimatedInputTokens(
                  target,
                  quote.plan.inputTokens,
                ).toLocaleString(),
            )
            .join(" · ")}
          . Output limit {quote.plan.outputTokens.toLocaleString()} tokens per
          response.
        </>
      )}
    </p>
  );
  if (compact) {
    return (
      <div className="grid gap-2 rounded-xl border px-4 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-base font-medium">
            {observations(quote.eligible)} per run
          </span>
          <span className="font-medium tabular-nums">
            {usd(quote.cost.total)} estimated
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {quote.plan.markets.join(", ")} · {set.count}{" "}
          {set.count === 1 ? "question" : "questions"} × {quote.targets.length}{" "}
          {quote.targets.length === 1 ? "channel" : "channels"}
          {quote.plan.markets.length > 1 &&
            " × " + quote.plan.markets.length + " markets"}
          {quote.plan.repeats > 1 && " × " + quote.plan.repeats + " repeats"}
        </p>
        <dl className="grid gap-2 border-t pt-3 text-sm">
          {(
            [
              ["Assistant apps via DataForSEO", apps],
              ["Model responses via DataForSEO", models],
            ] as const
          ).map(
            ([label, list]) =>
              list.length > 0 && (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd>{list.map((t) => t.assistant).join(", ")}</dd>
                </div>
              ),
          )}
        </dl>
        {estimate}
        {quote.coverage
          .filter((row) => row.reason)
          .map((row) => (
            <p
              key={row.targetId + row.market}
              className="text-xs text-destructive"
            >
              {quote.targets.find((t) => t.id === row.targetId)?.assistant} ·{" "}
              {row.market} · {row.reason}
            </p>
          ))}
        <Accordion>
          <AccordionItem>
            <AccordionTrigger>Review questions and costs</AccordionTrigger>
            <AccordionContent>
              {details}
              <RouteDetails quote={quote} set={set} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    );
  }
  return (
    <>
      {estimate}
      <RouteDetails quote={quote} set={set} />
      {details}
    </>
  );
}

function RouteDetails({ quote, set }: { quote: SpendQuote; set: QuestionSet }) {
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
                    {visibilityRoute(target)} · {target.model} · {connection}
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
