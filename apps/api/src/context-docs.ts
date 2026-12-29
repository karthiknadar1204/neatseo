import { createHash } from "node:crypto";
import type { ContextRead } from "@repo/contracts";
import { z } from "zod/mini";
import { readDocComments } from "./context-doc-comments";
import { ReadError, type Client, type ReadOptions } from "./context-readers";

type Selection = { id: string; url: string };
type Snapshot = Extract<ContextRead, { passages: unknown }>;
type Passage = Snapshot["passages"][number];
type Section = { level: number; title: string; anchor: string };

const id = z.string().check(z.minLength(1), z.maxLength(256));
const identity = z.object({
  sub: id,
  email: z.nullish(z.string()),
  name: z.nullish(z.string()),
});
const accepted = "PREVIEW_WITHOUT_SUGGESTIONS";
const documentMetadata = z.object({
  documentId: id,
  title: z.string(),
  revisionId: z.nullish(z.string()),
});
const contents = z.array(z.unknown());
const noSuggestions = {
  suggestedInsertionIds: z.optional(z.array(id).check(z.maxLength(0))),
  suggestedDeletionIds: z.optional(z.array(id).check(z.maxLength(0))),
};
const body = z.object({ ...noSuggestions, content: contents });
const segments = z.optional(z.record(id, body));
const tabMetadata = z.object({
  tabId: id,
  title: z.string(),
});
const tab = z.object({
  tabProperties: z.optional(tabMetadata),
  childTabs: z.optional(contents),
  documentTab: z.object({
    body,
    headers: segments,
    footers: segments,
    footnotes: segments,
  }),
});
const link = z.object({
  url: z.optional(z.string()),
  tabId: z.optional(id),
  heading: z.optional(z.object({ tabId: id, id })),
  bookmark: z.optional(z.object({ tabId: id, id })),
});
const marker = z.optional(z.object(noSuggestions));
const run = z.object({
  ...noSuggestions,
  inlineObjectElement: marker,
  footnoteReference: marker,
  autoText: marker,
  pageBreak: marker,
  columnBreak: marker,
  horizontalRule: marker,
  textRun: z.optional(
    z.object({
      ...noSuggestions,
      content: z.string(),
      textStyle: z.optional(
        z.object({
          link: z.optional(link),
          locale: z.optional(z.object({ language: z.optional(id) })),
        }),
      ),
    }),
  ),
  person: z.optional(
    z.object({
      ...noSuggestions,
      personProperties: z.object({
        name: z.optional(z.string()),
        email: z.string(),
      }),
    }),
  ),
  dateElement: z.optional(
    z.object({
      ...noSuggestions,
      dateElementProperties: z.object({ displayText: z.string() }),
    }),
  ),
  richLink: z.optional(
    z.object({
      ...noSuggestions,
      richLinkProperties: z.object({ title: z.string(), uri: z.string() }),
    }),
  ),
});
const paragraph = z.object({
  ...noSuggestions,
  elements: z.array(run),
  bullet: z.optional(
    z.object({ nestingLevel: z.optional(z.int().check(z.nonnegative())) }),
  ),
  paragraphStyle: z.optional(
    z.object({ namedStyleType: z.optional(id), headingId: z.optional(id) }),
  ),
});
const row = z.object({
  ...noSuggestions,
  tableCells: z.array(body),
  tableRowStyle: z.optional(z.object({ tableHeader: z.optional(z.boolean()) })),
});
const element = z.object({
  ...noSuggestions,
  paragraph: z.optional(paragraph),
  table: z.optional(z.object({ ...noSuggestions, tableRows: z.array(row) })),
  tableOfContents: z.optional(body),
  sectionBreak: z.optional(z.object({})),
});
const document = z.object({
  suggestionsViewMode: z.literal(accepted),
  tabs: contents.check(z.minLength(1)),
});

