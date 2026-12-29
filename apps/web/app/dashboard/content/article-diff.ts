import { diffArrays, diffWordsWithSpace } from "diff";

export type Highlight = { start: number; end: number };
export type Line = { number: number; text: string; highlights: Highlight[] };
export type Edit = { before?: Line; after?: Line };
export type ContextLine = Line & { newNumber: number };
type Group = { context: ContextLine[]; edits: Edit[] };

function highlight(before: Line, after: Line) {
  const changes = diffWordsWithSpace(before.text, after.text, {
    maxEditLength: 256,
  });
  if (
    !changes?.some((part) => !part.added && !part.removed && part.value.trim())
  )
    return;
  let left = 0;
  let right = 0;
  for (const { value, added, removed } of changes) {
    if (removed)
      before.highlights.push({ start: left, end: left + value.length });
    if (added)
      after.highlights.push({ start: right, end: right + value.length });
    if (!added) left += value.length;
    if (!removed) right += value.length;
  }
}

export function articleDiff(before: string, after: string) {
  const left = before.split(/\r?\n/);
  const right = after.split(/\r?\n/);
  const changes = diffArrays(left, right, { maxEditLength: 2048 }) ?? [
    { removed: true, added: false, value: left },
    { removed: false, added: true, value: right },
  ];
  let removed = 0;
  let added = 0;
  let oldNumber = 0;
  let newNumber = 0;
  const groups: Group[] = [];
  for (const change of changes) {
    if (!change.removed && !change.added) {
      const context = change.value.map((text) => ({
        text,
        number: ++oldNumber,
        highlights: [],
        newNumber: ++newNumber,
      }));
      groups.push({ context, edits: [] });
      continue;
    }
    const edits = change.added ? groups.at(-1)?.edits : undefined;
    const rows: Edit[] = edits?.length ? edits : [];
    if (!rows.length) groups.push({ edits: rows, context: [] });
    if (change.removed) removed += change.value.length;
    else added += change.value.length;
    change.value.forEach((text, index) => {
      const edit = rows[index] ?? {};
      if (change.removed)
        edit.before = { number: ++oldNumber, text, highlights: [] };
      else edit.after = { number: ++newNumber, text, highlights: [] };
      if (edit.before && edit.after) highlight(edit.before, edit.after);
      rows[index] = edit;
    });
  }
  return { groups, removed, added };
}
