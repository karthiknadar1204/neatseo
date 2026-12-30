import { Bold, Italic, Link2, Strikethrough, Unlink, X } from "lucide-react";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE)
    return (node.textContent ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/[\\`*_[\]~]/g, "\\$&");
  if (!(node instanceof HTMLElement)) return "";
  if (node.dataset.imageSource) return node.dataset.imageSource;
  if (node.tagName === "BR") return "\n";
  if (node.tagName === "CODE") {
    const text = node.textContent ?? "";
    const delimiter = "`".repeat(
      1 + Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length)),
    );
    const padding = /^`|`$|^ .* $/.test(text) ? " " : "";
    return delimiter + padding + text + padding + delimiter;
  }
  const text = Array.from(node.childNodes, inline).join("");
  if (node.tagName === "A") {
    const url = node.getAttribute("href")?.replace(/[() ]/g, encodePath);
    const title = node.getAttribute("title");
    if (!url) return text;
    return (
      "[" +
      text +
      "](" +
      url +
      (title ? ' "' + title.replace(/["\\]/g, "\\$&") + '"' : "") +
      ")"
    );
  }
  const mark = node.matches("strong,b")
    ? "**"
    : node.matches("i,em")
      ? "*"
      : node.matches("s,strike,del")
        ? "~~"
        : "";
  if (!mark || !text.trim()) return text;
  return text.replace(
    /^(\s*)([\s\S]*?)(\s*)$/,
    "$1" + mark + "$2" + mark + "$3",
  );
}

function encodePath(char: string) {
  return "%" + char.charCodeAt(0).toString(16).toUpperCase();
}

function Editable({ node, children }: ExtraProps & { children?: ReactNode }) {
  if (!node) return children;
  const Tag = node.tagName as
    "p" | "h2" | "h3" | "h4" | "h5" | "h6" | "li" | "td" | "th";
  const cell = Tag === "td" || Tag === "th";
  const empty =
    cell && !node.children.length && node.position?.start.offset !== undefined
      ? node.position.start.offset + 1
      : undefined;
  const first = node.children[0]?.position?.start.offset ?? empty;
  const last = node.children.at(-1)?.position?.end.offset ?? empty;
  const nested = node.children.some(
    (n) =>
      n.type === "element" &&
      ["p", "ol", "ul", "pre", "blockquote", "input"].includes(n.tagName),
  );
  if (nested || first === undefined || last === undefined)
    return <Tag>{children}</Tag>;
  const label =
    Tag === "p"
      ? "Paragraph"
      : Tag === "li"
        ? "List item"
        : cell
          ? "Table cell at column " + node.position?.start.column
          : "Heading";
  return (
    <Tag>
      <span
        role="textbox"
        aria-label={label + " on line " + node.position?.start.line}
        contentEditable
        suppressContentEditableWarning
        data-start={first}
        data-end={last}
        className="block min-h-[1.5em] cursor-text scroll-mt-48 rounded-sm outline-offset-4 hover:bg-muted/50 focus:outline-2 focus:outline-ring"
      >
        {children}
      </span>
    </Tag>
  );
}

const editable = {
  p: Editable,
  h2: Editable,
  h3: Editable,
  h4: Editable,
  h5: Editable,
  h6: Editable,
  li: Editable,
  td: Editable,
  th: Editable,
};

const RenderedBody = memo(function RenderedBody({
  initial,
}: {
  initial: string;
}) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      skipHtml
      disallowedElements={["input"]}
      components={{
        ...editable,
        table: ({ children }) => (
          <div className="min-w-0 overflow-x-auto">
            <table>{children}</table>
          </div>
        ),
        img: ({ node, alt }) => {
          const position = node?.position;
          if (!position) return null;
          return (
            <span
              contentEditable={false}
              data-image-source={initial.slice(
                position.start.offset,
                position.end.offset,
              )}
              className="rounded bg-muted px-1 text-sm text-muted-foreground"
            >
              {alt || "Image"}
            </span>
          );
        },
      }}
    >
      {initial}
    </Markdown>
  );
});

