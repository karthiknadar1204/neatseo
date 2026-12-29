import type {
  ContextPreview,
  ContextPreviewRequest,
  ContextProvider,
} from "@repo/contracts";
import {
  ArrowLeft,
  CircleAlert,
  CircleCheck,
  LockKeyhole,
  ScanEye,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { type ContextActions, providerNames } from "./shared";

export const permissions = {
  notion: {
    location: "Page or database",
    description: "Read shared pages and keep comments separate as feedback.",
    access:
      "Share the selected pages with Read content and Read comments enabled. Open comments and replies appear in Knowledge under Feedback. Neatseo cannot edit pages or post replies.",
  },
  "google-docs": {
    location: "Document",
    description: "Read accepted text in selected documents across all tabs.",
    access:
      "Paste Google Docs links only. Neatseo reads accepted text across all tabs. Pending edits are excluded. This permission is separate from Google sign-in and Analytics.",
  },
};

export function ReadIssues({
  issues,
  retryAfter,
}: {
  issues?: string[];
  retryAfter?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!issues?.length && !retryAfter) return null;
  return (
    <div className="grid gap-1 text-xs leading-relaxed text-muted-foreground">
      {(expanded ? issues : issues?.slice(0, 3))?.map((issue, i) => (
        <p key={i}>{issue}</p>
      ))}
      {issues && issues.length > 3 && (
        <Button
          type="button"
          size="sm"
          variant="link"
          className="justify-self-start px-0"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? "Show fewer issues"
            : "Show all " + issues.length + " issues"}
        </Button>
      )}
      {!!retryAfter && (
        <p>
          Wait at least {retryAfter} {retryAfter === 1 ? "second" : "seconds"}{" "}
          before retrying.
        </p>
      )}
    </div>
  );
}

const errors = {
  exists: "This link is already in Sources. Manage sync there.",
  invalid: "Check the link and try again.",
  denied: "Access denied. Check the connected account and sharing permissions.",
  missing: "Location unavailable. Check the link and sharing permissions.",
  retry: "Temporarily unavailable. Preview again later.",
  partial: "Incomplete preview. Try again before importing.",
};

