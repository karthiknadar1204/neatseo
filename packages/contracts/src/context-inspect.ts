import type {
  BusinessContext,
  ContextFact,
  ContextSource,
  ContextVersion,
} from "./business-context";

export type ContextEvent = BusinessContext["activity"][number];
export type ContextFilter = {
  sourceId?: string;
  documentId?: string;
  factId?: string;
  status?: string;
  from?: string;
  to?: string;
};

export function contextSourceScope(source: ContextSource) {
  switch (source.provider) {
    case "google-docs":
      return source.drive
        ? "Selected document with Drive change tracking"
        : "Selected document";
    case "notion":
      return source.descendants
        ? "Page, child pages and database entries"
        : "Selected page only";
    case "slack":
      return source.url
        ? /\/p\d+/.test(source.url)
          ? "Thread and replies"
          : "Public channel history"
        : null;
    default:
      return null;
  }
}

export function needsContextReview(fact: ContextFact) {
  return (
    fact.kind !== "feedback" &&
    (fact.status === "suggested" ||
      fact.status === "requested" ||
      fact.status === "disputed")
  );
}

export function contextVersions(data: BusinessContext) {
  const versions = new Map<
    string,
    { fact: ContextFact; version: ContextVersion; previous?: ContextVersion }
  >();
  const proofs = new Map<
    string,
    { fact: ContextFact; version: ContextVersion }[]
  >();
  for (const fact of data.facts) {
    const chain = [fact, ...fact.history];
    for (const [i, version] of chain.entries()) {
      versions.set(version.id, { fact, version, previous: chain[i + 1] });
      for (const id of new Set(version.evidence.map((e) => e.documentId))) {
        if (!id) continue;
        const rows = proofs.get(id) ?? [];
        rows.push({ fact, version });
        proofs.set(id, rows);
      }
    }
  }
  return { versions, proofs };
}

export function contextDateMatches(
  at: string,
  filter: Pick<ContextFilter, "from" | "to">,
) {
  const date = at.slice(0, 10);
  return !(
    (filter.from && date < filter.from) ||
    (filter.to && date > filter.to)
  );
}

export function contextEvents(data: BusinessContext, filter: ContextFilter) {
  const { versions, proofs } = contextVersions(data);
  return data.activity.filter((event) => {
    if (!contextDateMatches(event.at, filter)) return false;
    if (filter.status && event.status !== filter.status) return false;
    const entry = event.factId && versions.get(event.factId);
    if (
      filter.factId &&
      event.factId !== filter.factId &&
      (!entry || entry.fact.id !== filter.factId) &&
      (event.factId ||
        !proofs
          .get(event.documentId ?? "")
          ?.some(
            ({ fact, version }) =>
              fact.id === filter.factId || version.id === filter.factId,
          ))
    )
      return false;
    if (
      filter.documentId &&
      event.documentId !== filter.documentId &&
      (!entry ||
        !entry.version.evidence.some((e) => e.documentId === filter.documentId))
    )
      return false;
    return (
      !filter.sourceId ||
      event.sourceId === filter.sourceId ||
      (!!entry &&
        entry.version.evidence.some((e) => e.sourceId === filter.sourceId))
    );
  });
}

export function contextTrace(data: BusinessContext, event: ContextEvent) {
  const { versions, proofs } = contextVersions(data);
  const entry = versions.get(event.factId ?? "");
  const comparison =
    entry?.version.detail?.comparedId ?? entry?.version.detail?.relatedId;
  const previous = comparison
    ? versions.get(comparison)?.version
    : entry?.previous;
  const sourceIds = new Set(entry?.version.evidence.map((e) => e.sourceId));
  if (event.sourceId) sourceIds.add(event.sourceId);
  const matches = proofs.get(event.documentId ?? "") ?? [];
  const facts = entry ? [entry.fact] : [...new Set(matches.map((m) => m.fact))];
  return {
    event,
    sources: data.sources.filter((s) => sourceIds.has(s.id)),
    previous,
    version: entry?.version,
    factIds: facts.map((f) => f.id),
    articles: facts.flatMap((f) => f.articles),
  };
}
