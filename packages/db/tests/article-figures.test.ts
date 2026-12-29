import { expect, test } from "bun:test";
import { type EvidenceSheet, type ArticlePlan } from "@repo/contracts";
import { articlePalette, figuresFor } from "../src/article-writer-art";

const heading = "Compare editions";
const alt = "A comparison of the changes between editions.";
const url = "https://example.org/editions";
const plan: ArticlePlan = {
  mode: "new",
  targetUrl: null,
  archetype: "comparison",
  angle: "Differences between editions",
  reader: "Student",
  intent: ["Compare"],
  gain: { type: "comparison_table", backedBy: ["f1", "S1"], where: heading },
  title: heading,
  slug: "editions",
  description: alt,
  introduction: "",
  sections: [
    {
      heading,
      outcome: "Choose an edition",
      format: "steps",
      factIds: ["f1", "S1"],
    },
  ],
  faq: [],
  targetWords: 900,
  reviews: [],
  layout: { summary: false, table: false, faq: false },
};
const sheet: EvidenceSheet = {
  keyword: "editions",
  intent: "comparison",
  grounding: "serp",
  sources: [],
  facts: [
    {
      id: "f1",
      url,
      claim: "Earlier edition",
      quote: "Early buyers save 10%.",
      date: null,
      kind: "discount",
      support: 1,
    },
  ],
  site: {
    name: "Publisher",
    url: "https://publisher.example/",
    about: "",
    tone: "",
    ownerFacts: [],
    rivals: [],
    queries: [],
    alreadyRanks: null,
    pages: [
      {
        n: 1,
        url: "https://publisher.example/offers",
        title: "Discounts",
        why: "Pricing",
        snippet: "New edition saves 20%.",
        says: [],
      },
    ],
  },
  coverage: [],
  medianWords: 900,
  peopleAlsoAsk: [],
  relatedSearches: [],
  unread: [],
  organic: [],
  retrievedAt: "2026-01-01T00:00:00Z",
};
const palette = articlePalette("sample", ["#101114", "#049caa"], []);
const draft = {
  markdown:
    "## " + heading + "\nCompare the early 10% offer and the new 20% offer.",
  faqHeading: null,
};
const header = [
  "=== FIGURE",
  "SECTION: 1",
  "FACTS: f1, S1",
  "ALT: " + alt,
  "CAPTION: Compare the offers",
  "",
].join("\n");
const vector =
  '<svg fill="none" stroke="#fff" viewBox="0 0 1200 360"><rect x="40" y="30" width="200" height="100"/><line x1="240" y1="80" x2="300" y2="80"/><text x="140" y="80" fill="#fff" text-anchor="middle" font-size="30px" onclick="x()">Earlier edition</text></svg>';
const legacy = (svg: string) =>
  JSON.stringify({
    figures: [
      {
        kind: "diagram",
        section: 1,
        alt,
        caption: "Compare offers",
        factIds: ["f1", "S1"],
        svg,
      },
    ],
  });
const render = (reply: string) =>
  figuresFor(reply, draft, plan, sheet, palette);

test("literal SVG blocks keep labels, lines, inherited paints and proportions inside the article canvas", () => {
  const block = header + vector;
  const result = render(block + "\n" + block);
  expect(result).toHaveLength(1);
  const figure = result[0]!;
  expect(figure.factIds).toEqual(["f1", "S1"]);
  expect(figure.heading).toBe(heading);
  expect(figure.svg).toContain('viewBox="0 0 1200 360"');
  expect(figure.svg).toContain('<g fill="none" stroke="#fff">');
  expect(figure.svg).toContain('<line x1="240" y1="80" x2="300" y2="80"/>');
  expect(figure.svg).toContain('textLength="172"');
  expect(figure.svg).toContain('font-size="30px" stroke="none"');
  expect(figure.svg).not.toContain("onclick");
  expect(
    render(block.replace("FACTS: f1, S1", "NAME: Offers"))[0]?.factIds,
  ).toEqual(["f1", "S1"]);
});

test("drawing and caption measurements must refer to section evidence and appear in the final article", () => {
  const block = header + vector;
  for (const rejected of [
    block.replace("f1", "f2"),
    block.replace("SECTION: 1", "SECTION: 2"),
    block.replace("1200", "1000"),
    block.replace("360", "710"),
    block.replace("360", "130"),
    block.replace("viewBox", "data-viewBox"),
    block.replace("Earlier edition", ""),
    block.replace("Earlier edition", "90%"),
    block.replace("Compare the offers", "42 votes"),
    block.replace("<line", "<foreignObject/><line"),
  ])
    expect(render(rejected)).toEqual([]);
  const chart =
    header +
    'BARS: [{"label":"Early","value":"10%"},{"label":"Late","value":"20%"}]';
  expect(render(chart)[0]?.kind).toBe("chart");
  expect(render(chart.replace("f1, S1", "f1"))).toEqual([]);
  expect(render(chart.replace("10%", "10"))).toEqual([]);
  expect(
    figuresFor(
      chart,
      { ...draft, markdown: draft.markdown.replace("20%", "more") },
      plan,
      sheet,
      palette,
    ),
  ).toEqual([]);
});

