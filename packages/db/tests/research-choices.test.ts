import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  candidateBatchSize,
  candidateTask,
  judgeAnswers,
  modelTask,
  defaultAutomationModel,
} from "@repo/contracts";
import { modelPayload } from "../src/model-provider";
import { recommendPage } from "../src/research-decisions";
import { rankCandidates } from "../src/research-engine-policy";
import { day } from "../src/keyword-rules";
import {
  applySearchJudgments,
  backlogNeeded,
  backlogShort,
  backlogTarget,
  earlyResearchAllowed,
  existingTopics,
  filterCandidates,
  ideasNeeded,
  isYoungSite,
  kdRecoveryKeys,
  keywordProposalTask,
  openCluster,
  overlappingPage,
  keywordEligibility,
  priorityMatch,
  topicPolicy,
  pageTypeOf,
  pageTypeRoom,
  passesJudge,
  proposalStrength,
  proposedKeywords,
  proposedSeeds,
  readJudgment,
  readSavedJudgment,
  reviewablePriority,
  rejectionReason,
  researchEveryMs,
  searchPlan,
  seedProposalTask,
  seedsFor,
  selectRanked,
  stripQuestionLead,
  type Candidate,
  type FilterContext,
  type ResearchHistory,
  type ResearchProfile,
} from "../src/research-choices";

const now = new Date("2026-12-01T00:00:00.000Z");
const ago = (days: number) =>
  new Date(now.getTime() - days * day).toISOString();

const profile: ResearchProfile = {
  name: "Alpine Supplies",
  domain: "www.alpine-supplies.example",
  url: "https://www.alpine-supplies.example/",
  about: "Winter equipment",
  details: "Gear advice for cross-country skiers",
  tagline: "Winter outdoors",
  capabilities: ["Ski sizing"],
  categories: [
    "Alpine Supplies",
    "Cross country",
    "Ski boots",
    "sizing",
    "SkiBoots",
  ],
  tags: ["Wax care"],
  market: "Canada",
  language: "en-CA",
  blockedTopics: ["rental car"],
};

function history(): ResearchHistory {
  return {
    pages: [
      {
        url: profile.url,
        title: "Supplies",
        keywords: ["Welcome", "Snow conditions — today"],
      },
      {
        url: profile.url + "ski%20boot-sizing.html?source=feed",
        title: "Choosing a boot",
        keywords: ["Equipment maintenance and fitting for new skiers"],
      },
    ],
    topics: [{ keyword: "Boot size chart", title: "Measurement advice" }],
    approved: ["What is the recommended length for my skis?"],
    tracked: ["Trail passes", "Trail maps", "Wax temperature"],
    rejected: [{ keyword: "Snow cars", reason: "Different audience" }],
    search: [
      {
        date: ago(2).slice(0, 10),
        queries: [{ query: "ski boots", impressions: 100, position: 15 }],
      },
      {
        date: ago(1).slice(0, 10),
        queries: [
          { query: "travel slots", impressions: 18, position: 20 },
          { query: "country tracks", impressions: 20, position: 18 },
          { query: "ski boot", impressions: 10, position: 15 },
        ],
      },
    ],
  };
}

const pass = { fit: 0.7, intent: "commercial", pitch: 0.49, evergreen: 0.5 };
function candidate(
  keyword: string,
  volume: number,
  kd: number | null,
): Candidate {
  return {
    keyword,
    volume,
    kd,
    detectedLanguage: "en",
    isAnotherLanguage: false,
  };
}

function context(): FilterContext {
  const { keywords, texts } = existingTopics(history());
  return {
    languageCode: profile.language,
    blockedTopics: profile.blockedTopics,
    takenKeywords: keywords,
    existingTexts: texts,
    kdCeiling: 15,
    pageTypeRoom: pageTypeRoom([]),
  };
}

test("seed priority uses the latest search data and changes as the site matures", () => {
  const source = history();
  const dead = new Set(["ski boots"]);
  expect(seedsFor(profile, source, dead, true)).toEqual({
    seeds: [
      "country tracks",
      "cross country",
      "recommended length",
      "snow conditions",
    ],
    skippedDead: 1,
  });
  expect(seedsFor(profile, source, dead, false).seeds).toEqual([
    "country tracks",
    "trail passes",
    "wax temperature",
    "snow conditions",
    "cross country",
    "recommended length",
    "wax care",
  ]);
  expect(stripQuestionLead("What is a how to article?", "en")).toBe("article");
  expect(stripQuestionLead("Qu'est-ce qu'une piste?", "fr-CA")).toBe(
    "une piste",
  );
  expect(stripQuestionLead("積雪とは？", "ja")).toBe("積雪");
});

