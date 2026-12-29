import {
  supplierLabels,
  type ContextDecision,
  type ContextFact,
  type ModelRoute,
} from "@repo/contracts";
import { ArrowRight, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { openProof, showTab, type ContextActions } from "./shared";

const choices = {
  approve: "Approve",
  correct: "Correct and approve",
  schedule: "Schedule",
  keep: "Keep both",
  request: "Request evidence",
  reject: "Reject",
  withdraw: "Withdraw",
} satisfies Record<ContextDecision, string>;

const qualifiers = {
  product: "Product",
  plan: "Plan",
  audience: "Audience",
  market: "Market",
  language: "Language",
};

function field(values: FormData, key: string) {
  const entry = values.get(key);
  return typeof entry === "string" ? entry.trim() || undefined : undefined;
}

export function Statement({ actions }: { actions: ContextActions }) {
  const [editing, edit] = useState(false);
  return (
    <div className={editing ? "w-full" : undefined}>
      {editing ? (
        <Card className="p-4">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              const text = field(values, "statement");
              const reason = field(values, "reason");
              if (text && reason)
                actions.submit({ action: "statement", text, reason }, () => {
                  edit(false);
                  showTab("review");
                });
            }}
          >
            <Label htmlFor="statement">Owner statement</Label>
            <Textarea
              id="statement"
              name="statement"
              required
              maxLength={4000}
            />
            <Label htmlFor="statementReason">How do you know this?</Label>
            <Input
              id="statementReason"
              name="reason"
              required
              maxLength={1000}
            />
            <p className="text-xs text-muted-foreground">
              The statement stays private until you review its wording and
              permissions.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={actions.pending}>
                Send to review <ArrowRight />
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={actions.pending}
                onClick={() => edit(false)}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Button variant="outline" size="sm" onClick={() => edit(true)}>
          <Plus />
          Add statement
        </Button>
      )}
    </div>
  );
}

function instant(form: FormData, name: string) {
  const value = field(form, name);
  return value ? new Date(value).toISOString() : undefined;
}

