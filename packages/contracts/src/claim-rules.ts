import { matchesCapability, type Judgment } from "./analysis";
import type { ApprovedFact, Claim } from "./competitors";
import type { Mention, MentionEntity } from "./mentions";
import { normalizeWebsite } from "./sites";

type Span = { start: number; end: number; excerpt: string };
type Candidate = Span & { name: string; domain: string | null };
type ClaimFields = Pick<Claim, "plan" | "attribute" | "value">;
type Statement = ClaimFields & Span & { company: string };
type Comparison = ClaimFields & Pick<Claim, "company" | "productId" | "market">;
type Fact = Comparison &
  Pick<ApprovedFact, "validFrom" | "validTo" | "independent">;

const labelStart =
  /^(?:best|how|why|what|which|who|my|you|try|choose|if|use|the|key|here|top|pros|cons|tips?|features?|overview|note|important|recommended|recommendation|quick|pricing|price|cost|free|paid|budget|summary|verdict|for|but|yes|no|avoid|when|these|this|alternatives?)\b/i;
const labelEnd =
  /\b(?:friendly|platforms|apps|vendors|services|tools|plans|options|pricing|prices|features|pick|picks|comparison|workflows|workflow|recommendations|cases|results|limitations|benefits|alternatives|solutions|tips|use|choices|guide|steps|examples)\b$/i;
const tier =
  /^(?:basic|starter|personal|standard|premium|pro(?:fessional)?|teams?|business|enterprise|free|plus|advanced|growth|scale|lite|individual|essentials|creator|ultimate)\b/i;
