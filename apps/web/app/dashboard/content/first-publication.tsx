import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  CircleDot,
  Clock3,
} from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import type { ContentDashboard } from "@repo/contracts";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { localDate } from "../providers/format";
import type { publicationProgress } from "@repo/contracts";

export function FirstPublication({
  progress,
  schedule,
}: {
  progress: ReturnType<typeof publicationProgress>;
  schedule: ContentDashboard["schedule"];
}) {
  const { steps, action, title } = progress;
  const { paused, timeZone } = schedule;
  const complete = steps.filter((s) => s.done).length;
  const countId = useId();
  const next = paused ? null : action.next;
  return (
    <Card
      role="region"
      aria-label="First publication"
      className="min-w-0 gap-0 overflow-hidden pb-0"
    >
      <CardContent className="grid min-w-0 gap-3 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 flex-1 basis-64 gap-1.5 wrap-anywhere">
            <div
              className="flex flex-wrap items-center gap-2"
              aria-live="polite"
            >
              <h2>First publication</h2>
              <Badge
                variant={action.issue ? "destructive" : "secondary"}
                className={cn(
                  "h-auto min-h-5 whitespace-normal",
                  !action.issue && "bg-chart-1/10 text-chart-1",
                )}
              >
                {action.issue ? <CircleAlert /> : <CircleDot />}
                {action.label}
              </Badge>
            </div>
            {title && (
              <h3 className="text-lg leading-snug tracking-tight">“{title}”</h3>
            )}
            {action.detail && action.detail !== action.label && (
              <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
                {action.detail}
              </p>
            )}
            {next && (
              <time
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
                dateTime={next}
              >
                <Clock3 className="size-3.5 shrink-0" />
                {action.retry ? "Automatic retry" : "Next check"} ·{" "}
                {localDate(next, timeZone)}
              </time>
            )}
          </div>
          <Link
            prefetch={false}
            href={action.href}
            className={buttonVariants({
              size: "sm",
              variant:
                action.step === "review" || action.issue
                  ? "default"
                  : "outline",
            })}
          >
            {action.link} <ArrowRight />
          </Link>
        </div>
      </CardContent>
      <Accordion className="min-w-0 border-t bg-muted/30">
        <AccordionItem value="progress">
          <AccordionTrigger
            aria-label="Publication steps"
            aria-describedby={countId}
            className="min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-xs font-normal text-muted-foreground hover:text-foreground hover:no-underline"
          >
            <span>Publication steps</span>
            <span
              aria-hidden
              className="order-last flex w-full gap-1 pt-1 sm:order-none sm:w-auto sm:flex-1 sm:pt-0"
            >
              {steps.map((step) => (
                <span
                  key={step.label}
                  className={cn(
                    "h-1 flex-1 rounded-full bg-border",
                    step.done && "bg-chart-3",
                    step.current &&
                      (action.issue ? "bg-destructive" : "bg-chart-1"),
                  )}
                />
              ))}
            </span>
            <span id={countId}>
              {complete} of {steps.length} complete
            </span>
          </AccordionTrigger>
          <AccordionContent className="px-4 pt-1 pb-4">
            <ol
              aria-label="Publication steps"
              className="grid gap-x-5 gap-y-2.5 text-[13px] sm:grid-flow-col sm:grid-rows-5"
            >
              {steps.map((step) => {
                const Icon = step.done
                  ? CheckCircle2
                  : step.current
                    ? action.issue
                      ? CircleAlert
                      : CircleDot
                    : CircleDashed;
                return (
                  <li
                    key={step.label}
                    aria-current={step.current ? "step" : undefined}
                    className={cn(
                      "flex items-center gap-2",
                      !step.done && !step.current && "text-muted-foreground",
                    )}
                  >
                    <Icon
                      aria-hidden
                      className={cn(
                        "size-4 shrink-0",
                        step.done && "text-chart-3",
                        step.current &&
                          (action.issue ? "text-destructive" : "text-chart-1"),
                      )}
                    />
                    {step.label}
                    <span className="sr-only">
                      {step.done
                        ? "Complete"
                        : step.current
                          ? action.label
                          : "Pending"}
                    </span>
                  </li>
                );
              })}
            </ol>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