test("model inputs preserve the site's audience, active topics, exclusions and evidence", () => {
  const source = history();
  const dead = new Set(["ski boots"]);
  const inputs = {
    profile,
    history: source,
    dead,
    open: ["Trail access"],
    strength: proposalStrength(14, null, 6),
  };
  const proposal = modelTask.parse(keywordProposalTask(inputs, 150));
  const full = keywordProposalTask(
    { ...inputs, open: ["Trail access", "Family trips"] },
    30,
  );
  expect(full).toMatchObject({
    instructions: expect.stringContaining("only within activeTopics"),
  });
  expect(proposal).toMatchObject({
    instructions: expect.stringContaining("When activeTopics is populated"),
  });
  const overlap = keywordProposalTask(
    { ...inputs, dead: new Set([...dead, "trail access"]) },
    150,
  );
  expect(overlap.state).toEqual(proposal.state);
  const crowded = keywordProposalTask(
    {
      ...inputs,
      history: {
        ...source,
        topics: Array.from({ length: 22 }, (_, i) => ({
          keyword: "covered " + i,
          title: "Covered " + i,
        })),
      },
    },
    150,
  );
  expect(crowded.state).toMatchObject({
    coveredTopics: [
      ...source.approved,
      ...Array.from({ length: 19 }, (_, i) => "covered " + i),
    ],
  });
  expect(keywordProposalTask({ ...inputs, open: [] }, 150).state).toMatchObject(
    {
      activeTopics: [],
      exhaustedTopics: [...dead],
    },
  );
  expect(proposal).toMatchObject({
    kind: "generate",
    format: "json",
    search: false,
    state: {
      site: profile,
      strength: { domainRating: 14, kdCeiling: 15, indexedPublications: 6 },
      activeTopics: ["Trail access"],
      exhaustedTopics: ["ski boots"],
    },
  });
  expect(proposal.state).toHaveProperty("observed.0.query", "country tracks");
  const payload = modelPayload(
    { ...defaultAutomationModel, connectionId: randomUUID(), version: 1 },
    proposal,
    "low",
    false,
  );
  if (!("input" in payload) || typeof payload.input !== "string")
    throw new Error("Expected a text payload");
  expect(payload.input).toContain(JSON.stringify(profile.capabilities));
  expect(payload.input).toContain(JSON.stringify(inputs.strength));
  expect(payload.input).toContain(profile.market);
  const wider = modelTask.parse(
    seedProposalTask(inputs, {
      failed: [{ ...pass, keyword: "wax alternatives", pitch: 0.51 }],
      seeds: ["cross country"],
      tooHard: { rejected: 11, kdCeiling: 15 },
    }),
  );
  expect(wider.state).toMatchObject({
    strength: inputs.strength,
    tracked: source.tracked,
    attempted: ["cross country"],
    difficulty: { rejected: 11, kdCeiling: 15 },
  });
  expect(wider.state).toHaveProperty("rejected.0.keyword", "wax alternatives");
  expect(wider.state).toHaveProperty("rejected.1.keyword", "Snow cars");
});

test("keyword proposals use the same measured or fallback difficulty as candidate filtering", () => {
  for (const [current, previous, indexed, rating, ceiling] of [
    [null, null, 0, null, 10],
    [null, 26, 15, 26, 25],
    [0, 40, 2, 0, 10],
    [43, 8, 32, 43, 35],
  ] as const) {
    const strength = proposalStrength(current, previous, indexed);
    const task = modelTask.parse(
      keywordProposalTask(
        { profile, history: history(), dead: new Set(), open: [], strength },
        30,
      ),
    );
    expect(task.state).toHaveProperty("strength", {
      domainRating: rating,
      kdCeiling: ceiling,
      indexedPublications: indexed,
    });
    const { kept } = filterCandidates(
      [
        candidate("seasonal trail maps", 60, ceiling),
        candidate("ski trail ticket prices", 130, ceiling + 1),
      ],
      { ...context(), kdCeiling: strength.kdCeiling },
    );
    expect(kept.map((row) => row.keyword)).toEqual(["seasonal trail maps"]);
  }
});

