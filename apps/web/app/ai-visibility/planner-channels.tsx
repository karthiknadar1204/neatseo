import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import {
  canRunManualQuote,
  canRunQuote,
  checkSettings,
  projectHref,
  providerState,
  spendQuote,
  type CheckSettings,
  type ProviderState,
  type QuestionSet,
  type SpendQuote,
} from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { observations, usd } from "../dashboard/providers/format";
import { useMutation } from "../dashboard/mutation";
import { Choice } from "./planner-fields";
import { Recurring, type PrepareMonitoring } from "./planner-schedules";
import {
  availableChannels,
  planFor,
  recommendChannels,
} from "./planner-selection";
import { loadPlan, searchLabel, QuotedRoutes } from "./planner-quote";
import { visibilityRoute } from "./channel";
type Props = {
  base: string;
  path: string;
  set: QuestionSet;
  automated?: boolean;
  prepare?: PrepareMonitoring;
  onSaved: () => void;
  done: (resultHref: string | null) => void;
};
function focusReview(heading: HTMLHeadingElement | null) {
  heading?.focus();
}

type Data = { access: ProviderState; settings: CheckSettings };
export function ChannelPlan(props: Props) {
  const [data, update] = useState<Data>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    Promise.all(
      ["/providers", "/check-settings"].map((path) =>
        loadPlan(props.path + path, c.signal),
      ),
    )
      .then(([access, settings]) => {
        if (!c.signal.aborted)
          update({
            access: providerState.parse(access),
            settings: checkSettings.parse(settings),
          });
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, [props.path, attempt]);
  if (failed)
    return (
      <div role="alert">
        Could not load verified connections.{" "}
        <Button
          variant="outline"
          onClick={() => {
            setFailed(false);
            retry((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (!data)
    return (
      <>
        <Skeleton className="h-20" />
        <Skeleton className="h-36" />
      </>
    );
  return <Channels {...data} {...props} />;
}

function Channels({
  path,
  set,
  settings,
  automated,
  prepare,
  access,
  base,
  onSaved,
  done,
}: Props & Data) {
  const [markets, setMarkets] = useState([
    ...new Set(set.questions.map((q) => q.market)),
  ]);
  const [selection, select] = useState<string[] | undefined>(
    automated ? undefined : [],
  );
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [repeats, setRepeats] = useState("1");
  const [price, setPrice] = useState<{
    quote: SpendQuote;
    requestKey: string;
  }>();
  const [mode, setMode] = useState(automated ? "schedule" : "once");
  const [error, problem] = useState("");
  const mutation = useMutation();
  const lang = new Intl.Locale(set.questions[0]!.language).language;
  const language = new Intl.DisplayNames("en", { type: "language" }).of(lang);
  const channels = availableChannels(access, settings, set, lang, keys);
  const options = channels.map((o) => ({
    ...o,
    reason:
      o.reason ??
      (markets.some((m) => o.markets.includes(m))
        ? null
        : "Available in " + o.markets.join(", ") + "."),
  }));
  const eligible = options.filter((o) => !o.reason);
  const selected =
    selection ?? recommendChannels(set.id, lang, markets, channels);
  const blocked = options.filter((o) => o.reason);
  const locales = [
    ...new Set([
      ...set.questions.map((q) => q.market),
      ...channels.flatMap((o) => o.markets),
    ]),
  ];
  const appMarkets = [
    ...new Set(
      channels.flatMap((o) =>
        !o.reason && o.target.channel === "app" ? o.markets : [],
      ),
    ),
  ];
  const chosen = eligible.filter((o) => selected.includes(o.target.id));
  function preview(sampleMarkets: string[], ids: string[]) {
    const routes = ids.flatMap(
      (id) => channels.find((o) => o.target.id === id && !o.reason) ?? [],
    );
    const result = planFor(
      set.id,
      lang,
      sampleMarkets,
      Number(repeats),
      routes,
    );
    if (!result.success) {
      problem(
        "Choose one to eight markets, a channel and one to thirteen repeats.",
      );
      return;
    }
    problem("");
    mutation.run(async (send) => {
      const response = await send(path + "/quotes", "POST", result.data, {
        CONNECTION_UNAVAILABLE:
          "Verify the selected project key and try again.",
      });
      setPrice({
        quote: spendQuote.parse(await response.json()),
        requestKey: crypto.randomUUID(),
      });
    });
  }
  const started = useRef(false);
  const start = useEffectEvent(() => {
    if (automated && selected.length) preview(markets, selected);
  });
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start();
  }, []);
  function showResults(quote: SpendQuote) {
    const route = quote.coverage.find((entry) => !entry.reason);
    const first = set.questions[0];
    const filters = new URLSearchParams({ tab: "overview" });
    if (route && first) {
      filters.set("target", route.targetId);
      filters.set("market", route.market);
      filters.set("track", first.track);
      filters.set("kind", first.kind);
    }
    done(projectHref(base, "/ai-visibility", filters));
  }
  function runOnce() {
    if (!price) return;
    const { quote, requestKey } = price;
    mutation.run(async (send) => {
      await send(
        path + "/checks",
        "POST",
        {
          quoteId: quote.id,
          setVersion: set.version,
          requestKey,
          approvedEligible: quote.eligible,
        },
        {
          QUOTE_CHANGED: "The plan changed. Review a fresh quote.",
          QUOTE_EXPIRED: "This quote expired. Review a fresh quote.",
          PROVIDER_UNAVAILABLE:
            "This connection is no longer available. Check your project keys.",
        },
      );
      showResults(quote);
    });
  }
  const otherMarkets = automated &&
    appMarkets.length > 0 &&
    !eligible.some((o) => o.target.channel === "app") && (
      <div className="grid justify-items-start gap-2 rounded-lg border p-3">
        <p>
          Assistant apps aren’t available in the selected market. You can switch
          the sample market to include them.
        </p>
        {appMarkets.map((market) => (
          <Button
            variant="outline"
            size="sm"
            key={market}
            disabled={mutation.pending}
            onClick={() => {
              const next = [market];
              setMarkets(next);
              select(undefined);
              setPrice(undefined);
              preview(next, recommendChannels(set.id, lang, next, channels));
            }}
          >
            Preview {market} instead
          </Button>
        ))}
      </div>
    );
  if (!channels.some((o) => o.key))
    return (
      <div className="grid justify-items-start gap-2 rounded-lg border p-4">
        <h3 className="font-medium">Connect DataForSEO to collect answers</h3>
        <p className="text-muted-foreground">
          Your writing model can suggest questions and analyze answers. To run
          checks, verify a DataForSEO connection for this project.
        </p>
        <Link
          className="text-primary underline"
          href={projectHref(base, "/settings/connections")}
        >
          Open connections
        </Link>
      </div>
    );
  if (automated && !price && mutation.pending)
    return (
      <div className="grid gap-3" role="status">
        Calculating your monitoring plan…
        <Skeleton className="h-28" />
        <Skeleton className="h-48" />
      </div>
    );
  if (price) {
    const { quote } = price;
    const ready =
      mode === "once" ? canRunManualQuote(quote) : canRunQuote(quote);
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            ref={focusReview}
            tabIndex={-1}
            className="font-medium outline-none"
          >
            {automated
              ? "Monitor " +
                set.count +
                (set.count === 1 ? " question" : " questions")
              : "Review set " + set.version}{" "}
            · {language}
          </h3>
          <Button
            size="sm"
            variant="outline"
            disabled={mutation.pending}
            onClick={() => {
              setPrice(undefined);
              mutation.clearError();
            }}
          >
            Edit channels
          </Button>
        </div>
        {otherMarkets}
        <QuotedRoutes quote={quote} set={set} compact={automated} />
        {!prepare && (
          <Choice
            label="Frequency"
            value={mode}
            options={[
              { value: "once", label: "One time" },
              {
                value: "schedule",
                label: automated ? "Start now and repeat" : "Recurring",
              },
            ]}
            change={(value) => {
              setMode(value);
              mutation.clearError();
            }}
          />
        )}
        {!ready ? (
          <p role="alert">
            Choose fewer observations or remove unsupported combinations.
            Recurring checks require all selected combinations to be available.
          </p>
        ) : mode === "once" ? (
          <>
            {mutation.error && (
              <p role="alert" className="text-destructive">
                {mutation.error}
              </p>
            )}
            <Button disabled={mutation.pending} onClick={runOnce}>
              {mutation.pending
                ? "Queueing…"
                : "Approve " +
                  observations(quote.eligible) +
                  " · " +
                  usd(quote.cost.total)}
            </Button>
          </>
        ) : (
          <Recurring
            prepare={prepare}
            requestKey={price.requestKey}
            path={path}
            quote={quote}
            settings={settings}
            onSaved={onSaved}
            automated={automated}
            done={() => (automated ? showResults(quote) : done(null))}
          />
        )}
      </>
    );
  }
  return (
    <>
      <Accordion>
        <AccordionItem>
          <AccordionTrigger>
            Set {set.version} · {set.count}{" "}
            {set.count === 1 ? "question" : "questions"} · {language}
          </AccordionTrigger>
          <AccordionContent>
            <p>
              {set.context.company} · {set.context.hostname} ·{" "}
              {set.context.competitors.length} competitors
            </p>
            <ol className="grid list-decimal gap-1 pl-5">
              {set.questions.map((q) => (
                <li key={q.id}>{q.text}</li>
              ))}
            </ol>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {otherMarkets}
      <fieldset className="grid gap-2">
        <legend className="mb-2 font-medium">Markets</legend>
        <div className="flex flex-wrap gap-3">
          {locales.map((m) => (
            <label className="flex items-center gap-2" key={m}>
              <Checkbox
                checked={markets.includes(m)}
                onCheckedChange={(enabled) => {
                  select(automated ? undefined : []);
                  setMarkets(
                    enabled
                      ? [...markets, m]
                      : markets.filter((name) => name !== m),
                  );
                }}
              />
              {m}
            </label>
          ))}
        </div>
      </fieldset>
      {["app", "api"].map((channel) => {
        const list = eligible.filter(
          ({ target }) => target.channel === channel,
        );
        if (!list.length) return null;
        return (
          <fieldset key={channel}>
            <legend className="mb-1 font-medium">
              {channel === "app" ? "Assistant apps" : "Model responses"}
            </legend>
            <p className="mb-3 text-xs text-muted-foreground">
              {channel === "app"
                ? "DataForSEO captures answers from the public apps."
                : "DataForSEO requests answers from model APIs. The market guides web searches. The model’s location is unconfirmed."}
            </p>
            <div className="divide-y rounded-xl border px-3">
              {list.map(({ target: t, key, compatible }) => (
                <div key={t.id} className="grid gap-2 py-3">
                  <label className="flex items-start gap-3">
                    <Checkbox
                      className="mt-1"
                      checked={selected.includes(t.id)}
                      onCheckedChange={(enabled) =>
                        select(
                          enabled
                            ? [...selected, t.id]
                            : selected.filter((id) => id !== t.id),
                        )
                      }
                    />
                    <span className="grid min-w-0 gap-1">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {t.assistant}
                        <Badge variant="secondary">{searchLabel(t)}</Badge>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {visibilityRoute(t)} · {t.model} · {key?.masked}
                      </span>
                    </span>
                  </label>
                  {selected.includes(t.id) && compatible.length > 1 && (
                    <Choice
                      label="Project key"
                      value={key!.id}
                      options={compatible.map((k) => ({
                        label: k.masked + " · v" + k.version,
                        value: k.id,
                      }))}
                      change={(id) => setKeys({ ...keys, [t.id]: id })}
                    />
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        );
      })}
      {!eligible.length && (
        <p>
          Choose a supported market or check the unavailable channels below.
        </p>
      )}
      {!!blocked.length && (
        <Accordion>
          <AccordionItem>
            <AccordionTrigger>
              Unavailable channels ({blocked.length})
            </AccordionTrigger>
            <AccordionContent>
              <ul className="grid gap-2">
                {blocked.map(({ target, reason }) => (
                  <li key={target.id}>
                    {target.assistant} · {searchLabel(target)} · {target.model}
                    <span className="block text-xs text-muted-foreground">
                      {visibilityRoute(target)} · {reason}
                    </span>
                  </li>
                ))}
              </ul>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      <label className="grid gap-1.5">
        Repeats per question and channel
        <Input
          type="number"
          min={1}
          max={13}
          value={repeats}
          onChange={(e) => setRepeats(e.target.value)}
        />
        <span className="text-xs text-muted-foreground">
          Each repeat buys another answer in each eligible market. Multiple
          answers show how consistent a result is.
        </span>
      </label>
      {(error || mutation.error) && (
        <p role="alert" className="text-destructive">
          {error || mutation.error}
        </p>
      )}
      <Button
        disabled={!chosen.length || mutation.pending}
        onClick={() => preview(markets, selected)}
      >
        {mutation.pending ? "Calculating…" : "Preview cost"}
      </Button>
    </>
  );
}
