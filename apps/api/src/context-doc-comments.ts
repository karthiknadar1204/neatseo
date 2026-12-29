import type { ContextBaseline, ContextRead } from "@repo/contracts";
import { z } from "zod/mini";
import { contextText, ReadError, type Client } from "./context-readers";

type Selection = { id: string; url: string };
type Snapshot = Extract<ContextRead, { accountId: string }>;
type Feedback = ReturnType<typeof feedback>;
const id = z.string().check(z.minLength(1), z.maxLength(256));
const timestamp = z.iso.datetime({ offset: true });
const message = {
  id,
  modifiedTime: timestamp,
  content: z.optional(z.string()),
  deleted: z.boolean(),
};
const reply = z.object({
  ...message,
  action: z.optional(z.enum(["resolve", "reopen"])),
});
const comment = z.object({
  ...message,
  resolved: z.optional(z.boolean()),
  replies: z.optional(z.array(reply)),
});
const page = z.object({
  comments: z.array(comment),
  nextPageToken: z.optional(z.string().check(z.minLength(1))),
});
const fields =
  "nextPageToken,comments(id,modifiedTime,resolved,deleted,content,replies(id,content,modifiedTime,deleted,action))";
const overlapMs = 5 * 60 * 1000;

function feedback(
  url: string,
  discussionId: string,
  messageId: string,
  text: string,
  reply: boolean,
) {
  return {
    url,
    discussionId,
    messageId,
    location: reply
      ? discussionId + "/" + encodeURIComponent(messageId)
      : discussionId,
    kind: "feedback" as const,
    stage: "discussion" as const,
    ...(reply ? { reply: true } : {}),
    text: contextText(text),
  };
}

function savedThreads(scope: Selection, previous: ContextBaseline) {
  const threads = new Map<string, Feedback[]>();
  for (const item of previous.passages) {
    if (item.kind !== "feedback") continue;
    const { discussionId, messageId, text } = item;
    if (!discussionId?.startsWith(scope.id + "/") || !messageId) return;
    const entries = threads.get(discussionId) ?? [];
    const last = entries.at(-1);
    if (last?.messageId === messageId && !!last.reply === !!item.reply)
      last.text += text;
    else
      entries.push(
        feedback(scope.url, discussionId, messageId, text, !!item.reply),
      );
    threads.set(discussionId, entries);
  }
  return threads;
}

function latest<T extends z.infer<typeof comment> | z.infer<typeof reply>>(
  entries: Map<string, T>,
  item: T,
) {
  const old = entries.get(item.id);
  if (!old || Date.parse(item.modifiedTime) > Date.parse(old.modifiedTime))
    entries.set(item.id, item);
  else if (
    Date.parse(item.modifiedTime) === Date.parse(old.modifiedTime) &&
    JSON.stringify(old) !== JSON.stringify(item)
  )
    throw new Error("Ambiguous Drive comment version");
}

function messages(
  url: string,
  discussionId: string,
  root: z.infer<typeof comment>,
) {
  if (root.deleted || root.resolved) return [];
  if (!root.content?.trim()) throw new Error("Incomplete Drive comment");
  const entries = [feedback(url, discussionId, root.id, root.content, false)];
  const replies = new Map<string, z.infer<typeof reply>>();
  for (const item of root.replies ?? []) latest(replies, item);
  for (const item of replies.values()) {
    if (item.deleted || (item.action && !item.content?.trim())) continue;
    if (!item.content?.trim()) throw new Error("Incomplete Drive reply");
    entries.push(feedback(url, discussionId, item.id, item.content, true));
  }
  return entries;
}

function ordered(threads: Map<string, Feedback[]>) {
  return [...threads.keys()].sort().flatMap((id) => threads.get(id) ?? []);
}

export function driveDiscussionScan(
  scope: Selection,
  previous: ContextBaseline | undefined,
  startedAt: number,
) {
  const commentsSince = new Date(startedAt).toISOString();
  const endpoint =
    "https://www.googleapis.com/drive/v3/files/" + scope.id + "/comments?";
  const query = new URLSearchParams({
    fields,
    pageSize: "100",
    includeDeleted: "true",
  });
  const since = timestamp.safeParse(previous?.commentsSince).data;
  const saved = previous && savedThreads(scope, previous);
  const incremental = saved && since && Date.parse(since) <= startedAt;
  if (incremental)
    query.set(
      "startModifiedTime",
      new Date(Date.parse(since) - overlapMs).toISOString(),
    );
  const threads = incremental ? new Map(saved) : new Map<string, Feedback[]>();
  const changes = new Map<string, z.infer<typeof comment>>();
  const seen = new Set<string>();
  let bytes = 0;
  let complete = false;
  function accept(raw: unknown) {
    if (complete) throw new Error("Unexpected extra Drive comments page");
    const batch = page.parse(raw);
    bytes += Buffer.byteLength(JSON.stringify(batch));
    if (bytes > 8 * 1024 * 1024)
      throw new Error("Drive comments exceed the import limit");
    for (const item of batch.comments) latest(changes, item);
    const token = batch.nextPageToken;
    if (!token) {
      complete = true;
      return;
    }
    if (seen.has(token)) throw new Error("Repeated Drive comments page");
    seen.add(token);
    query.set("pageToken", token);
  }
  function finish(
    result: Snapshot,
    account: string,
  ): ContextRead & { reusedBody?: true } {
    if (!complete || result.status === "partial")
      throw new Error("Incomplete Drive read");
    for (const item of changes.values()) {
      const key = scope.id + "/" + encodeURIComponent(item.id);
      const entries = messages(scope.url, key, item);
      if (entries.length) threads.set(key, entries);
      else threads.delete(key);
    }
    const comments = ordered(threads);
    if (result.status === "ok")
      return {
        ...result,
        ...(incremental && { incremental: true }),
        commentsSince,
        passages: [...result.passages, ...comments],
      };
    if (!previous?.title) throw new Error("Missing Google document baseline");
    if (saved && JSON.stringify(ordered(saved)) === JSON.stringify(comments))
      return { ...result, commentsSince };
    const body = previous.passages.flatMap(({ kind, ...p }) =>
      kind ? [] : [p],
    );
    return {
      ...result,
      status: "ok",
      incremental: true,
      reusedBody: true,
      account,
      title: previous.title,
      author: previous.author ?? null,
      url: scope.url,
      commentsSince,
      passages: [...body, ...comments],
    };
  }
  return { next: () => (complete ? null : endpoint + query), accept, finish };
}

export async function readDocComments(
  scope: Selection,
  get: Client,
  previous: ContextBaseline | undefined,
  result: Snapshot,
  account: string,
): Promise<ContextRead> {
  let scan = driveDiscussionScan(scope, previous, Date.now());
  let restarted = false;
  for (let url = scan.next(); url; url = scan.next()) {
    try {
      scan.accept(await get(url));
    } catch (error) {
      if (
        !(error instanceof ReadError) ||
        !["invalid", "missing"].includes(error.result.status) ||
        !new URL(url).searchParams.has("pageToken")
      )
        throw error;
      if (restarted) throw new ReadError({ status: "retry" });
      restarted = true;
      scan = driveDiscussionScan(scope, previous, Date.now());
    }
  }
  return scan.finish(result, account);
}