test("proposal normalization accepts both object and array responses without inventing measurement data", () => {
  const queries = [
    { keyword: "“Winter  boot rental?”", topic: "Boot-Rentals" },
    "winter boot rental",
    "boots",
    null,
    { keyword: "alpine routes", topic: "more than three words" },
    "where are the local ski trails today",
  ];
  const expected = [
    { keyword: "winter boot rental", topic: "boot rentals" },
    { keyword: "alpine routes", topic: "proposed" },
  ];
  expect(proposedKeywords(JSON.stringify({ keywords: queries }), 30)).toEqual(
    expected,
  );
  expect(proposedKeywords(JSON.stringify(queries), 1)).toEqual(
    expected.slice(0, 1),
  );
  expect(
    proposedSeeds(
      JSON.stringify({
        seeds: ["a", "long phrase with words", null, "waxing?", "ski  boots"],
      }),
    ),
  ).toEqual(["waxing", "ski boots"]);
  expect(() => proposedKeywords("{}", 30)).toThrow();
});

test("research keeps the first six topic labels and later queries from those topics", () => {
  const proposals = Array.from({ length: 7 }, (_, i) => ({
    keyword: "guide " + i,
    topic: "subject " + i,
  }));
  proposals.push({ keyword: "extra guide", topic: "subject 0" });
  expect(proposedKeywords(JSON.stringify(proposals), 30)).toEqual([
    ...proposals.slice(0, 6),
    proposals[7]!,
  ]);
});

test("each research batch reserves one independent format judgment per candidate", () => {
  const terms = Array.from({ length: candidateBatchSize() }, (_, i) =>
    candidate("alpine course " + i, 100, 0),
  );
  const task = candidateTask(profile, terms);
  const values = Object.fromEntries(
    terms.flatMap((_, i) => [
      ["fit_" + i, { noul: pass.fit }],
      ["intent_" + i, { choice: pass.intent }],
      ["format_" + i, { choice: "guide" }],
      ["pitch_" + i, { noul: pass.pitch }],
      ["evergreen_" + i, { noul: pass.evergreen }],
    ]),
  );
  expect(Object.keys(task.questions)).toHaveLength(40);
  const result = judgeAnswers(task.questions, values);
  expect(result.answers).toBeDefined();
  expect(readJudgment(result.answers!, terms.length - 1)).toEqual({
    ...pass,
    format: "guide",
  });
  expect(() => readJudgment(result.answers!, terms.length)).toThrow();
  expect(passesJudge(pass)).toBeTrue();
  expect(passesJudge({ ...pass, intent: "informational" })).toBeTrue();
  for (const change of [
    { fit: 0.699 },
    { evergreen: 0.499 },
    { pitch: 0.5 },
    { intent: "navigational" },
    { intent: "transactional" },
    { intent: null },
  ]) {
    expect(passesJudge({ ...pass, ...change })).toBeFalse();
    expect(rejectionReason({ ...pass, ...change })).not.toBe("");
  }
});

test("the model chooses the format independently of wording, intent and marketing priority", () => {
  const priority = { kind: "audience" as const, text: "今すぐ予約" };
  const site = { ...profile, priority, language: "ja", market: "Japan" };
  const terms = ["今すぐ予約", "boots vs skis", "初心者の服装", "選び方"].map(
    (keyword) => candidate(keyword, 100, 8),
  );
  const task = candidateTask(site, terms);
  const formats = ["landing", "guide", "audience", "comparison"] as const;
  const { answers } = judgeAnswers(
    task.questions,
    Object.fromEntries(
      terms.flatMap((_, i) => [
        ["fit_" + i, { noul: pass.fit }],
        [
          "intent_" + i,
          { choice: i === 0 ? "transactional" : "informational" },
        ],
        ["format_" + i, { choice: formats[i] }],
        ["pitch_" + i, { noul: pass.pitch }],
        ["evergreen_" + i, { noul: pass.evergreen }],
        ["goal_" + i, { noul: i === 0 ? 1 : 0 }],
      ]),
    ),
  );
  const rows = terms.map((term, i) => ({
    ...term,
    ...readJudgment(answers!, i),
    cluster: null,
  }));
  expect(rows.every(passesJudge)).toBeTrue();
  const results = selectRanked(rows, {
    needed: 4,
    visibleNeeded: 4,
    young: false,
    open: [],
    policy: {
      ...topicPolicy(site, history()),
      disabledTypes: ["comparison", "audience"],
    },
  });
  expect(results.map((row) => row.format)).toEqual([...formats]);
  expect(results.map((row) => row.status)).toEqual([
    "approved",
    "approved",
    "deferred",
    "deferred",
  ]);
  expect(passesJudge({ ...rows[0]!, pitch: 0.9 })).toBeFalse();
  expect(passesJudge({ ...rows[0]!, intent: "navigational" })).toBeFalse();
});