const listHead = /^\s*(?:#{1,6}\s*)?(?:[-+*]\s+|\d{1,2}[.)]\s+)?/;

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

function key(value: string) {
  return normalize(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function hostname(url: string) {
  return normalizeWebsite(url)?.hostname.replace(/^www\./, "");
}

function productName(raw: string, corroborated?: Set<string>) {
  const label = raw
    .replace(listHead, "")
    .replace(/^[*_[\x60]+/, "")
    .split(
      /\s[–—-]|[(:\]|*\x60]|\s+(?:is|offers|provides|supports|costs|has|includes|lets|can|and|or)\s+/i,
      1,
    )[0]!
    .replace(/[.,!?]+$/, "")
    .trim();
  const words = label.split(/\s+/);
  if (
    words.length > 1 &&
    tier.test(words.at(-1)!) &&
    /\b(?:costs?|plan|tier|includes|pricing)\b/i.test(raw)
  )
    words.pop();
  const name = words.join(" ");
  if (
    name.length < 3 ||
    name.length > 55 ||
    words.length > 4 ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'’-]+$/u.test(name)
  )
    return null;
  if (corroborated?.has(key(name))) return name;
  if (
    labelStart.test(name) ||
    labelEnd.test(name) ||
    (words.length === 1 && tier.test(name))
  )
    return null;
  if (/^[\p{L}\p{N}.-]+$/u.test(name) && hostname(name)) return name;
  return words.every(
    (word, index) =>
      (index > 0 && word === "for") ||
      /^[\p{Lu}][\p{L}\p{M}\d&'-]*$/u.test(word),
  )
    ? name
    : null;
}

export function competitorListPositions(
  text: string,
  mentions: Mention[],
): Mention[] {
  if (
    mentions.some((m) => m.rank !== null) ||
    /\b(?:unranked|no (?:(?:particular|specific) )?order|alphabetical(?:ly)?|not (?:a ranking|in order|(?:a )?ranked)|random order)\b/i.test(
      text,
    )
  )
    return mentions;
  const heads = new Map(mentions.map((m) => [m.start, m]));
  const positions = new Map<Mention, number>();
  let numberedHeadings = false;
  const names = new Set<string>();
  const rows =
    /^[ \t]{0,3}(#{1,6}[ \t]+)?(\d{1,2})[.)][ \t]+(\*\*|__)?([^\r\n]+)/gm;
  for (const row of text.matchAll(rows)) {
    const [, heading, number, bold, body] = row;
    const rank = Number(number);
    if (rank === 1) {
      if (numberedHeadings && !heading) break;
      numberedHeadings = !!heading;
      const intro = text
        .slice(Math.max(0, row.index - 250), row.index)
        .trimEnd()
        .split("\n")
        .at(-1)!;
      if (
        /\b(?:steps?|instructions?|procedure|how to|tutorial)\b|\bworkflows?\s*[:#*]*$/i.test(
          intro,
        )
      )
        break;
    }
    if (!body || (!heading && !bold) || rank !== names.size + 1)
      return mentions;
    const end = bold ? body.indexOf(bold) : body.length;
    if (end < 1) return mentions;
    const title = body
      .slice(0, end)
      .split(/[(:]|\s+[/–—-]\s+|\s+\+\s+(?:an?|the)\s+/i, 1)[0]!
      .trim();
    const start = row.index + row[0].length - body.length;
    const hit = heads.get(start);
    if (
      !hit &&
      mentions.some((m) => m.start > start && m.start < start + title.length)
    )
      return mentions;
    if (
      hit &&
      (hit.review || hit.quote !== title || hit.end !== start + title.length)
    )
      return mentions;
    const name = hit?.name ?? productName(title.replaceAll("’", "'"));
    if (!name || names.has(key(name))) return mentions;
    names.add(key(name));
    if (hit && hit.kind !== "domain") positions.set(hit, rank);
  }
  if (names.size < 2) return mentions;
  return mentions.map((hit) => {
    const rank = positions.get(hit);
    return rank ? { ...hit, rank, topThree: rank <= 3 } : hit;
  });
}

export function discoverCompetitors(
  text: string,
  citedUrls: string[],
  known: MentionEntity[],
  judgments?: Judgment[],
): Candidate[] {
  const classifications = judgments?.flatMap((j) => j.alternatives ?? []) ?? [];
  const tracked = new Set(
    known
      .flatMap(({ name, aliases }) => [name, ...aliases])
      .map(key)
      .filter(Boolean),
  );
  const names = new Set<string>();
  const domains = new Set(
    known
      .flatMap((entity) => entity.domains ?? [])
      .map(hostname)
      .filter(Boolean),
  );
  const hosts = new Map<string, string>();
  for (const url of citedUrls) {
    const host = hostname(url);
    if (!host) continue;
    const brand = host.match(/^([^.]+)\.(?:com?\.)?[a-z]{2,}$/i)?.[1];
    if (brand) hosts.set(key(brand), host);
  }
  const corroborated = new Set([
    ...hosts.keys(),
    ...classifications.filter((c) => c.alternative).map((c) => key(c.name)),
  ]);
  const seen: Candidate[] = [];
  let code = false;
  for (const row of text.matchAll(/[^\r\n]+/g)) {
    const line = row[0];
    if (/^\s*(?:\x60{3}|~~~)/.test(line)) code = !code;
    if (code || line.length > 4000) continue;
    const fragments: string[] = classifications
      .filter((c) => c.alternative && line.includes(c.name))
      .map((c) => c.name);
    if (
      !/^\[[^\]]+\]\(https?:/.test(line.replace(listHead, "")) &&
      (line.match(listHead)?.[0].trim() ||
        /^.{2,55}\s+(?:supports|offers|includes|provides|has|is|costs)\b/.test(
          line,
        ))
    ) {
      fragments.push(line);
    }
    for (const match of line.matchAll(
      /\*\*([^*]{2,90})\*\*|(?<!!)\[([^\]]{2,60})\]\(https?:/gi,
    )) {
      if (match[2] && hostname(match[2])) continue;
      fragments.push(match[1] ?? match[2]!);
    }
    for (const fragment of fragments) {
      const name = productName(fragment, corroborated);
      if (!name || names.has(key(name))) continue;
      const words = name.split(" ");
      if (
        words.some((_, i) => tracked.has(key(words.slice(0, i + 1).join(" "))))
      )
        continue;
      const domain = hostname(name) ?? hosts.get(key(name)) ?? null;
      if (
        domain &&
        [...domains].some(
          (d) => d && (domain === d || domain.endsWith("." + d)),
        )
      )
        continue;
      const rated = classifications.filter((c) => key(c.name) === key(name));
      if (rated.some((c) => !c.alternative)) continue;
      if (!domain && !rated.length && words.length > 1) {
        const suffix = line
          .slice(line.indexOf(name) + name.length)
          .replace(/^\*+/, "")
          .trim();
        const ranked = /^\s*(?:#+\s*)?\d+[.)]\s+/u.test(line);
        const described =
          /^(?:[–—-]\s+\S|(?:supports|offers|includes|provides|has|is|costs)\s+\S)/i.test(
            suffix,
          );
        if (!ranked && !described) continue;
      }
      const pos = line.indexOf(name);
      if (pos < 0) continue;
      const start = row.index + Math.max(0, pos - 50);
      const end = Math.min(start + 280, row.index + line.length);
      seen.push({ name, domain, start, end, excerpt: text.slice(start, end) });
      names.add(key(name));
      if (domain) domains.add(domain);
      if (seen.length === 50) return seen;
    }
  }
  return seen;
}

const currency: Record<string, string> = {
  $: "USD",
  US$: "USD",
  "₹": "INR",
  RS: "INR",
  "RS.": "INR",
  "€": "EUR",
  "£": "GBP",
};
const money =
  /^(us\$|[$₹€£]|usd|inr|eur|gbp|rs\.?)\s*(\d{1,3}(?:,\d{3})+|\d{1,10})(\.\d{1,2})?\s*(?:(?:\/|per\s+|a\s+)?(months?|monthly|mo|years?|yearly|yr|annually))?$/i;

function price(value: string) {
  const parsed = money.exec(value.trim());
  if (!parsed) return null;
  const unit = parsed[1]!.toUpperCase();
  const amount = Number(parsed[2]!.replaceAll(",", "") + (parsed[3] ?? ""));
  if (!Number.isFinite(amount)) return null;
  const period = parsed[4]?.toLowerCase();
  const cadence = !period ? "" : period.startsWith("m") ? "/month" : "/year";
  return (currency[unit] ?? unit) + " " + amount + cadence;
}

function feature(value: string) {
  return normalize(value).replace(/^(?:a|an|the) /, "");
}

const nounRoot = (word: string) =>
  word.replace(/ies$/, "y").replace(/(?<!s|u|i)s$/, "");
const verbRoot = (word: string) =>
  nounRoot(word)
    .replace(/e$/, "")
    .replace(/(.)\1$/, "$1");

function action(attribute: string) {
  const pair = /^([a-z]{3,}) ([a-z]{3,})$/.exec(attribute);
  if (!pair) return null;
  const [, first, second] = pair;
  const suffix = /^([a-z]{3,})(ing|al|er)$/.exec(second!);
  if (suffix) return [nounRoot(first!), verbRoot(suffix[1]!)].join(" ");
  return [nounRoot(second!), verbRoot(first!)].join(" ");
}

function equivalent(left: string, right: string) {
  const a = feature(left),
    b = feature(right);
  if (a === b) return true;
  const key = action(a);
  return (
    !!key &&
    key === action(b) &&
    [a, b].some((phrase) => /(?:ing|er|al)$/.test(phrase))
  );
}

function observedLabels(text: string) {
  const labels = new Map<string, string>();
  for (const [phrase] of normalize(text).matchAll(
    /\b[a-z]{3,} [a-z]{3,}(?:ing|al)\b/g,
  )) {
    const key = action(phrase);
    if (key) labels.set(key, phrase);
  }
  return labels;
}

function planName(label: string) {
  return label[0]!.toUpperCase() + label.slice(1).toLowerCase();
}

function parseStatement(
  input: string,
  sectionPlan: string,
  labels: Map<string, string>,
): ClaimFields[] {
  let text = input
    .replace(/[*_\x60]/g, "")
    .replace(/\s*\(\[.*$/, "")
    .replace(/^[\s:–—-]*(?:['’]s\s+)?/i, "")
    .replace(/[.,;!\s]+$/, "");
  if (!text || text.endsWith("?")) return [];
  const label = tier.exec(text)?.[0];
  const plan = label ? planName(label) : sectionPlan;
  if (label)
    text = text
      .slice(label.length)
      .replace(/^\s*(?:plan|tier)?\s*[:–—-]?\s*/i, "");
  const amount = price(
    text.replace(
      /^(?:costs?|is(?: priced at)?|charges?|pricing|price)\s*:?\s*/i,
      "",
    ),
  );
  if (amount) return [{ plan, attribute: "price", value: amount }];
  if (
    /\b(?:never|neither|maybe|might|may|could|would|if|only|except|but|without|unless|whether|usually|reportedly|possibly|likely|sometimes|perhaps|conditionally)\b/i.test(
      text,
    )
  )
    return [];
  const negated = /^does(?: not|n['’]t)\s+/i.test(text);
  const emphatic = /^does(?: not|n['’]t)?\s+/i.test(text);
  const predicate = text.replace(/^does(?: not|n['’]t)?\s+/i, "");
  const listed =
    /^(?:supports?|includes?|offers?|provides?|has|have|features?)\s*:?\s+(.+)$/i.exec(
      predicate,
    );
  const value = negated ? "no" : "yes";
  const caption = /^[*_\s]*[–—-]\s+/u.test(input);
  if (!listed) {
    const verb = /^([a-z]{3,})\s+\p{L}/iu.exec(predicate)?.[1];
    if (
      !verb ||
      (!emphatic && !caption && !/s$/i.test(verb)) ||
      /^(?:does|denies|lacks?|excludes?|cannot|avoids?|seems?|appears?|needs?|requires?|recommends?|claims?|says?|suggests?|allows?|fails?|charges?|prefers?|means?)$/i.test(
        verb,
      )
    )
      return [];
  }
  const head = (listed?.[1] ?? predicate).split(
    /\s+(?:with|for|from|that|which)\s+/i,
    1,
  )[0]!;
  const parts = listed
    ? head.split(/,\s*(?:and\s+)?|\s+(?:and|plus)\s+/i)
    : [head.split(",", 1)[0]!];
  return parts.flatMap((part) => {
    const phrase = feature(part.replace(/ \([A-Z]{2,5}\)$/, ""));
    const attribute = labels.get(action(phrase) ?? "") ?? phrase;
    if (
      !/^[\p{L}][\p{L}\p{M}\d-]*(?: [\p{L}\p{M}\d-]+){0,7}$/u.test(phrase) ||
      /\b(?:best|can|no|not|or|than|to|at|good|great|better|fast|easy|price|pricing|costs?|starting|starts)\b/i.test(
        phrase,
      ) ||
      attribute.length > 90
    )
      return [];
    return [{ plan, attribute, value }];
  });
}

export function extractClaims(
  text: string,
  mentions: Mention[],
  judgments?: Judgment[],
): Statement[] {
  const statements: Statement[] = [];
  const labels = observedLabels(text);
  const ordered = [...mentions].sort((a, b) => a.start - b.start);
  for (const [i, mention] of ordered.entries()) {
    const { name: company, start, end, quote, kind, review } = mention;
    if (
      kind === "domain" ||
      review ||
      start < 0 ||
      end <= start ||
      text.slice(start, end) !== quote
    )
      continue;
    const limit = Math.min(start + 1000, ordered[i + 1]?.start ?? text.length);
    const body = text.slice(end, limit);
    const first = body.split(/\r?\n|(?<=[.!?;])\s+/, 1)[0]!;
    const heading = text.slice(
      Math.max(start - 120, text.lastIndexOf("\n", start) + 1),
      start,
    );
    if (
      /\b(?:if|whether|maybe|not|cannot|uncertain|unconfirmed|possibly|assume|suppose|believe|doubt|false)\b[^.?!;]*$/i.test(
        heading,
      )
    )
      continue;
    const section = /^(?:\s*#{1,6}\s*|\s*\d{1,2}[.)]\s*|\s*\*\*)/.test(heading);
    function record(input: string, until: number, plan: string) {
      if (until === limit && limit < text.length && !/[.!?;]\s*$/.test(input))
        return;
      for (const claim of parseStatement(input, plan, labels)) {
        statements.push({
          company,
          ...claim,
          start,
          end: until,
          excerpt: text.slice(start, until),
        });
      }
    }
    const assessed = judgments?.find((j) => j.name === company)
      ?.capabilities?.[0];
    const sentenceEnd = end + first.length;
    const sentence = text.slice(start, sentenceEnd);
    const offset = assessed ? start - assessed.quote.indexOf(quote) : -1;
    const before = statements.length;
    record(first, sentenceEnd, "");
    if (
      assessed &&
      statements.length - before <= 1 &&
      statements[before]?.attribute !== "price" &&
      (!statements[before]?.plan ||
        !assessed.plan ||
        normalize(assessed.plan) === normalize(statements[before].plan)) &&
      offset >= (ordered[i - 1]?.end ?? 0) &&
      offset <= start &&
      text.startsWith(assessed.quote, offset) &&
      (sentenceEnd < limit ||
        limit === text.length ||
        /[.!?;]\s*$/.test(sentence)) &&
      matchesCapability(assessed.quote, assessed) &&
      matchesCapability(sentence, assessed)
    ) {
      const attribute = feature(assessed.attribute);
      statements[before] = {
        company,
        start: offset,
        end: sentenceEnd,
        excerpt: text.slice(offset, sentenceEnd),
        attribute: labels.get(action(attribute) ?? "") ?? attribute,
        plan: statements[before]?.plan || assessed.plan,
        value: assessed.available ? "yes" : "no",
      };
    }
    if (!section) continue;
    const tierName = tier.exec(first.replace(/[*_\x60]/g, "").trim())?.[0];
    const plan = tierName ? planName(tierName) : "";
    for (const line of body.matchAll(/\n([^\r\n]+)/g)) {
      const next = line[1]!.trim();
      if (/^(?:#|\d+[.)])/.test(next)) break;
      const field = next.replace(/^[-*+]\s+/, "");
      if (/^\**(?:features?|price|pricing|costs?)\b/i.test(field))
        record(field, end + line.index + line[0].length, plan);
      else if (!/^\**(?:best for|pros?|cons?|why|ideal for)\b/i.test(field))
        break;
    }
  }
  return statements;
}

export function compareFact(
  claim: Comparison,
  day: string,
  facts: Fact[],
  customer: string,
) {
  const relevant = facts.filter(
    (f) =>
      f.productId === claim.productId &&
      normalize(f.company) === normalize(claim.company) &&
      normalize(f.plan) === normalize(claim.plan) &&
      normalize(f.market) === normalize(claim.market) &&
      equivalent(f.attribute, claim.attribute) &&
      f.validFrom <= day,
  );
  const current = relevant
    .filter((f) => !f.validTo || f.validTo >= day)
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
  if (!current) return relevant.length ? "stale" : "unverified";
  const approved = price(current.value);
  const observed = price(claim.value);
  if (
    (approved ?? normalize(current.value)) ===
    (observed ?? normalize(claim.value))
  )
    return "supported";
  if (
    (approved || observed) &&
    approved?.replace(/[\d.]+/, "") !== observed?.replace(/[\d.]+/, "")
  )
    return "unverified";
  if (normalize(claim.company) !== normalize(customer) && !current.independent)
    return "unverified";
  return "contradicted";
}
