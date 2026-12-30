import {
  editorialCommand,
  type ArticleDetail,
  type ArticleDraft,
  type EditorialCommand,
} from "@repo/contracts";
import { Check, Copy, Plus, Trash2, Undo2, Redo2 } from "lucide-react";
import { useEffect, useState, useEffectEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useDiscard, DiscardDialog } from "./discard-edits";
import { FormatTools, VisualEditor } from "./article-visual";
import { Comparison } from "./revision-comparison";
import { Draft } from "./article-reader";
import { Reference } from "./reference";

export type Edit = Extract<EditorialCommand, { action: "edit" }>;

function blocksOf(source: string) {
  const blocks: string[] = [];
  let lines: string[] = [];
  let fence = "";
  const rows = source.split("\n");
  for (const [index, line] of rows.entries()) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker && !fence) fence = marker;
    else if (fence && marker?.startsWith(fence) && line.trim() === marker)
      fence = "";
    if (!line && !fence && lines.length && index < rows.length - 1) {
      blocks.push(lines.join("\n"));
      lines = [];
    } else lines.push(line);
  }
  if (lines.length) blocks.push(lines.join("\n"));
  return blocks;
}

function tableRows(block: string) {
  const lines = block.split("\n");
  if (!/^\s*\|?\s*:?-+:?\s*\|/.test(lines[1] ?? "")) return null;
  if (
    !lines[0]?.includes("|") ||
    !lines.every((s) => s.trim().startsWith("|") && s.trim().endsWith("|"))
  )
    return null;
  const rows = lines.map((s) => s.split(/(?<!\\)\|/g));
  if (!rows.every((r) => r.length === rows[0]?.length && r.length >= 3))
    return null;
  return rows;
}

