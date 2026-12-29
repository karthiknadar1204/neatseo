import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import {
  classifyQuestion,
  duplicateKey,
  extractMentions,
  providerState,
  questionSet,
  visibilityIdentity,
  visibilitySetInput,
  type QuestionSet,
  type RivalInput,
  type VisibilityIdentity,
  type VisibilityQuestion,
  type VisibilitySetup,
} from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useMutation } from "../dashboard/mutation";
import { DetailBody } from "@/components/ui/detail-sheet";
import { SheetFooter } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Choice, Field, Tags, trackLabels } from "./planner-fields";
import { loadPlan } from "./planner-quote";

const problems = {
  DUPLICATE_QUESTION:
    "A question already exists for this market. Check the wording or edit the original.",
  DUPLICATE_NAME: "Use a unique name for each competitor.",
  STALE_REVISION: "This setup changed. Reopen it before saving.",
  INVALID_TARGET:
    "Expected pages must belong to this website and be outside the excluded paths.",
  PRODUCT_LIMIT:
    "Select an existing product. This website has reached the product limit.",
};

function fromSet(set: QuestionSet): VisibilityQuestion[] {
  const { products, buyers, topics } = set.context;
  return set.questions.map(
    ({
      id,
      text,
      language,
      market,
      journey,
      intent,
      targetUrl,
      source,
      evidence,
      productId,
      buyerId,
      topicId,
    }) => ({
      id,
      text,
      language,
      market,
      journey,
      intent,
      targetUrl,
      source,
      evidence,
      product: products.find((p) => p.id === productId)?.name ?? "",
      buyer: buyers.find((p) => p.id === buyerId)?.name ?? "",
      topic: topics.find((p) => p.id === topicId)?.name ?? "",
    }),
  );
}

