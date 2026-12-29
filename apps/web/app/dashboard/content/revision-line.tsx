import type { ElementContent, Root, Element } from "hast";
import Markdown from "react-markdown";
import type { ReactNode } from "react";
import type { Highlight, Line } from "./article-diff";
import { Reference } from "./reference";

function fragments(text: string, offset: number, highlights: Highlight[]) {
  const parts: { text: string; marked: boolean }[] = [];
  let from = 0;
  for (const range of highlights) {
    if (range.end <= offset) continue;
    if (range.start >= offset + text.length) break;
    const start = Math.max(0, range.start - offset);
    const end = Math.min(text.length, range.end - offset);
    if (start > from)
      parts.push({ text: text.slice(from, start), marked: false });
    parts.push({ text: text.slice(start, end), marked: true });
    from = end;
  }
  if (from < text.length) parts.push({ text: text.slice(from), marked: false });
  return parts;
}

function markedText(text: string, offset: number, highlights: Highlight[]) {
  return fragments(text, offset, highlights).map(({ text, marked }, index) =>
    marked ? <mark key={index}>{text}</mark> : text,
  );
}

function markWords(line: Line) {
  function visit(node: Root | Element) {
    node.children = node.children.flatMap((child): ElementContent[] => {
      if (child.type === "element") visit(child);
      if (child.type === "doctype") return [];
      const offset = child.position?.start.offset;
      if (child.type !== "text" || offset == null) return [child];
      return fragments(child.value, offset, line.highlights).map(
        ({ text, marked }) => {
          const value = { type: "text", value: text } as const;
          return marked
            ? {
                type: "element",
                tagName: "mark",
                properties: {},
                children: [value],
              }
            : value;
        },
      );
    });
  }
  return () => visit;
}

function Heading({ children }: { children?: ReactNode }) {
  return <strong className="font-semibold">{children}</strong>;
}

export function RevisionLine({
  line,
  markdown,
}: {
  line: Line;
  markdown: boolean;
}) {
  if (markdown || !/[*_#[\]~>\x60]|^(\s*[-+] |\d+\. )/.test(line.text)) {
    return markedText(line.text, 0, line.highlights);
  }
  return (
    <Markdown
      skipHtml
      rehypePlugins={line.highlights.length ? [markWords(line)] : []}
      components={{
        h1: Heading,
        h2: Heading,
        h3: Heading,
        h4: Heading,
        h5: Heading,
        h6: Heading,
        a: ({ href, children, node }) => {
          if (!href) return children;
          const end = node?.position?.end.offset;
          const start = end == null ? -1 : line.text.lastIndexOf(href, end);
          const changed =
            start >= (node?.position?.start.offset ?? 0) &&
            line.highlights.some(
              (range) =>
                range.start >= start && range.end <= start + href.length,
            );
          return (
            <>
              <Reference url={href}>{children}</Reference>
              {changed && (
                <small className="ml-1 font-mono text-xs">
                  {markedText(href, start, line.highlights)}
                </small>
              )}
            </>
          );
        },
        img: ({ alt }) => <span>{alt || "Image"}</span>,
      }}
    >
      {line.text}
    </Markdown>
  );
}
