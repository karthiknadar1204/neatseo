import {
  templateLimits,
  type PageFormat,
  type PageTemplatePreview,
} from "@repo/contracts";
import { ArrowRight, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMutation } from "../../mutation";
import { formatNames, languages, templateHref, versionName } from "./labels";

const errors = {
  SITE_UNVERIFIED:
    "Verify your website and finish the business profile before trying a topic.",
  TOPIC_FORMAT_DISABLED: "This page type is disabled in Publishing settings.",
  CONNECTION_UNAVAILABLE: "Check your AI provider connection in Settings.",
  REWRITE_PENDING: "Your provider is still processing this topic.",
  REWRITE_UNCERTAIN:
    "Your provider may have charged for this request. Check its status before trying another topic.",
  CONTENT_CHANGED:
    "Your project changed. Refresh the page before trying again.",
};

type Match = { format: PageFormat; language: string; version: number };

export function TopicPreview({
  path,
  base,
  language,
}: {
  path: string;
  base: string;
  language: string;
}) {
  const [topic, edit] = useState("");
  const [match, show] = useState<Match>();
  const request = useRef<string | null>(null);
  const { run, pending, error, clearError } = useMutation();

  function choose() {
    if (!topic.trim() || match || pending) return;
    request.current ??= crypto.randomUUID();
    const body: PageTemplatePreview = {
      topic: topic.trim(),
      language,
      request: request.current,
    };
    run(async (send) => {
      const response = await send(path + "/preview", "POST", body, errors);
      show(await response.json());
    });
  }

  return (
    <form
      aria-busy={pending}
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        choose();
      }}
    >
      <div id="topic-preview-hint" className="text-muted-foreground">
        Your connected AI provider will choose a template in{" "}
        {languages.of(language)} and may charge for the request. No draft will
        be created.
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Label htmlFor="topic-preview" className="sr-only">
          Topic
        </Label>
        <Input
          dir="auto"
          id="topic-preview"
          aria-describedby="topic-preview-hint"
          placeholder="Describe a topic or page"
          value={topic}
          maxLength={templateLimits.topic}
          disabled={pending}
          onChange={(event) => {
            edit(event.target.value);
            request.current = null;
            show(undefined);
            clearError();
          }}
        />
        <Button type="submit" disabled={pending || !topic.trim() || !!match}>
          {pending && <LoaderCircle className="animate-spin" />}
          {pending ? "Choosing…" : "Choose with AI"}
        </Button>
      </div>
      {error && (
        <div role="alert" className="text-destructive">
          {error}
        </div>
      )}
      {match && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
        >
          <span>
            {formatNames[match.format]} · {languages.of(match.language)} ·{" "}
            {versionName(match)}
          </span>
          <Link
            href={templateHref(base, match.format, match.language)}
            prefetch={false}
            className="inline-flex items-center gap-1 text-primary"
          >
            View template <ArrowRight className="size-4" />
          </Link>
        </div>
      )}
    </form>
  );
}
