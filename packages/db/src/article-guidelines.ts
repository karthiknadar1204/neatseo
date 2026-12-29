import type { ArticlePlan, EditorialIssue } from "@repo/contracts";
import { inlineCode, inlineLink, proseLines } from "./editorial-check-numbers";
import { sectionBlocks } from "./editorial-judge-sections";

export const minimumArticleWords = 700;

const segments = new Intl.Segmenter("und", { granularity: "word" });

function tokens(text: string) {
  return [...segments.segment(text.normalize("NFKC").toLowerCase())]
    .filter((word) => word.isWordLike)
    .map((word) => word.segment)
    .join(" ");
}

function prose(markdown: string) {
  return proseLines(markdown)
    .lines.join("\n")
    .replace(inlineLink, "$1")
    .replace(inlineCode, " ")
    .replace(/_+/gu, " ")
    .replace(/https?:\/\/\S+/gu, " ");
}

function count(text: string, phrase: string) {
  if (!phrase) return 0;
  const body = " " + text + " ";
  let total = 0;
  let index = 0;
  while ((index = body.indexOf(" " + phrase + " ", index)) !== -1) {
    total++;
    index += phrase.length + 1;
  }
  return total;
}

export function specifiedTerms(instructions: string, proposed: string[]) {
  const rules = tokens(instructions);
  const accepted = new Map<string, string>();
  for (const term of proposed) {
    const key = tokens(term);
    if (count(rules, key)) accepted.set(key, term.trim());
  }
  return [...accepted.values()];
}

export function introducedTerms(
  original: string,
  proposed: string,
  plan: Pick<ArticlePlan, "avoidTerms">,
) {
  if (!plan.avoidTerms?.length) return [];
  const before = tokens(prose(original));
  const after = tokens(prose(proposed));
  return plan.avoidTerms.filter((term) => {
    const phrase = tokens(term);
    return count(after, phrase) > count(before, phrase);
  });
}

export function standaloneListSize(text: string) {
  const lines = text
    .trim()
    .split(/\n/)
    .filter((line) => line.trim());
  return lines.every((line) => /^ {0,3}(?:\d+[.)]|[*+-])\s+\S/.test(line))
    ? lines.length
    : 0;
}

export function guidelineIssues(plan: ArticlePlan, markdown: string) {
  const issues: EditorialIssue[] = [];
  function check(text: string, code: string, sectionId?: string) {
    const terms = introducedTerms("", text, plan);
    if (!terms.length) return;
    issues.push({
      code,
      severity: "block",
      sectionId,
      passage: text.split("\n")[0] || terms[0],
      message:
        "The editorial guidelines exclude " +
        terms.map((t) => "“" + t + "”").join(", ") +
        ". Rephrase the passage without these terms.",
    });
  }
  check(plan.title, "site_voice", "title");
  check(plan.description, "metadata");
  const blocks = sectionBlocks(markdown);
  for (const section of plan.sections) {
    if (
      !section.compactItems ||
      blocks.some((b) => b.heading === section.heading)
    )
      continue;
    issues.push({
      code: "heading_hierarchy",
      severity: "block",
      passage: section.heading,
      message:
        "Restore the required list under the heading “" +
        section.heading +
        "”.",
    });
  }
  for (const block of blocks) {
    check(block.heading + "\n" + block.text, "site_voice", block.id);
    const required = plan.sections.find(
      (s) => s.heading === block.heading,
    )?.compactItems;
    if (required && standaloneListSize(block.text) !== required) {
      issues.push({
        code: "site_voice",
        sectionId: block.id,
        passage: block.heading,
        severity: "block",
        message:
          "Use exactly " +
          required +
          " concise Markdown list items in this section, one per line, with no extra prose.",
      });
    }
  }
  return issues;
}
