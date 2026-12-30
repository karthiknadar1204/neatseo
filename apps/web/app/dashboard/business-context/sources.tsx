import {
  contextProvider,
  contextSourceScope,
  supplierLabels,
  type ModelRoute,
  type BusinessContext,
  type ContextProvider,
  type ContextSource,
  type ContextStatus,
} from "@repo/contracts";
import {
  ArrowRight,
  ArrowUpRight,
  CircleAlert,
  Pause,
  Plus,
  Play,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { Connect, ReadIssues, permissions } from "./connect";
import {
  Empty,
  OriginIcon,
  OriginLink,
  type ContextActions,
  navigate,
  providerNames,
  stamp,
} from "./shared";

const providers = contextProvider.options;
const readLabels = {
  full: "Full read",
  incremental: "Changes only",
  unchanged: "No changes",
} satisfies Record<NonNullable<ContextSource["lastRead"]>, string>;
const labels = {
  current: "Current",
  syncing: "Syncing",
  partial: "Partial",
  paused: "Paused",
  retry: "Retry scheduled",
  reconnect: "Reconnect required",
} satisfies Record<ContextStatus, string>;

function SourceState({ status }: { status: ContextStatus }) {
  const tone =
    status === "current"
      ? "bg-primary/10 text-primary"
      : status === "paused"
        ? "text-muted-foreground"
        : status === "syncing"
          ? "bg-chart-3/10 text-chart-3"
          : "bg-chart-4/10 text-chart-4";
  return (
    <Badge variant="secondary" className={tone}>
      {status === "syncing" && <RefreshCw className="animate-spin" />}
      {labels[status]}
    </Badge>
  );
}

function SourceControls({
  source,
  actions,
  reconnect,
}: {
  source: ContextSource;
  actions: ContextActions;
  reconnect?: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { id, status } = source;
  const paused = status === "paused";
  const reconnecting = status === "reconnect";
  const busy = actions.pending || status === "syncing";
  const [elapsed, setElapsed] = useState<number>();
  const { retryUntil } = source;
  const waiting = retryUntil !== undefined && retryUntil !== elapsed;
  useEffect(() => {
    if (!retryUntil) return;
    const timer = window.setTimeout(
      () => setElapsed(retryUntil),
      retryUntil - Date.now(),
    );
    return () => window.clearTimeout(timer);
  }, [retryUntil]);
  function dismiss() {
    actions.clear();
    setConfirm(false);
  }
  return (
    <div className="flex flex-wrap gap-2">
      {reconnecting ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !reconnect}
          onClick={reconnect}
        >
          {source.drive ? "Reconnect with Drive" : "Reconnect"} <ArrowUpRight />
        </Button>
      ) : (
        <>
          {!paused && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || waiting}
              onClick={() => actions.submit({ action: "sync", id })}
            >
              <RefreshCw />
              {waiting
                ? "Waiting for provider"
                : status === "retry" || status === "partial"
                  ? "Retry"
                  : "Sync now"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={actions.pending}
            onClick={() =>
              actions.submit({ action: paused ? "resume" : "pause", id })
            }
          >
            {paused ? (
              <>
                <Play />
                Resume
              </>
            ) : (
              <>
                <Pause />
                Pause
              </>
            )}
          </Button>
        </>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="text-muted-foreground"
        disabled={actions.pending}
        onClick={() => {
          actions.clear();
          setConfirm(true);
        }}
      >
        <Unplug />
        Disconnect
      </Button>
      {confirm && (
        <Modal
          title={"Disconnect " + providerNames[source.provider] + " source?"}
          confirmation
          pending={actions.pending}
          close={dismiss}
        >
          <p className="text-sm leading-relaxed text-muted-foreground">
            Remove this selection and its evidence from the project. Other
            sources will keep syncing.
            <strong className="mt-2 block text-foreground [overflow-wrap:anywhere]">
              {reconnecting ? (source.url ?? source.account) : source.title}
            </strong>
          </p>
          {actions.error && <p role="alert">{actions.error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={actions.pending}
              onClick={dismiss}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={actions.pending}
              onClick={() =>
                actions.submit({ action: "disconnect", id }, dismiss)
              }
            >
              Disconnect
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Processing({
  source,
  route,
  actions,
}: {
  source: ContextSource;
  route?: ModelRoute;
  actions: ContextActions;
}) {
  const [confirm, setConfirm] = useState(false);
  const active = source.ai;
  const supportsDiscussions = source.provider === "notion" || source.comments;
  const [discussions, setDiscussions] = useState(false);
  const selected =
    route &&
    active?.supplier === route.supplier &&
    active.model === route.model;
  const latest = source.analysis;
  const blocked =
    source.status === "paused" ||
    source.status === "reconnect" ||
    source.status === "syncing";
  function dismiss() {
    actions.clear();
    setConfirm(false);
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs @lg:ml-7">
      <p className="min-w-0 flex-1 basis-44 text-muted-foreground">
        {active ? (
          <>
            <span className="text-foreground">AI fact extraction</span> ·{" "}
            {supplierLabels[active.supplier]} · {active.model}
            {supportsDiscussions && (
              <span className="block">
                {source.discussions ? "Text and discussions" : "Text only"}
              </span>
            )}
            {!selected && (
              <span className="block text-chart-4">
                The project model changed. Check access before continuing.
              </span>
            )}
            {latest && (
              <span className="block">
                {latest.status === "unresolved"
                  ? "Provider response unknown. Automatic retries are on hold."
                  : latest.status === "partial"
                    ? "Some suggestions need your attention in Review."
                    : "Analysis · " + latest.status}
                {latest.pending > 0 && " · " + latest.pending + " remaining"}
              </span>
            )}
          </>
        ) : route ? (
          "AI fact extraction is off. Sync still works."
        ) : (
          "AI fact extraction is off. Connect a model to enable it."
        )}
      </p>
      {active && (
        <Button
          variant="ghost"
          size="sm"
          disabled={actions.pending}
          onClick={() =>
            actions.submit({ action: "processing", id: source.id, route: null })
          }
        >
          Turn off AI
        </Button>
      )}
      {route && (!selected || supportsDiscussions) && (
        <Button
          size="sm"
          variant="outline"
          disabled={actions.pending || blocked}
          onClick={() => {
            actions.clear();
            setDiscussions(!!selected && !!source.discussions);
            setConfirm(true);
          }}
        >
          {selected ? "AI settings" : active ? "Review model" : "Set up AI"}
        </Button>
      )}
      {confirm && route && (
        <Modal
          confirmation
          pending={actions.pending}
          close={dismiss}
          title={selected ? "AI settings" : "Allow AI fact extraction?"}
        >
          <div className="grid gap-3 text-sm leading-relaxed">
            <p className="font-medium wrap-anywhere">{source.title}</p>
            <p>
              Neatseo can send selected passages from this source to{" "}
              <strong>
                {supplierLabels[route.supplier]} · {route.model}
              </strong>{" "}
              to find and compare claims. This applies to future changes while
              access stays on.
            </p>
            {supportsDiscussions && (
              <div className="grid gap-2 rounded-lg border p-3">
                <Label className="cursor-pointer items-start">
                  <Checkbox
                    checked={discussions}
                    onCheckedChange={setDiscussions}
                  />
                  Include comments and replies
                </Label>
                <p className="pl-6 text-xs text-muted-foreground">
                  Send discussions to the selected model to suggest business
                  updates. You decide which wording to approve in Review.
                  {source.discussions &&
                    !discussions &&
                    " Turning this off removes these suggestions and their support for approved wording."}
                </p>
              </div>
            )}
            <p>
              Your provider may charge your project key. Public wording requires
              a separate decision in Review.
            </p>
            {actions.error && <p role="alert">{actions.error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                disabled={actions.pending}
                onClick={dismiss}
              >
                Cancel
              </Button>
              <Button
                disabled={
                  actions.pending ||
                  blocked ||
                  (!!selected && discussions === !!source.discussions)
                }
                onClick={() =>
                  actions.submit(
                    {
                      action: "processing",
                      id: source.id,
                      route,
                      ...(discussions && { discussions }),
                    },
                    dismiss,
                  )
                }
              >
                {selected ? "Save settings" : "Allow extraction"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Source({
  route,
  source,
  actions,
  authorize,
}: {
  source: ContextSource;
  actions: ContextActions;
  route?: ModelRoute;
  authorize?: (provider: ContextProvider) => void;
}) {
  const provider = contextProvider.safeParse(source.provider).data;
  return (
    <article
      tabIndex={-1}
      id={"source-" + source.id}
      className="grid min-w-0 gap-4 scroll-mt-24 p-5 target:bg-primary/5 focus:bg-primary/5"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground">
          <OriginIcon provider={source.provider} />
        </span>
        <div className="min-w-0 flex-1 basis-44">
          <h3>
            <OriginLink url={source.url}>{source.title}</OriginLink>
          </h3>
          <p className="text-xs text-muted-foreground">
            {[
              providerNames[source.provider],
              source.account,
              contextSourceScope(source),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <SourceState status={source.status} />
        <Button
          size="sm"
          variant="ghost"
          disabled={!source.count}
          onClick={() =>
            navigate(
              {
                tab: "knowledge",
                source: source.id,
                q: "",
                kind: "",
                product: "",
                market: "",
                status: "",
              },
              "push",
            )
          }
        >
          {source.count} {source.count === 1 ? "passage" : "passages"}
          <ArrowRight />
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 @lg:pl-7">
        <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
          <div>
            <dt className="text-muted-foreground">
              Last success
              {provider &&
                source.lastRead &&
                " · " + readLabels[source.lastRead]}
            </dt>
            <dd>{stamp(source.succeededAt)}</dd>
          </div>
          {source.reconciledAt && source.lastRead !== "full" && (
            <div>
              <dt className="text-muted-foreground">Last full read</dt>
              <dd>{stamp(source.reconciledAt)}</dd>
            </div>
          )}
          {source.attemptedAt &&
            (!source.succeededAt ||
              Date.parse(source.attemptedAt) >
                Date.parse(source.succeededAt)) && (
              <div>
                <dt className="text-muted-foreground">Last attempt</dt>
                <dd>{stamp(source.attemptedAt)}</dd>
              </div>
            )}
          {source.nextAt && (
            <div>
              <dt className="text-muted-foreground">
                {source.status === "retry" || source.status === "partial"
                  ? "Next retry"
                  : "Next check"}
              </dt>
              <dd>{stamp(source.nextAt)}</dd>
            </div>
          )}
        </dl>
        {provider && (
          <SourceControls
            source={source}
            actions={actions}
            reconnect={authorize ? () => authorize(provider) : undefined}
          />
        )}
      </div>
      {actions.errorSource === source.id && actions.error && (
        <p
          role="alert"
          className="flex items-start gap-2 text-sm text-chart-4 @lg:pl-7"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {actions.error}
        </p>
      )}
      {provider && (
        <Processing
          key={[
            source.id,
            route?.supplier,
            route?.model,
            source.ai?.supplier,
            source.ai?.model,
          ].join("-")}
          source={source}
          route={route}
          actions={actions}
        />
      )}
      {(source.error || !!source.issues?.length) && (
        <div className="flex items-start gap-2 text-[13px] text-chart-4 @lg:pl-7">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <div className="grid min-w-0 gap-1">
            {source.error && <p>{source.error}</p>}
            <ReadIssues
              issues={source.issues?.filter((issue) => issue !== source.error)}
            />
          </div>
        </div>
      )}
    </article>
  );
}

function AccessCard({
  provider,
  data,
  actions,
  project,
  authorize,
  ready,
  connecting,
}: {
  provider: ContextProvider;
  data: BusinessContext;
  actions: ContextActions;
  project: string;
  authorize: (
    provider: ContextProvider,
    drive: boolean,
    comments: boolean,
  ) => void;
  ready: boolean;
  connecting: ContextProvider | null;
}) {
  const [selected, select] = useState<string>();
  const [adding, add] = useState<ContextSource>();
  const [another, setAnother] = useState(false);
  const [trackChanges, setTrackChanges] = useState(false);
  const [comments, setComments] = useState(false);
  const busy = !!connecting || actions.pending;
  const name = providerNames[provider];
  const connections = data.sources.filter(
    (source) =>
      source.provider === provider && source.connectionId === source.id,
  );
  const saved = connections.find((s) => s.id === selected) ?? connections[0];
  const accounts = connections.map((s) => ({
    value: s.id,
    label: [s.account, s.title].filter(Boolean).join(" · "),
  }));
  const resume = data.pending === provider;
  const useSaved = saved && !another && !resume;
  return (
    <Card id={"connect-" + provider} className="min-w-0 gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2">
          <span className="rounded-md bg-muted p-2 text-primary">
            <OriginIcon provider={provider} />
          </span>
          {name}
        </h3>
        {saved && (
          <Badge variant="secondary" className="bg-chart-3/10 text-chart-3">
            Connected
          </Badge>
        )}
      </div>
      {useSaved ? (
        <div className="grid min-w-0 gap-1.5">
          {connections.length > 1 ? (
            <Select
              items={accounts}
              value={saved.id}
              onValueChange={(value) => value && select(value)}
            >
              <SelectTrigger
                className="w-full min-w-0"
                aria-label={name + " account"}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {accounts.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm">{saved.account || saved.title}</p>
          )}
          <p className="text-xs text-muted-foreground">
            {provider === "notion"
              ? "Shared pages, comments and replies"
              : saved.comments
                ? "Document text, comments and replies"
                : saved.drive
                  ? "Document text with Drive change tracking"
                  : "Document text only"}
          </p>
        </div>
      ) : (
        <>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {permissions[provider].description}
          </p>
          {provider === "google-docs" &&
            (data.driveAvailable || data.commentsAvailable) &&
            ready &&
            !data.pending && (
              <div className="grid gap-1.5 rounded-md bg-muted/40 p-2.5">
                {data.driveAvailable && (
                  <Label className="cursor-pointer gap-2 text-[13px] leading-snug">
                    <Checkbox
                      checked={trackChanges || comments}
                      aria-label="Track Drive changes"
                      onCheckedChange={setTrackChanges}
                      disabled={comments || busy}
                      aria-describedby="drive-scope"
                    />
                    Track Drive changes
                  </Label>
                )}
                {data.commentsAvailable && (
                  <Label className="cursor-pointer gap-2 text-[13px] leading-snug">
                    <Checkbox
                      checked={comments}
                      onCheckedChange={setComments}
                      disabled={busy}
                      aria-describedby="drive-scope"
                    />
                    Import comments and replies
                  </Label>
                )}
                <p
                  id="drive-scope"
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {comments
                    ? "Google requires read access across Drive. Neatseo imports only the Docs you select, including open discussions."
                    : trackChanges
                      ? "Requires read access to Drive file metadata. Only selected Docs are imported."
                      : "Optional. Leave off to import document text only."}
                </p>
              </div>
            )}
        </>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
        {useSaved ? (
          <Button
            size="sm"
            disabled={busy || !data.canConnect || !!data.pending}
            aria-label={"Add " + name + " links"}
            onClick={() => {
              actions.clear();
              add(saved);
            }}
          >
            <Plus /> Add links
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            aria-label={
              resume ? "Choose " + name + " links" : "Connect " + name
            }
            disabled={!ready || busy || !!(data.pending && !resume)}
            onClick={() => authorize(provider, trackChanges, comments)}
          >
            {!ready ? (
              "Setup required"
            ) : connecting === provider ? (
              "Connecting…"
            ) : resume ? (
              "Choose links"
            ) : (
              <>
                Connect <ArrowUpRight />
              </>
            )}
          </Button>
        )}
        {saved && ready && !data.pending && (
          <Button
            variant="link"
            size="sm"
            className="px-0 text-xs text-muted-foreground"
            disabled={busy}
            onClick={() => setAnother(!another)}
          >
            {another ? "Use saved account" : "Use another account"}
          </Button>
        )}
      </div>
      {adding && (
        <Connect
          project={project}
          provider={provider}
          sourceId={adding.connectionId}
          account={adding.account || adding.title}
          drive={!!adding.drive}
          comments={!!adding.comments}
          actions={actions}
          reconnect={[]}
          close={() => {
            actions.clear();
            add(undefined);
          }}
        />
      )}
    </Card>
  );
}

export function Sources({
  data,
  project,
  account,
  actions,
}: {
  data: BusinessContext;
  project: string;
  account: string;
  actions: ContextActions;
}) {
  const params = useSearchParams();
  const requested = params.get("connect");
  const target = params.get("location");
  const pending = data.pending;
  const [connecting, setConnecting] = useState<ContextProvider | null>(null);
  const auth = useMutation();
  const ready = (provider: ContextProvider) =>
    data.canConnect && data.providers?.includes(provider);
  function authorize(
    provider: ContextProvider,
    drive: boolean,
    withComments: boolean,
  ) {
    if (
      !ready(provider) ||
      auth.pending ||
      actions.pending ||
      (pending && pending !== provider)
    )
      return;
    if (pending === provider)
      return navigate(
        { connect: provider, connectionFailed: "", cancelled: "" },
        "replace",
      );
    setConnecting(provider);
    auth.run(async (send) => {
      const response = await send(
        actions.path + "/authorize/" + provider,
        "POST",
        provider === "google-docs" && withComments
          ? { drive: true, comments: true }
          : provider === "google-docs" && drive
            ? { drive: true }
            : {},
        {
          CONTEXT_UNAVAILABLE:
            "This connection is unavailable. Check the provider configuration and retry.",
        },
      );
      const result: { url: string } = await response.json();
      const url = new URL(result.url);
      if (url.protocol !== "https:")
        throw new Error("Couldn’t open the provider. Try again.");
      window.location.assign(url);
    });
  }
  useEffect(() => {
    if (target && !requested)
      document.getElementById("source-" + target)?.focus();
  }, [target, requested]);
  function dismiss() {
    actions.clear();
    navigate({ connect: "", connectionFailed: "", cancelled: "" }, "replace");
  }
  const external = data.sources.filter(
    (s) => contextProvider.safeParse(s.provider).success,
  );
  const local = data.sources.filter(
    (s) => !contextProvider.safeParse(s.provider).success,
  );
  return (
    <div className="grid min-w-0 gap-7">
      {data.canManage && (
        <section className="grid min-w-0 gap-4">
          <div>
            <h2>Add sources</h2>
            <p className="mt-1 text-muted-foreground">
              Choose an account, then paste the links you want to follow.
              Neatseo has read-only access.
            </p>
          </div>
          {params.has("cancelled") && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 text-sm text-muted-foreground"
            >
              Connection cancelled. Nothing was imported.
              <Button variant="ghost" size="sm" onClick={dismiss}>
                Dismiss
              </Button>
            </div>
          )}
          {data.authorizing && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
            >
              {providerNames[data.authorizing]} sign-in hasn’t finished. Retry
              or cancel this connection.
              <Button
                size="sm"
                variant="outline"
                disabled={actions.pending}
                onClick={() => actions.submit({ action: "cancel" }, dismiss)}
              >
                Cancel connection
              </Button>
            </div>
          )}
          {(params.has("connectionFailed") ||
            (requested && requested !== pending)) && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-chart-4"
            >
              Connection incomplete or expired. Choose a provider and try again.
              <Button variant="outline" size="sm" onClick={dismiss}>
                Dismiss
              </Button>
            </div>
          )}
          {auth.error && (
            <p role="alert" className="text-chart-4">
              {auth.error}
            </p>
          )}
          <div className="grid min-w-0 gap-4 @2xl:grid-cols-2">
            {providers.map((provider) => (
              <AccessCard
                key={provider}
                provider={provider}
                data={data}
                project={project}
                actions={actions}
                authorize={authorize}
                ready={!!ready(provider)}
                connecting={auth.pending ? connecting : null}
              />
            ))}
          </div>
          {providers.some(
            (provider) =>
              !ready(provider) &&
              !external.some((s) => s.provider === provider && s.connectionId),
          ) && (
            <p className="text-[13px] text-muted-foreground">
              {!data.site
                ? "Add a website in General to enable connections."
                : !data.canConnect
                  ? "Ask your administrator to set up secure credential storage before connecting a source."
                  : "Ask your administrator to configure missing providers in Composio. Website information works without external accounts."}
            </p>
          )}
          {pending && !requested && (
            <p className="text-muted-foreground">
              Finish choosing links for {providerNames[pending]} or{" "}
              <Button
                size="sm"
                variant="link"
                disabled={actions.pending}
                onClick={() => actions.submit({ action: "cancel" }, dismiss)}
              >
                cancel connection
              </Button>
              .
            </p>
          )}
          {pending && requested === pending && (
            <Connect
              key={pending}
              project={project}
              account={account}
              provider={pending}
              drive={!!data.drive}
              comments={!!data.comments}
              actions={actions}
              reconnect={external.flatMap((s) =>
                s.provider === pending && s.status === "reconnect" && s.url
                  ? [{ url: s.url, title: s.url }]
                  : [],
              )}
              close={dismiss}
            />
          )}
        </section>
      )}
      {data.canManage && external.length > 0 && (
        <section className="grid min-w-0 gap-3">
          <div>
            <h2>Synced links</h2>
            <p className="mt-1 max-w-prose text-muted-foreground">
              Neatseo checks for changes hourly and reads each source in full
              daily.
            </p>
          </div>
          <Card className="gap-0 divide-y py-0">
            {external.map((s) => (
              <Source
                source={s}
                route={data.route}
                key={s.id}
                actions={actions}
                authorize={
                  ready(contextProvider.parse(s.provider)) &&
                  (!pending || pending === s.provider)
                    ? (provider) => authorize(provider, !!s.drive, !!s.comments)
                    : undefined
                }
              />
            ))}
          </Card>
        </section>
      )}
      <section className="grid min-w-0 gap-3">
        <div>
          <h2>Project sources</h2>
          <p className="mt-1 text-muted-foreground">
            The latest saved website scan, owner input and article examples.
            Examples inform style only.
          </p>
        </div>
        {local.length ? (
          <Card className="gap-0 divide-y py-0">
            {local.map((s) => (
              <Source source={s} key={s.id} actions={actions} />
            ))}
          </Card>
        ) : (
          <Empty title="No project sources yet">
            {data.canManage
              ? "Save your website profile in General, then refresh the website here."
              : "Ask the owner to add a website profile."}
          </Empty>
        )}
      </section>
    </div>
  );
}