test("legacy diagrams with a structured scene or quoted SVG use the same restricted SVG vocabulary", () => {
  const structured = JSON.stringify({
    viewBox: "0 0 1200 480",
    elements: [
      {
        type: "rect",
        x: 14,
        y: 30,
        width: 200,
        height: 100,
        fill: "url(example)",
      },
      { type: "text", x: 40, y: 84, text: "Early & late", onload: "alert()" },
    ],
  });
  const svg = render(legacy(structured))[0]?.svg;
  expect(svg).toContain("Early &amp; late");
  expect(svg).not.toContain("url(");
  expect(svg).not.toContain("onload");
  const encoded = JSON.stringify({ type: "svg", content: vector }) + "]}";
  expect(render(legacy(encoded))).toHaveLength(1);
  expect(render(legacy(encoded.replace("<line", "<script/><line")))).toEqual(
    [],
  );
  expect(render(legacy(encoded.replace("Earlier edition", "99%")))).toEqual([]);
  expect(render(legacy(structured.replace("rect", "image")))).toEqual([]);
});

test("unreadable scenes rebuild only cited steps and choices from the assigned section", () => {
  const entry = legacy('{"elements":[{"type":"text"}]}');
  const cite = " [editions](" + url + ")";
  const citations = [
    {
      section: heading,
      url,
      title: "Offers",
      factIds: ["f1"],
      internal: false,
    },
  ];
  const markdown =
    "## " +
    heading +
    "\n1. **Choose an edition.**" +
    cite +
    "\n2. **Apply the offer.**" +
    cite +
    "\n3. **Skip this uncited claim.**\n";
  const results = figuresFor(
    entry,
    { ...draft, markdown, citations },
    plan,
    sheet,
    palette,
  );
  expect(results[0]?.factIds).toEqual(["f1"]);
  expect(results[0]?.svg).toContain("Apply the offer.");
  expect(results[0]?.svg).not.toContain("Skip this uncited claim.");
  expect(
    figuresFor(entry, { ...draft, markdown }, plan, sheet, palette),
  ).toEqual([]);
  const table =
    "## " +
    heading +
    "\n| Edition | Offer | Source |\n| First | Early | " +
    cite +
    " |\n| Second | Later | " +
    cite +
    " |";
  const figure = figuresFor(
    entry,
    { ...draft, markdown: table, citations },
    plan,
    sheet,
    palette,
  )[0];
  expect(figure?.svg).toContain("First");
  expect(figure?.svg).toContain("Later");
  expect(
    figuresFor(
      entry,
      { ...draft, markdown: table.replace("Later", "20%"), citations },
      plan,
      sheet,
      palette,
    ),
  ).toEqual([]);
});

test("site-specific figure counts allow one to four separate, supported sections", () => {
  const sections = Array.from({ length: 4 }, (_, index) => ({
    ...plan.sections[0]!,
    heading: "Comparison " + index,
  }));
  const article = {
    ...draft,
    markdown: sections
      .map((s) => draft.markdown.replace(heading, s.heading))
      .join("\n\n"),
  };
  const reply = sections
    .map(
      (_, index) =>
        header.replace("SECTION: 1", "SECTION: " + (index + 1)) + vector,
    )
    .join("\n");
  for (const maximum of [1, 2, 3, 4]) {
    const figures = figuresFor(
      reply,
      article,
      { ...plan, sections },
      sheet,
      palette,
      maximum,
    );
    expect(figures.map((f) => f.heading)).toEqual(
      sections.slice(0, maximum).map((s) => s.heading),
    );
  }
});

test("narrow circular nodes make space for centered labels and leave the connector caption outside neighboring boxes", () => {
  const svg =
    '<svg viewBox="0 0 1200 320"><circle cx="165" cy="150" r="56" fill="none" stroke="#fff"/><text x="165" y="158" text-anchor="middle" font-size="32">Older edition</text><rect x="680" y="80" width="265" height="140"/><text x="630" y="150" font-size="28" stroke-width="8">Compare</text></svg>';
  const image = render(header + svg)[0]!.svg;
  expect(image).not.toContain("<circle");
  expect(image).not.toContain('x="630"');
  expect(image).toContain('paint-order="stroke"');
  expect(image).not.toContain('stroke-width="8"');
  expect(image).toContain(">Older edition</text>");
  expect(image).toContain(">Compare</text>");
});

test("single decision labels align to their diamond and multiline labels retain both baselines", () => {
  const svg =
    '<svg viewBox="0 0 1200 400"><polygon points="50,180 150,100 250,180 150,260" fill="none" stroke="#fff"/><text x="150" y="170" text-anchor="middle" font-size="30">Earlier?</text></svg>';
  const one = render(header + svg)[0]!.svg;
  expect(one).toContain('y="190.5"');
  const multi = render(
    header +
      svg.replace(
        "</svg>",
        '<text x="150" y="205" text-anchor="middle" font-size="30">Later?</text></svg>',
      ),
  )[0]!.svg;
  expect(multi).toContain('y="170"');
  expect(multi).toContain('y="205"');
});

