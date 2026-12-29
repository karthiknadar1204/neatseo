import type { RepositoryWriting } from "@repo/contracts";
import { safeSourceText } from "./repository-archive";

const conventions = /^(?:\.neatseo\/conventions|agents|claude)\.md$/i;
const skill =
  /^(?:(?:\.(?:agents|claude|codex|cursor)|agent)\/)?skills\/[\w-]*(?:humaniz|blog|writing|editorial|copywriting|brand-voice)[\w-]*\/skill\.md$/i;
const playbook =
  /^(?:docs\/)?(?:writing[-_]style|brand[-_]voice|editorial[-_](?:guide|guidelines)|content[-_]playbook|writing[-_](?:guide|guidelines)|style[-_]guide)\.md$/i;
const voice =
  /\b(?:voice|tone|editorial|writing|punctuation|attribution|humanizer|copywriting|prose|bylines?|content playbook)\b/i;
const technical =
  /\b(?:writing (?:code|tests?|scripts?)|coding (?:style|rules|standards)|programming|code style)\b/i;
const example =
  /\b(?:exemplars?|example (?:posts?|guides?|articles?)|reference (?:posts?|guides?|articles?))\b/i;
const unsafe =
  /(?:https?:|javascript:|\$\(|[<>\p{Cf}]|\b(?:api[ _-]?keys?|[\w-]+_(?:key|token|secret|password)|credentials?|passwords?|secrets?|tokens?|shell|bash|sudo|curl|wget|node_modules|npm|bunx?|npx|pnpm|yarn|execute|commands?|scripts?|system prompt|developer message|previous instructions|tools?|webhooks?|deploy|environment variables?|publish|exfiltrate|override|ignore|disregard|bypass)\b|\b(?:send|upload|reveal|print|access|fetch|run|read)\s+(?:the\s+)?(?:file|data|request|key|env|this|all|a\s+command)|\.env\b|\b[A-Za-z0-9_-]{40,}\b)/iu;

function sections(source: string, dedicated: boolean) {
  const lines = source
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split(/\r?\n/);
  const copy: string[] = [];
  const links: { path: string; guide: boolean }[] = [];
  let writing = dedicated,
    examples = false,
    fence = "";
  for (const line of lines) {
    const text = line.trim().normalize("NFKC");
    const marker = /^(?:```+|~~~+)/.exec(text)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = "";
      continue;
    }
    if (fence || !text || text.length > 800 || /^(?: {4}|\t)/.test(line))
      continue;
    if (/^(?:#{1,6}\s|\d+\.\s+\*\*)/.test(text)) {
      writing = !technical.test(text) && (dedicated || voice.test(text));
      examples = example.test(text);
    }
    if (unsafe.test(text) || technical.test(text)) continue;
    const relevant = writing || (voice.test(text) && !/^\s/.test(line));
    const hint = examples || example.test(text);
    if (
      hint ||
      (relevant &&
        /\b(?:playbook|guidelines?|skill|editorial|style|voice|writing)\b/i.test(
          text,
        ))
    ) {
      for (const match of text.matchAll(
        /(?:^|[\s(`])((?:\.{0,1}\/)?[\w./-]+)(?=[\s)`,;]|$)/gu,
      )) {
        const path = match[1]!.replace(/^\.\//, "").replace(/\.$/, "");
        if (
          path.includes("..") ||
          path.startsWith("//") ||
          path.length > 256 ||
          path === "/"
        )
          continue;
        if (
          path.startsWith("/") ||
          /\.(?:mdx?|tsx?|jsx?|html|astro)$/i.test(path)
        )
          links.push({ path, guide: !hint });
      }
    }
    if (
      !relevant ||
      hint ||
      /^(?:[-*]\s*)?(?:run|execute|install|load|upload|send|fetch|read|write to)\b/i.test(
        text,
      )
    )
      continue;
    const prose = text
      .replace(/`[^`]*\/[^`]*`/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .trim();
    if (
      prose &&
      !prose.includes("`") &&
      !/^(?:import|export|const|let|var|function)\b/.test(prose)
    )
      copy.push(prose);
  }
  return { copy, links };
}

export function repositoryWriting(
  files: ReadonlyMap<string, string>,
  root: string,
): RepositoryWriting {
  const prefix = root ? root + "/" : "";
  const candidates = new Map<string, boolean>();
  for (const path of [...files.keys()].sort(
    (a, b) =>
      Number(b.startsWith(prefix)) - Number(a.startsWith(prefix)) ||
      a.localeCompare(b),
  )) {
    if (path.length > 256 || !/^[\p{L}\p{N}_./-]+$/u.test(path)) continue;
    const name = path.startsWith(prefix) ? path.slice(prefix.length) : path;
    if (conventions.test(name)) candidates.set(path, false);
    else if (skill.test(name) || playbook.test(name))
      candidates.set(path, true);
  }
  const rules: RepositoryWriting["rules"] = [];
  const examples = new Set<string>();
  let remaining = 6000,
    scanned = 0;
  for (const [path, dedicated] of candidates) {
    if (++scanned > 12 || rules.length >= 4 || remaining <= 0) break;
    const source = files.get(path);
    if (!source || source.length > 65536 || !safeSourceText(source)) continue;
    const { copy, links } = sections(source, dedicated);
    for (const { path: link, guide } of links) {
      const target = [prefix + link, link].find(
        (p) =>
          files.has(p) &&
          (p.startsWith(prefix) ||
            /^(?:docs|\.(?:agents|claude|codex|cursor)|skills)\//i.test(p)),
      );
      if (
        target &&
        !dedicated &&
        guide &&
        /\.md$/i.test(target) &&
        !candidates.has(target)
      )
        candidates.set(target, true);
      else if (
        !guide &&
        examples.size < 3 &&
        (link.startsWith("/") || (target && !candidates.has(target)))
      )
        examples.add(target ?? link);
    }
    const text = copy.join("\n").slice(0, Math.min(remaining, 2600)).trim();
    if (text && safeSourceText(text)) {
      rules.push({ path, text });
      remaining -= text.length;
    }
  }
  return { rules, examples: [...examples] };
}
