import {
  canonicalPage,
  partialSearch,
  type KeywordInput,
  type KeywordResponse,
  type TraceItem,
  type TraceSection,
} from "@repo/contracts";

export function sourceUrl(raw: unknown) {
  const page = typeof raw === "string" && canonicalPage(raw);
  if (!page) return;
  const url = new URL(page);
  for (const name of url.searchParams.keys()) {
    if (
      /(?:token|auth|credential|password|secret|signature|session|api[-_]?key|^key$|^sig$|^code$)/i.test(
        name,
      )
    )
      return;
  }
  return page;
}

function stats(fields: Record<string, string | number | null | undefined>) {
  return Object.entries(fields)
    .filter(([, value]) => value != null)
    .map(([key, value]) => key + " " + value)
    .join(" · ");
}

export function keywordSections(
  input: KeywordInput,
  response: KeywordResponse | null,
) {
  const search: TraceItem[] = [
    { label: "Operation", value: input.operation },
    { label: "Market", value: input.country + " · " + input.language },
  ];
  if (input.domain) search.push({ label: "Domain", value: input.domain });
  if (["snapshot", "rank", "live"].includes(input.operation))
    search.push({
      label: partialSearch(response) ? "Requested depth" : "Search depth",
      value: String(input.depth),
    });
  for (const keyword of input.keywords)
    search.push({ label: "Query", value: keyword });
  const sections: TraceSection[] = [
    { kind: "input", title: "Search", items: search },
  ];
  if (!response) return sections;
  const output = (title: string, items: TraceItem[]) => {
    if (items.length) sections.push({ kind: "output", title, items });
  };
  const result: TraceItem[] = [];
  if (response.failure)
    result.push({
      label: "Provider response",
      value: partialSearch(response) ? "Partial results" : response.failure,
    });
  if (response.returned != null)
    result.push({ label: "Returned", value: String(response.returned) });
  if (response.aiOverview != null)
    result.push({
      label: "AI overview",
      value: response.aiOverview ? "Present" : "Absent",
    });
  if (response.forumBlocks != null)
    result.push({ label: "Forum blocks", value: String(response.forumBlocks) });
  if (response.strength) {
    const {
      rating,
      backlinks,
      referringDomains,
      referringMainDomains,
      spamScore,
    } = response.strength;
    result.push({
      label: "Domain rating",
      value: String(rating),
      detail: stats({
        Backlinks: backlinks,
        "Referring domains": referringDomains,
        "Referring root domains": referringMainDomains,
        "Spam score": spamScore,
      }),
    });
  }
  output("Summary", result);
  output(
    "Results",
    (response.results ?? []).map((row) => ({
      label:
        "#" + row.position + " " + (row.title || row.domain || "Search result"),
      value: row.domain ?? undefined,
      detail: row.publishedAt ?? undefined,
      url: sourceUrl(row.url),
    })),
  );
  output(
    "Keywords",
    (response.metrics ?? []).map((row) => ({
      label: row.keyword,
      value:
        stats({
          "Monthly searches": row.volume,
          Difficulty: row.difficulty,
          Intent: row.intent,
        }) || "No measurements",
      detail:
        stats({
          CPC: row.cpc,
          Competition: row.competition,
          Language: row.detectedLanguage,
        }) || undefined,
    })),
  );
  output(
    "People also ask",
    (response.peopleAlsoAsk ?? []).map((label) => ({ label })),
  );
  output(
    "Related searches",
    (response.relatedSearches ?? []).map((label) => ({ label })),
  );
  output(
    "AI overview sources",
    (response.aiReferences ?? []).map((row) => ({
      label: row.title || row.domain,
      url: sourceUrl(row.url),
    })),
  );
  if (response.attempts?.length)
    sections.push({
      kind: "attempts",
      title: "Attempts",
      items: response.attempts.map((a, index) => ({
        label: "Attempt " + (index + 1),
        value: "Depth " + a.depth,
        detail: "Response code " + a.code,
      })),
    });
  return sections;
}
