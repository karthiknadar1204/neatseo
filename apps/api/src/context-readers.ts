import { readDocs } from "./context-docs";
import { readNotion } from "./context-notion";
export { notionFeedback, notionBlock, notionBatch } from "./context-notion";
import type {
  ContextProvider,
  ContextRead,
  ContextBaseline,
} from "@repo/contracts";
import { z } from "zod/mini";
import type { contextPages } from "@repo/db";

const notionId =
  /(?:^|-)([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
export function contextLocation(provider: ContextProvider, link: string) {
  if (link.length > 2048 || /[\s\\]/u.test(link)) return null;
  const url = URL.parse(link);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password
  )
    return null;
  const { pathname, hostname } = url;
  if (provider === "google-docs" && hostname === "docs.google.com") {
    const id =
      /^\/document\/(?:u\/\d+\/)?d\/([\w-]{10,256})(?:\/(?:edit|view|preview|mobilebasic))?\/?$/.exec(
        pathname,
      )?.[1];
    return id
      ? {
          provider,
          id,
          url: "https://docs.google.com/document/d/" + id + "/edit",
        }
      : null;
  }
  if (
    provider === "notion" &&
    (hostname === "app.notion.com" ||
      /^(?:[a-z0-9-]+\.)?notion\.(?:so|site)$/.test(hostname))
  ) {
    const name = pathname.replace(/\/$/, "").split("/").at(-1);
    const id = name?.match(notionId)?.[1]?.replaceAll("-", "").toLowerCase();
    return id ? { provider, id, url: "https://www.notion.so/" + id } : null;
  }
  return null;
}

type Scope = NonNullable<ReturnType<typeof contextLocation>>;
type Failure = Extract<ContextRead, { retryAfter?: number }>;
const denied = { status: "denied" } as const;
const missing = { status: "missing" } as const;
const retry = { status: "retry" } as const;

export class ReadError extends Error {
  constructor(readonly result: Failure) {
    super(result.status);
  }
}

export function contextReadFailure(
  status: number,
  reason: string,
  retryAfter: string | null,
): Failure {
  const quota =
    status === 429 ||
    status === 402 ||
    /quota|rate[_ ]?limit|resource_exhausted/i.test(reason);
  if (quota || status >= 500) {
    const seconds =
      retryAfter && !/^\d+$/.test(retryAfter)
        ? Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000)
        : Number(retryAfter);
    return {
      status: "retry",
      ...(quota && { quota: true }),
      ...(Number.isSafeInteger(seconds) &&
        seconds > 0 && { retryAfter: seconds }),
    };
  }
  if (status === 404 || status === 410) return missing;
  if (
    status === 401 ||
    status === 403 ||
    [
      "account_inactive",
      "invalid_auth",
      "not_authed",
      "token_expired",
      "token_revoked",
      "missing_scope",
      "no_permission",
    ].includes(reason)
  )
    return denied;
  return retry;
}

const failure = z.object({
  error: z.union([
    z.string(),
    z.object({
      status: z.optional(z.string()),
      errors: z.optional(z.array(z.object({ reason: z.string() }))),
    }),
  ]),
});

export type Client = (
  url: string,
  body?: Record<string, unknown>,
) => Promise<unknown>;
export type ReadOptions = {
  comments?: boolean;
  previous?: ContextBaseline;
  pages?: ReturnType<typeof contextPages>;
  cursor?: string | null;
  drive?: boolean;
  descendants?: boolean;
};

export function checkedContextPayload(
  status: number,
  data: unknown,
  retryAfter: string | null,
) {
  const error = failure.safeParse(data).data?.error;
  if (status < 200 || status >= 300 || error) {
    if (
      status === 400 &&
      data &&
      typeof data === "object" &&
      "code" in data &&
      data.code === "validation_error"
    )
      throw new ReadError({ status: "invalid" });
    const reason =
      typeof error === "string"
        ? error
        : (error?.errors?.[0]?.reason ?? error?.status ?? "");
    throw new ReadError(contextReadFailure(status, reason, retryAfter));
  }
  if (!data || Buffer.byteLength(JSON.stringify(data)) > 8 * 1024 * 1024)
    throw new ReadError(retry);
  return data;
}

