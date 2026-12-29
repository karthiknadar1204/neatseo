import {
  canonicalPage,
  citationPageKey,
  ownsSourcePage,
  safeUrl,
  sourceDomain,
  type CitationDiagnosis,
  type CitationPassage,
  type CurrentUser,
  type EvidencePage,
  type EvidenceRead,
  type VisibilityGap,
  type VisibilitySample,
} from "@repo/contracts";
import { sourceFingerprint, words } from "./article-evidence-sources";
import {
  factScope,
  permittedContext,
  selectContext,
  taskRoutes,
} from "./context-selection";
import type { PublicContextFact } from "./context-public";
import { contextDigest } from "./context-store";
import { improvementSearch } from "./improvement-search";
import type { Database } from "./index";
import { defaultMarket } from "./keyword-rules";
import { spendingAccess } from "./provider-access";
import type { ProviderScope } from "./provider-targets";
import { matchesBlockedTopic, sharedTerms } from "./research-choices-math";
import { researchSite } from "./research-site";
import { searchContext } from "./search-dashboard";
import { pageKey, sitePage } from "./search-history";
import { WorkspaceError, type Tx } from "./tenant";

type Read = (url: string, language: string) => Promise<EvidenceRead>;
type Request = Pick<CitationPassage, "kind" | "originals" | "url">;
type Source = {
  page: CitationPassage;
  text: string;
  links: string[];
};
export type CitationEvidence = {
  signals: VisibilityGap["signals"];
  question: string;
  language: string;
  market: string;
  target: string | null;
  sources: Source[];
  inventory: { url: string; title: string }[];
  inventoryVersion: string | null;
  complete: boolean;
  facts: { version: string; text: string }[];
};
const key = (url: string) => citationPageKey(url) ?? url;
const clean = (url: string) => canonicalPage(url) ?? url;
const version = (f: PublicContextFact) =>
  contextDigest([f.id, f.key, f.text, factScope(f), f.validUntil, f.proofs]);
const fingerprint = (p: EvidencePage) =>
  contextDigest([
    sourceFingerprint(p),
    p.canonical,
    p.internalLinks?.map(key).sort(),
  ]);
const access = (database: Database, actor: CurrentUser, scope: ProviderScope) =>
  spendingAccess(database, actor, scope.workspaceId, scope.projectId);

export function citedPages(
  samples: Pick<
    VisibilitySample,
    "checkId" | "citations" | "company" | "pages"
  >[],
) {
  const grouped = new Map<string, Request>();
  for (const sample of samples) {
    if (!sample.citations) continue;
    for (const { url, owner } of sample.pages) {
      if (!safeUrl(url)) continue;
      const id = key(url);
      const entry: Request = grouped.get(id) ?? {
        url: clean(url),
        originals: [],
        kind:
          owner === sample.company
            ? "owned"
            : owner
              ? "competitor"
              : "independent",
      };
      if (
        !entry.originals.some(
          (r) => r.checkId === sample.checkId && r.url === url,
        )
      )
        entry.originals.push({ url, checkId: sample.checkId });
      grouped.set(id, entry);
    }
  }
  return grouped;
}

async function inventory(tx: Tx, scope: ProviderScope) {
  const { site, current, stored } = await researchSite(tx, scope);
  if (!site) throw new WorkspaceError(409, "SITE_VERIFICATION_REQUIRED");
  const snapshot = current?.snapshot;
  const domains = new Set([sourceDomain(site.hostname)]);
  const permitted = (url: string) =>
    ownsSourcePage(url, domains, site.exclusions) && sitePage(url, site.url);
  const pages = (
    snapshot?.source === "repo" ? [] : (snapshot?.pages ?? [])
  ).filter((p) => p.exact && permitted(p.url));
  const complete = !!(
    snapshot &&
    current?.status === "completed" &&
    !snapshot.truncated &&
    snapshot.source !== "repo" &&
    pages.length &&
    !snapshot.unavailable?.length
  );
  return {
    site: site.url,
    permitted,
    pages,
    complete,
    blocked: stored?.research?.blockedTopics ?? [],
    inventoryVersion: snapshot
      ? contextDigest(
          pages
            .map((p) => [key(p.url), p.fingerprint])
            .sort(([a], [b]) => a!.localeCompare(b!)),
        )
      : null,
  };
}

