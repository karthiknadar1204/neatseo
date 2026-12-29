import {
  capabilityEvidence,
  matchesCapability,
  evidencePhrase,
  judgment,
  type Judgment,
} from "@repo/contracts";
import { nonblank, object } from "./answer-evidence";

type Evidence = {
  name: string;
  matched: string;
  excerpt: string;
  recommended: boolean | null;
  infer: boolean;
};

function items(json: string): unknown[] {
  try {
    const value: unknown = JSON.parse(json);
    if (
      object(value) &&
      Object.keys(value).length === 1 &&
      Array.isArray(value.items) &&
      value.items.length <= 8
    )
      return value.items;
  } catch {
    return [];
  }
  return [];
}

export function assessmentEvidence(question: string) {
  const evidence: Evidence[] = [];
  for (const item of items(question)) {
    if (!object(item)) return [];
    const { name, matched, excerpt } = item;
    const recommended =
      item.infer === true && item.recommended === undefined
        ? null
        : item.recommended;
    if (
      !nonblank(name) ||
      !nonblank(matched) ||
      !nonblank(excerpt) ||
      !excerpt.includes(matched) ||
      (typeof recommended !== "boolean" && recommended !== null) ||
      evidence.some((row) => row.name.toLowerCase() === name.toLowerCase())
    )
      return [];
    evidence.push({
      name,
      matched,
      excerpt,
      recommended,
      infer: item.infer === true,
    });
  }
  return evidence;
}

function quotation(source: string, raw: unknown) {
  if (!nonblank(raw) || /\p{Surrogate}/u.test(raw)) return null;
  const given = raw.trim();
  if (source.includes(given)) return given;
  const quote = given
    .replace(/\*\*|__|\x60+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!quote) return null;
  let clean = "";
  const positions: number[] = [];
  for (const part of source.matchAll(/\*\*|__|\x60+|\s+|./g)) {
    if (/^(?:\*\*|__|\x60+)$/u.test(part[0])) continue;
    positions.push(part.index);
    clean += /^\s/u.test(part[0]) ? " " : part[0];
  }
  const at = clean.indexOf(quote);
  if (at < 0 || at !== clean.lastIndexOf(quote)) return null;
  const start = positions[at]!,
    end = positions[at + quote.length - 1]! + 1;
  const before = source.slice(0, start).match(/(?:\*\*|__|\x60+)$/)?.[0] ?? "";
  const after = source.slice(end).match(/^(?:\*\*|__|\x60+)/)?.[0] ?? "";
  return source.slice(start - before.length, end + after.length);
}

function capabilities(raw: unknown, excerpt: string, source: Evidence) {
  if (!Array.isArray(raw) || raw.length !== 1 || !object(raw[0])) return [];
  const { attribute, plan, availability } = raw[0];
  if (availability !== "provided" && availability !== "absent") return [];
  const parsed = capabilityEvidence.safeParse({
    attribute,
    plan,
    quote: excerpt,
    available: availability === "provided",
  });
  if (!parsed.success) return [];
  const claim = parsed.data;
  if (
    claim.attribute.includes(source.matched) ||
    source.excerpt.replace(excerpt, "").includes(source.matched) ||
    !matchesCapability(excerpt, claim)
  )
    return [];
  return [claim];
}

export function parseAssessment(
  text: string,
  question: string,
  model: string,
): Judgment[] {
  const returned = items(text).filter(object);
  return assessmentEvidence(question).map((source) => {
    const { name, matched } = source;
    const unknown: Judgment = {
      name,
      tone: "unknown",
      recommended: null,
      excerpt: null,
      model,
    };
    const matches = returned.filter(
      (row) =>
        typeof row.name === "string" &&
        row.name.toLowerCase() === name.toLowerCase(),
    );
    if (matches.length !== 1) return unknown;
    const { capabilities: raw, ...row } = matches[0]!;
    const result = judgment.safeParse({
      ...row,
      model,
      excerpt: quotation(source.excerpt, row.excerpt),
    });
    if (!result.success) return unknown;
    const { excerpt, recommended } = result.data;
    if (
      !nonblank(excerpt) ||
      /\p{Surrogate}/u.test(excerpt) ||
      !source.excerpt.includes(excerpt) ||
      !excerpt.includes(matched) ||
      (recommended !== null && excerpt.trim() === matched.trim())
    )
      return unknown;
    if (
      recommended !== null &&
      recommended !== source.recommended &&
      !(source.infer && source.recommended === null)
    )
      return unknown;
    const { alternatives, ...data } = result.data;
    const claims = capabilities(raw, excerpt, source);
    const candidates = alternatives?.filter(
      ({ name: other }) =>
        other !== name &&
        other !== matched &&
        /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'’-]*$/u.test(other) &&
        evidencePhrase(source.excerpt, other),
    );
    return {
      ...data,
      name,
      ...(claims?.length && { capabilities: claims }),
      ...(candidates?.length && { alternatives: candidates }),
    };
  });
}
