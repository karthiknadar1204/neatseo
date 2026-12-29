import type {
  ContextPreview,
  ContextPreviewRequest,
  ContextProvider,
} from "@repo/contracts";
import { ArrowLeft, LockKeyhole, ScanEye } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { type ContextActions, providerNames } from "./shared";

export const permissions = {
  slack: {
    location: "Thread",
    description: "Selected public channel threads",
    access:
      "Copy each thread link from a public channel this connection can read. Direct messages and private channels are excluded.",
  },
  notion: {
    location: "Page",
    description: "Read page content and comments",
    access:
      "Enable Read content and Read comments for the pages you share. Comments appear as feedback. Neatseo cannot post replies or edit pages.",
  },
  "google-docs": {
    location: "Document",
    description: "Individual documents from Drive",
    access:
      "Paste links to documents this account can read. This connection is separate from Google sign-in and Analytics.",
  },
};

const errors = {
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
  reconnect,
  actions,
  close,
}: {
  project: string;
  account: string;
  provider: ContextProvider;
  reconnect: { url: string; title: string }[];
  actions: ContextActions;
  close: () => void;
}) {
  const [preview, setPreview] = useState<ContextPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [validation, setValidation] = useState("");
  const [locations, setLocations] = useState("");
  const check = useMutation();
  const { location, access } = permissions[provider];
  const pending = check.pending || actions.pending;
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
    const request: ContextPreviewRequest = { provider, urls };
    check.run(async (send) => {
      const response = await send(actions.path + "/preview", "POST", request, {
        CONTEXT_UNAVAILABLE: "This provider is unavailable. Try again later.",
      });
      const result: ContextPreview = await response.json();
      setSelected([]);
      setPreview(result);
    });
  }
  function cancel() {
    actions.submit({ action: "cancel" }, close);
  }
  const error = validation || check.error || actions.error;
  return (
    <Modal
      wide
      pending={pending}
      close={cancel}
      title={"Connect " + providerNames[provider]}
    >
      <div className="grid gap-5 text-sm">
        <dl className="grid min-w-0 gap-3 rounded-lg bg-muted/50 p-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Signed in as</dt>
            <dd>{account}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              Destination project
            </dt>
            <dd>{project}</dd>
          </div>
        </dl>
        {preview ? (
          <>
            <div>
              <h2>Choose what to import</h2>
              <p className="mt-1 text-muted-foreground">
                Only checked locations will be saved. Confirm the account and
                sample for each one.
              </p>
            </div>
            <div className="grid gap-3">
              {preview.items.map((item, i) =>
                item.status === "ok" ? (
                  <label
                    key={item.url + i}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 has-data-checked:border-primary"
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
                      <span className="mt-2 block whitespace-pre-wrap">
                        {item.sample || "No text in the preview."}
                      </span>
                    </span>
                  </label>
                ) : (
                  <div key={item.url + i} className="rounded-lg border p-4">
                    <p className="text-chart-4">{errors[item.status]}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.url}
                    </p>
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
              <p className="text-muted-foreground">{access}</p>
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
                Up to 10 links. Preview reads these locations without saving
                their content. Composio usage applies to previews and daily
                syncs.
              </p>
            </div>
          </form>
        )}
        <div className="flex items-start gap-2 rounded-lg bg-primary/5 p-3 text-[13px] leading-relaxed">
          <LockKeyhole className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>
            After confirmation, Neatseo saves the selected text, author, dates
            and source links for sync. Composio manages account access. Only the
            owner can view private material. Nothing goes to an AI model or a
            public page.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-chart-4">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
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
                actions.submit({ action: "connect", provider, items }, close)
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