async function prepare(
  tx: Tx,
  scope: ProviderScope,
  question: string,
  sample: VisibilitySample,
) {
  const { site, pages, permitted, complete, blocked, inventoryVersion } =
    await inventory(tx, scope);
  if (matchesBlockedTopic(question, blocked))
    throw new WorkspaceError(409, "TOPIC_BLOCKED");
  const at = new Date();
  const routes = await taskRoutes(tx, scope, [
    "extractor",
    "judge",
    "writer",
    "planner",
  ]);
  const market = defaultMarket(sample.market, sample.language);
  const context = await selectContext(
    tx,
    scope,
    { text: question, market, at },
    routes,
  );
  const facts = context.facts.map((f) => ({
    version: version(f),
    text: f.text,
  }));
  const { inspections } = await searchContext(tx, scope);
  const { traffic } = await improvementSearch(
    tx,
    scope,
    site,
    pages.map((p) => p.url),
    at,
  );
  const terms = (s: string) => new Set(words(s, sample.language));
  const query = terms(question);
  const score = (text: string) => {
    const tokens = terms(text);
    const count = sharedTerms(query, tokens);
    return count / Math.max(1, query.size + tokens.size - count);
  };
  const ranked = pages
    .map((p) => {
      const queries = traffic.get(pageKey(p.url)!)?.queries ?? [];
      const title = p.title || p.h1 || p.url;
      const relevance = Math.max(
        score(title),
        ...p.headings.map(score),
        ...queries.map((q) => score(q.query)),
      );
      return { url: p.url, title, relevance };
    })
    .sort((a, b) => b.relevance - a.relevance || a.url.localeCompare(b.url));
  const target = sample.targetUrl ? clean(sample.targetUrl) : null;
  return {
    target,
    permitted,
    site,
    ranked,
    complete,
    inventoryVersion,
    facts,
    inspections,
  };
}

function deduplicate(sources: Source[]) {
  const result = new Map<string, Source>();
  for (const source of sources) {
    const { page } = source;
    const url = key(page.url);
    const prior = result.get(url);
    if (!prior) result.set(url, source);
    else prior.page.originals.push(...page.originals);
  }
  return [...result.values()];
}

async function batches<T, R>(items: T[], run: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += 4)
    results.push(...(await Promise.all(items.slice(i, i + 4).map(run))));
  return results;
}

