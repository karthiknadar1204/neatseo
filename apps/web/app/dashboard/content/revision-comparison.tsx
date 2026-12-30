import type { EditorialRevision } from "@repo/contracts";
import { CodeXml, Columns2, Rows2, UnfoldVertical } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Choice } from "../search/keywords/market";
import {
  articleDiff,
  type ContextLine,
  type Edit,
  type Line,
} from "./article-diff";
import { RevisionLine } from "./revision-line";

type DraftText = Pick<EditorialRevision, "description" | "markdown"> & {
  revision?: number;
};

function Row({
  line,
  kind,
  markdown,
}: {
  line: Line;
  kind: "added" | "removed" | "same";
  markdown: boolean;
}) {
  const Text = kind === "same" ? "div" : kind === "added" ? "ins" : "del";
  return (
    <div
      className={cn(
        "flex min-w-0 gap-2 pr-3 text-sm leading-6 [&_mark]:rounded-[3px] [&_mark]:text-inherit",
        kind === "added" && "bg-chart-3/10 [&_mark]:bg-chart-3/30",
        kind === "removed" && "bg-destructive/10 [&_mark]:bg-destructive/30",
        kind === "same" && "text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex w-14 shrink-0 select-none justify-end gap-2 px-2 font-mono text-xs tabular-nums leading-6",
          kind === "added" && "bg-chart-3/10 text-chart-3",
          kind === "removed" && "bg-destructive/10 text-destructive",
        )}
      >
        {line.number}
        <span className="w-2">
          {kind === "added" ? "+" : kind === "removed" ? "−" : ""}
        </span>
      </span>
      <Text
        className={cn(
          "min-w-0 flex-1 no-underline [overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap",
          markdown
            ? "whitespace-pre-wrap font-mono text-xs leading-6"
            : "[&_ol]:list-inside [&_ol]:list-decimal [&_ul]:list-inside [&_ul]:list-disc",
          line.text && "py-1",
        )}
      >
        <RevisionLine line={line} markdown={markdown} />
      </Text>
    </div>
  );
}

function Context({
  lines,
  first,
  last,
  split,
  markdown,
}: {
  lines: ContextLine[];
  first: boolean;
  last: boolean;
  split: boolean;
  markdown: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const from = first ? 0 : 2;
  const to = lines.length - (last ? 0 : 2);
  const fold = !expanded && to - from > 2;
  function show(line: ContextLine) {
    return (
      <div
        key={line.number}
        className={cn("grid", split && "@2xl:grid-cols-2 @2xl:divide-x")}
      >
        <Row line={line} kind="same" markdown={markdown} />
        {split && (
          <div className="hidden @2xl:grid">
            <Row
              line={{ ...line, number: line.newNumber }}
              kind="same"
              markdown={markdown}
            />
          </div>
        )}
      </div>
    );
  }
  if (!fold) return lines.map(show);
  return (
    <>
      {lines.slice(0, from).map(show)}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="w-full rounded-none border-y border-border/50 bg-muted/50 text-xs text-muted-foreground"
        onClick={() => setExpanded(true)}
      >
        <UnfoldVertical /> Show {to - from} unchanged lines
      </Button>
      {lines.slice(to).map(show)}
    </>
  );
}

export function HistoryComparison({
  revision,
  revisions,
}: {
  revision: EditorialRevision;
  revisions: EditorialRevision[];
}) {
  const [target, setTarget] = useState<number>();
  const choices = revisions.filter((r) => r !== revision).reverse();
  const other = choices.find((r) => r.revision === target) ?? choices[0];
  if (!other) return null;
  const older = revision.revision < other.revision;
  return (
    <Comparison
      before={older ? revision : other}
      after={older ? other : revision}
    >
      {choices.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Compare with
          <Choice
            title="Compare with revision"
            value={other.revision}
            choose={setTarget}
            options={choices.map((r) => ({
              value: r.revision,
              label: "Revision " + r.revision,
            }))}
          />
        </div>
      )}
    </Comparison>
  );
}

