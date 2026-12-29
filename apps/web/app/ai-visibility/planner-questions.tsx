import { useState } from "react";
import { Check, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import {
  classifyQuestion,
  duplicateKey,
  extractMentions,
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
import { Choice, Field, Tags } from "./planner-fields";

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
  candidates?: RivalInput[];
  identityOnly: boolean;
  saved: (set?: QuestionSet) => void;
};
export function QuestionEditor({
  setup,
  path,
  initial,
  identityOnly,
  automated,
  candidates,
  saved,
}: Props) {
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
  const { error, pending, run, clearError } = useMutation();
  const [problem, setProblem] = useState("");
  const selected = rows.filter((r) => r.selected).map((r) => r.item);
  const [market, setMarket] = useState(rows[0]?.item.market ?? catalog.market);
  const [language, setLanguage] = useState(
    rows[0]?.item.language ?? catalog.language,
  );
  const options = initial
    ? [initial.questions[0]?.track ?? "monitoring"]
    : ["monitoring", "experiment"];
  function update(i: number, patch: Partial<VisibilityQuestion>) {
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
      const issue = parsed.error.issues[0];
      setProblem(
        "Check " +
          String(issue?.path?.at(-1) ?? "the selected questions") +
          ". Include a topic, a valid language code and a full URL if entering an expected page.",
      );
      setReview(false);
      return;
    }
    if (!review && !automated) {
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
      {review ? (
        <Identity setup={setup} identity={identity} change={setIdentity} />
      ) : (
        <>
          {automated && (
            <section className="grid gap-2 rounded-xl border p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">
                  {catalog.company} ·{" "}
                  {new Set(rows.map((r) => r.item.topic)).size} topics
                </h3>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReview(true)}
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
          <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_0.7fr]">
            <Choice
              label="Question set"
              value={track}
              options={options.map((value) => ({
                value,
                label:
                  value === "monitoring" ? "Fixed baseline" : "Exploratory",
              }))}
              change={(v) =>
                setTrack(v === "monitoring" ? "monitoring" : "experiment")
              }
            />
            <Field label="Market" value={market} change={setMarket} />
            <Field
              label="Language code"
              value={language}
              change={setLanguage}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {initial
              ? "Changes create a new version. Earlier checks and schedules keep the original wording."
              : track === "monitoring"
                ? "Repeat these questions to measure changes over time."
                : "Try new ideas separately from the fixed baseline."}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">
              {initial ? "Set " + initial.version : "Suggested questions"} ·{" "}
              {selected.length} selected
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
          {!rows.length && (
            <p>
              No suggestions are available yet. Write your first buyer question
              above.
            </p>
          )}
          <div className="grid divide-y">
            {rows.map(({ item: q, selected: checked }, i) => {
              const kind = classifyQuestion(q.text, catalog);
              return (
                <div key={i} className="grid gap-3 py-4">
                  <div className="flex items-start gap-3">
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
                    <div className="grid min-w-0 flex-1 gap-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge
                          className="capitalize"
                          variant={
                            kind === "discovery" ? "secondary" : "outline"
                          }
                        >
                          {kind}
                        </Badge>
                        {automated ? q.topic : q.intent}
                      </div>
                      <span className="font-medium">
                        {q.text || "New question"}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {automated ? q.intent : q.product} ·{" "}
                        {q.evidence || q.source}
                      </span>
                      {q.targetUrl && (
                        <span className="text-xs text-muted-foreground">
                          Expected page · {q.targetUrl}
                        </span>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={"Edit question " + (i + 1)}
                      aria-expanded={active === i}
                      onClick={() => setActive(active === i ? undefined : i)}
                    >
                      {active === i ? <ChevronDown /> : <Pencil />}
                    </Button>
                  </div>
                  {active === i && (
                    <div className="grid gap-3 rounded-lg bg-muted/40 p-3">
                      <label className="grid gap-1.5 text-xs">
                        Question
                        <Textarea
                          value={q.text}
                          maxLength={1000}
                          onChange={(e) => update(i, { text: e.target.value })}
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
        </>
      )}
      <div className="sticky -bottom-5 grid gap-2 border-t bg-background py-4">
        {(problem || error) && (
          <p role="alert" className="text-sm text-destructive">
            {problem || error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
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
            <span className="text-xs text-muted-foreground">
              No provider charges
            </span>
          )}
          <Button
            disabled={pending || (!identityOnly && !selected.length)}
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
      </div>
    </>
  );
}