function destination(scope: Selection, value: z.infer<typeof link>) {
  if (value.url) {
    const url = URL.parse(value.url);
    if (
      url &&
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url.href;
    return;
  }
  const tab = value.heading?.tabId ?? value.bookmark?.tabId ?? value.tabId;
  if (!tab) return;
  const url = new URL(scope.url);
  url.searchParams.set("tab", tab);
  if (value.heading)
    url.hash = "heading=" + encodeURIComponent(value.heading.id);
  if (value.bookmark)
    url.hash = "bookmark=" + encodeURIComponent(value.bookmark.id);
  return url.href;
}

function paragraphText(scope: Selection, p: z.infer<typeof paragraph>) {
  const links: { text: string; url: string }[] = [];
  let text = "";
  const languages = new Set<string>();
  for (const item of p.elements) {
    const rich = item.richLink?.richLinkProperties;
    const person = item.person?.personProperties;
    const content =
      item.textRun?.content ??
      rich?.title ??
      item.dateElement?.dateElementProperties.displayText ??
      person?.name ??
      person?.email;
    if (content === undefined) {
      if (
        item.inlineObjectElement ||
        item.footnoteReference ||
        item.autoText ||
        item.pageBreak ||
        item.columnBreak ||
        item.horizontalRule
      ) {
        text += " ";
        continue;
      }
      throw new Error("Unknown paragraph element");
    }
    const locale = item.textRun?.textStyle?.locale?.language;
    if (locale) languages.add(locale);
    text += content;
    const target = item.textRun?.textStyle?.link ?? (rich && { url: rich.uri });
    const url = target && destination(scope, target);
    if (url && content.trim()) links.push({ text: content.trim(), url });
  }
  return {
    text: text.trim(),
    links,
    language: languages.size === 1 ? [...languages][0] : undefined,
  };
}

function readSection(
  scope: Selection,
  blocks: unknown[],
  prefix: string,
  path: string[],
  anchor: string,
) {
  const passages: Passage[] = [];
  const headings: Section[] = [];
  for (const [index, raw] of blocks.entries()) {
    const location = prefix + " · " + (index + 1);
    const block = element.parse(raw);
    if (block.sectionBreak) continue;
    const p = block.paragraph;
    if (p) {
      const { text, links, language } = paragraphText(scope, p);
      if (!text) continue;
      const style = p.paragraphStyle?.namedStyleType;
      const level = Number(/^HEADING_(\d+)$/.exec(style ?? "")?.[1]);
      if (level) {
        while ((headings.at(-1)?.level ?? 0) >= level) headings.pop();
        const headingId = p.paragraphStyle?.headingId;
        headings.push({
          level,
          title: text,
          anchor: headingId
            ? anchor + "#heading=" + encodeURIComponent(headingId)
            : anchor,
        });
      }
      passages.push({
        location,
        url: headings.at(-1)?.anchor ?? anchor,
        text,
        ...(language && { language }),
        headingPath: [...path, ...headings.map((h) => h.title)],
        structure: level
          ? "Heading " + level
          : p.bullet
            ? "List item · level " + ((p.bullet.nestingLevel ?? 0) + 1)
            : "Paragraph",
        ...(links.length ? { links } : {}),
      });
      continue;
    }
    const headingPath = [...path, ...headings.map((h) => h.title)];
    const url = headings.at(-1)?.anchor ?? anchor;
    if (block.tableOfContents) {
      passages.push(
        ...readSection(
          scope,
          block.tableOfContents.content,
          location,
          headingPath,
          url,
        ),
      );
      continue;
    }
    if (!block.table) throw new Error("Unknown document element");
    const headers: string[] = [];
    for (const [i, r] of block.table.tableRows.entries()) {
      const cells = r.tableCells.map((cell, j) =>
        readSection(
          scope,
          cell.content,
          location + "." + i + "." + j,
          headingPath,
          url,
        ),
      );
      const text = cells
        .map((cell) => cell.map((p) => p.text).join("\n"))
        .join(" | ");
      if (!text.replaceAll("|", "").trim()) continue;
      const header = r.tableRowStyle?.tableHeader;
      const links = cells.flatMap((cell) => cell.flatMap((p) => p.links ?? []));
      passages.push({
        location: location + " · row " + (i + 1),
        url,
        text: header ? text : [...headers, text].join("\n"),
        headingPath,
        structure: header ? "Table header" : "Table row",
        ...(links.length ? { links } : {}),
      });
      if (header) headers.push(text);
    }
  }
  return passages;
}

export function googleDocument(
  scope: Selection,
  raw: unknown,
):
  | Pick<Snapshot, "status" | "title" | "passages" | "issues">
  | { status: "denied" } {
  const base = documentMetadata.parse(raw);
  if (base.documentId !== scope.id) return { status: "denied" } as const;
  const title = base.title || "Untitled document";
  const passages: Passage[] = [];
  const seen = new Set<string>();
  function visit(value: unknown, parents: string[]) {
    const current = tab.parse(value);
    const { documentTab, childTabs } = current;
    const { tabId, title } = current.tabProperties ?? tabMetadata.parse(value);
    if (seen.has(tabId)) throw new Error("Duplicate document tab");
    seen.add(tabId);
    const path = [...parents, title];
    const anchor = new URL(scope.url);
    anchor.searchParams.set("tab", tabId);
    passages.push(
      ...readSection(scope, documentTab.body.content, tabId, path, anchor.href),
    );
    for (const group of [
      documentTab.headers,
      documentTab.footers,
      documentTab.footnotes,
    ]) {
      for (const [key, segment] of Object.entries(group ?? {}))
        passages.push(
          ...readSection(
            scope,
            segment.content,
            tabId + " · " + key,
            path,
            anchor.href,
          ),
        );
    }
    for (const child of childTabs ?? []) visit(child, path);
  }
  try {
    for (const root of document.parse(raw).tabs) visit(root, []);
    return { status: "ok", title, passages } as const;
  } catch {
    return {
      status: "partial",
      title,
      passages: [],
      issues: [
        "Google Docs did not return the complete accepted text of every tab.",
      ],
    };
  }
}

const drive = "https://www.googleapis.com/drive/v3/";
const token = z.string().check(z.minLength(1));
const changes = z.object({
  changes: z.array(z.object({ fileId: z.optional(id) })),
  nextPageToken: z.optional(token),
  newStartPageToken: z.optional(token),
});
export function driveChangePage(raw: unknown, documentId: string) {
  const page = changes.parse(raw);
  const changed = page.changes.some((item) => item.fileId === documentId);
  if (page.nextPageToken && !page.newStartPageToken)
    return { kind: "more", token: page.nextPageToken, changed } as const;
  if (page.newStartPageToken && !page.nextPageToken)
    return {
      kind: "complete",
      token: page.newStartPageToken,
      changed,
    } as const;
  throw new Error("Ambiguous Drive checkpoint");
}

export function driveCheckpointFailure(error: unknown, canRestart: boolean) {
  if (!(error instanceof ReadError) || error.result.status !== "missing")
    throw error;
  if (canRestart) return null;
  throw new ReadError({ status: "retry" });
}

async function trackChanges(get: Client, documentId: string, start: string) {
  const seen = new Set<string>();
  let cursor = start;
  let changed = false;
  while (!seen.has(cursor)) {
    seen.add(cursor);
    const query = new URLSearchParams({
      pageToken: cursor,
      includeRemoved: "true",
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
      fields: "nextPageToken,newStartPageToken,changes(fileId)",
    });
    const page = driveChangePage(
      await get(drive + "changes?" + query),
      documentId,
    );
    changed ||= page.changed;
    if (page.kind === "complete") return { cursor: page.token, changed };
    cursor = page.token;
  }
  throw new Error("Repeated Drive checkpoint");
}

export function selectedDriveFile(raw: unknown, documentId: string) {
  const file = z
    .object({
      id,
      mimeType: z.string(),
      trashed: z.boolean(),
      modifiedTime: z.iso.datetime({ offset: true }),
    })
    .parse(raw);
  if (
    file.id !== documentId ||
    file.mimeType !== "application/vnd.google-apps.document"
  )
    return { status: "denied" } as const;
  if (file.trashed) return { status: "missing" } as const;
  return { status: "ok", modifiedAt: file.modifiedTime } as const;
}

export function documentCheckpoint(
  accountId: string,
  raw: unknown,
  at: number,
) {
  const { documentId, title, revisionId } = documentMetadata.parse(raw);
  if (!revisionId) return null;
  const digest = createHash("sha256")
    .update(JSON.stringify([accountId, documentId, title, revisionId]))
    .digest("hex");
  return "doc:" + at + ":" + digest;
}

export function documentSync(
  accountId: string,
  documentId: string,
  options: ReadOptions,
  now: number,
) {
  const { previous, cursor } = options;
  if (!previous) return { kind: "full" } as const;
  if (previous.accountId !== accountId || previous.externalId !== documentId)
    return { kind: "denied" } as const;
  if (
    !cursor ||
    (options.comments && !previous.title) ||
    (!options.comments && previous.commentsSince)
  )
    return { kind: "full" } as const;
  if (options.drive && previous.modifiedAt && !cursor.startsWith("doc:"))
    return { kind: "drive", cursor, modifiedAt: previous.modifiedAt } as const;
  const [prefix, timestamp, digest] = cursor.split(":");
  const at = Number(timestamp);
  if (
    !options.drive &&
    !previous.modifiedAt &&
    prefix === "doc" &&
    digest &&
    Number.isSafeInteger(at) &&
    at <= now &&
    now - at < 24 * 60 * 60 * 1000
  )
    return { kind: "revision", cursor, at } as const;
  return { kind: "full" } as const;
}

export function driveSync(
  raw: unknown,
  documentId: string,
  changed: boolean,
  previous: string | null,
) {
  const metadata = selectedDriveFile(raw, documentId);
  if (metadata.status !== "ok" || !previous) return metadata;
  const difference = Date.parse(metadata.modifiedAt) - Date.parse(previous);
  if (difference < 0) return { status: "retry" } as const;
  if (!changed && difference === 0)
    return { status: "unchanged", modifiedAt: previous } as const;
  return metadata;
}

export async function readDocs(
  scope: Selection,
  get: Client,
  options: ReadOptions,
): Promise<ContextRead> {
  if (options.comments && !options.drive) return { status: "invalid" };
  const user = identity.parse(
    await get("https://openidconnect.googleapis.com/v1/userinfo"),
  );
  const result = await readDocument(scope, get, options, user);
  if (
    !options.comments ||
    (result.status !== "ok" && result.status !== "unchanged")
  )
    return result;
  return readDocComments(
    scope,
    get,
    options.previous,
    result,
    user.email || user.name || user.sub,
  );
}

async function readDocument(
  scope: Selection,
  get: Client,
  options: ReadOptions,
  user: z.infer<typeof identity>,
): Promise<ContextRead> {
  const sync = documentSync(user.sub, scope.id, options, Date.now());
  if (sync.kind === "denied") return { status: "denied" };
  const selected = { accountId: user.sub, externalId: scope.id };
  const endpoint = "https://docs.googleapis.com/v1/documents/" + scope.id;
  const query = new URLSearchParams({
    includeTabsContent: "true",
    suggestionsViewMode: accepted,
  });
  const read = async (
    modifiedAt: string | null,
    cursor: string | null,
  ): Promise<ContextRead> => {
    const at = Date.now();
    const raw = await get(endpoint + "?" + query);
    const doc = googleDocument(scope, raw);
    if (doc.status === "denied") return doc;
    return {
      ...doc,
      ...selected,
      url: scope.url,
      account: user.email || user.name || user.sub,
      author: null,
      cursor:
        doc.status === "ok"
          ? (cursor ?? documentCheckpoint(user.sub, raw, at))
          : null,
      modifiedAt,
    };
  };
  if (sync.kind === "revision") {
    const metadata = documentMetadata.parse(
      await get(endpoint + "?fields=documentId,title,revisionId"),
    );
    if (metadata.documentId !== scope.id) return { status: "denied" };
    if (documentCheckpoint(user.sub, metadata, sync.at) === sync.cursor)
      return {
        status: "unchanged",
        ...selected,
        cursor: sync.cursor,
        modifiedAt: null,
      };
  }
  if (!options.drive) return read(null, null);
  const readDrive = async (
    cursor: string,
    changed: boolean,
    previous: string | null,
  ): Promise<ContextRead> => {
    const metadata = driveSync(
      await get(
        drive +
          "files/" +
          scope.id +
          "?supportsAllDrives=true&fields=id,mimeType,trashed,modifiedTime",
      ),
      scope.id,
      changed,
      previous,
    );
    if (metadata.status === "unchanged")
      return { ...metadata, ...selected, cursor };
    if (metadata.status !== "ok") return metadata;
    return read(metadata.modifiedAt, cursor);
  };
  if (sync.kind === "drive") {
    const tracked = await trackChanges(get, scope.id, sync.cursor).catch(
      (error) => driveCheckpointFailure(error, true),
    );
    if (tracked)
      return readDrive(tracked.cursor, tracked.changed, sync.modifiedAt);
  }
  const { startPageToken } = z
    .object({ startPageToken: token })
    .parse(
      await get(drive + "changes/startPageToken?supportsAllDrives=true").catch(
        (error) => driveCheckpointFailure(error, false),
      ),
    );
  const snapshot = await readDrive(startPageToken, true, null);
  if (snapshot.status !== "ok") return snapshot;
  const tracked = await trackChanges(get, scope.id, startPageToken).catch(
    (error) => driveCheckpointFailure(error, false),
  );
  if (!tracked) return { status: "retry" };
  if (tracked.changed)
    return readDrive(tracked.cursor, true, snapshot.modifiedAt);
  return { ...snapshot, cursor: tracked.cursor };
}
