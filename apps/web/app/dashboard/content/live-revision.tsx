import type { PageSource } from "@repo/contracts";
import { GitPullRequest, WandSparkles } from "lucide-react";
import { useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Modal } from "../modal";
import { DiscardDialog, useDiscard } from "./discard-edits";
import { Reference } from "./reference";

export function LiveRevision({
  source,
  autoMerge,
  error,
  pending,
  close,
  submit,
}: {
  source: PageSource;
  autoMerge: boolean;
  error: string;
  pending: boolean;
  close: () => void;
  submit: (feedback: string) => void;
}) {
  const [feedback, setFeedback] = useState("");
  const [confirm, ask] = useState(false);
  const guard = useDiscard(!!feedback.trim(), close);
  const policy = autoMerge
    ? "GitHub can merge automatically after checks pass."
    : "You’ll review and merge the pull request on GitHub.";
  return (
    <Modal title="Revise with AI" pending={pending} close={guard.request}>
      <div className="grid gap-1.5">
        <h3 className="text-lg leading-snug font-medium">{source.title}</h3>
        <div className="text-xs">
          <Reference url={source.url}>{new URL(source.url).pathname}</Reference>
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="live-feedback">What should change?</Label>
        <InputGroup>
          <InputGroupTextarea
            id="live-feedback"
            value={feedback}
            maxLength={2000}
            className="max-h-60 min-h-32 leading-relaxed"
            placeholder="Shorten the introduction, add a worked example and keep the final checklist intact."
            onChange={(event) => setFeedback(event.target.value)}
            disabled={pending}
          />
          <InputGroupAddon
            align="block-end"
            className="justify-end text-xs tabular-nums"
          >
            {feedback.length.toLocaleString("en")} / 2,000
          </InputGroupAddon>
        </InputGroup>
      </div>
      <Accordion className="border-y">
        <AccordionItem>
          <AccordionTrigger>
            {source.pull ? "Current proposal" : "Current article on GitHub"}
          </AccordionTrigger>
          <AccordionContent className="grid min-w-0 gap-3">
            <span className="font-mono text-xs text-muted-foreground">
              {source.path} · {source.head.slice(0, 8)}
            </span>
            {source.description && <p>{source.description}</p>}
            <div className="max-h-72 overflow-auto whitespace-pre-wrap">
              {source.body}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      <div className="flex gap-3 text-sm text-muted-foreground">
        <GitPullRequest className="mt-1 size-4 shrink-0" />
        <p>
          Review the proposed changes first. After approval, Neatseo checks the text and previews before{" "}
          {source.pull
            ? "updating the existing pull request."
            : "opening a pull request."}{" "}
          {policy}
        </p>
      </div>
      {error && !confirm && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button disabled={pending} variant="outline" onClick={guard.request}>
          Cancel
        </Button>
        <Button
          disabled={!feedback.trim() || pending}
          onClick={() => ask(true)}
        >
          <WandSparkles /> Revise with AI
        </Button>
      </div>
      <DiscardDialog guard={guard} pending={pending} />
      {confirm && (
        <Modal
          confirmation
          title="Start this revision?"
          pending={pending}
          close={() => ask(false)}
        >
          <DialogDescription>
            Neatseo will send your feedback and the current article to your
            project’s AI provider. Generating the proposal uses provider
            credits. GitHub stays unchanged until you approve the revision.
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => ask(false)}
            >
              Go back
            </Button>
            <Button disabled={pending} onClick={() => submit(feedback.trim())}>
              {pending ? "Starting…" : "Start revision"}
            </Button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