export function contextText(text: string) {
  return text
    .replace(/\p{Cs}/gu, "�")
    .replaceAll("\0", "")
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      "[redacted]",
    )
    .replace(
      /\b(?:gh[pousr]_|github_pat_|xox[baprs]-|xoxe[.-]|sk-|[rs]k_(?:live|test)_|whsec_|AIza|AKIA|ntn_|nrt_|ya29\.)[a-zA-Z0-9_.-]{12,}|\beyJ[\w-]{10,}\.[\w-]+\.[\w-]+|\bBearer\s+[\w./=+-]+/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:client[_-]?secret|refresh[_-]?token|access[_-]?token|password|api[_-]?key|authorization)["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
      "[redacted]",
    );
}
type Passage = Extract<ContextRead, { passages: unknown }>["passages"][number];

export function sourcePassages(items: Passage[]) {
  return items.flatMap((item, index) => {
    const previous = items[index - 1];
    let surrounding: string | undefined;
    if (
      previous &&
      !previous.kind &&
      !item.kind &&
      JSON.stringify(item.headingPath) ===
        JSON.stringify(previous.headingPath) &&
      !/^(heading[ _]|table)/i.test(previous.structure ?? "")
    ) {
      surrounding = previous.text;
    }
    const passage = surrounding
      ? {
          ...item,
          surrounding: surrounding.slice(-500).replace(/^\p{Cs}/u, ""),
        }
      : item;
    if (item.text.length <= 4000) return [passage];
    const parts: Passage[] = [];
    let text = "";
    for (const { segment } of new Intl.Segmenter(undefined, {
      granularity: "sentence",
    }).segment(item.text)) {
      if (text && text.length + segment.length > 4000) {
        parts.push({
          ...passage,
          text,
          location: item.location + " · part " + (parts.length + 1),
        });
        text = "";
      }
      text += segment;
    }
    if (text)
      parts.push({
        ...passage,
        text,
        location: item.location + " · part " + (parts.length + 1),
      });
    return parts;
  });
}

export async function readContextLocation(
  scope: Scope,
  get: Client,
  options: ReadOptions,
): Promise<ContextRead> {
  try {
    const result = await (scope.provider === "notion"
      ? readNotion(scope, get, options)
      : readDocs(scope, get, options));
    if (!("passages" in result)) return result;
    const reuseBody = "reusedBody" in result && result.reusedBody;
    if ("reusedBody" in result) delete result.reusedBody;
    const body = reuseBody ? result.passages.filter((p) => !p.kind) : [];
    const incoming = reuseBody
      ? result.passages.filter((p) => p.kind === "feedback")
      : result.passages;
    result.passages = incoming
      .map((p) => ({
        ...p,
        text: contextText(p.text),
        headingPath: p.headingPath?.map(contextText),
        links: p.links?.flatMap((link) => {
          const url = URL.parse(link.url);
          if (
            !url ||
            url.username ||
            url.password ||
            !["https:", "http:"].includes(url.protocol) ||
            contextText(url.href) !== url.href
          )
            return [];
          return [{ text: contextText(link.text), url: url.href }];
        }),
      }))
      .filter((p) => p.text.trim());
    result.passages = [...body, ...sourcePassages(result.passages)];
    result.title = contextText(result.title)
      .slice(0, 256)
      .replace(/\p{Cs}$/u, "");
    result.account = contextText(result.account)
      .slice(0, 256)
      .replace(/\p{Cs}$/u, "");
    if (
      result.passages.length > 2000 ||
      Buffer.byteLength(JSON.stringify(result.passages)) > 4 * 1024 * 1024 ||
      result.passages.reduce((n, p) => n + p.text.length, 0) > 200000
    )
      return {
        ...result,
        status: "partial",
        passages: [],
        issues: [
          "This selection exceeds the import limit. Choose a smaller document or page.",
        ],
      };
    return result;
  } catch (error) {
    return error instanceof ReadError ? error.result : retry;
  }
}
