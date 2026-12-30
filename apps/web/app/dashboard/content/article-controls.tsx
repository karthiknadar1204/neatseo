import {
  formatDisabled,
  pictureAccount,
  type PageFormat,
} from "@repo/contracts";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  ArticleCommand,
  ArticleDashboard,
  ArticleSummary,
  ContentItem,
  WriterSettings,
} from "@repo/contracts";
import { ArrowUpRight, BookOpen, FilePenLine } from "lucide-react";
import { useId, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Modal } from "../modal";
import { Choice } from "../search/keywords/market";
import { Confirm, FormatChoice, type Controls } from "./controls";
import { formatNames } from "./templates/labels";

export type ArticleActions = {
  pending: boolean;
  error: string;
  submit: (command: ArticleCommand) => void;
};
export const modes = [
  { value: "immediate", label: "Immediate" },
  { value: "batch", label: "Batch" },
  { value: "agent", label: "CLI or MCP" },
] as const;
const hints = {
  immediate: "Use the connected models as each step becomes ready.",
  batch:
    "Send supported requests to your provider’s batch queue. Results may take longer and can cost less.",
  agent:
    "Selected roles wait for answers from your CLI or MCP agent. Other roles use your connected models.",
};
const roles = [
  "researcher",
  "planner",
  "writer",
  "illustrator",
  "patcher",
] as const;
const options = [
  ["requireSources", "Use strict evidence requirements"],
  ["internalLinks", "Link to relevant pages on your site"],
  ["latinSlugs", "Use Latin characters in page slugs"],
] as const;

