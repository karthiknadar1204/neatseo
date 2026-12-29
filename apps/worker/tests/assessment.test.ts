import { expect, test } from "bun:test";
import {
  assessmentModel,
  discoverCompetitors,
  extractClaims,
  extractMentions,
} from "@repo/contracts";
import { assessmentEvidence, parseAssessment } from "../src/assessment";

const text = "I recommend Acme. Nimbus is also available.";
const items = extractMentions(text, [
  { name: "Acme Hosting", aliases: ["Acme"], exclusions: [] },
  { name: "Nimbus", aliases: [], exclusions: [] },
]).map(({ name, quote, recommended }) => ({
  name,
  matched: quote,
  excerpt: text,
  recommended,
}));
const question = JSON.stringify({ items });

const acme = {
  name: "Acme Hosting",
  tone: "positive",
  recommended: true,
  excerpt: "I recommend Acme.",
} as const;

test("assessment keeps valid alias evidence and rejects unsupported judgments", () => {
  const nimbus = {
    name: "Nimbus",
    tone: "neutral",
    recommended: null,
    excerpt: "Nimbus is also available.",
  };
  for (const invalid of [
    { recommended: true },
    { excerpt: "Nimbus is the best." },
    { excerpt: acme.excerpt },
    { name: "Another company" },
    { tone: "unclassified" },
  ]) {
    const result = JSON.stringify({ items: [{ ...nimbus, ...invalid }, acme] });
    expect(parseAssessment(result, question, assessmentModel)).toEqual([
      { ...acme, model: assessmentModel },
      {
        name: "Nimbus",
        tone: "unknown",
        recommended: null,
        excerpt: null,
        model: assessmentModel,
      },
    ]);
  }
});

test("malformed output, duplicate names and oversized evidence fail closed", () => {
  for (const result of ["{", JSON.stringify({ items: [acme, acme] })]) {
    expect(
      parseAssessment(result, question, assessmentModel).map((r) => r.tone),
    ).toEqual(["unknown", "unknown"]);
  }
  const tooMany = Array.from({ length: 9 }, (_, i) => ({
    ...items[0],
    name: "Acme " + i,
  }));
  for (const invalid of [
    [items[0], items[0]],
    tooMany,
    [{ ...items[0], matched: "Missing" }],
  ]) {
    expect(assessmentEvidence(JSON.stringify({ items: invalid }))).toEqual([]);
  }
});

test("semantic recommendations need the exact supporting passage and a confirmed name", () => {
  const excerpt = "Nimbus is a good choice for static websites.";
  const source = JSON.stringify({
    items: [
      {
        name: "Nimbus",
        matched: "Nimbus",
        excerpt,
        recommended: null,
        infer: true,
      },
    ],
  });
  const data = {
    name: "Nimbus",
    excerpt,
    tone: "positive",
    recommended: true,
  } as const;
  const classify = (evidence: string) =>
    parseAssessment(
      JSON.stringify({ items: [{ ...data, excerpt: evidence }] }),
      source,
      assessmentModel,
    )[0];
  expect(classify(excerpt)).toEqual({ ...data, model: assessmentModel });
  for (const unsupported of [
    "Nimbus",
    "a good choice for static websites.",
    "Nimbus is the best.",
  ])
    expect(classify(unsupported)).toMatchObject({
      tone: "unknown",
      recommended: null,
      excerpt: null,
    });
});

test("the response can use the casing of the exact printed name while retaining the canonical brand", () => {
  const excerpt = "Try PhotoRoom for a batch of photos.";
  const evidence = {
    name: "Photoroom",
    matched: "PhotoRoom",
    excerpt,
    infer: true,
  };
  const question = JSON.stringify({ items: [evidence] });
  const result = {
    name: "PhotoRoom",
    tone: "positive",
    recommended: true,
    excerpt,
  } as const;
  expect(
    parseAssessment(
      JSON.stringify({ items: [result] }),
      question,
      assessmentModel,
    ),
  ).toEqual([{ ...result, name: "Photoroom", model: assessmentModel }]);
  expect(
    parseAssessment(
      JSON.stringify({
        items: [{ ...result, excerpt: "Try Photoroom for a batch of photos." }],
      }),
      question,
      assessmentModel,
    )[0]?.tone,
  ).toBe("unknown");
});

test("assessment features and rival decisions require exact answer passages and preserve boundaries", () => {
  const quote = "Acme can keep an audit history.";
  const answer =
    quote +
    " Another option is timebox. **Newsroom** covers both. DataNova publishes a review.";
  const question = JSON.stringify({
    items: [{ name: "Acme", matched: "Acme", infer: true, excerpt: answer }],
  });
  const capability = {
    attribute: "audit history",
    availability: "provided",
    plan: "",
  };
  const classify = (change: Partial<typeof capability>) =>
    parseAssessment(
      JSON.stringify({
        items: [
          {
            name: "Acme",
            tone: "neutral",
            recommended: null,
            excerpt: quote,
            capabilities: [{ ...capability, ...change }],
            alternatives: [
              { name: "timebox", alternative: true },
              { name: "Newsroom", alternative: false },
              { name: "Nova", alternative: true },
            ],
          },
        ],
      }),
      question,
      assessmentModel,
    );
  const known = [{ name: "Acme", aliases: [], exclusions: [] }];
  const mentions = extractMentions(answer, known);
  const result = classify({});
  expect(result[0]?.capabilities).toEqual([
    { quote, attribute: capability.attribute, plan: "", available: true },
  ]);
  expect(
    discoverCompetitors(answer, [], known, result).map((c) => c.name),
  ).toEqual(["timebox"]);
  expect(extractClaims(answer, mentions, result)).toMatchObject([
    {
      company: "Acme",
      attribute: "audit history",
      value: "yes",
      excerpt: quote,
    },
  ]);
  for (const change of [
    { attribute: "billing history" },
    { attribute: "billing" },
    { plan: "Starter" },
    { availability: "absent" },
  ]) {
    expect(extractClaims(answer, mentions, classify(change))).toEqual([]);
  }
});

test("formatting differences resolve to an exact unambiguous source and preserve explicit denials", () => {
  const answer = "1. **Acme**  does not support automated backups.";
  const raw = "Acme does not support automated backups.";
  const known = [{ name: "Acme", aliases: [], exclusions: [] }];
  const classify = (excerpt: string, availability: string) =>
    parseAssessment(
      JSON.stringify({
        items: [
          {
            name: "Acme",
            tone: "neutral",
            recommended: null,
            excerpt,
            capabilities: [
              { attribute: "automated backups", availability, plan: "" },
            ],
            alternatives: [],
          },
        ],
      }),
      JSON.stringify({
        items: [
          { name: "Acme", matched: "Acme", excerpt: answer, infer: true },
        ],
      }),
      assessmentModel,
    );
  const denied = classify(raw, "absent");
  expect(denied[0]?.excerpt).toBe(answer.slice(3));
  expect(denied[0]?.capabilities?.[0]).toMatchObject({
    quote: answer.slice(3),
    available: false,
  });
  expect(
    extractClaims(answer, extractMentions(answer, known), denied),
  ).toMatchObject([
    {
      attribute: "automated backups",
      value: "no",
      excerpt: answer.slice(3),
      start: 3,
      end: answer.length,
    },
  ]);
  expect(classify(raw, "provided")[0]?.capabilities).toBeUndefined();
  expect(
    classify("Acme supports automated backups.", "provided")[0]?.tone,
  ).toBe("unknown");
});