test("a missing or invalid format cannot qualify a new candidate while previous reports remain readable", () => {
  const choice = (value: string) => ({
    type: "choice" as const,
    choice: value,
    confidence: 1,
    probabilities: { [value]: 1 },
  });
  const previous = {
    fit_0: { type: "noul" as const, noul: 0.9 },
    evergreen_0: { type: "noul" as const, noul: 0.9 },
    pitch_0: { type: "noul" as const, noul: 0.2 },
    intent_0: choice("comparison"),
  };
  expect(readSavedJudgment(previous, 0)).toMatchObject({
    intent: "commercial",
    format: "comparison",
  });
  expect(
    readSavedJudgment({ ...previous, intent_0: choice("informational") }, 0)
      .format,
  ).toBeUndefined();
  expect(() => readJudgment(previous, 0)).toThrow();
  expect(() =>
    readJudgment({ ...previous, format_0: choice("other") }, 0),
  ).toThrow();
});

test("research accepts unspaced search phrases and combining marks in local markets", () => {
  expect(proposedKeywords(JSON.stringify(["写真を編集"]), 5)).toEqual([
    { keyword: "写真を編集", topic: "proposed" },
  ]);
  for (const [language, category, query] of [
    ["ja", "写真編集", "写真を編集"],
    ["hi", "फोटो", "फोटो सुधार"],
  ] as const) {
    const source = history();
    source.search = Array.from({ length: 25 }, (_, i) => ({
      date: ago(i + 1).slice(0, 10),
      queries: [{ query, impressions: 5, position: 20 }],
    }));
    const plan = searchPlan(
      { ...profile, language, categories: [category] },
      source,
      now,
      { total: 0, approved: 0, fromSearch: 0 },
    );
    expect(plan.batch.map((item) => item.keyword)).toEqual([query]);
    applySearchJudgments(plan, 0, [
      { ...pass, format: "landing", intent: "transactional" },
    ]);
    expect(plan.batch[0]?.status).toBe("approved");
  }
});

test("page limits apply after the model selects the format and before adding an idea", () => {
  const filter = context();
  const pool = [
    candidate("  SKI  BOOT sizing", 100, 5),
    candidate("boot size charts", 100, 5),
    candidate("equipment fitting maintenance", 100, 5),
    candidate("What is skate skiing", 50, 15),
    candidate("What is ice", 100, 4),
    candidate("Best snow shoes", 200, 0),
    candidate("best rental cars", 200, 0),
    candidate("top 5 skis", 0, null),
    candidate("best ski apps", 500, 0),
    candidate("ski pole repairs", 49, 0),
    candidate("beeswax", 70, 16),
    { ...candidate("ski length", 90, 5), detectedLanguage: "es-ES" },
    { ...candidate("ski size", 90, 5), isAnotherLanguage: true },
    candidate("Moonlight trail", 120, null),
    candidate("moonlight trail", 100, 0),
    candidate("wax removal", 90, 0),
  ];
  const result = filterCandidates(pool, filter);
  expect(result.kept.map((row) => row.keyword)).toEqual([
    "best snow shoes",
    "moonlight trail",
    "what is ice",
    "wax removal",
    "what is skate skiing",
  ]);
  expect(result.dropped).toEqual({
    volume: 1,
    kd: 1,
    blocked: 3,
    duplicate: 1,
    "near-duplicate": 2,
    language: 2,
  });
  expect(filter.pageTypeRoom?.listLike).toBe(2);
  const selected = selectRanked(
    result.kept.map((row) => ({
      ...row,
      format: "guide" as const,
      cluster: null,
    })),
    { needed: 6, visibleNeeded: 6, young: false, open: [], policy: filter },
  );
  expect(
    selected
      .filter((row) => row.status === "deferred")
      .map((row) => row.reason),
  ).toEqual(["List and glossary limit reached"]);
  expect(filter.pageTypeRoom?.listLike).toBe(2);
  expect(pageTypeOf("best time for skiing")).toBeNull();
  expect(pageTypeOf("מה ההבדל בין גלישה להליכה")).toBeNull();
  expect(pageTypeOf("אפליקציות סקי מומלצות")).toBe("self-promo");
});

