import { businessPriority, type BusinessPriority } from "@repo/contracts";
import { Target } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "../modal";
import { Choice } from "../search/keywords/market";
import type { Controls } from "./controls";

type Kind = BusinessPriority["kind"];
const goals = {
  product: { label: "Product", hint: "Which product or service matters most?" },
  audience: { label: "Audience", hint: "Who are you trying to reach?" },
  decision: {
    label: "Buyer decision",
    hint: "What choice should buyers be able to make?",
  },
} satisfies Record<Kind, { label: string; hint: string }>;

export function PriorityLabel({ priority }: { priority: BusinessPriority }) {
  return (
    <span className="min-w-0 text-sm wrap-anywhere">
      <span className="text-muted-foreground">
        {goals[priority.kind].label} ·{" "}
      </span>
      {priority.text}
    </span>
  );
}

export function PriorityBadge() {
  return (
    <Badge variant="outline" className="border-primary/30 text-primary">
      <Target /> Business priority
    </Badge>
  );
}

export function PriorityEditor({
  priority,
  close,
  submit,
  pending,
  error,
}: Controls & { priority?: BusinessPriority | null }) {
  const [kind, choose] = useState<Kind>(priority?.kind ?? "product");
  const [text, edit] = useState(priority?.text ?? "");
  const result = businessPriority.safeParse({ kind, text });
  const changed = kind !== priority?.kind || text.trim() !== priority.text;
  const invalid = !!text && !result.success;
  return (
    <Modal title="Business priority" pending={pending} close={close}>
      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (result.success && changed && !pending)
            submit({ action: "priority", priority: result.data });
        }}
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          Give matching topics a higher place in the queue. Search volume and
          difficulty stay the same.
        </p>
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">Priority type</span>
            <Choice<Kind>
              title="Priority type"
              options={businessPriority.shape.kind.options.map((value) => ({
                value,
                label: goals[value].label,
              }))}
              value={kind}
              choose={choose}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="priority-text">{goals[kind].hint}</Label>
            <Input
              id="priority-text"
              aria-label="Business priority"
              aria-invalid={invalid}
              aria-describedby="priority-note"
              value={text}
              onChange={(event) => edit(event.target.value)}
              maxLength={240}
              required
            />
            <p
              id="priority-note"
              className="text-xs leading-5 text-muted-foreground"
            >
              {invalid
                ? "Enter 3 to 240 characters without angle brackets."
                : "This guides future research. Topics without demand data need your approval."}
            </p>
          </div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          {priority && (
            <Button
              variant="ghost"
              type="button"
              className="mr-auto"
              disabled={pending}
              onClick={() => submit({ action: "priority", priority: null })}
            >
              Clear priority
            </Button>
          )}
          <Button
            type="submit"
            disabled={pending || !changed || !result.success}
          >
            {pending ? "Saving…" : "Save priority"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