export function VisualEditor({
  source,
  change,
}: {
  source: string;
  change: (next: string, group: string) => void;
}) {
  const [initial] = useState(source);
  const patches = useRef(new Map<number, { end: number; text: string }>());
  return (
    <div
      data-visual-editor
      className="grid min-w-0 grid-cols-1 gap-5 text-base leading-[1.78] tracking-[-0.005em] break-words sm:text-[17px] [overflow-wrap:anywhere] [&_a]:text-chart-1 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-primary/60 [&_blockquote]:pl-5 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-sm [&_h2]:mt-6 [&_h2]:leading-tight [&_h2]:tracking-tight [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:text-xl [&_h3]:font-semibold [&_h4]:font-medium [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_table]:w-full [&_table]:text-left [&_table]:text-sm [&_td]:min-w-28 [&_td]:border [&_td]:p-3 [&_th]:border [&_th]:bg-muted/50 [&_th]:p-3 [&_ul]:list-disc [&_ul]:pl-6"
      onClick={(e) => {
        if (e.target instanceof Element && e.target.closest("a"))
          e.preventDefault();
      }}
      onDrop={(e) => e.preventDefault()}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand(
          "insertText",
          false,
          e.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " "),
        );
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          const line = e.target as HTMLElement;
          const fields = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>("[contenteditable]"),
          );
          fields[fields.indexOf(line) + 1]?.focus();
        }
      }}
      onInput={(event) => {
        const line = event.target as HTMLElement;
        const start = Number(line.dataset.start);
        const end = Number(line.dataset.end);
        if (!Number.isInteger(start) || !Number.isInteger(end)) return;
        const text = Array.from(line.childNodes, inline)
          .join("")
          .replace(/\n+$/g, "");
        const cell = line.closest("td,th");
        patches.current.set(start, {
          end,
          text: cell ? text.replace(/\|/g, "\\|") : text,
        });
        let cursor = 0;
        const pieces = [];
        for (const [offset, patch] of [...patches.current].sort(
          ([a], [b]) => a - b,
        )) {
          pieces.push(initial.slice(cursor, offset), patch.text);
          cursor = patch.end;
        }
        pieces.push(initial.slice(cursor));
        const typing = (event.nativeEvent as InputEvent).inputType;
        change(
          pieces.join(""),
          /^(insertText|deleteContentBackward|deleteContentForward|insertCompositionText)$/.test(
            typing,
          )
            ? "line-" + start
            : "",
        );
      }}
    >
      <RenderedBody initial={initial} />
    </div>
  );
}

const styles = [
  { icon: Bold, title: "Bold", command: "bold" },
  { icon: Italic, title: "Italic", command: "italic" },
  { icon: Strikethrough, title: "Strikethrough", command: "strikeThrough" },
  { icon: Link2, title: "Add link", command: "createLink" },
  { icon: Unlink, title: "Remove link", command: "unlink" },
];

export function FormatTools({ pending }: { pending: boolean }) {
  const [link, editLink] = useState<Range>();
  const [address, setAddress] = useState("");
  const selection = useRef<Range | null>(null);
  const [selected, setSelected] = useState(false);
  useEffect(() => {
    function capture() {
      const current = window.getSelection();
      const range =
        current?.rangeCount && !current.isCollapsed
          ? current.getRangeAt(0)
          : null;
      const node = range?.commonAncestorContainer;
      const element = node instanceof Element ? node : node?.parentElement;
      const valid = element?.closest("[data-visual-editor] [contenteditable]");
      selection.current = valid ? range : null;
      setSelected(Boolean(valid));
    }
    document.addEventListener("selectionchange", capture);
    return () => document.removeEventListener("selectionchange", capture);
  }, []);
  const url = URL.parse(address);
  const safe =
    url &&
    ["https:", "http:"].includes(url.protocol) &&
    !url.username &&
    !url.password;
  function apply(range: Range, command: string, value?: string) {
    const current = window.getSelection();
    current?.removeAllRanges();
    current?.addRange(range);
    document.execCommand(command, false, value);
  }
  if (link)
    return (
      <form
        className="flex min-w-0 flex-1 items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (!safe) return;
          apply(link, "createLink", url.href);
          editLink(undefined);
        }}
      >
        <Input
          type="url"
          aria-label="Link URL"
          className="h-8 min-w-0"
          placeholder="https://"
          autoFocus
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") editLink(undefined);
          }}
        />
        <Button size="sm" type="submit" disabled={!safe || pending}>
          Apply
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Cancel link"
          onClick={() => editLink(undefined)}
        >
          <X />
        </Button>
      </form>
    );
  return (
    <div
      role="group"
      aria-label="Format selected text"
      className="flex items-center"
    >
      {styles.map(({ command, title, icon: Icon }) => (
        <Button
          key={command}
          variant="ghost"
          size="icon-sm"
          title={title}
          aria-label={title}
          disabled={pending || !selected}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const range = selection.current;
            if (!range) return;
            if (command === "createLink") {
              setAddress("");
              editLink(range.cloneRange());
            } else apply(range, command);
          }}
        >
          <Icon />
        </Button>
      ))}
    </div>
  );
}