export function Connect({
  project,
  account,
  provider,
  drive,
  comments,
  reconnect,
  sourceId,
  actions,
  close,
}: {
  project: string;
  account: string;
  provider: ContextProvider;
  drive: boolean;
  comments: boolean;
  reconnect: { url: string; title: string }[];
  sourceId?: string;
  actions: ContextActions;
  close: () => void;
}) {
  const [preview, setPreview] = useState<ContextPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [validation, setValidation] = useState("");
  const [locations, setLocations] = useState("");
  const [descendants, setDescendants] = useState(false);
  const scope = {
    sourceId,
    ...(provider === "notion" && descendants && { descendants: true }),
  };
  const check = useMutation();
  const { location, access } = permissions[provider];
  const pending = check.pending || actions.pending;
  const available =
    preview?.items.filter((item) => item.status === "ok").length ?? 0;
  const existing =
    preview?.items.filter((item) => item.status === "exists").length ?? 0;
  const items =
    preview?.items.flatMap((item) =>
      item.status === "ok" && selected.includes(item.url)
        ? [{ url: item.url, proof: item.proof }]
        : [],
    ) ?? [];
  function sample(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setValidation("");
    actions.clear();
    check.clearError();
    const urls = [
      ...new Set(
        locations
          .split(/\r?\n/)
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ];
    if (!urls.length || urls.length > 10)
      return setValidation("Enter between one and ten links, one per line.");
    if (urls.some((url) => url.length > 2048 || !/^https:\/\/\S+$/i.test(url)))
      return setValidation("Enter a separate HTTPS link on each line.");
    const request: ContextPreviewRequest = { provider, urls, ...scope };
    check.run(async (send) => {
      const response = await send(actions.path + "/preview", "POST", request, {
        CONTEXT_UNAVAILABLE: "This provider is unavailable. Try again later.",
        CONTEXT_CHANGED:
          "Access changed. Reload Sources and choose a saved account again.",
        CONTEXT_PREVIEW_EXPIRED:
          "The connection expired. Cancel and connect again.",
      });
      const result: ContextPreview = await response.json();
      setSelected([]);
      setPreview(result);
    });
  }
  function cancel() {
    if (sourceId) return close();
    actions.submit({ action: "cancel" }, close);
  }
  const error = validation || check.error || actions.error;
  return (
    <Modal
      wide
      pending={pending}
      close={cancel}
      title={
        sourceId
          ? "Add " + providerNames[provider] + " links"
          : "Connect " + providerNames[provider]
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-5 text-sm wrap-anywhere">
        <dl className="grid min-w-0 gap-3 rounded-lg bg-muted/50 p-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">
              {sourceId
                ? providerNames[provider] + " account"
                : "Neatseo account"}
            </dt>
            <dd>{account}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              Destination project
            </dt>
            <dd>{project}</dd>
          </div>
        </dl>
        {provider === "google-docs" && (
          <p className="text-xs text-muted-foreground">
            {comments
              ? "Drive change tracking is on. Open comments and replies appear in Knowledge as private feedback."
              : drive
                ? "Drive change tracking is on. Neatseo checks changes against your selected document IDs."
                : "Neatseo checks each selected document hourly without Drive change tracking."}
          </p>
        )}
        {preview ? (
          <>
            <div>
              <h2>
                {available
                  ? "Choose what to import"
                  : existing === preview.items.length
                    ? "Already in Sources"
                    : "No links ready to import"}
              </h2>
              <p className="mt-1 text-muted-foreground">
                {available
                  ? "Check the links you want Neatseo to follow."
                  : existing === preview.items.length
                    ? "Edit your selection to add more links."
                    : "Check the links and access, then edit your selection."}
              </p>
              <p
                className="mt-2 text-xs text-muted-foreground"
                aria-live="polite"
              >
                {available > 0 &&
                  selected.length +
                    " of " +
                    available +
                    " available links selected"}
              </p>
              {provider === "notion" && (
                <Badge variant="secondary" className="mt-2">
                  {descendants
                    ? "Includes child pages and database entries"
                    : "Selected pages only"}
                </Badge>
              )}
            </div>
            <div className="grid gap-3">
              {preview.items.map((item, i) =>
                item.status === "ok" ? (
                  <label
                    key={item.url + i}
                    className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border p-4 transition-colors has-data-checked:border-primary has-data-checked:bg-primary/5"
                  >
                    <Checkbox
                      aria-label={"Import " + item.title}
                      checked={selected.includes(item.url)}
                      className="mt-0.5"
                      disabled={pending}
                      onCheckedChange={(checked) =>
                        setSelected((current) =>
                          checked
                            ? [...current, item.url]
                            : current.filter((url) => url !== item.url),
                        )
                      }
                    />
                    <span className="min-w-0">
                      <strong className="block">{item.title}</strong>
                      <span className="block text-xs text-muted-foreground">
                        {providerNames[provider]} · {item.account}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {item.url}
                      </span>
                      <span className="mt-2 flex flex-wrap gap-1.5 text-xs">
                        <Badge variant="secondary">
                          {item.count}{" "}
                          {item.count === 1 ? "passage" : "passages"}
                        </Badge>
                        {item.feedback > 0 && (
                          <Badge variant="outline">
                            Includes {item.feedback}{" "}
                            {item.feedback === 1 ? "comment" : "comments"}
                          </Badge>
                        )}
                      </span>
                      <span className="mt-2 block whitespace-pre-wrap">
                        {item.sample || "No text in the preview."}
                      </span>
                    </span>
                  </label>
                ) : (
                  <div
                    key={item.url + i}
                    className="grid min-w-0 gap-2 rounded-lg border p-4"
                  >
                    <p
                      className={
                        "flex items-start gap-2 " +
                        (item.status === "exists"
                          ? "text-muted-foreground"
                          : "text-chart-4")
                      }
                    >
                      {item.status === "exists" ? (
                        <CircleCheck className="mt-0.5 size-4 shrink-0" />
                      ) : (
                        <CircleAlert className="mt-0.5 size-4 shrink-0" />
                      )}
                      {errors[item.status]}
                    </p>
                    <p className="text-xs text-muted-foreground">{item.url}</p>
                    <ReadIssues
                      issues={item.issues}
                      retryAfter={item.retryAfter}
                    />
                  </div>
                ),
              )}
            </div>
          </>
        ) : (
          <form
            id="preview-context"
            autoComplete="off"
            onSubmit={sample}
            className="grid gap-4"
          >
            <div className="grid gap-2">
              <p className="text-muted-foreground">
                {sourceId
                  ? provider === "notion"
                    ? "Paste links to pages shared with this connection. Open comments and replies stay private."
                    : "Paste Google Docs links. Neatseo reads accepted text across all tabs."
                  : access}
              </p>
              {reconnect.length > 0 && (
                <div className="grid min-w-0 gap-2">
                  <span className="text-xs text-muted-foreground">
                    Reconnect a previous selection
                  </span>
                  {reconnect.map(({ url, title }) => (
                    <Button
                      key={url}
                      type="button"
                      variant="outline"
                      className="min-w-0 justify-start"
                      disabled={pending || locations.split("\n").includes(url)}
                      onClick={() =>
                        setLocations((current) =>
                          [current.trim(), url].filter(Boolean).join("\n"),
                        )
                      }
                    >
                      <span className="truncate">{title}</span>
                    </Button>
                  ))}
                </div>
              )}
              <Label htmlFor="source-links">{location} links</Label>
              <Textarea
                id="source-links"
                spellCheck={false}
                required
                rows={4}
                placeholder="One link per line"
                className="min-h-24"
                value={locations}
                disabled={pending}
                onChange={(event) => setLocations(event.target.value)}
                aria-describedby="source-limit"
              />
              <p id="source-limit" className="text-xs text-muted-foreground">
                Up to 10 links. Composio usage applies to previews and syncs.
              </p>
            </div>
            {provider === "notion" && (
              <div className="grid gap-2 rounded-lg border p-3">
                <Label className="cursor-pointer items-start gap-2.5 leading-snug">
                  <Checkbox
                    checked={descendants}
                    aria-label="Include child pages and database entries"
                    className="mt-0.5"
                    disabled={pending}
                    aria-describedby="descendants-scope"
                    onCheckedChange={setDescendants}
                  />
                  Include child pages and database entries
                </Label>
                <p
                  id="descendants-scope"
                  className="pl-6 text-xs leading-relaxed text-muted-foreground"
                >
                  This applies to every link above, including accessible pages
                  added later. Leave it off for individual pages. Database links
                  require this option.
                </p>
              </div>
            )}
            {check.pending && (
              <div className="grid gap-2 rounded-lg border p-3" role="status">
                <p className="text-xs text-muted-foreground">
                  Checking access and reading the selected links…
                </p>
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            )}
          </form>
        )}
        <div className="flex items-start gap-2 rounded-lg bg-primary/5 p-3 text-[13px] leading-relaxed">
          <LockKeyhole className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>
            Neatseo saves the selected text, links, authors and dates for the
            project owner. AI analysis needs separate permission.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-chart-4">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {preview && (
            <Button
              variant="ghost"
              className="mr-auto"
              disabled={pending}
              onClick={() => {
                setPreview(null);
                actions.clear();
              }}
            >
              <ArrowLeft />
              Edit selection
            </Button>
          )}
          <Button variant="outline" onClick={cancel} disabled={pending}>
            Cancel
          </Button>
          {preview ? (
            <Button
              disabled={pending || !items.length}
              onClick={() =>
                actions.submit(
                  { action: "connect", provider, items, ...scope },
                  close,
                )
              }
            >
              {pending ? "Importing…" : "Confirm import"}
            </Button>
          ) : (
            <Button form="preview-context" type="submit" disabled={pending}>
              <ScanEye />
              {pending ? "Checking access…" : "Preview selection"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