test("connector lines stay behind labelled nodes without changing unrelated fills", () => {
  const svg =
    '<svg viewBox="0 0 1200 360"><line x1="140" y1="80" x2="600" y2="80" stroke="#fff"/><rect x="40" y="30" width="200" height="100" fill="none" stroke="#fff"/><rect x="500" y="30" width="200" height="100" fill="#202020"/><rect x="800" y="30" width="200" height="100" fill="none"/><text x="140" y="88" text-anchor="middle" font-size="24">Earlier</text><text x="600" y="88" text-anchor="middle" font-size="24">Later</text></svg>';
  const image = render(header + svg)[0]!.svg;
  expect(image).toContain(
    'height="100" fill="' + palette.base + '" stroke="#fff"',
  );
  expect(image).toContain('height="100" fill="#202020"');
  expect(image).toContain(
    'x="800" y="30" width="200" height="100" fill="none"',
  );
  expect(image).toContain('<line x1="140" y1="80" x2="600" y2="80"');
});

test("SVG comparisons decode entities only inside text and escape them exactly once", () => {
  const svg = render(
    header +
      vector.replace(
        "Earlier edition",
        "&lt; 10% &amp; &#x2265; &#50;0% &gt; &quot;&apos;",
      ),
  )[0]?.svg;
  expect(svg).toContain("&lt; 10% &amp; ≥ 20% &gt; &quot;'");
  expect(svg).not.toContain("&amp;lt;");
  expect(render(header + vector.replace("Earlier edition", "&#57;0%"))).toEqual(
    [],
  );
  const text = render(
    header + vector.replace("Earlier edition", "&lt;script&gt;"),
  )[0]?.svg;
  expect(text).not.toContain("<script>");
});

test("comparison rows wrap wide labels and reserve separate space for each arrow", () => {
  const rows = [
    ["Wide WWWWWWWWWW words", "A longer description for this edition"],
    ["Discounts & offers", "Early buyers save 10%"],
    ["中文长标题用于比较不同版本的折扣", "New edition saves 20%"],
  ];
  const reply = header + "ROWS: " + JSON.stringify(rows);
  const figure = render(reply)[0]!;
  expect(figure.kind).toBe("diagram");
  expect(figure.svg).toContain("Discounts &amp; offers");
  expect(figure.svg).toContain(">Wide WWWWWWWWWW</text>");
  expect(figure.svg).toContain(">words</text>");
  expect(figure.svg).toContain("Early buyers save 10%");
  expect(figure.svg).toContain("New edition saves 20%");
  expect(figure.svg).toContain('viewBox="0 0 1200 392"');
  expect(figure.svg.match(/<path /g)).toHaveLength(3);
  expect(figure.svg.match(/<rect x=/g)).toHaveLength(3);
  expect(render(reply.replace("20%", "90%"))).toEqual([]);
  expect(render(reply.replace("f1, S1", "f1"))).toEqual([]);
});

test("step rows have numbered markers and keep all figure content inert", () => {
  const rows = [
    ["Choose an edition"],
    ["Check the discount > 10% & date"],
    ['<script>alert("x")</script>'],
  ];
  const image = render(header + "ROWS: " + JSON.stringify(rows))[0]!.svg;
  expect(image.match(/<circle /g)).toHaveLength(3);
  expect(image).toContain("Check the discount &gt; 10% &amp; date");
  expect(image).not.toContain("<script");
  expect(image).toContain("alert(&quot;x&quot;)");
});

test("malformed or unreadable rows are omitted without suppressing a valid later figure", () => {
  for (const rows of [
    [["Only one"]],
    [["One"], ["Two", "Extra"]],
    [["First"], [null]],
    [["First"], [""]],
    [["First"], ["W".repeat(80)]],
    [["Long label ".repeat(15)], ["Other"]],
    Array.from({ length: 6 }, () => ["Too many"]),
  ]) {
    const invalid = header + "ROWS: " + JSON.stringify(rows);
    expect(render(invalid)).toEqual([]);
    expect(render(invalid + "\n" + header + vector)[0]?.svg).toContain(
      "Earlier edition",
    );
  }
});

test("older SVG responses with crossing boxes, overlapping labels or clipped text are excluded", () => {
  const svg =
    '<svg viewBox="0 0 1200 360"><rect x="60" y="30" width="320" height="116"/><rect x="400" y="30" width="320" height="116"/><text x="220" y="92" text-anchor="middle" font-size="32">First choice</text><text x="560" y="92" text-anchor="middle" font-size="32">Second choice</text></svg>';
  expect(render(header + svg)).toHaveLength(1);
  for (const invalid of [
    svg.replace('x="400"', 'x="350"'),
    svg.replace('x="560"', 'x="220"'),
    svg.replace('y="92"', 'y="8"'),
    svg.replace('y="92"', 'y="144"'),
    svg.replace('x="400"', 'x="900"'),
    svg.replace("First choice", "W".repeat(80)),
  ]) {
    expect(render(header + invalid)).toEqual([]);
    expect(render(legacy(invalid))).toEqual([]);
  }
});