function TableEditor({
  rows,
  change,
}: {
  rows: string[][];
  change: (value: string) => void;
}) {
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg border">
      <table className="w-full text-left">
        <tbody className="divide-y">
          {rows.map(
            (row, i) =>
              i !== 1 && (
                <tr key={i} className="divide-x">
                  {row.slice(1, -1).map((value, j) => (
                    <td className="min-w-32" key={j}>
                      <Textarea
                        aria-label={
                          "Table row " +
                          (i === 0 ? 1 : i) +
                          ", column " +
                          (j + 1)
                        }
                        rows={1}
                        className={
                          "min-h-10 min-w-32 resize-none rounded-none border-0 focus-visible:ring-inset " +
                          (i === 0 ? "font-medium" : "")
                        }
                        value={value}
                        onChange={(e) => {
                          const cell = e.target.value
                            .replace(/\n/g, " ")
                            .replace(/(?<!\\)\|/g, "\\|");
                          const next = rows.map((r, k) =>
                            k === i
                              ? r.map((s, c) => (c === j + 1 ? cell : s))
                              : r,
                          );
                          change(next.map((r) => r.join("|")).join("\n"));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ),
          )}
        </tbody>
      </table>
    </div>
  );
}

function BlockEditor({
  blocks,
  change,
}: {
  blocks: string[];
  change: (value: string[]) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3">
      {blocks.map((block, i) => {
        const table = tableRows(block);
        const heading = /^##[ \t]/.test(block);
        const update = (text: string) =>
          change(blocks.map((s, k) => (k === i ? text : s)));
        const sectionEnd = heading
          ? blocks.findIndex((line, j) => j > i && /^##[ \t]/.test(line))
          : i + 1;
        return (
          <div
            key={i}
            className="group grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-1"
          >
            {table ? (
              <TableEditor rows={table} change={update} />
            ) : (
              <Textarea
                aria-label={"Article block " + (i + 1)}
                rows={1}
                className={
                  "min-h-10 resize-none border-transparent leading-relaxed hover:border-input dark:bg-transparent md:text-base " +
                  (heading ? "font-semibold" : "")
                }
                value={block}
                onChange={(e) => update(e.target.value)}
              />
            )}
            <div className="mt-1 grid text-muted-foreground sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
              <Button
                variant="ghost"
                size="icon-xs"
                title="Insert paragraph"
                aria-label={"Insert paragraph after block " + (i + 1)}
                onClick={() =>
                  change([
                    ...blocks.slice(0, i + 1),
                    "",
                    ...blocks.slice(i + 1),
                  ])
                }
              >
                <Plus />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                title={heading ? "Remove section" : "Remove block"}
                aria-label={
                  heading
                    ? "Remove section " + block.slice(3)
                    : "Remove block " + (i + 1)
                }
                onClick={() =>
                  change([
                    ...blocks.slice(0, i),
                    ...blocks.slice(
                      sectionEnd < 0 ? blocks.length : sectionEnd,
                    ),
                  ])
                }
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        );
      })}
      <Button
        className="justify-self-start"
        variant="outline"
        size="sm"
        onClick={() => change([...blocks, ""])}
      >
        <Plus /> Add paragraph
      </Button>
    </div>
  );
}

function Questions({
  items,
  change,
}: {
  items: ArticleDraft["faq"];
  change: (items: ArticleDraft["faq"]) => void;
}) {
  return (
    <section className="grid gap-3 border-t pt-5">
      <h3 className="font-medium">Frequently asked questions</h3>
      {items.map((item, i) => (
        <div key={i} className="grid gap-2">
          <div className="flex gap-2">
            <Input
              aria-label={"Question " + (i + 1)}
              maxLength={500}
              placeholder="Question"
              value={item.question}
              onChange={(e) =>
                change(
                  items.map((s, k) =>
                    k === i ? { ...item, question: e.target.value } : s,
                  ),
                )
              }
            />
            <Button
              aria-label={"Remove question " + (i + 1)}
              variant="ghost"
              size="icon-sm"
              onClick={() => change(items.filter((_, k) => k !== i))}
            >
              <Trash2 />
            </Button>
          </div>
          <Textarea
            aria-label={"Answer " + (i + 1)}
            maxLength={8000}
            placeholder="Answer"
            value={item.answer}
            onChange={(e) =>
              change(
                items.map((s, k) =>
                  k === i ? { ...item, answer: e.target.value } : s,
                ),
              )
            }
          />
        </div>
      ))}
      <Button
        className="justify-self-start"
        size="sm"
        variant="outline"
        disabled={items.length >= 30}
        onClick={() => change([...items, { question: "", answer: "" }])}
      >
        <Plus /> Add question
      </Button>
    </section>
  );
}

function Sources({ data, visual }: { data: ArticleDetail; visual: boolean }) {
  const [copied, set] = useState("");
  const sheet = data.evidence;
  if (!sheet) return null;
  const urls = new Map(
    [...sheet.site.pages, ...sheet.sources].map((s) => [s.url, s.title]),
  );
  if (!urls.size) return null;
  return (
    <details className="min-w-0 rounded-lg border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Source links · {urls.size}
      </summary>
      <p className="mt-3 text-muted-foreground">
        {"Copy " +
          (visual
            ? "the URL. Select text in the article and use Add link."
            : "a Markdown link and paste it beside the supported claim.")}
      </p>
      {[...urls].map(([url, title]) => (
        <div
          key={url}
          className="mt-3 flex items-start justify-between gap-2 border-t pt-3"
        >
          <div className="grid min-w-0 gap-1">
            <Reference url={url}>{title || url}</Reference>
            <span className="break-all text-xs text-muted-foreground">
              {url}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const name = (title || url).replace(/[[\]]/g, "");
              const target = url.replace(/\(/g, "%28").replace(/\)/g, "%29");
              try {
                await navigator.clipboard.writeText(
                  visual ? url : "[" + name + "](" + target + ")",
                );
                set(url);
              } catch {
                set("unavailable");
              }
            }}
          >
            {copied === url ? (
              <>
                <Check /> Copied
              </>
            ) : (
              <>
                <Copy /> Copy
              </>
            )}
          </Button>
        </div>
      ))}
      {copied === "unavailable" && (
        <p role="status">Select the URL above to copy it.</p>
      )}
    </details>
  );
}

function content(draft: ArticleDraft) {
  const text = draft.markdown.replace(/^# [^\n]*\n+/, "");
  const start =
    draft.faq.length && draft.faqHeading
      ? text.lastIndexOf("\n## " + draft.faqHeading + "\n")
      : -1;
  return (start >= 0 ? text.slice(0, start) : text).trimEnd();
}

type Snapshot = Pick<Edit, "title" | "description" | "faq"> & { body: string };
type History = {
  current: Snapshot;
  past: Snapshot[];
  future: Snapshot[];
  generation: number;
  group: string;
  at: number;
};

function useDraft(initial: Snapshot) {
  const [state, set] = useState<History>({
    current: initial,
    past: [],
    future: [],
    generation: 0,
    group: "",
    at: 0,
  });
  function change(values: Partial<Snapshot>, group: string) {
    const at = performance.now();
    set((s) => {
      const combine = group && group === s.group && at - s.at < 900;
      return {
        ...s,
        current: { ...s.current, ...values },
        past: combine ? s.past : [...s.past.slice(-99), s.current],
        future: [],
        group,
        at,
      };
    });
  }
  function step(direction: "undo" | "redo") {
    set((s) => {
      const undo = direction === "undo";
      const current = (undo ? s.past : s.future).at(-1);
      if (!current) return s;
      return {
        current,
        past: undo ? s.past.slice(0, -1) : [...s.past, s.current],
        future: undo ? [...s.future, s.current] : s.future.slice(0, -1),
        generation: s.generation + 1,
        group: "",
        at: 0,
      };
    });
  }
  return { state, change, step };
}

export function ArticleEditor({
  data,
  hasFeedback,
  pending,
  error,
  submit,
  close,
}: {
  data: ArticleDetail;
  hasFeedback: boolean;
  pending: boolean;
  error: string;
  submit: (edit: Edit) => void;
  close: () => void;
}) {
  const original = data.draft!;
  const plan = data.plan!;
  const initial = {
    title: plan.title,
    description: plan.description,
    body: content(original),
    faq: original.faq,
  };
  const { state, change, step } = useDraft(initial);
  const { title, description, faq, body } = state.current;
  const [view, setView] = useState("visual");
  const revisions = data.editorial?.revisions ?? [];
  const [compare, setCompare] = useState<number>();
  const markdown = [
    "# " + title.trim(),
    body.trimEnd(),
    ...(faq.length && original.faqHeading
      ? [
          "## " + original.faqHeading,
          ...faq.map(
            (f) => "**" + f.question.trim() + "**\n\n" + f.answer.trim(),
          ),
        ]
      : []),
  ].join("\n\n");
  const dirty =
    title !== initial.title ||
    description !== initial.description ||
    body !== initial.body ||
    JSON.stringify(faq) !== JSON.stringify(original.faq);
  const before =
    revisions.find((r) => r.revision === compare) ??
    (!dirty && revisions.length > 1 ? revisions.at(-2) : revisions.at(-1));
  const command: Edit = {
    action: "edit",
    id: data.id,
    updatedAt: data.updatedAt,
    title: title.trim(),
    description: description.trim(),
    markdown,
    faq,
  };
  const valid = editorialCommand.safeParse(command).success;
  const guard = useDiscard(dirty || hasFeedback, close);
  const editable = view !== "preview" && view !== "compare";
  const save = !pending && dirty && valid;
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.isComposing ||
      event.altKey ||
      !(event.ctrlKey || event.metaKey) ||
      event.defaultPrevented
    )
      return;
    const key = event.key.toLowerCase();
    if (key === "s") event.preventDefault();
    if (
      pending ||
      guard.open ||
      (event.target instanceof Element &&
        (event.target.closest("form") ||
          (event.target !== document.body &&
            !event.target.closest("[data-article-review]"))))
    )
      return;
    if (key === "s" && save && !event.repeat && !event.shiftKey)
      submit(command);
    if (key === "z" || key === "y") {
      event.preventDefault();
      step(event.shiftKey || key === "y" ? "redo" : "undo");
    }
  });
  useEffect(() => {
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <Tabs
      data-article-review
      value={view}
      onValueChange={(v) => setView(String(v))}
      className="mx-auto w-full max-w-3xl min-w-0 gap-6"
    >
      <div className="sticky top-0 z-10 grid min-w-0 gap-3 border-b bg-background py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="grid min-w-0 gap-0.5">
            <h1 className="text-base! font-semibold tracking-tight">
              Edit draft
            </h1>
            <span
              role="status"
              className="truncate text-xs text-muted-foreground"
            >
              {dirty
                ? "Unsaved changes"
                : data.revision
                  ? "Revision " + data.revision
                  : "Saved draft"}
            </span>
          </div>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={dirty ? guard.request : close}
            >
              Cancel
            </Button>
            <Button size="sm" disabled={!save} onClick={() => submit(command)}>
              {pending ? "Saving…" : "Save revision"}
            </Button>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <TabsList
            aria-label="Edit views"
            className="max-w-full justify-start overflow-x-auto [&_button]:text-xs sm:[&_button]:text-sm"
          >
            <TabsTrigger value="visual">Visual</TabsTrigger>
            <TabsTrigger value="blocks">Blocks</TabsTrigger>
            <TabsTrigger value="markdown">Markdown</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
            {before && <TabsTrigger value="compare">Compare</TabsTrigger>}
          </TabsList>
          <div className="flex w-full min-w-0 items-center gap-1 sm:min-w-56 sm:flex-1 sm:justify-end">
            <Button
              variant="ghost"
              size="icon-sm"
              title="Undo"
              aria-label="Undo"
              disabled={pending || !state.past.length}
              onClick={() => step("undo")}
            >
              <Undo2 />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Redo"
              aria-label="Redo"
              disabled={pending || !state.future.length}
              onClick={() => step("redo")}
            >
              <Redo2 />
            </Button>
            {view === "visual" && (
              <>
                <div className="mx-1 h-4 border-l" />
                <FormatTools key={state.generation} pending={pending} />
              </>
            )}
          </div>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {!valid && (
          <p className="text-sm text-muted-foreground" role="status">
            Enter a title, a single-line description, at least 100 characters of
            Markdown and complete answers for every question.
          </p>
        )}
      </div>
      <fieldset
        disabled={pending}
        inert={pending}
        className="grid min-w-0 grid-cols-1 gap-5 text-sm"
      >
        {editable && (
          <>
            <div className="grid gap-2">
              <Label htmlFor="article-title">Article title</Label>
              <Textarea
                id="article-title"
                className="min-h-12 resize-none border-transparent bg-transparent px-0 text-xl leading-tight font-semibold tracking-tight shadow-none hover:border-input md:text-3xl"
                rows={1}
                value={title}
                maxLength={200}
                onChange={(e) =>
                  change({ title: e.target.value.replace(/\n/g, " ") }, "title")
                }
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="article-meta">Search description</Label>
              <Textarea
                id="article-meta"
                maxLength={320}
                value={description}
                onChange={(e) =>
                  change(
                    { description: e.target.value.replace(/\n/g, " ") },
                    "description",
                  )
                }
              />
            </div>
            <Sources data={data} visual={view === "visual"} />
          </>
        )}
        <TabsContent value="visual" className="min-w-0">
          <p className="mb-4 text-xs text-muted-foreground">
            Select text to format it. Use Blocks to add or remove paragraphs and
            Markdown to edit code.
          </p>
          {view === "visual" && (
            <VisualEditor
              key={state.generation}
              source={body}
              change={(next, group) => change({ body: next }, group)}
            />
          )}
        </TabsContent>
        <TabsContent value="blocks" className="min-w-0">
          <BlockEditor
            blocks={blocksOf(body)}
            change={(next) => change({ body: next.join("\n\n") }, "")}
          />
        </TabsContent>
        <TabsContent value="markdown" className="min-w-0">
          {view === "markdown" && (
            <>
              <p className="mb-2 text-muted-foreground">
                The title and FAQ are managed separately. Use Markdown links and
                headings without raw HTML or JSX.
              </p>
              <Textarea
                className="min-h-96 min-w-0 p-5 font-mono leading-7 [overflow-wrap:anywhere]"
                aria-label="Article Markdown"
                value={body}
                maxLength={200000}
                onChange={(e) => change({ body: e.target.value }, "markdown")}
              />
            </>
          )}
        </TabsContent>
        <TabsContent value="preview" className="min-w-0">
          {view === "preview" && (
            <>
              <h2 className="mb-4 text-2xl font-semibold">{title}</h2>
              <Draft
                draft={{
                  ...original,
                  markdown,
                  faq,
                  warnings: [],
                  citations: [],
                }}
                sheet={data.evidence}
              />
            </>
          )}
        </TabsContent>
        {before && (
          <TabsContent
            value="compare"
            className="grid min-w-0 gap-5 [overflow-wrap:anywhere]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="compare-revision">Compare with</Label>
              <Select
                value={before.revision}
                onValueChange={(value) => {
                  if (value !== null) setCompare(value);
                }}
                items={revisions.map((r) => ({
                  value: r.revision,
                  label: "Revision " + r.revision,
                }))}
              >
                <SelectTrigger id="compare-revision">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...revisions].reverse().map((r) => (
                    <SelectItem key={r.revision} value={r.revision}>
                      Revision {r.revision}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {before !== revisions.at(-1) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    change(
                      {
                        title: before.title,
                        description: before.description,
                        body: content({
                          ...original,
                          markdown: before.markdown,
                          faq: before.faq,
                        }),
                        faq: before.faq,
                      },
                      "",
                    );
                    setView("visual");
                  }}
                >
                  Load revision {before.revision} into editor
                </Button>
              )}
            </div>
            <Comparison
              before={before}
              after={dirty ? command : revisions.at(-1)!}
            />
          </TabsContent>
        )}
        {editable && original.faqHeading && (
          <Questions
            items={faq}
            change={(items) => change({ faq: items }, "")}
          />
        )}
        <p className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">
          Saving creates a new revision and clears prior approval. Verify the
          new revision before approving it.
        </p>
      </fieldset>
      <DiscardDialog guard={guard} pending={pending} />
    </Tabs>
  );
}