export async function readCitationEvidence(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  gap: VisibilityGap,
  samples: VisibilitySample[],
  read: Read,
  prior?: CitationDiagnosis,
): Promise<CitationEvidence> {
  const rows = samples.filter((s) => gap.checks.includes(s.checkId));
  const sample = rows[0];
  if (
    !sample ||
    new Set(rows.map((s) => s.run)).size !== 2 ||
    gap.checks.some((id) => !rows.some((s) => s.checkId === id)) ||
    !rows.every((s) => s.question === gap.question)
  )
    throw new WorkspaceError(409, "STALE_REVISION");
  const {
    target,
    permitted,
    site,
    ranked,
    complete,
    inventoryVersion,
    facts,
    inspections,
  } = await access(
    database,
    actor,
    scope,
  )("spend.read", (tx) => prepare(tx, scope, gap.question, sample));
  const requested = citedPages(rows);
  if (!gap.signals.some((s) => s !== "mention"))
    return {
      signals: gap.signals,
      question: gap.question,
      language: sample.language,
      market: sample.market,
      target,
      sources: [],
      inventory: [],
      inventoryVersion,
      complete,
      facts: [],
    };
  const include = (url: string) => {
    const id = key(url);
    if (!requested.has(id))
      requested.set(id, { url: clean(url), kind: "owned", originals: [] });
  };
  if (target) include(target);
  for (const p of ranked.slice(0, 5)) include(p.url);
  const { language, market } = sample;
  const sources = await batches(
    [...requested.values()],
    async (item): Promise<Source> => {
      const allowed = (url: string) =>
        item.kind === "owned" ? permitted(url) : !sitePage(url, site);
      const result = allowed(item.url) ? await read(item.url, language) : null;
      const data = result?.ok && allowed(result.page.url) ? result.page : null;
      const url = data?.url ?? item.url;
      const hash = data && fingerprint(data);
      const old = prior?.evidence.find(
        (p) =>
          key(p.url) === key(url) ||
          p.originals.some((r) => key(r.url) === key(item.url)),
      );
      const same = old && hash && old.fingerprint === hash;
      const status =
        item.kind === "owned" && inspections.get(pageKey(url)!)?.status;
      return {
        page: {
          ...item,
          url,
          title: data?.title ?? null,
          canonical: data?.canonical ?? null,
          indexed:
            status === "indexed"
              ? true
              : status === "not-indexed"
                ? false
                : null,
          retrievedAt: new Date().toISOString(),
          fingerprint: hash,
          changed: !!old && old.fingerprint !== hash,
          heading: same ? old.heading : null,
          passage: same ? old.passage : null,
          issue: data
            ? null
            : result && !result.ok
              ? result.unread.why
              : "Page is outside the approved scope or redirected across site boundaries.",
        },
        text: data?.text ?? "",
        links:
          item.kind === "owned" ? (data?.internalLinks ?? []).map(clean) : [],
      };
    },
  );
  return {
    signals: gap.signals,
    question: gap.question,
    language,
    market,
    target,
    sources: deduplicate(sources),
    inventory: ranked.map(({ url, title }) => ({ url, title })),
    inventoryVersion,
    complete,
    facts,
  };
}

export async function currentCitationFacts(
  tx: Tx,
  scope: ProviderScope,
  versions: string[],
) {
  if (!versions.length) return true;
  const routes = await taskRoutes(tx, scope, [
    "extractor",
    "judge",
    "writer",
    "planner",
  ]);
  const facts = await permittedContext(tx, scope, new Date(), routes);
  return includesCitationFacts(facts, versions);
}

export function includesCitationFacts(
  facts: PublicContextFact[],
  versions: string[],
) {
  const allowed = new Set(facts.map(version));
  return versions.every((v) => allowed.has(v));
}

export async function citationDependencies(
  tx: Tx,
  scope: ProviderScope,
  diagnosis: CitationDiagnosis,
) {
  const { complete, inventoryVersion, permitted, pages } = await inventory(
    tx,
    scope,
  );
  if (
    diagnosis.outcome === "create" &&
    (!complete || inventoryVersion !== diagnosis.inventoryVersion)
  )
    return "The page inventory changed. Check for an existing answer before creating this page.";
  for (const url of [
    diagnosis.url,
    ...diagnosis.links.flatMap((l) => [l.from, l.to]),
  ]) {
    if (url && (!permitted(url) || !pages.some((p) => key(p.url) === key(url))))
      return "The approved page is no longer available in the site inventory.";
  }
  if (!(await currentCitationFacts(tx, scope, diagnosis.contextVersions)))
    return "The approved evidence changed or is no longer available.";
  return null;
}

export async function revalidateCitation(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  diagnosis: CitationDiagnosis,
  read: Read,
) {
  const problem = await access(
    database,
    actor,
    scope,
  )("spend.read", (tx) => citationDependencies(tx, scope, diagnosis));
  if (problem) return problem;
  const evidence = diagnosis.evidence.filter(
    (p) =>
      p.fingerprint &&
      (p.passage ||
        p.url === diagnosis.url ||
        diagnosis.links.some((l) => [l.from, l.to].includes(p.url))),
  );
  if (!evidence.length) return "A current source passage is required.";
  const valid = await batches(evidence, async (page) => {
    const result = await read(page.url, diagnosis.language);
    return result.ok && page.fingerprint === fingerprint(result.page);
  });
  return valid.every(Boolean)
    ? null
    : "A cited passage or destination has changed. Review the updated evidence.";
}