export function Comparison({
  before,
  after,
  children,
}: {
  before: DraftText;
  after: DraftText;
  children?: React.ReactNode;
}) {
  const [split, setSplit] = useState(true);
  const [markdown, setMarkdown] = useState(false);
  const { groups, added, removed } = useMemo(
    () => articleDiff(before.markdown, after.markdown),
    [before.markdown, after.markdown],
  );
  const description = useMemo(
    () => articleDiff(before.description, after.description),
    [before.description, after.description],
  );
  const showDescription = before.description !== after.description;
  const additions = added + description.added;
  const deletions = removed + description.removed;
  const target = after.revision
    ? "Revision " + after.revision
    : before.revision ? "Unsaved draft" : "Proposed revision";
  function edits(rows: Edit[]) {
    return rows.map(({ before: left, after: right }, i) => {
      if (
        !markdown &&
        left &&
        right &&
        left.text.trim() === right.text.trim()
      ) {
        return (
          <Button
            key={i}
            type="button"
            size="sm"
            variant="ghost"
            className="w-full justify-start rounded-none bg-muted/40 text-xs text-muted-foreground"
            onClick={() => setMarkdown(true)}
          >
            <CodeXml /> Line {right.number} · Spacing changed · Show Markdown
          </Button>
        );
      }
      return (
        <div
          key={i}
          className={cn("grid", split && "@2xl:grid-cols-2 @2xl:divide-x")}
        >
          {left ? (
            <Row line={left} markdown={markdown} kind="removed" />
          ) : (
            split && <div className="hidden bg-muted/30 @2xl:block" />
          )}
          {right ? (
            <Row line={right} markdown={markdown} kind="added" />
          ) : (
            split && <div className="hidden bg-muted/30 @2xl:block" />
          )}
        </div>
      );
    });
  }
  return (
    <section className="@container min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">
          {before.revision
            ? `Changes from revision ${before.revision} to ${after.revision ?? "unsaved draft"}`
            : "Proposed changes"}
        </h4>
        {children}
      </div>
      {!additions && !deletions ? (
        <p className="text-muted-foreground">
          No changes to the article or description.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-background">
          <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
            <div className="mr-auto flex gap-2 font-mono text-xs font-semibold tabular-nums">
              <span
                className="text-chart-3"
                aria-label={additions + " lines added"}
              >
                +{additions}
              </span>
              <span
                className="text-destructive"
                aria-label={deletions + " lines removed"}
              >
                −{deletions}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant={markdown ? "secondary" : "ghost"}
              aria-pressed={markdown}
              onClick={() => setMarkdown(!markdown)}
            >
              <CodeXml /> Markdown
            </Button>
            <div className="hidden items-center rounded-lg border bg-background p-0.5 @2xl:flex">
              <Button
                type="button"
                size="sm"
                variant={split ? "secondary" : "ghost"}
                aria-pressed={split}
                onClick={() => setSplit(true)}
              >
                <Columns2 /> Split
              </Button>
              <Button
                type="button"
                size="sm"
                variant={!split ? "secondary" : "ghost"}
                aria-pressed={!split}
                onClick={() => setSplit(false)}
              >
                <Rows2 /> Unified
              </Button>
            </div>
          </div>
          {split && (
            <div className="hidden grid-cols-2 divide-x border-b text-xs font-medium @2xl:grid">
              <span className="flex gap-2 px-4 py-2">
                <span className="text-destructive">−</span>
                {before.revision ? "Revision " + before.revision : "Current article"}
              </span>
              <span className="flex gap-2 px-4 py-2">
                <span className="text-chart-3">+</span>
                {target}
              </span>
            </div>
          )}
          {showDescription && (
            <>
              <div className="bg-muted/30 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                Meta description
              </div>
              {description.groups.map((group, i) => (
                <div key={i}>{edits(group.edits)}</div>
              ))}
              {(added > 0 || removed > 0) && (
                <div className="bg-muted/30 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                  Article
                </div>
              )}
            </>
          )}
          {(added > 0 || removed > 0) &&
            groups.map((group, i) =>
              group.context.length ? (
                <Context
                  key={before.revision + "-" + target + "-" + i}
                  lines={group.context}
                  first={i === 0}
                  last={i === groups.length - 1}
                  split={split}
                  markdown={markdown}
                />
              ) : (
                <div key={i}>{edits(group.edits)}</div>
              ),
            )}
        </div>
      )}
    </section>
  );
}
