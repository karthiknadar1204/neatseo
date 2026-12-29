import { expect, test } from "bun:test";
import {
  defaultAutomationModel,
  defaultUtilityModel,
  type ContextClaim,
  type ContextPassage,
} from "@repo/contracts";
import {
  comparisonCandidates,
  contextPassageId,
  contextRelation,
  extractionTask,
  interpretable,
  validatedClaims,
} from "../src/context-analysis-claims";

const text = "El plan Pro cuesta €50 al mes en España.";
const passage = { location: "Section 2", text, language: "es" };
const id = contextPassageId(defaultAutomationModel, passage);
const clauses = new Map([[id, passage]]);
const claim: ContextClaim = {
  quote: text,
  subject: "Pro",
  property: "monthly fee",
  value: "€50",
  valueMode: "single",
  product: null,
  plan: "Pro",
  audience: null,
  market: "España",
  units: "€",
  period: "mes",
  language: "es",
  effectiveFrom: null,
  effectiveUntil: null,
  stage: null,
  uncertain: false,
  negated: false,
  replaces: false,
};
const response = (c: ContextClaim) => ({ passages: [{ id, claims: [c] }] });

test("Quoted claims preserve numbers, currencies, restrictions and the original language", () => {
  expect(validatedClaims(clauses, response(claim))).toEqual({ [id]: [claim] });
  for (const change of [
    { value: "€5" },
    { value: "£50" },
    { units: "£" },
    { subject: "Pro 90" },
    { quote: "El plan es gratuito." },
    { market: "Worldwide" },
    { period: "year" },
    { effectiveFrom: "2029-01-01" },
  ])
    expect(
      validatedClaims(clauses, response({ ...claim, ...change })),
    ).toBeUndefined();
  expect(validatedClaims(clauses, { passages: [] })).toBeUndefined();
  expect(
    validatedClaims(clauses, {
      passages: [{ id: "different", claims: [claim] }],
    }),
  ).toBeUndefined();
  const shortened = { ...claim, quote: "Pro cuesta €50 al mes en España." };
  expect(
    validatedClaims(clauses, response(shortened))?.[id]?.[0]?.uncertain,
  ).toBeTrue();
});

test("Future terms, negative statements and incomplete evidence cannot become current by extraction", () => {
  const announcement =
    "El plan Pro no costará €50 al mes en España a partir de 2031-04-01.";
  const rows = new Map([[id, { ...passage, text: announcement }]]);
  const future: ContextClaim = {
    ...claim,
    quote: announcement,
    stage: "plan",
    effectiveFrom: "2031-04-01",
    negated: true,
  };
  expect(validatedClaims(rows, response(future))).toEqual({ [id]: [future] });
  const unknown = { ...future, effectiveFrom: null };
  expect(
    validatedClaims(rows, response(unknown))?.[id]?.[0]?.uncertain,
  ).toBeTrue();
  expect(
    validatedClaims(
      rows,
      response({ ...future, effectiveUntil: "2030-01-01" }),
    ),
  ).toBeUndefined();
  const tentative = new Map([[id, { ...passage, stage: "proposal" as const }]]);
  expect(validatedClaims(tentative, response(claim))?.[id]?.[0]).toMatchObject({
    stage: "proposal",
    uncertain: true,
  });
});

test("Context comparison is independent of arrival order and the number of copies", () => {
  const change = { ...claim, value: "€70", quote: text.replace("50", "70") };
  const tests: [ContextClaim, ReturnType<typeof contextRelation>][] = [
    [{ ...claim, quote: "En España, Pro cuesta €50 al mes." }, "duplicate"],
    [{ ...claim, subject: "Refunds" }, "unrelated"],
    [{ ...change, market: "France" }, "complementary"],
    [{ ...change, period: "year" }, "complementary"],
    [{ ...change, audience: "Students" }, "ambiguous"],
    [{ ...change, market: null }, "ambiguous"],
    [{ ...change, uncertain: true }, "ambiguous"],
    [{ ...change, stage: "plan" }, "ambiguous"],
    [
      { ...change, stage: "plan", replaces: true, effectiveFrom: "2031-01-01" },
      "updated",
    ],
    [change, "conflicting"],
    [{ ...claim, negated: true }, "conflicting"],
  ];
  for (const [other, expected] of tests) {
    expect(contextRelation(claim, other)).toBe(expected);
    expect(contextRelation(other, claim)).toBe(expected);
  }
  expect(
    contextRelation(
      { ...claim, effectiveUntil: "2031-01-01" },
      { ...change, effectiveFrom: "2031-01-01" },
    ),
  ).toBe("complementary");
  expect(
    contextRelation(
      { ...claim, product: "Suite" },
      { ...claim, product: "Suite", property: "availability" },
    ),
  ).toBe("complementary");
});