function localTime(value?: string) {
  if (!value) return "";
  if (!value.includes("T")) return value + "T00:00";
  const instant = new Date(value);
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

export function Decision({
  fact,
  actions,
  route,
}: {
  fact: ContextFact;
  actions: ContextActions;
  route?: ModelRoute;
}) {
  const uncertain = fact.detail?.uncertain;
  const dated = [fact.detail?.effectiveFrom, fact.detail?.effectiveUntil].some(
    (value) => value && !value.includes("T"),
  );
  const [decision, setDecision] = useState<ContextDecision>(
    uncertain ? "correct" : "approve",
  );
  const [scope, editScope] = useState(false);
  const [publish, allowPublic] = useState(false);
  const [problem, setProblem] = useState("");
  const live =
    decision === "approve" ||
    decision === "correct" ||
    decision === "schedule" ||
    decision === "keep";
  const showScope =
    live && (dated || scope || decision === "keep" || decision === "schedule");
  const required = decision !== "approve" && decision !== "reject";
  const factual = fact.kind === "fact" || fact.kind === "proof";
  const share = factual && publish && route && live;
  const needsWording = live && fact.detail?.discussion && !share;
  const correction = decision === "correct";
  const options = Object.entries(choices).flatMap(([value, label]) => {
    if (uncertain && (value === "approve" || value === "schedule")) return [];
    if (value === "keep" && !fact.detail?.relatedId) return [];
    if (value === "reject" && fact.status === "rejected") return [];
    return [{ value, label }];
  });

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const effectiveFrom = instant(values, "effectiveFrom");
    if (needsWording)
      return setProblem("Choose the wording you want to allow in articles.");
    const effectiveUntil = instant(values, "effectiveUntil");
    const wording = field(values, "wording");
    const reason = field(values, "reason");
    const applicability = Object.fromEntries(
      Object.keys(qualifiers).flatMap((key) => {
        const value = field(values, key);
        return value ? [[key, value]] : [];
      }),
    );
    if (required && !reason)
      return setProblem("Add a reason for the decision.");
    if ((correction || share) && !wording)
      return setProblem("Add the exact wording to approve.");
    if (
      decision === "keep" &&
      !Object.keys(applicability).length &&
      !effectiveFrom &&
      !effectiveUntil
    )
      return setProblem(
        "Specify a different product, audience, plan, market or date range.",
      );
    if (
      decision === "schedule" &&
      (!effectiveFrom || Date.parse(effectiveFrom) <= Date.now())
    )
      return setProblem("Choose a future start time.");
    if (
      effectiveUntil &&
      Date.parse(effectiveUntil) <=
        (effectiveFrom ? Date.parse(effectiveFrom) : Date.now())
    )
      return setProblem("The end must follow the start.");
    setProblem("");
    actions.submit({
      action: "review",
      id: fact.id,
      decision,
      detail: {
        reason,
        comparedId: fact.detail?.relatedId,
        ...applicability,
        effectiveFrom,
        effectiveUntil,
        timeZone:
          effectiveFrom || effectiveUntil
            ? Intl.DateTimeFormat().resolvedOptions().timeZone
            : undefined,
        ...(share
          ? { publicText: wording, route }
          : correction
            ? { proposal: wording }
            : {}),
      },
    });
  }

  return (
    <form className="grid min-w-0 gap-4 border-t pt-5" onSubmit={submit}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>Owner decision</h3>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => openProof(fact.id)}
        >
          View history
        </Button>
      </div>
      <Select
        value={decision}
        items={options}
        onValueChange={(value) => {
          const option = Object.keys(choices).find(
            (key): key is ContextDecision => key === value,
          );
          if (!option) return;
          setDecision(option);
          setProblem("");
          allowPublic(false);
          editScope(false);
        }}
      >
        <SelectTrigger aria-label="Owner decision" className="w-full @md:w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map(({ label, value }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {live && !dated && decision !== "keep" && decision !== "schedule" && (
        <Label className="cursor-pointer">
          <Checkbox checked={scope} onCheckedChange={editScope} />
          Specify who this applies to or when
        </Label>
      )}
      {showScope && (
        <fieldset className="grid min-w-0 gap-3 rounded-lg bg-muted/40 p-4 @xl:grid-cols-3">
          {decision === "keep" && (
            <p className="col-span-full text-sm">
              Choose a different scope for this entry. The other statement keeps
              its existing scope.
            </p>
          )}
          {Object.entries(qualifiers).map(([key, label]) => (
            <Label className="grid min-w-0 gap-2" key={key}>
              {label}
              <Input
                name={key}
                maxLength={160}
                placeholder="Use existing scope"
              />
            </Label>
          ))}
          <div className="col-span-full grid min-w-0 gap-3 @xl:grid-cols-2">
            <Label className="grid min-w-0 gap-2">
              Effective from
              <Input
                type="datetime-local"
                required={decision === "schedule"}
                defaultValue={localTime(fact.detail?.effectiveFrom)}
                name="effectiveFrom"
              />
            </Label>
            <Label className="grid min-w-0 gap-2">
              Effective until (optional)
              <Input
                type="datetime-local"
                name="effectiveUntil"
                defaultValue={localTime(fact.detail?.effectiveUntil)}
              />
            </Label>
          </div>
          <p className="col-span-full text-xs text-muted-foreground">
            Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}.
          </p>
        </fieldset>
      )}
      {live &&
        factual &&
        (route ? (
          <div className="grid gap-1.5">
            <Label className="cursor-pointer items-start leading-normal">
              <Checkbox checked={publish} onCheckedChange={allowPublic} />
              Allow specific wording in public articles
            </Label>
            <p className="pl-6 text-xs leading-relaxed text-muted-foreground">
              Only approved wording can go to {supplierLabels[route.supplier]} ·{" "}
              {route.model} for article work. Your provider may charge for these
              requests. Private source links stay private.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            This entry stays private. Set up an article model to approve public
            wording.
          </p>
        ))}
      {live && !factual && (
        <p className="text-xs text-muted-foreground">
          This entry guides writing style. It cannot support a public factual
          claim.
        </p>
      )}
      {live && !share && fact.detail?.publicText && (
        <p className="text-sm text-chart-4">
          Saving without public wording removes permission to use the previously
          approved wording.
        </p>
      )}
      {needsWording && (
        <p className="text-xs text-muted-foreground">
          Approval requires explicit public wording. You can also reject this
          suggestion or request evidence.
        </p>
      )}
      {(share || (correction && !fact.detail?.discussion)) && (
        <Label className="grid gap-2">
          {share ? "Exact public wording" : "Corrected statement"}
          <Textarea
            key={decision}
            name="wording"
            defaultValue={
              fact.detail?.publicText ??
              (fact.detail?.discussion ? "" : fact.text)
            }
            required
            maxLength={4000}
          />
          <span className="text-xs font-normal leading-relaxed text-muted-foreground">
            {correction
              ? "Your correction and reason are recorded as an owner statement."
              : "Review all names, quotes and figures before allowing public use."}
          </span>
        </Label>
      )}
      <Label className="grid gap-2">
        {decision === "request"
          ? "What evidence is missing?"
          : required
            ? "Reason for this decision"
            : "Reason (optional)"}
        <Textarea name="reason" required={required} maxLength={1000} />
      </Label>
      <p className="text-xs leading-relaxed text-muted-foreground">
        This decision may flag linked sections for review. It never approves or
        publishes an article.
      </p>
      {(problem || actions.error) && (
        <p role="alert" className="text-sm text-chart-4">
          {problem || actions.error}
        </p>
      )}
      <Button
        variant={decision === "withdraw" ? "destructive" : "default"}
        className="justify-self-start"
        type="submit"
        disabled={actions.pending || !!needsWording}
      >
        {actions.pending ? "Saving…" : choices[decision]}
      </Button>
    </form>
  );
}