const swatches = ["base", "ink", "accent", "deep", "neutral", "paper"] as const;
function paletteFrom(value: string) {
  const colors = value.trim().split(/[\s,]+/);
  if (
    colors.length !== swatches.length ||
    !colors.every((color) => /^#[0-9a-f]{6}$/i.test(color))
  )
    return;
  return {
    base: colors[0]!,
    ink: colors[1]!,
    accent: colors[2]!,
    deep: colors[3]!,
    neutral: colors[4]!,
    paper: colors[5]!,
  };
}

export function WritingSettings({
  initial,
  strictMinimumFacts,
  section,
  pictureCovers,
  writerDispatch,
  publishing,
  close,
  submit,
  pending,
  error,
}: ArticleActions &
  Pick<ArticleDashboard, "pictureCovers" | "writerDispatch" | "publishing"> & {
    initial: WriterSettings;
    strictMinimumFacts?: number;
    section?: "writing" | "design";
    close: () => void;
  }) {
  const design = section === "design";
  const [settings, set] = useState(initial);
  const { mode, delegate } = settings;
  const [dispatch, notify] = useState(!!writerDispatch);
  const [pictures, enablePictures] = useState(!!pictureCovers);
  const [account, setAccount] = useState("");
  const [token, setToken] = useState("");
  const [colors, setColors] = useState(
    initial.coverPalette
      ? swatches.map((key) => initial.coverPalette![key]).join(" ")
      : "",
  );
  const palette = paletteFrom(colors);
  const connect =
    section !== "writing" &&
    pictures &&
    (!pictureCovers || !!account || !!token);
  const valid =
    (!colors.trim() || !!palette) &&
    (!connect || pictureAccount.safeParse({ account, token }).success);
  const id = useId();
  function save() {
    if (!valid) return;
    submit({
      action: "settings",
      settings:
        section === "writing"
          ? settings
          : { ...settings, coverPalette: palette },
      ...(connect
        ? { cloudflare: { account, token } }
        : !pictures && pictureCovers
          ? { cloudflare: null }
          : {}),
      ...(!design &&
        publishing &&
        mode === "agent" &&
        dispatch !== !!writerDispatch && {
          notifyRepository: dispatch
            ? {
                installationId: publishing.installationId,
                repositoryId: publishing.repositoryId,
                fullName: publishing.fullName,
              }
            : null,
        }),
    });
  }
  return (
    <Modal
      title={design ? "Website design" : "Writing settings"}
      close={close}
      pending={pending}
    >
      <p className="text-sm text-muted-foreground">
        Changes apply to future drafts. Articles in progress keep their original
        settings.
      </p>
      <fieldset className="grid gap-4" disabled={pending}>
        {!design && (
          <>
            <div className="flex items-center justify-between gap-2">
              <h3>Generation mode</h3>
              <Choice
                title="Generation mode"
                options={[...modes]}
                value={mode}
                choose={(mode) => set({ ...settings, mode })}
              />
            </div>
            <p className="text-sm text-muted-foreground">{hints[mode]}</p>
            {mode === "agent" && (
              <div className="grid grid-cols-2 gap-3">
                {roles.map((role) => (
                  <Label key={role} className="capitalize">
                    <Checkbox
                      checked={delegate.includes(role)}
                      onCheckedChange={(v) =>
                        set({
                          ...settings,
                          delegate: v
                            ? [...delegate, role]
                            : delegate.filter((r) => r !== role),
                        })
                      }
                    />
                    {role}
                  </Label>
                ))}
              </div>
            )}
            {mode === "agent" && publishing && (
              <div className="grid gap-2">
                <Label>
                  <Checkbox checked={dispatch} onCheckedChange={notify} />
                  Notify the writer in {publishing.fullName}
                </Label>
                <p className="text-sm text-muted-foreground">
                  Sends project and task IDs to the seo-writer-task workflow.
                  GitHub Actions usage may apply. CLI polling works without
                  this.
                </p>
              </div>
            )}
            <div className="grid gap-4 border-t pt-5">
              {options.map(([key, label]) => (
                <Label key={key}>
                  <Checkbox
                    checked={settings[key]}
                    onCheckedChange={(v) => set({ ...settings, [key]: v })}
                  />
                  {label}
                </Label>
              ))}
              <p className="text-sm text-muted-foreground">
                {settings.requireSources
                  ? `At least two external pages${strictMinimumFacts ? " and " + strictMinimumFacts + " verified facts" : ""}, with a citation in the article.`
                  : "At least one external page and four verified facts. Missing citations produce a warning."}
              </p>
            </div>
          </>
        )}
        {section !== "writing" && (
          <>
            <div className={design ? "grid gap-3" : "grid gap-3 border-t pt-5"}>
              <h3>Cover art</h3>
              <Label htmlFor={id + "-cover"}>Cover instructions</Label>
              <Textarea
                id={id + "-cover"}
                rows={2}
                placeholder="Use the site’s visual style"
                maxLength={3000}
                value={settings.coverBrief ?? ""}
                onChange={(e) =>
                  set({ ...settings, coverBrief: e.target.value })
                }
              />
              <Label htmlFor={id + "-colors"}>Custom cover colors</Label>
              <Input
                id={id + "-colors"}
                value={colors}
                onChange={(e) => setColors(e.target.value)}
                placeholder="Use the detected palette"
                aria-invalid={!!colors.trim() && !palette}
              />
              <p className="text-sm text-muted-foreground">
                Optional. Enter six hex colors for the background, ink, accent,
                shadows, secondary objects and paper.
              </p>
              {palette && (
                <div className="flex gap-1">
                  {swatches.map((key) => (
                    <span
                      key={key}
                      title={key}
                      className="h-6 flex-1 rounded-md border"
                      style={{ backgroundColor: palette[key] }}
                    />
                  ))}
                </div>
              )}
              <Label>
                <Checkbox checked={pictures} onCheckedChange={enablePictures} />
                Generate picture covers with Cloudflare Workers AI
              </Label>
              {pictures && (
                <div className="grid gap-2">
                  <p className="text-sm text-muted-foreground">
                    FLUX uses your Cloudflare credits. Custom cover instructions
                    or colors take priority and use vector drawings. If
                    generation fails, the writer draws the cover.
                  </p>
                  <Label htmlFor={id + "-account"}>Cloudflare account ID</Label>
                  <Input
                    id={id + "-account"}
                    autoComplete="off"
                    value={account}
                    maxLength={32}
                    onChange={(e) => setAccount(e.target.value)}
                    placeholder={
                      pictureCovers
                        ? "Connected · enter to replace"
                        : "32 characters"
                    }
                  />
                  <Label htmlFor={id + "-token"}>Workers AI token</Label>
                  <Input
                    id={id + "-token"}
                    autoComplete="new-password"
                    type="password"
                    value={token}
                    maxLength={512}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder={
                      pictureCovers
                        ? "Leave both fields blank to keep the token"
                        : "API token"
                    }
                  />
                </div>
              )}
              {!pictures && pictureCovers && (
                <p className="text-sm text-muted-foreground">
                  Saving removes this project’s Cloudflare credentials.
                </p>
              )}
            </div>
            <div className="grid gap-3 border-t pt-5">
              <div className="flex items-center justify-between">
                <h3>Inline figures</h3>
                <Choice
                  title="Maximum inline figures"
                  options={[1, 2, 3, 4].map((value) => ({
                    value,
                    label: "Up to " + value,
                  }))}
                  value={
                    settings.maxFigures ??
                    (settings.figureBrief?.trim() ? 3 : 2)
                  }
                  choose={(maxFigures) => set({ ...settings, maxFigures })}
                />
              </div>
              <Label htmlFor={id + "-diagram"}>Diagram instructions</Label>
              <Textarea
                id={id + "-diagram"}
                rows={2}
                value={settings.figureBrief ?? ""}
                placeholder="Let the writer choose diagrams and charts"
                maxLength={4000}
                onChange={(e) =>
                  set({ ...settings, figureBrief: e.target.value })
                }
              />
            </div>
          </>
        )}
      </fieldset>
      <p className="text-sm text-muted-foreground">
        Automatic and manual drafts can use your DataForSEO and AI credits.
      </p>
      {error && <p role="alert">{error}</p>}
      <Button
        disabled={pending || !valid || (mode === "agent" && !delegate.length)}
        onClick={save}
      >
        {pending
          ? "Saving…"
          : design
            ? "Save design settings"
            : "Save writing settings"}
      </Button>
    </Modal>
  );
}

type Page = ArticleDashboard["pages"][number];

function Target({
  pages,
  choice,
  select,
}: {
  pages: Page[];
  choice: Page | null;
  select: (page: Page | null) => void;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>Page to improve</Label>
      <Combobox<Page>
        items={pages}
        itemToStringLabel={(p) => p.title + " " + p.url}
        value={choice}
        onValueChange={select}
        autoHighlight
      >
        <ComboboxTrigger
          id={id}
          render={<Button variant="outline" type="button" />}
          className="w-full min-w-0 gap-2"
        >
          <span className="flex-1 truncate text-left">
            {choice?.title || choice?.url || "Select a scanned page"}
          </span>
        </ComboboxTrigger>
        <ComboboxContent className="min-w-0 shadow-xl">
          <ComboboxInput
            aria-label="Search scanned pages"
            placeholder="Search by title or URL"
            showTrigger={false}
          />
          <ComboboxEmpty>No matching pages</ComboboxEmpty>
          <ComboboxList>
            {(p: Page) => (
              <ComboboxItem
                key={p.url}
                value={p}
                className="cursor-pointer py-2"
              >
                <span className="grid min-w-0 gap-1 wrap-anywhere">
                  <span>{p.title}</span>
                  <span className="text-xs text-muted-foreground">{p.url}</span>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {choice && <p className="text-xs text-muted-foreground">{choice.url}</p>}
    </div>
  );
}

export function active(a: ArticleSummary) {
  return !["parked", "cancelled", "completed"].includes(a.status);
}

export function CheckNext({
  action,
  item,
  disabledTypes,
  ...controls
}: Controls & {
  action: "check" | "write-now";
  item: ContentItem;
  disabledTypes?: string[];
}) {
  const [next] = useState(item);
  const [format, chooseFormat] = useState<PageFormat | "auto">(
    next.format ?? "auto",
  );
  const writeNow = action === "write-now";
  return (
    <Confirm
      {...controls}
      title={writeNow ? "Write now" : "Check next idea"}
      disabled={formatDisabled(format, disabledTypes)}
      command={
        writeNow
          ? { action, ideaId: next.id, ...(format !== "auto" && { format }) }
          : format === "auto"
            ? { action }
            : { action, ideaId: next.id, format }
      }
      detail={
        writeNow
          ? "Research and draft this topic now. Only this run skips quiet days, weekly limits and the usual spacing between drafts. All other checks and your approval and publishing settings still apply. DataForSEO and AI charges may apply."
          : "If the next idea qualifies, this check automatically researches search results and creates a draft. DataForSEO and AI charges may apply. Weekly limits and quiet days still apply."
      }
    >
      <p className="font-medium wrap-anywhere">{next.title}</p>
      {next.destination && (
        <p className="text-sm wrap-anywhere">
          Update existing page · {next.destination}
        </p>
      )}
      <FormatChoice
        format={format}
        chooseFormat={chooseFormat}
        disabledTypes={disabledTypes}
      />
    </Confirm>
  );
}

export function ArticleStart({
  item,
  dashboard,
  disabledTypes,
  show,
  pending,
  error,
  submit,
}: ArticleActions & {
  item: ContentItem;
  dashboard: ArticleDashboard;
  disabledTypes?: string[];
  show: (id: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(item.destination ?? null);
  const [format, chooseFormat] = useState<PageFormat | "auto">(
    item.format ?? "auto",
  );
  const [confirm, ask] = useState(false);
  const { articles, pages, editable, settings } = dashboard;
  const last = articles.find((a) => a.ideaId === item.id);
  const published = articles.find(
    (a) => a.ideaId === item.id && a.liveStatus === "live" && !a.superseded,
  );
  const liveUrl = published?.stats?.url;
  const current = articles.find(active);
  const target = item.improvement?.url ?? url;
  const choice = pages.find((p) => p.url === target) ?? null;
  const edit = !!item.improvement || item.status === "approved" || !!choice;
  const allowed =
    editable &&
    !item.blocked &&
    !current &&
    ["approved", "scheduled", "review"].includes(item.status) &&
    (!edit || !!item.improvement || pages.length > 0);
  if (!last && !allowed) return null;
  const title = edit
    ? "Draft page update"
    : last
      ? "Create another draft"
      : "Create draft";
  return (
    <section className="grid min-w-0 gap-3 border-y py-4">
      {last && (
        <Button variant="outline" onClick={() => show(last.id)}>
          <BookOpen />
          {active(last) ? "Open current article" : "Open latest article"}
        </Button>
      )}
      {liveUrl && /^https?:\/\//i.test(liveUrl) && (
        <a
          className={buttonVariants({ variant: "outline" })}
          href={liveUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          <ArrowUpRight /> View live page
        </a>
      )}
      {allowed && (
        <>
          {item.improvement && !choice && (
            <p className="text-chart-4">
              The target page is missing from the latest scan.
            </p>
          )}
          {!item.improvement && pages.length > 0 && (
            <Target
              pages={pages}
              choice={choice}
              select={(p) => setUrl(p?.url ?? null)}
            />
          )}
          {!item.improvement &&
            item.status !== "approved" &&
            (choice ? (
              <Button
                variant="link"
                className="w-fit px-0"
                onClick={() => setUrl(null)}
              >
                Write a new page instead
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">
                Leave the page empty for a new article.
              </p>
            ))}
          <FormatChoice
            format={format}
            chooseFormat={chooseFormat}
            disabledTypes={disabledTypes}
          />
          <Button
            disabled={
              pending ||
              (edit && !choice) ||
              formatDisabled(format, disabledTypes)
            }
            onClick={() => ask(true)}
          >
            <FilePenLine />
            {title}
          </Button>
          {confirm && (
            <Confirm
              pending={pending}
              error={error}
              close={() => ask(false)}
              title={title}
              submit={submit}
              command={{
                action: "start",
                ideaId: item.id,
                target: choice?.url ?? null,
                ...(format !== "auto" && { format }),
              }}
              detail={[
                format === "auto"
                  ? "The writer will select a page format."
                  : "Page format · " + formatNames[format] + ".",
                "Research and drafting can use your DataForSEO and AI credits.",
                hints[settings.mode],
                dashboard.publishing?.mode === "merge"
                  ? "After approval and a successful build, GitHub may merge and deploy this article automatically."
                  : dashboard.publishing?.mode === "request"
                    ? "After approval and a successful build, Neatseo opens a pull request for review."
                    : "GitHub publication requires a separate decision.",
              ].join(" ")}
            />
          )}
        </>
      )}
    </section>
  );
}