test("Extraction excludes feedback, instructions and links from unrelated documents", () => {
  for (const kind of ["feedback", "example", "guidance"] as const)
    expect(interpretable({ ...passage, kind })).toBeFalse();
  const moved: ContextPassage = {
    ...passage,
    url: "https://example.org/private",
    location: "Section 1",
  };
  expect(contextPassageId(defaultAutomationModel, moved)).toBe(id);
  expect(contextPassageId(defaultUtilityModel, moved)).not.toBe(id);
  expect(
    contextPassageId(defaultAutomationModel, { ...moved, text: text + "!" }),
  ).not.toBe(id);
  const batch = new Map([[id, moved]]);
  const task = extractionTask(
    batch,
    comparisonCandidates(batch, [
      { ...claim, subject: "Hidden", quote: "Unrelated policy." },
      { ...claim, quote: text.replace("50", "100") },
    ]),
  );
  expect(task.state).toMatchObject({
    candidateLabels: [{ subject: "Pro", property: "monthly fee" }],
  });
  expect(JSON.stringify(task.state)).not.toContain(moved.url!);
  expect(JSON.stringify(task.state)).not.toContain("€100");
  expect(task).toMatchObject({
    kind: "generate",
    format: "json",
    search: false,
  });
});

test("A property can have several values or one exclusive value in any language", () => {
  const view: ContextClaim = {
    ...claim,
    subject: "Vista",
    property: "default view",
    quote: "La vista inicial es Calendario.",
    value: "Calendario",
    valueMode: "single",
    units: null,
    period: null,
    plan: null,
    market: null,
  };
  const board: ContextClaim = {
    ...view,
    quote: "La vista inicial es Tablero.",
    value: "Tablero",
  };
  for (const [a, b] of [
    [view, board],
    [board, view],
  ] as const) {
    expect(contextRelation(a, b)).toBe("conflicting");
    expect(
      contextRelation(
        { ...a, audience: "Editors" },
        { ...b, audience: "Guests" },
      ),
    ).toBe("complementary");
    expect(contextRelation(a, { ...b, valueMode: "unknown" })).toBe(
      "ambiguous",
    );
    expect(
      contextRelation(
        { ...a, valueMode: undefined },
        { ...b, valueMode: undefined },
      ),
    ).toBe("unclassified");
    expect(
      contextRelation(
        { ...a, property: "supported views", valueMode: "multiple" },
        { ...b, property: "supported views", valueMode: "multiple" },
      ),
    ).toBe("complementary");
  }
  expect(
    contextRelation(
      { ...claim, property: "supported size", valueMode: "multiple" },
      {
        ...claim,
        property: "supported size",
        value: "€70",
        valueMode: "multiple",
      },
    ),
  ).toBe("complementary");
  const input = new Map([[id, { text: view.quote, location: "section" }]]);
  expect(
    validatedClaims(input, response({ ...view, valueMode: undefined })),
  ).toBeUndefined();
});

test("Semantic duplicates need an authorized match with identical scope and values", () => {
  const quote = "El plan Pro tiene un coste de €50 al mes en España.";
  const inputs = new Map([[id, { ...passage, text: quote }]]);
  const prior = { ...claim, value: "cuesta €50" };
  const examples = comparisonCandidates(inputs, [prior]);
  const [equivalentTo] = examples.keys();
  expect(equivalentTo).toBeTruthy();
  const revised = { ...prior, quote, value: "coste de €50", equivalentTo };
  const output = validatedClaims(inputs, response(revised), examples)?.[
    id
  ]?.[0];
  expect(output?.uncertain).toBeFalse();
  expect(contextRelation(output!, prior)).toBe("duplicate");
  expect(output?.value).toBe("coste de €50");
  const wrong = new Map([[equivalentTo!, { ...prior, value: "€700" }]]);
  expect(
    validatedClaims(inputs, response(revised), wrong)?.[id]?.[0]?.uncertain,
  ).toBeTrue();
  expect(
    validatedClaims(inputs, response(revised))?.[id]?.[0]?.uncertain,
  ).toBeTrue();
});
