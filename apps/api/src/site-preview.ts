import type {
  Capture,
  ArticleShot,
  Reference,
  Evidence,
  RenderRequest,
} from "./site-renderer";
let active = 0;
const waiting: (() => void)[] = [];
async function render(
  request: RenderRequest,
): Promise<Capture | ArticleShot | Reference | Evidence | null> {
  if (active >= 2) {
    if (request.kind !== "evidence" || waiting.length >= 4) return null;
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else active++;
  try {
    const args = import.meta.path.endsWith(".ts")
      ? ["--import", "tsx", "./site-renderer.ts"]
      : ["./site-renderer.mjs"];
    const child = Bun.spawn(["node", ...args], {
      cwd: import.meta.dir,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PLAYWRIGHT_EXECUTABLE_PATH: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
      },
      stdin: new Blob([JSON.stringify(request)]),
      stdout: "pipe",
      stderr: "ignore",
    });
    const timeout = setTimeout(() => child.kill(), 40000);
    try {
      const [status, data] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
      ]);
      return status === 0 ? JSON.parse(data) : null;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return null;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export async function captureSite(
  ...args: Extract<RenderRequest, { kind: "site" }>["args"]
) {
  const data = await render({ kind: "site", args });
  return data && "design" in data ? data : null;
}
export async function captureArticle(
  ...args: Extract<RenderRequest, { kind: "article" }>["args"]
) {
  const data = await render({ kind: "article", args });
  return data && "jpeg" in data ? data.jpeg : null;
}

export async function captureReference(
  ...args: Extract<RenderRequest, { kind: "reference" }>["args"]
) {
  const data = await render({ kind: "reference", args });
  return data && "links" in data
    ? { ...data, image: Buffer.from(data.image, "base64") }
    : null;
}

export async function renderEvidence(url: string) {
  const data = await render({ kind: "evidence", args: [url] });
  return data && "html" in data ? data : null;
}
