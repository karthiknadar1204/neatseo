import {
  contentCommand,
  formatDisabled,
  pageFormats,
  type PageFormat,
  maxScheduledMerges,
  type ContentCommand,
  type DiscoveryCommand,
  type Improvement,
  type ArticleCommand,
  type PageTemplateCommand,
  type PublishingSettings,
  type ContentDashboard,
} from "@repo/contracts";
import { GitBranch } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { setupPath } from "../../start/paths";
import { Modal } from "../modal";
import { time } from "../providers/format";
import { Choice } from "../search/keywords/market";
import { Facts } from "../search/research/history";
import { weekdays } from "./calendar";
import { formatNames } from "./templates/labels";

export type Controls = {
  pending: boolean;
  error: string;
  submit: (command: ContentCommand) => void;
  close: () => void;
};

export function Confirm<
  C extends
    | ContentCommand
    | DiscoveryCommand
    | ArticleCommand
    | PageTemplateCommand
    | Pick<Improvement, "id" | "fingerprint">,
>({
  title,
  detail,
  command,
  children,
  disabled,
  submit,
  error,
  pending,
  close,
}: Omit<Controls, "submit"> & {
  submit: (command: C) => void;
  title: string;
  detail: string;
  command: C;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Modal title={title} pending={pending} close={close} confirmation>
      <DialogDescription>{detail}</DialogDescription>
      {children}
      {error && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={pending || disabled}
          variant={
            "action" in command &&
            ["cancel", "dismiss", "discard"].includes(command.action)
              ? "destructive"
              : "default"
          }
          onClick={() => submit(command)}
        >
          {pending ? "Saving…" : title}
        </Button>
      </div>
    </Modal>
  );
}

export function PauseAutomation(props: Controls) {
  return (
    <Confirm
      {...props}
      title="Pause automation"
      command={{ action: "pause" }}
      detail="Pause new drafts, recurring research and scheduled ranking checks. Saved settings stay in place. Work already in progress may still finish."
    />
  );
}

export function FormatChoice({
  format,
  chooseFormat,
  disabledTypes,
}: {
  format: PageFormat | "auto";
  chooseFormat: (value: PageFormat | "auto") => void;
  disabledTypes?: string[];
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium">Page format</span>
      <Choice<PageFormat | "auto">
        title="Page format"
        value={format}
        choose={chooseFormat}
        options={[
          { value: "auto", label: "Automatic" },
          ...pageFormats.map((value) => {
            const disabled = formatDisabled(value, disabledTypes);
            return {
              value,
              label: formatNames[value] + (disabled ? " (off)" : ""),
              disabled,
            };
          }),
        ]}
      />
    </div>
  );
}

export function Suggest({
  close,
  pending,
  error,
  submit,
  disabledTypes,
}: Controls & { disabledTypes?: string[] }) {
  const [keyword, edit] = useState("");
  const [format, chooseFormat] = useState<PageFormat | "auto">("auto");
  const [id] = useState(() => crypto.randomUUID());
  const command = contentCommand.safeParse({
    action: "suggest",
    id,
    keyword: keyword.trim(),
    ...(format !== "auto" && { format }),
  });
  return (
    <Modal title="Suggest a topic" pending={pending} close={close}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (command.success) submit(command.data);
        }}
      >
        <p>
          Suggest a topic for the queue. Neatseo checks whether an existing page
          already covers it.
        </p>
        <Label className="grid gap-2">
          Topic
          <Input
            value={keyword}
            disabled={pending}
            onChange={(e) => edit(e.target.value)}
            placeholder="What should the article cover?"
            required
            maxLength={120}
          />
        </Label>
        <FormatChoice
          format={format}
          chooseFormat={chooseFormat}
          disabledTypes={disabledTypes}
        />
        {format === "comparison" && (
          <p className="text-sm text-muted-foreground">
            Name the options and the decision a buyer needs to make. Comparisons
            need evidence for both sides.
          </p>
        )}
        {format === "audience" && (
          <p className="text-sm text-muted-foreground">
            Describe who the page is for and what they need to do. Each audience
            page needs a distinct task and supporting evidence.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Your providers may charge for checking audience fit and search demand.
          Topics with unknown demand may need your approval.
        </p>
        {error && <p role="alert">{error}</p>}
        <Button
          type="submit"
          disabled={
            pending || !command.success || formatDisabled(format, disabledTypes)
          }
        >
          {pending ? "Submitting…" : "Check topic"}
        </Button>
      </form>
    </Modal>
  );
}

type SavePublishing = (
  command: Extract<ArticleCommand, { action: "publishing" }>,
) => void;

export function Publishing({
  settings,
  topics,
  pending,
  error,
  save,
}: Pick<Controls, "pending" | "error"> & {
  settings: PublishingSettings | null;
  topics?: ContentDashboard["items"];
  save: SavePublishing;
}) {
  const params = useSearchParams();
  const [mode, choose] = useState<PublishingSettings["mode"]>(
    settings?.mode ?? "manual",
  );
  const [review, ask] = useState(false);
  const [selected, select] = useState(settings?.mergeIdeaIds ?? []);
  if (!settings)
    return (
      <p className="text-muted-foreground">
        Connect and verify a repository with GitHub write access to enable
        publishing.{" "}
        <Link
          className="underline underline-offset-4"
          href={setupPath(
            {
              workspaceId: params.get("workspace") ?? "",
              projectId: params.get("project") ?? "",
            },
            "github",
          )}
        >
          Repository settings
        </Link>
      </p>
    );
  const { fullName, repositoryId, installationId, branch } = settings;
  const limited = mode === "request" && selected.length > 0;
  const saved = settings.mergeIdeaIds ?? [];
  const changed =
    mode !== settings.mode ||
    (mode === "request" &&
      (selected.length !== saved.length ||
        selected.some((id) => !saved.includes(id))));
  const eligible =
    topics?.filter(
      (item) => item.status === "approved" && !item.blocked && item.expectedAt,
    ) ?? [];
  const title = (id: string) => topics?.find((item) => item.id === id)?.title;
  const approval = limited
    ? "Allow selected merges"
    : mode === "merge"
      ? "Enable auto-merge"
      : saved.length
        ? "Require review for all"
        : "Enable pull requests";
  const command = {
    action: "publishing",
    repositoryId,
    installationId,
    branch,
    mode,
    ...(limited && { mergeIdeaIds: selected }),
  } as const;
  const merge = mode === "merge";
  return (
    <>
      <div className="grid gap-2">
        <h3 className="font-medium">GitHub repository</h3>
        <p className="flex items-start gap-2 text-muted-foreground wrap-anywhere">
          <GitBranch className="mt-0.5 size-4 shrink-0" />
          <span>
            {fullName} · {branch}
          </span>
        </p>
      </div>
      <fieldset className="grid min-w-0 gap-3 border-t pt-4" disabled={pending}>
        <h3 className="font-medium">After approval and a successful build</h3>
        <Choice
          title="GitHub publishing"
          options={[
            { value: "manual", label: "Publish manually" },
            { value: "request", label: "Open a pull request" },
            { value: "merge", label: "Open and merge automatically" },
          ]}
          value={mode}
          choose={choose}
        />
        <p className="text-muted-foreground">
          {mode === "manual"
            ? "Choose when to create a pull request from each article preview."
            : merge
              ? "Neatseo opens a pull request and can deploy the website without another confirmation once GitHub permits the merge."
              : limited
                ? "Only selected articles may merge automatically."
                : "You decide when to merge each pull request."}
        </p>
        {mode === "request" && (saved.length > 0 || eligible.length > 0) && (
          <div className="grid gap-3 rounded-lg border p-3">
            <div>
              <p className="font-medium">One-time auto-merge</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Selected drafts can pass editorial review and merge without a
                manual approval. Editorial, build and GitHub checks still apply.
                All other pull requests wait for you.
              </p>
            </div>
            {saved.length ? (
              <>
                {saved.map((id) => (
                  <p key={id} className="text-sm">
                    {title(id) ?? "Scheduled article"} ·{" "}
                    {selected.length ? "Enabled" : "Will be revoked"}
                  </p>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => select(selected.length ? [] : saved)}
                >
                  {selected.length
                    ? "Remove auto-merge permissions"
                    : "Undo removal"}
                </Button>
              </>
            ) : (
              eligible.slice(0, maxScheduledMerges).map((item) => (
                <Label key={item.id} className="items-start gap-3">
                  <Checkbox
                    checked={selected.includes(item.id)}
                    onCheckedChange={(checked) =>
                      select((ids) =>
                        checked
                          ? [...ids, item.id]
                          : ids.filter((id) => id !== item.id),
                      )
                    }
                  />
                  <span className="grid min-w-0 gap-1 leading-snug">
                    {item.title}
                    <span className="text-xs font-normal text-muted-foreground">
                      {item.expectedAt && time(item.expectedAt)}
                    </span>
                  </span>
                </Label>
              ))
            )}
          </div>
        )}
        {mode !== "manual" && (
          <p className="text-muted-foreground">
            Applies when approved builds finish, including builds in progress
            and automatically approved articles. Completed previews stay
            unchanged.
          </p>
        )}
        {settings.mode !== "manual" && mode !== settings.mode && (
          <p className="text-muted-foreground">
            Changing modes stops the previous automation. Its open requests stay
            open for manual review. Per-article choices stay in effect.
          </p>
        )}
        {!review && error && <p role="alert">{error}</p>}
        <Button
          disabled={pending || !changed}
          onClick={() => (mode === "manual" ? save(command) : ask(true))}
        >
          {pending ? "Saving…" : "Save publishing settings"}
        </Button>
      </fieldset>
      {review && (
        <Confirm
          title={approval}
          detail={[
            `When an approved build succeeds, including one already in progress, Neatseo will push a branch to ${fullName} and open a pull request into ${branch}.`,
            "Branch repairs may use provider credits.",
            limited
              ? "Allow automatic editorial approval and deployment after all checks pass for these scheduled articles only. " +
                selected.map(title).join(" · ") +
                ". Later pull requests require your review."
              : merge
                ? "GitHub must allow the merge. Failures also present on the original branch may be ignored. Merging can deploy your website without another confirmation."
                : "You decide when to merge.",
          ].join(" ")}
          command={command}
          submit={save}
          pending={pending}
          error={error}
          close={() => ask(false)}
        />
      )}
    </>
  );
}

export function Automation({
  publishing,
  save,
  ...controls
}: Controls & {
  data: ContentDashboard;
  publishing: PublishingSettings | null | undefined;
  save: SavePublishing;
}) {
  const { pending, error, close } = controls;
  const schedule = <Schedule {...controls} publishing={publishing?.mode} />;
  return (
    <Modal title="Content automation" pending={pending} close={close}>
      {publishing === undefined ? (
        schedule
      ) : (
        <Tabs defaultValue="schedule" className="gap-5">
          <TabsList aria-label="Automation settings">
            <TabsTrigger value="schedule">Schedule</TabsTrigger>
            <TabsTrigger value="publishing">Publishing</TabsTrigger>
          </TabsList>
          <TabsContent value="schedule" className="grid gap-5" keepMounted>
            {schedule}
          </TabsContent>
          <TabsContent value="publishing" className="grid min-w-0 gap-5">
            <Publishing
              key={JSON.stringify(publishing)}
              settings={publishing}
              topics={controls.data.items}
              save={save}
              pending={pending}
              error={error}
            />
          </TabsContent>
        </Tabs>
      )}
    </Modal>
  );
}

export function Schedule({
  data,
  publishing,
  pending,
  error,
  submit,
}: Controls & {
  data: ContentDashboard;
  publishing: PublishingSettings["mode"] | undefined;
}) {
  const { schedule, canManage } = data;
  const query = useSearchParams();
  const [enabled, enable] = useState(schedule.enabled);
  const [improvements, include] = useState(schedule.cycle.improvements);
  const [refill, replenish] = useState(schedule.refill);
  const [pace, setPace] = useState(String(schedule.articlesPerWeek));
  const [days, setDays] = useState(schedule.quietDays);
  const [review, confirm] = useState(false);
  const command = contentCommand.safeParse({
    action: "settings",
    enabled,
    improvements,
    refill,
    quietDays: days,
    articlesPerWeek: Number(pace),
  });
  return (
    <>
      <div className="grid gap-3">
        <Facts
          rows={[
            ["Current pace", schedule.quota + " per week"],
            ["Starts this week", schedule.usedThisWeek],
            ["Available ideas", data.counts.available],
            [
              "Next check",
              schedule.nextCheck && time(schedule.nextCheck),
              "The next check appears when scheduling is active and a start is due.",
            ],
            [
              "Research check",
              schedule.replenishment.state === "due"
                ? "Due now"
                : schedule.replenishment.nextAt &&
                  time(schedule.replenishment.nextAt),
              schedule.replenishment.reason,
            ],
            [
              "Last resumed",
              schedule.resumedAt && time(schedule.resumedAt),
              "Automation has never been resumed after a pause.",
            ],
          ]}
        />
        {schedule.usageNote && (
          <p className="text-sm text-muted-foreground">{schedule.usageNote}</p>
        )}
        {schedule.pauseReason && (
          <p>
            {schedule.pauseReason}
            {schedule.pausedAt && " · " + time(schedule.pausedAt)}
          </p>
        )}
        {!schedule.pauseReason &&
          !schedule.blockers.includes(schedule.cycle.reason) && (
            <p>{schedule.cycle.reason}</p>
          )}
        {schedule.reason && schedule.reason !== schedule.cycle.reason && (
          <p className="text-muted-foreground">{schedule.reason}</p>
        )}
        {schedule.blockers.length > 0 && (
          <div className="grid gap-2">
            <ul className="grid list-inside list-disc gap-1 text-sm text-chart-4">
              {schedule.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
            <Link
              className="w-fit underline underline-offset-4"
              prefetch={false}
              href={setupPath({
                workspaceId: query.get("workspace") ?? "",
                projectId: query.get("project") ?? "",
              })}
            >
              Review setup
            </Link>
          </div>
        )}
      </div>
      <fieldset
        disabled={pending || !canManage}
        className="grid gap-4 border-t pt-5"
      >
        <Label className="flex items-center gap-2">
          <Checkbox checked={enabled} onCheckedChange={enable} /> Automatically
          schedule articles
        </Label>
        <p className="-mt-2 text-sm text-muted-foreground">
          Each eligible start automatically researches search results and
          prepares a draft using your DataForSEO and AI credits. Your editorial
          and publishing settings determine what happens next.
        </p>
        <Label className="flex items-center gap-2">
          <Checkbox checked={refill} onCheckedChange={replenish} /> Refill the
          queue with recurring research
        </Label>
        <p className="-mt-2 text-sm text-muted-foreground">
          This also updates the schedule in Topic research. You can refill the
          queue without scheduling articles. Pausing automation stops both.
        </p>
        <Label className="flex items-center gap-2">
          <Checkbox checked={improvements} onCheckedChange={include} /> Include
          existing page improvements
        </Label>
        <p className="-mt-2 text-sm text-muted-foreground">
          When scheduling is on, eligible page updates and internal links can
          enter the queue automatically. They follow the same review and GitHub
          settings as new articles.
        </p>
        <Label className="flex items-center justify-between gap-3">
          Articles per week
          <Input
            type="number"
            min={1}
            max={7}
            required
            className="w-20"
            value={pace}
            onChange={(e) => setPace(e.target.value)}
          />
        </Label>
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-medium">Quiet weekdays</legend>
          <div className="grid grid-cols-7 gap-1">
            {weekdays.map((name, i) => {
              const day = (i + 1) % 7;
              const quiet = days.includes(day);
              return (
                <Button
                  key={name}
                  variant={quiet ? "secondary" : "outline"}
                  aria-pressed={quiet}
                  aria-label={name}
                  size="sm"
                  className="px-0 text-xs aria-pressed:border-chart-4/50 aria-pressed:text-chart-4"
                  onClick={() =>
                    setDays(
                      quiet ? days.filter((d) => d !== day) : [...days, day],
                    )
                  }
                >
                  {name}
                </Button>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            Skip starts on selected days in{" "}
            {schedule.timeZone === "UTC"
              ? "UTC"
              : "either UTC or " + schedule.timeZone}
            . Keep at least one day available.
          </p>
        </fieldset>
      </fieldset>
      {!review && error && <p role="alert">{error}</p>}
      {canManage && (
        <Button
          disabled={pending || !command.success}
          onClick={() => {
            if (!command.success) return;
            if (enabled || refill) confirm(true);
            else submit(command.data);
          }}
        >
          {pending ? "Saving…" : "Save automation"}
        </Button>
      )}
      {review && command.success && (
        <Confirm
          command={command.data}
          title="Confirm schedule"
          detail={[
            enabled
              ? "Automatic scheduling may charge DataForSEO for search results and your AI provider for topic checks, research, planning, writing and illustrations."
              : "Automatic scheduling will be off.",
            refill
              ? "Recurring research can incur AI and DataForSEO charges."
              : "Recurring research will be off.",
            enabled &&
              improvements &&
              "Eligible existing pages may be updated, including links from related pages.",
            enabled &&
              publishing === "merge" &&
              "GitHub may automatically merge and deploy approved changes.",
            enabled &&
              publishing === "request" &&
              "Approved changes may open GitHub pull requests automatically.",
            schedule.paused &&
              "The schedule will remain paused until you resume.",
          ]
            .filter(Boolean)
            .join(" ")}
          pending={pending}
          error={error}
          close={() => confirm(false)}
          submit={submit}
        />
      )}
    </>
  );
}