test("difficulty recovery picks the highest measured volume for terms with no available score", () => {
  const input = [
    candidate("Ski waxing", 50, null),
    candidate("ski waxing", 95, null),
    candidate("ski size", 75, null),
    candidate("frozen lake", 80, null),
    candidate("ski boots", 100, null),
    candidate("Ski Boots", 80, 20),
    candidate("top 3 skis", 100, null),
    candidate("boot size chart", 200, null),
    candidate("boot measurement advice", 250, null),
    candidate("ski boot size chart", 300, null),
    candidate("rental car", 55, null),
    candidate("what is frost", 10, null),
  ];
  const filter = context();
  expect(kdRecoveryKeys(input, filter, 2)).toEqual([
    "ski waxing",
    "frozen lake",
  ]);
  expect(filter.pageTypeRoom).toEqual({ listLike: 2 });
});

test("distinct comparisons are eligible immediately without changing list limits or young site topic caps", () => {
  const prior = [
    { keyword: "boots vs shoes" },
    { keyword: "What is skiing" },
    { keyword: "6 tips for hiking" },
  ];
  const filter = {
    ...context(),
    pageTypeRoom: pageTypeRoom(prior),
    existingTexts: prior.map((row) => row.keyword),
  };
  expect(filter.pageTypeRoom.listLike).toBe(0);
  expect(keywordEligibility("shoes versus boots", filter)).toBe(
    "Similar to an existing topic",
  );
  expect(
    keywordEligibility("3 tips for waterskiing", {
      ...filter,
      format: "guide",
    }),
  ).toBe("List and glossary limit reached");
  expect(keywordEligibility("top 5 boot apps", filter)).toContain("ranking");
  expect(keywordEligibility("best boot alternatives", filter)).toBeNull();
  expect(
    keywordEligibility("how to pick boots", {
      ...filter,
      format: "audience",
      disabledTypes: ["audience"],
    }),
  ).toContain("disabled");
  expect(
    keywordEligibility("boots vs skis", {
      ...filter,
      format: "audience",
      disabledTypes: ["audience"],
    }),
  ).toContain("disabled");
  expect(
    keywordEligibility("snow vs rain", {
      ...filter,
      disabledTypes: ["comparison"],
    }),
  ).toBeNull();
  expect(
    keywordEligibility("snow vs rain", {
      ...filter,
      format: "guide",
      disabledTypes: ["comparison"],
    }),
  ).toBeNull();
  expect(
    keywordEligibility("choosing bindings", {
      ...filter,
      format: "comparison",
      disabledTypes: ["comparison"],
    }),
  ).toContain("disabled");
  expect(
    filterCandidates(
      [
        "boots vs shoes",
        "skins vs wax",
        "pole alternatives",
        "downhill versus slalom",
      ].map((keyword) => candidate(keyword, 80, 8)),
      filter,
    ).kept,
  ).toHaveLength(3);
  expect(isYoungSite(ago(89.99), now.getTime())).toBeTrue();
  expect(isYoungSite(ago(90), now.getTime())).toBeFalse();
});

