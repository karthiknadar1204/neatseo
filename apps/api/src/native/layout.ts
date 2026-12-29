import { posix } from "node:path";
import type { NativeImplementation } from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { safeSourceText } from "../repository-archive";
import { scope } from "./project";
import { editorial } from "./routes";

const marker =
  /(?:^|\/)(?:package\.json|(?:[a-z-]+\.config|gatsby-config)\.[cm]?[tj]sx?|vercel\.json|netlify\.toml|hugo\.(?:toml|ya?ml|json)|_config\.ya?ml)$/i;
const ui =
  /(?:^|\/)(?:app|pages|routes|layouts?|components?|templates?|styles?|ui|content|collections?|posts?|articles?|blog|guides?)\//i;
const publicFile =
  /\.(?:mdx?|markdown|astro|vue|svelte|[cm]?[jt]sx?|json|ya?ml|toml|html?|s?css|txt|liquid)$/i;
const blocked =
  /(?:^|\/)(?:id_\w+|[^/]*(?:credential|keyfile|passphrase|secret|password|token)|(?:actions?|services?|server|middleware|admin|auth|sessions?|seeds?|data(?:base)?|config|hooks?|secrets?)(?:[./-]|$))|\.server\./i;
const sensitive =
  /(?:\b(?:server-only|use server|cookies\(|getServerSession\(|getToken\(|auth\(|authorization\s*:)|\bprocess\.env(?:\[|\.(?!NEXT_PUBLIC_|PUBLIC_)))/;
const scrub = (text: string) =>
  text
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      "[redacted]",
    )
    .replace(
      /(?:https?|postgres(?:ql)?|mongodb|redis):\/\/[^\s/@"']+@/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-|[rs]k_(?:live|test)_|whsec_|re_|AIza|AKIA)[a-zA-Z0-9_.-]{12,}|\beyJ[\w-]{10,}\.[\w-]+\.[\w-]+|\bBearer\s+[\w./=+-]+/gi,
      "[redacted]",
    )
    .replace(
      /\b[\w-]{0,80}(?:secret|token|passw(?:or)?d|passwd|(?:api|auth|signing|private|access|encryption)[-_]?key|database[-_]?url)["']?[ \t]*[:=][ \t]*(?:"[^"\r\n]*"|'[^'\r\n]*'|`[^`\r\n]*`|[^\s,;]+)/gi,
      "[redacted]",
    );

export function layoutWindow(
  path: string,
  source: string,
  offset: number | undefined,
) {
  if (
    !publicFile.test(path) ||
    blocked.test(path) ||
    sensitive.test(source) ||
    source.length > 1000000 ||
    source.includes("\0")
  )
    throw new WorkspaceError(409, "GITHUB_UNSAFE");
  const safe = scrub(source);
  if (!safeSourceText(safe)) throw new WorkspaceError(409, "GITHUB_UNSAFE");
  const from = Math.min(Math.max(offset ?? 0, 0), safe.length);
  return {
    path,
    bytes: Buffer.byteLength(source),
    from,
    text: safe.slice(from, from + 8000),
    cut: safe.length > from + 8000,
  };
}

export function layoutPaths(
  native: NativeImplementation,
  entries: string[],
  under: string | undefined,
) {
  const tree = scope({
    paths: entries,
    root: native.root,
    routes: [],
    files: new Map(),
  });
  const { articles } = native;
  const known = new Set([
    ...native.layouts,
    ...native.styles,
    ...native.components,
    ...native.metadata,
    ...native.sitemaps,
    articles.store?.path,
    articles.template,
  ]);
  const paths = tree.paths.filter((p) => {
    const relative = p.slice(tree.prefix.length);
    if (
      blocked.test(relative) ||
      scrub(relative) !== relative ||
      !publicFile.test(relative)
    )
      return false;
    if (marker.test(relative)) return true;
    return (
      known.has(p) ||
      ui.test(relative) ||
      !!(
        articles.directory &&
        p.startsWith(articles.directory + "/") &&
        /\.(mdx?|markdown|json)$/i.test(p)
      )
    );
  });
  const counts = new Map<string, number>();
  const folders = new Map<string, number>();
  for (const path of paths) {
    const relative = path.slice(tree.prefix.length);
    const key = relative.includes("/") ? relative.split("/")[0]! : "(root)";
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (/\.(mdx?|markdown)$/i.test(path)) {
      const name = posix.dirname(path);
      folders.set(name, (folders.get(name) ?? 0) + 1);
    }
  }
  const top = [...counts]
    .map(([dir, files]) => ({ dir, files }))
    .sort((a, b) => b.files - a.files)
    .slice(0, 40);
  const articleFolders = [...folders]
    .map(([dir, files]) => ({ dir, files, named: editorial.test(dir) }))
    .sort((a, b) => Number(b.named) - Number(a.named) || b.files - a.files)
    .slice(0, 6);
  const dir = under?.trim().replace(/\/+$/, "");
  if (
    dir &&
    (posix.normalize(dir) !== dir ||
      dir.startsWith("/") ||
      dir.split("/").some((part) => !part || part.startsWith(".")))
  )
    throw new WorkspaceError(400, "INVALID_INPUT");
  const matches = dir ? paths.filter((p) => p.startsWith(dir + "/")) : [];
  const summary = {
    root: native.root,
    files: paths.length,
    top,
    articleFolders,
    markers: paths.filter((p) => marker.test(p)).slice(0, 60),
    blogPaths: paths.filter((p) => editorial.test(p)).slice(0, 400),
    ...(dir && {
      under: {
        dir,
        paths: matches.slice(0, 400),
        more: Math.max(0, matches.length - 400),
      },
    }),
  };
  return { paths, summary };
}