type IdentityProps = {
  setup: VisibilitySetup;
  identity: VisibilityIdentity;
  change: (next: VisibilityIdentity) => void;
};
function Identity({ setup, identity, change }: IdentityProps) {
  const { company, brandNames, competitors } = identity;
  const { catalog } = setup;
  const entities = [
    { name: company, ...brandNames },
    ...catalog.products.filter((p) => p.name !== company),
    ...competitors.filter((r) => r.confirmed),
  ];
  const names = [
    ...new Set(entities.flatMap((e) => [e.name, ...e.aliases]).filter(Boolean)),
  ];
  const ambiguous = names.filter((name) =>
    extractMentions(name, entities).some((m) => m.review),
  );
  function update(
    i: number,
    patch: Partial<VisibilityIdentity["competitors"][number]>,
  ) {
    change({
      ...identity,
      competitors: competitors.map((c, j) =>
        j === i ? { ...c, ...patch } : c,
      ),
    });
  }
  return (
    <section className="grid gap-4">
      <Field
        label="Brand name"
        value={company}
        change={(company) => change({ ...identity, company })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Tags
          label="Also known as"
          values={brandNames.aliases}
          change={(aliases) =>
            change({ ...identity, brandNames: { ...brandNames, aliases } })
          }
        />
        <Tags
          label="Ignore these phrases"
          values={brandNames.exclusions}
          change={(exclusions) =>
            change({ ...identity, brandNames: { ...brandNames, exclusions } })
          }
        />
      </div>
      <dl className="grid gap-2 rounded-lg bg-muted/50 p-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Owned domains</dt>
          <dd>
            {[catalog.hostname, ...(catalog.subdomains ?? [])].join(", ")}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Excluded pages</dt>
          <dd>{catalog.exclusions?.join(", ") || "None"}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Competitors</h3>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            change({
              ...identity,
              competitors: [
                ...competitors,
                {
                  name: "",
                  domains: [],
                  aliases: [],
                  exclusions: [],
                  confirmed: true,
                  evidence: "Added during brand review",
                },
              ],
            })
          }
        >
          <Plus />
          Add competitor
        </Button>
      </div>
      {!competitors.length && (
        <p className="text-muted-foreground">
          You can measure your own brand first and add competitors later.
        </p>
      )}
      {competitors.map((c, i) => (
        <div key={c.id ?? i} className="grid gap-3 rounded-lg border p-4">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={c.confirmed}
                onCheckedChange={(confirmed) => update(i, { confirmed })}
              />
              Track mentions of {c.name || "this competitor"}
            </label>
            {!c.id && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Remove competitor"
                onClick={() =>
                  change({
                    ...identity,
                    competitors: competitors.filter((_, j) => j !== i),
                  })
                }
              >
                <Trash2 />
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Competitor name"
              value={c.name}
              change={(name) => update(i, { name })}
            />
            <Tags
              label="Domains without https://"
              values={c.domains}
              change={(domains) => update(i, { domains })}
            />
            <Tags
              label="Aliases"
              values={c.aliases}
              change={(aliases) => update(i, { aliases })}
            />
            <Tags
              label="Ignore phrases"
              values={c.exclusions}
              change={(exclusions) => update(i, { exclusions })}
            />
          </div>
        </div>
      ))}
      {!!ambiguous.length && (
        <p
          role="status"
          className="rounded-lg border border-amber-500/40 p-3 text-sm"
        >
          Review {ambiguous.join(", ")}. Common words and shared names need
          confirmation before they count.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Saving confirms the website profile for this workspace. For past
        answers, use Reanalyze in the answer details to apply corrected names
        without another provider request.
      </p>
    </section>
  );
}

type Props = {
  setup: VisibilitySetup;
  path: string;
  initial?: QuestionSet;
  automated?: boolean;
  monitoringOnly?: boolean;
  candidates?: RivalInput[];
  identityOnly: boolean;
  saved: (set?: QuestionSet) => void;
};
type Locales = Map<string, Set<string>>;
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

async function loadLocales(path: string, signal: AbortSignal) {
  const targets = providerState.shape.targets.parse(
    await loadPlan(path + "/targets", signal),
  );
  const locales: Locales = new Map();
  for (const target of targets) {
    if (target.supplier !== "dataforseo" || !target.languages.length) continue;
    for (const market of target.markets) {
      if (target.disabledMarkets.includes(market)) continue;
      const languages = locales.get(market) ?? new Set<string>();
      for (const code of target.languages) languages.add(code);
      locales.set(market, languages);
    }
  }
  return locales;
}

export function QuestionEditor(props: Props) {
  const { path, identityOnly } = props;
  const [locales, setLocales] = useState<Locales>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (identityOnly) return;
    const controller = new AbortController();
    loadLocales(path, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLocales(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [path, identityOnly, attempt]);

  if (identityOnly) return <Editor {...props} locales={new Map()} />;
  if (failed || !locales?.size)
    return (
      <DetailBody>
        {failed || locales ? (
          <div className="grid justify-items-start gap-3" role="alert">
            {failed
              ? "Could not load markets and languages."
              : "No markets are enabled for visibility checks."}
            <Button
              variant="outline"
              onClick={() => {
                setFailed(false);
                setLocales(undefined);
                retry((n) => n + 1);
              }}
            >
              Retry
            </Button>
          </div>
        ) : (
          <div role="status" className="grid gap-4">
            <span className="sr-only">Loading markets and languages</span>
            <Skeleton className="h-16" />
            <Skeleton className="h-36" />
          </div>
        )}
      </DetailBody>
    );
  return <Editor {...props} locales={locales} />;
}

function Editor({
  locales,
  setup,
  path,
  initial,
  identityOnly,
  automated,
  monitoringOnly,
  candidates,
  saved,
}: Props & { locales: Locales }) {
  const { catalog, revision } = setup;
  const [identity, setIdentity] = useState<VisibilityIdentity>({
    revision,
    company: catalog.company,
    brandNames: catalog.brandNames ?? { aliases: [], exclusions: [] },
    competitors: [
      ...catalog.competitors,
      ...(candidates ?? []).map((c) => ({ ...c, confirmed: true })),
    ],
  });
  const [review, setReview] = useState(identityOnly);
  const [track, setTrack] = useState(
    initial?.questions[0]?.track ?? "monitoring",
  );
  const [rows, setRows] = useState(() =>
    (initial ? fromSet(initial) : setup.suggestions).map((item) => ({
      item,
      selected: !!initial || !!automated,
    })),
  );
  const [active, setActive] = useState<number>();
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!review && active !== undefined) editor.current?.focus();
  }, [active, review, rows.length]);
  const { error, pending, run, clearError } = useMutation();
  const [problem, setProblem] = useState("");
  const selected = rows.filter((r) => r.selected).map((r) => r.item);
  const [market, setMarket] = useState(() => {
    const markets = new Set(rows.map(({ item }) => item.market));
    return markets.size > 1 ? "" : (rows[0]?.item.market ?? catalog.market);
  });
  const [language, setLanguage] = useState(() => {
    const codes = new Set(rows.map(({ item }) => item.language));
    return codes.size > 1 ? "" : (rows[0]?.item.language ?? catalog.language);
  });
  const languages =
    locales.get(market) ??
    new Set([...locales.values()].flatMap((codes) => [...codes]));
  const code = language ? new Intl.Locale(language).language : "";
  const localeIssue = !locales.has(market)
    ? market
      ? `${market} is unavailable. Choose a market for this set.`
      : "These questions have different markets. Choose one for this set."
    : !languages.has(code)
      ? "Choose a supported language and check the wording of each question."
      : "";
  const options =
    initial || monitoringOnly
      ? [track]
      : (["monitoring", "experiment"] as const);

  function update(i: number, patch: Partial<VisibilityQuestion>) {
    setProblem("");
    setRows(
      rows.map((r, j) =>
        i === j ? { item: { ...r.item, ...patch }, selected: true } : r,
      ),
    );
  }
  function add() {
    setRows([
      {
        selected: true,
        item: {
          text: "",
          language,
          market,
          product: catalog.products[0]?.name ?? catalog.company,
          buyer: catalog.buyers[0]?.name ?? "Potential customers",
          topic: catalog.topics[0]?.name ?? "",
          intent: "Evaluate options",
          targetUrl: "",
          source: "manual",
          journey: "consideration",
          evidence: "Written by the team",
        },
      },
      ...rows,
    ]);
    setActive(0);
  }
  function submit() {
    setProblem("");
    clearError();
    if (!visibilityIdentity.safeParse(identity).success) {
      setReview(true);
      setProblem(
        "Check brand and competitor names, aliases and domains. Use distinct aliases and enter domains without a protocol.",
      );
      return;
    }
    if (identityOnly) {
      run(async (send) => {
        await send(path + "/visibility/identity", "PATCH", identity, problems);
        saved();
      });
      return;
    }
    if (localeIssue) {
      setReview(false);
      return;
    }
    const questions = selected.map((q) => ({ ...q, language, market }));
    if (new Set(questions.map(duplicateKey)).size !== questions.length) {
      setProblem("Remove duplicate questions before continuing.");
      return;
    }
    const parsed = visibilitySetInput.safeParse({
      ...identity,
      track,
      questions,
    });
    if (!parsed.success) {
      const [, index, field] = parsed.error.issues[0]?.path ?? [];
      if (typeof index === "number") {
        const row = rows.findIndex(({ item }) => item === selected[index]);
        setActive(row);
        setProblem(
          field === "targetUrl"
            ? "Enter a full URL for the expected page or leave it blank."
            : "Check the " +
                (field === "text" ? "wording" : String(field)) +
                " for question " +
                (row + 1) +
                ".",
        );
      } else {
        setProblem("Check the selected questions before continuing.");
      }
      setReview(false);
      return;
    }
    if (!review && !automated) {
      setActive(undefined);
      setReview(true);
      return;
    }
    run(async (send) => {
      const response = await send(
        path + "/visibility/sets",
        "POST",
        parsed.data,
        problems,
      );
      saved(questionSet.parse(await response.json()));
    });
  }
  return (
    <>
      <DetailBody key={review ? "review" : "questions"}>
        {review ? (
          <Identity setup={setup} identity={identity} change={setIdentity} />
        ) : (
          <>
            {automated && (
              <section className="grid gap-2 rounded-xl border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">
                    {catalog.company} ·{" "}
                    {new Set(rows.map((r) => r.item.topic)).size} topics
                  </h3>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setActive(undefined);
                      setReview(true);
                    }}
                  >
                    Edit brand & competitors
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Track these competitors in the answers. Uncheck any that don’t
                  fit.
                </p>
                <div className="flex flex-wrap gap-2">
                  {identity.competitors.map((c, i) => (
                    <label
                      className="inline-flex items-center gap-2 rounded-md bg-muted px-2.5 py-1.5 text-xs"
                      key={c.id ?? i}
                    >
                      <Checkbox
                        checked={c.confirmed}
                        onCheckedChange={(confirmed) =>
                          setIdentity({
                            ...identity,
                            competitors: identity.competitors.map((r, j) =>
                              i === j ? { ...r, confirmed } : r,
                            ),
                          })
                        }
                      />
                      {c.name}
                    </label>
                  ))}
                  {!identity.competitors.length && (
                    <span className="text-xs text-muted-foreground">
                      No direct competitors identified.
                    </span>
                  )}
                </div>
              </section>
            )}
            <section className="grid gap-2">
              <div
                className={
                  monitoringOnly
                    ? "grid grid-cols-2 gap-3"
                    : "grid grid-cols-2 gap-3 sm:grid-cols-[1.1fr_1fr_0.8fr]"
                }
              >
                {!monitoringOnly && (
                  <div className="col-span-2 sm:col-span-1">
                    <Choice
                      label="Question set"
                      value={track}
                      options={options.map((value) => ({
                        value,
                        label: trackLabels[value],
                      }))}
                      change={(v) =>
                        setTrack(
                          v === "monitoring" ? "monitoring" : "experiment",
                        )
                      }
                    />
                  </div>
                )}
                <Choice
                  label="Market"
                  value={locales.has(market) ? market : null}
                  placeholder="Choose a market"
                  options={[...locales.keys()]
                    .sort()
                    .map((value) => ({ value, label: value }))}
                  change={setMarket}
                />
                <Choice
                  label="Language"
                  value={languages.has(code) ? code : null}
                  placeholder="Choose a language"
                  options={[...languages].sort().map((value) => ({
                    value,
                    label: languageNames.of(value) ?? value,
                  }))}
                  change={setLanguage}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {initial
                  ? "Saving creates a new version. Existing schedules keep the original questions."
                  : track === "monitoring"
                    ? "Repeat the same questions to see how answers change over time."
                    : "Try new questions separately from the ones you track over time."}
              </p>
              {localeIssue ? (
                <p role="alert" className="text-sm text-destructive">
                  {localeIssue}
                </p>
              ) : (
                rows.some(
                  ({ item }) =>
                    item.market !== market || item.language !== language,
                ) && (
                  <p className="text-xs text-muted-foreground">
                    These settings apply to every selected question. Changing
                    the market or language keeps the original wording.
                  </p>
                )
              )}
            </section>
            <section className="grid gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">
                  {initial ? "Set " + initial.version : "Suggested questions"}
                </h3>
                {automated && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setRows(
                        rows.map((r) => ({
                          ...r,
                          selected: selected.length !== rows.length,
                        })),
                      )
                    }
                  >
                    {selected.length === rows.length
                      ? "Clear selection"
                      : "Select all"}
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={add}>
                  <Plus />
                  Write a question
                </Button>
              </div>
              {!initial && !!setup.suggestions.length && (
                <p className="text-sm text-muted-foreground">
                  {automated
                    ? "Your AI model suggested questions using available site content, search data and approved public facts."
                    : "These are starting points from your site, search data and approved facts. Each question shows its source."}
                </p>
              )}
              {!rows.length && (
                <p>
                  No suggestions are available yet. Write your first buyer
                  question above.
                </p>
              )}
              <div className="grid grid-cols-1 divide-y rounded-xl border empty:hidden">
                {rows.map(({ item: q, selected: checked }, i) => {
                  const kind = classifyQuestion(q.text, catalog);
                  return (
                    <div
                      key={i}
                      className="grid grid-cols-1 gap-3 px-3 py-4 sm:px-4"
                    >
                      <div className="flex items-start gap-3">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                          <Checkbox
                            className="mt-1"
                            aria-label={"Include " + (q.text || "question")}
                            checked={checked}
                            onCheckedChange={(value) =>
                              setRows(
                                rows.map((r, j) =>
                                  j === i ? { ...r, selected: value } : r,
                                ),
                              )
                            }
                          />
                          <span className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
                            <span className="font-medium">
                              {q.text || "New question"}
                            </span>
                            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <Badge
                                className="capitalize"
                                variant={
                                  kind === "discovery" ? "secondary" : "outline"
                                }
                              >
                                {kind}
                              </Badge>
                              {q.intent}
                              <span className="truncate" title={q.evidence}>
                                ·{" "}
                                {q.source === "template" ||
                                q.source === "onboarding"
                                  ? q.evidence.split(" · ")[0]
                                  : q.source === "manual"
                                    ? "Team question"
                                    : q.topic}
                              </span>
                            </span>
                            {q.targetUrl && (
                              <span
                                className="truncate text-xs text-muted-foreground"
                                title={q.targetUrl}
                              >
                                Expected page · {q.targetUrl}
                              </span>
                            )}
                          </span>
                        </label>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={"Edit question " + (i + 1)}
                          aria-expanded={active === i}
                          onClick={() =>
                            setActive(active === i ? undefined : i)
                          }
                        >
                          {active === i ? <ChevronDown /> : <Pencil />}
                        </Button>
                      </div>
                      {active === i && (
                        <div className="grid gap-3 rounded-lg bg-muted/40 p-3">
                          <label className="grid gap-1.5 text-xs">
                            Question
                            <Textarea
                              ref={editor}
                              value={q.text}
                              maxLength={1000}
                              onChange={(e) =>
                                update(i, { text: e.target.value })
                              }
                            />
                          </label>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field
                              label="Product"
                              value={q.product}
                              change={(product) => update(i, { product })}
                            />
                            <Field
                              label="Buyer"
                              value={q.buyer}
                              change={(buyer) => update(i, { buyer })}
                            />
                            <Field
                              label="Topic"
                              value={q.topic}
                              change={(topic) => update(i, { topic })}
                            />
                            <Field
                              label="Intent"
                              value={q.intent}
                              change={(intent) => update(i, { intent })}
                            />
                          </div>
                          <Field
                            label="Expected page (optional)"
                            value={q.targetUrl}
                            placeholder={catalog.url}
                            change={(targetUrl) => update(i, { targetUrl })}
                          />
                          {q.evidence &&
                            !q.evidence.endsWith(" · " + q.targetUrl) && (
                              <p className="text-xs text-muted-foreground">
                                {q.evidence}
                              </p>
                            )}
                          <Button
                            className="justify-self-end"
                            size="sm"
                            variant="secondary"
                            onClick={() => setActive(undefined)}
                          >
                            <Check />
                            Done
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </DetailBody>
      <SheetFooter className="max-h-[40dvh] shrink-0 overflow-y-auto border-t bg-popover px-5 py-3 sm:px-7">
        {(problem || error) && (
          <p role="alert" className="text-sm text-destructive">
            {problem || error}
          </p>
        )}
        <div className="grid items-center gap-2 sm:flex sm:justify-between">
          {review && !identityOnly ? (
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setReview(false);
                setProblem("");
                clearError();
              }}
            >
              Edit questions
            </Button>
          ) : (
            <span
              className="text-center text-xs text-muted-foreground sm:text-left"
              role="status"
            >
              {identityOnly
                ? "Free to save"
                : selected.length
                  ? selected.length + " selected · Free to save"
                  : "Select a question to continue."}
            </span>
          )}
          <Button
            disabled={
              pending || (!identityOnly && (!selected.length || !!localeIssue))
            }
            onClick={submit}
          >
            {pending
              ? "Saving…"
              : identityOnly
                ? "Save brand matching"
                : automated
                  ? "Save & preview channels"
                  : review
                    ? "Approve " + selected.length + " and save set"
                    : "Review brand matching"}
          </Button>
        </div>
      </SheetFooter>
    </>
  );
}