test("Search Console and both market strategies share comparison eligibility, destination and duplicate intent", () => {
  const source = history();
  const keyword = "ski boots vs snowshoes";
  const reversed = "snowshoes versus ski boots";
  const alternative = "trail boots alternatives";
  source.search = Array.from({ length: 25 }, (_, i) => ({
    date: ago(i + 1).slice(0, 10),
    queries: [keyword, reversed, alternative, "top 5 ski boots"].map(
      (query, id) => ({ query, impressions: 10 - id, position: 20 }),
    ),
  }));
  const stats = { total: 0, approved: 0, fromSearch: 0 };
  const plan = searchPlan(profile, source, now, stats);
  applySearchJudgments(
    plan,
    0,
    plan.batch.map(() => ({ ...pass, format: "comparison" })),
  );
  const admitted = plan.decisions.filter((row) => row.status === "approved");
  expect(admitted.map((row) => row.keyword)).toEqual([keyword, alternative]);
  const duplicate = plan.decisions.find((row) => row.keyword === reversed);
  expect(duplicate?.reason).toContain("Similar");
  const market = {
    ...context(),
    ...topicPolicy(profile, source),
  };
  const pool = [
    candidate(keyword, 75, 8),
    candidate(reversed, 70, 5),
    candidate(alternative, 100, 3),
  ];
  expect(filterCandidates(pool, market).kept.map((c) => c.keyword)).toEqual([
    alternative,
    keyword,
  ]);
  source.topics.push(
    ...admitted.map((row) => ({ keyword: row.keyword, title: null })),
  );
  expect(
    filterCandidates(pool, { ...market, ...topicPolicy(profile, source) }).kept,
  ).toHaveLength(0);
  const pages = [
    {
      url: profile.url + "guides/ski-boots-vs-snowshoes",
      title: keyword,
      keywords: [],
    },
  ];
  expect(overlappingPage(reversed, pages)).toBe(pages[0]!.url);
  expect(overlappingPage(alternative, pages)).toBeUndefined();
  const disabled = { ...profile, disabledTypes: ["comparison"] };
  const restricted = searchPlan(
    disabled,
    { ...source, topics: [] },
    now,
    stats,
  );
  expect(restricted.batch.length).toBeGreaterThan(0);
  applySearchJudgments(
    restricted,
    0,
    restricted.batch.map(() => ({ ...pass, format: "comparison" })),
  );
  expect(
    restricted.batch.every((row) => row.reason.includes("disabled")),
  ).toBeTrue();
});

test("a marketing priority selects a matching task without changing measured rankings or filling missing metrics", () => {
  const priority = { kind: "audience" as const, text: "cross country skiers" };
  const focused = { ...profile, priority };
  const source = history();
  const phrase = "ski poles for cross country skiers";
  expect(priorityMatch(phrase, priority)).toBeTrue();
  expect(priorityMatch("cross country", priority)).toBeFalse();
  expect(seedsFor(focused, source, new Set(), true).seeds[0]).toBe(
    priority.text,
  );
  const task = candidateTask(focused, [candidate(phrase, 100, 10)]);
  const { answers } = judgeAnswers(task.questions, {
    fit_0: { noul: 0.93 },
    intent_0: { choice: "informational" },
    format_0: { choice: "audience" },
    pitch_0: { noul: 0.1 },
    evergreen_0: { noul: 0.8 },
    goal_0: { noul: 0.92 },
  });
  expect(readJudgment(answers!, 0)).toMatchObject({
    intent: "informational",
    format: "audience",
    goalMatch: true,
  });
  const policy = topicPolicy(focused, source);
  const ranked = rankCandidates(
    [
      { ...candidate("slalom race timing", 1000, 3), ...pass },
      { ...candidate(phrase, 50, 9), ...readJudgment(answers!, 0) },
    ],
    new Map(),
    new Map(),
    null,
  );
  const selected = selectRanked(ranked, {
    needed: 1,
    visibleNeeded: 1,
    young: true,
    open: [],
    policy,
  });
  expect(selected[0]).toMatchObject({
    keyword: phrase,
    rank: 1,
    status: "approved",
    volume: 50,
    kd: 9,
  });
  expect(selected[1]).toMatchObject({ rank: 0, status: "deferred" });
  const unknown = recommendPage(
    {
      keyword: phrase,
      status: "approved",
      reason: "Awaiting review",
      source: "discovery",
      days: null,
      impressions: null,
      position: null,
      volume: null,
      difficulty: null,
      fit: pass.fit,
      evergreen: pass.evergreen,
      competitor: pass.pitch,
      intent: "informational",
      cluster: null,
      shortlist: null,
      rank: null,
      worth: null,
      competition: null,
    },
    readJudgment(answers!, 0),
    focused,
    source,
  );
  expect(unknown).toMatchObject({
    status: "pending",
    reviewRequired: true,
    priority,
    format: "audience",
    volume: null,
    difficulty: null,
  });
  expect(unknown.reason).toContain("unknown");
  expect(
    keywordEligibility(phrase, {
      ...policy,
      format: "audience",
      disabledTypes: ["audience"],
    }),
  ).toContain("disabled");
});

