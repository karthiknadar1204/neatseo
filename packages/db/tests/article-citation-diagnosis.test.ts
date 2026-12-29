import { expect, test } from "bun:test";
import { citedPages, type CitationEvidence } from "../src/citation-evidence";
import { citationDecision } from "../src/citation-diagnosis";

const competitor = "https://competitor.example.com/tutorial";
const reference = "https://journal.example.com/asalto";
const guide = "https://shop.example.org/cursos/cafe";
const home = "https://shop.example.org/";
const company = "Tostador";
const cited = (url: string, owner: string | null) => ({
  url,
  domain: new URL(url).hostname,
  owner,
});

test("Group a tracked citation across both answers and exclude unconfirmed captures and unsafe addresses", () => {
  const tracked = competitor + "?utm_source=assistant#recipe";
  const pages = citedPages([
    {
      company,
      checkId: "one",
      citations: true,
      pages: [cited(tracked, "Competidor"), cited(reference, null)],
    },
    {
      company,
      checkId: "two",
      citations: true,
      pages: [
        cited(competitor, "Competidor"),
        cited(guide, company),
        cited("https://user:pass@example.org/forbidden", null),
      ],
    },
    {
      company,
      checkId: "missing",
      citations: false,
      pages: [cited("https://uncaptured.example.org", null)],
    },
  ]);
  expect([...pages.values()]).toEqual([
    {
      url: competitor,
      kind: "competitor",
      originals: [
        { url: tracked, checkId: "one" },
        { url: competitor, checkId: "two" },
      ],
    },
    {
      url: reference,
      kind: "independent",
      originals: [{ url: reference, checkId: "one" }],
    },
    { url: guide, kind: "owned", originals: [{ url: guide, checkId: "two" }] },
  ]);
});

function evidence(): CitationEvidence {
  return {
    signals: ["citation", "mention"],
    language: "es",
    market: "Spain",
    question: "¿Cómo ajustar el café al cambiar el número de tazas?",
    target: guide,
    inventory: [
      { url: home, title: "Inicio" },
      { url: guide, title: "Café" },
    ],
    complete: true,
    inventoryVersion: "inventory",
    facts: [
      { version: "ratio", text: "El kit incluye una cuchara dosificadora." },
    ],
    sources: [
      [
        guide,
        "## Receta básica\nPrepara una taza con 10 g de café y 180 ml de agua.",
      ],
      [
        competitor,
        "## Más tazas\nMultiplica cada cantidad por el número de tazas.",
      ],
      [home, "## Talleres\nPuedes preparar café en casa con nuestros cursos."],
    ].map(([url, text]) => ({
      text: text!,
      links: [],
      page: {
        url: url!,
        kind: url === competitor ? "competitor" : "owned",
        originals: url === competitor ? [{ checkId: "one", url }] : [],
        title: null,
        canonical: url!,
        indexed: null,
        fingerprint: url!,
        retrievedAt: "2026-01-01T00:00:00Z",
        changed: false,
        heading: null,
        passage: null,
        issue: null,
      },
    })),
  };
}
const edit = {
  outcome: "update",
  target: 0,
  reason: "Falta una explicación para varias tazas.",
  omission: "La receta explica únicamente una taza.",
  change: "Muestra cómo duplicar la receta de una taza.",
  expected: "El lector podrá calcular las cantidades para dos tazas.",
  passages: ["0.0", "1.0"],
  facts: [0],
};
const decision = (input: CitationEvidence, changes: Record<string, unknown>) =>
  citationDecision(input, { ...edit, ...changes }, 0);

test("The proposal identifies the exact live section, original text and owned proof in the question language", () => {
  const change = decision(evidence(), {});
  expect(change).toMatchObject({
    outcome: "update",
    action: "Page update",
    url: guide,
    section: "Receta básica",
    language: "es",
    contextVersions: ["ratio"],
    proof: [
      "Prepara una taza con 10 g de café y 180 ml de agua.",
      "El kit incluye una cuchara dosificadora.",
    ],
  });
  expect(change.evidence[1]).toMatchObject({
    heading: "Más tazas",
    passage: "Multiplica cada cantidad por el número de tazas.",
  });
  expect(decision(evidence(), { passages: ["0.0", "1.3"] }).action).toBe(
    "No action",
  );
  expect(decision(evidence(), { passages: ["1.0"] }).action).toBe("No action");
  expect(decision(evidence(), { target: 1 }).action).toBe("No action");
});

test("No model-suggested edit replaces missing citations, missing proof or a broken URL", () => {
  expect(decision({ ...evidence(), signals: ["mention"] }, {}).outcome).toBe(
    "monitor",
  );
  for (const outcome of ["monitor", "coverage", "proof"])
    expect(decision(evidence(), { outcome })).toMatchObject({
      action: "No action",
      outcome,
      change: null,
    });
  for (const issue of [
    { canonical: home },
    { indexed: false },
    { issue: "HTTP 404" },
  ]) {
    const input = evidence();
    Object.assign(input.sources[0]!.page, issue);
    expect(decision(input, {}).outcome).toBe("technical");
  }
  const input = evidence();
  Object.assign(input.sources[1]!.page, {
    fingerprint: null,
    issue: "HTTP 403",
  });
  expect(decision(input, {}).outcome).toBe("proof");
  expect(decision(input, {}).evidence[1]!.issue).toBe("HTTP 403");
});

test("Creating a page requires a complete inventory and no existing target", () => {
  const create = { outcome: "create", target: null };
  expect(decision(evidence(), create).action).toBe("No action");
  const input = evidence();
  input.target = null;
  input.complete = false;
  expect(decision(input, create).outcome).toBe("inventory");
  input.complete = true;
  expect(decision(input, create).action).toBe("New article");
});

test("A link must use the exact unique unlinked source passage and the approved destination", () => {
  const input = evidence();
  input.signals = ["wrong-page"];
  const add = {
    outcome: "link",
    passages: ["0.0", "2.0"],
    from: 2,
    anchor: "preparar café en casa",
  };
  expect(decision(input, add)).toMatchObject({
    action: "Internal link",
    url: guide,
    links: [{ from: home, to: guide, anchor: add.anchor }],
  });
  for (const invalid of [
    { from: 0 },
    { from: 1 },
    { anchor: "otro texto" },
    { target: 2 },
    { passages: ["0.0"] },
  ])
    expect(decision(input, { ...add, ...invalid }).action).toBe("No action");
  input.sources[2]!.links.push(guide + "?utm_medium=social");
  expect(decision(input, add).action).toBe("No action");
  input.sources[2]!.links = [];
  input.sources[2]!.text += "\nTambién puedes preparar café en casa.";
  expect(decision(input, add).action).toBe("No action");
});