test("strategic proposals still require demand and language screening before format is determined", () => {
  const missing = {
    ...candidate("ski boot alternatives", 90, null),
    volume: null,
    proposed: true,
  };
  const policy = {
    ...context(),
    priority: { kind: "decision" as const, text: "ski boot alternatives" },
  };
  expect(reviewablePriority([missing, missing], policy)).toEqual([missing]);
  expect(
    reviewablePriority([missing], { ...policy, disabledTypes: ["comparison"] }),
  ).toEqual([missing]);
  for (const failure of [
    { kd: policy.kdCeiling + 1 },
    { volume: 0 },
    { isAnotherLanguage: true },
    { kd: 2, volume: 50 },
  ]) {
    expect(
      reviewablePriority([{ ...missing, ...failure }, missing], policy),
    ).toEqual([]);
  }
});

test("deferred topics leave capacity for the next eligible cluster", () => {
  const rows = ["skiing", "boots", "wax", null, "skiing"].map((cluster, i) => ({
    ...candidate("topic " + i, 50, 10),
    cluster,
  }));
  const limits = { needed: 4, visibleNeeded: 2, open: ["boots"], young: true };
  expect(selectRanked(rows, limits).map((row) => row.status)).toEqual([
    "approved",
    "approved",
    "deferred",
    "pending",
    "pending",
  ]);
  expect(
    selectRanked(rows, { ...limits, young: false }).map((row) => row.status),
  ).toEqual(["approved", "approved", "pending", "pending", "deferred"]);
  expect(openCluster(["wax", "boots", "boots", "wax"])).toBe("wax");
  expect(openCluster([...Array(12).fill("boots"), "wax"])).toBeNull();
  expect(ideasNeeded(1, 3)).toBe(5);
  expect(backlogNeeded(1, backlogTarget(3))).toBe(23);
  expect(backlogShort(12, 3)).toBeFalse();
  expect(backlogTarget(0)).toBe(8);
  expect(backlogTarget(99)).toBe(100);
  expect(earlyResearchAllowed({ recent_added: [1, 0] })).toBeFalse();
  expect(researchEveryMs({ recent_added: [0, 0] })).toBe(28 * day);
  expect(researchEveryMs({ recent_added: [1, 0] })).toBe(6.5 * day);
});

test("Search Console requires observed dates, weighted position, demand and queue room before judging", () => {
  const source = history();
  source.search = Array.from({ length: 25 }, (_, i) => ({
    date: ago(i + 1).slice(0, 10),
    queries:
      i >= 5
        ? []
        : [
            {
              query: "country ski gear",
              impressions: i ? 2 : 22,
              position: i ? 1 : 15,
            },
            { query: "cross country poles", impressions: 9, position: 14 },
            { query: "cross country racing", impressions: 8, position: 14 },
            { query: "country race course", impressions: 7, position: 14 },
            { query: "country ski trail", impressions: 6, position: 10 },
            { query: "best country apps", impressions: 10, position: 50 },
            { query: "country maps", impressions: 5, position: 50 },
            { query: "country rental cars", impressions: 15, position: 50 },
            { query: "country boots?", impressions: 15, position: 50 },
            { query: "alpine weather", impressions: 10, position: 50 },
            { query: "ski boot sizing", impressions: 40, position: 20 },
            ...(i < 4
              ? [{ query: "country ski rules", impressions: 25, position: 20 }]
              : []),
          ],
  }));
  const stats = { total: 8, fromSearch: 5, approved: 5 };
  const plan = searchPlan(profile, source, now, stats);
  expect(plan.room).toBe(2);
  expect(plan.batch.map((row) => row.keyword)).toEqual([
    "alpine weather",
    "cross country poles",
    "cross country racing",
    "country race course",
  ]);
  const weighted = plan.decisions.find(
    (row) => row.keyword === "country ski gear",
  );
  expect(weighted?.position).toBeCloseTo(338 / 30);
  expect(weighted?.status).toBe("deferred");
  expect(plan.decisions.filter((row) => row.status === "skipped")).toHaveLength(
    7,
  );
  applySearchJudgments(plan, 5, [{ ...pass, fit: 0.1 }, pass, pass, pass]);
  expect(plan.batch.map((row) => row.status)).toEqual([
    "rejected",
    "approved",
    "pending",
    "deferred",
  ]);
  expect(
    searchPlan(profile, source, now, { ...stats, fromSearch: 7 }).batch,
  ).toHaveLength(0);
  source.search.pop();
  source.search.push(source.search[0]!);
  expect(searchPlan(profile, source, now, stats).batch).toHaveLength(0);
});
