import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { visualData } from "../src/native/visual";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  cleanupSandbox,
  forwardedUrls,
  previewSite,
  type PreviewInput,
} from "../src/sandbox";
import { image, localDocker, names, restrictions } from "../src/sandbox/docker";
import {
  buildPreview,
  discardPreview,
  sandboxAuthorized,
} from "../src/sandbox/provider";
import { transferServer } from "../src/sandbox/agent37";
import { previewSettings } from "../src/sandbox/public-settings";

const html =
  '<title>Journal</title><link rel="canonical" href="https://example.org/posts/first"><h1>First article</h1><a href="/posts">Back</a>';
const pkg = (scripts: Record<string, string>) =>
  JSON.stringify({ name: "journal", version: "1.0.0", private: true, scripts });
const lock = JSON.stringify({
  name: "journal",
  version: "1.0.0",
  lockfileVersion: 3,
  packages: { "": { name: "journal", version: "1.0.0" } },
});

async function fixture(
  files: Record<string, string>,
  use: (input: PreviewInput) => Promise<void>,
) {
  const directory = await mkdtemp(join(tmpdir(), "inspection-"));
  const id = randomUUID();
  try {
    for (const [name, data] of Object.entries(files)) {
      const path = join(directory, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
    }
    await use({
      id,
      directory,
      root: "",
      routes: ["/posts/first"],
      viewports: [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
      ],
      publicConfig: {},
    });
    for (const kind of ["container", "network"]) {
      const remaining = await localDocker([
        kind,
        "ls",
        "-q",
        "--filter",
        "label=" + names(id).label,
      ]);
      expect(remaining.length).toBe(0);
    }
  } finally {
    await cleanupSandbox(id);
    await rm(directory, { recursive: true, force: true });
  }
}

test("public build settings follow the selected app, preserve its defaults and exclude private credentials", () => {
  const host = new URL("https://spring.example.org/directory/");
  const publishable =
    "pk_test_" + Buffer.from("auth.example.org$").toString("base64url");
  const markup =
    '<meta name="VITE_MAP_STYLE" content="terrain"><meta name="PUBLIC_SECRET" content="hidden"><script data-clerk-publishable-key="' +
    publishable +
    '"></script>';
  const repo = new Map([
    [
      "apps/web/index.ts",
      'const api=process.env.GATSBY_API_URL ?? "/api"; const options=[import.meta.env.VITE_MAP_STYLE, process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, process.env.PUBLIC_SECRET,process.env.EXPO_PUBLIC_DOMAIN,process.env.NUXT_PUBLIC_CANONICAL_ORIGIN,process.env.DATABASE_URL]',
    ],
    ["apps/other/index.ts", "export const host=process.env.REACT_APP_HOST"],
    ["apps/web/.env.local", "PUBLIC_NAME=Not read"],
  ]);
  expect(previewSettings(host.href, markup, "apps/web", repo)).toEqual({
    VITE_MAP_STYLE: "terrain",
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: publishable,
    EXPO_PUBLIC_DOMAIN: host.hostname,
    NUXT_PUBLIC_CANONICAL_ORIGIN: host.origin,
  });
  expect(previewSettings(host.href, markup, "apps/other", repo)).toEqual({
    REACT_APP_HOST: host.hostname,
  });
});

test("preview origins replace local website defaults without overriding hosted defaults or API settings", () => {
  const url = new URL("https://docs.example.org/help/");
  const files = new Map([
    [
      "client.ts",
      `
    const address = process.env.PUBLIC_SITE_ORIGIN ?? "http://127.0.0.1:3000";
    const website = import.meta.env.VITE_WEB_URL || 'http://[::1]:4200';
    const api = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
    const production = process.env.NEXT_PUBLIC_URL ?? "https://example.org";
    const other = process.env.GATSBY_URL ?? "http://localhost.example.org";
  `,
    ],
  ]);
  expect(previewSettings(url.href, "", "", files)).toEqual({
    PUBLIC_SITE_ORIGIN: url.origin,
    VITE_WEB_URL: url.origin,
  });
});

test("a locked nested npm app builds offline without install scripts, host credentials or secret files and previews static articles", async () => {
  const build = String.raw`
const fs=require("node:fs");
if(process.getuid()===0||Object.keys(require("node:os").networkInterfaces()).some(key=>key!=="lo"))throw Error("unexpected privilege");
if(process.env.AGENT37_API_KEY||process.env.OPENAI_API_KEY||process.env.GITHUB_TOKEN||process.env.NEXT_PUBLIC_TITLE!=="Journal"||process.env.VUE_APP_BASE_URL!=="https://example.org"||process.env.PUBLIC_SECRET||process.env.VITE_SERVICE_ROLE_KEY)throw Error("unexpected environment");
if(!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY||!new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.endsWith(".invalid"))throw Error("missing preview values");
if([".env.local","/site/.env","/site/.npmrc","private.pem","/var/run/docker.sock","/tmp/install"].some(name=>fs.existsSync(name)))throw Error("unexpected configuration");
fs.mkdirSync("dist/posts/first",{recursive:true});
const origin=process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
fs.writeFileSync("dist/posts/first/index.html",fs.readFileSync("article.html","utf8").replace("https://example.org",origin));
fs.writeFileSync("dist/index.html","Welcome");
`;
  await fixture(
    {
      "package-lock.json": lock,
      "package.json": pkg({ postinstall: "touch /tmp/install" }),
      ".env": "private",
      "apps/web/.env.local": "private",
      ".npmrc": "private",
      "apps/web/private.pem": "private",
      "apps/web/package.json": pkg({ build: "node build.cjs" }),
      "apps/web/build.cjs": build,
      "apps/web/article.html": html,
    },
    async (input) => {
      const pages = await buildPreview(
        {
          ...input,
          root: "apps/web",
          publicConfig: previewSettings(
            "https://example.org/hello",
            html,
            "apps/web",
            new Map([["apps/web/build.cjs", build]]),
          ),
        },
        {
          NODE_ENV: "production",
          PUBLICATION_SANDBOX: "docker",
          AGENT37_API_KEY: randomUUID(),
        },
        randomUUID(),
      );
      expect(pages.length).toBe(2);
      for (const [index, shot] of pages.entries()) {
        expect(shot).toMatchObject({
          ...input.viewports[index],
          mode: "static",
          status: 200,
          path: "/posts/first",
          heading: "First article",
          title: "Journal",
          canonical: "https://example.org/posts/first",
          links: ["/posts"],
          overflow: 0,
        });
        expect(shot.image.subarray(1, 4).toString()).toBe("PNG");
        expect(shot.image.readUInt32BE(16)).toBe(shot.width);
        expect(shot.image.readUInt32BE(20)).toBe(shot.height);
      }
    },
  );
}, 240000);

test("a Bun lockfile runs a real server and preserves 404 results and mobile overflow", async () => {
  const server =
    'require("node:http").createServer((req,res)=>{res.writeHead(req.url==="/posts/first"?200:404,{"content-type":"text/html"});res.end(require("node:fs").readFileSync("page.html"))}).listen(Number(process.env.PORT),"127.0.0.1")';
  await fixture(
    {
      "package.json": JSON.stringify({
        name: "journal",
        version: "1.0.0",
        private: true,
        dependencies: { "is-number": "7.0.0" },
        scripts: {
          build:
            "node -e 'require(\"is-number\")' && cp article.html page.html",
          start: "node server.cjs",
        },
      }),
      "bun.lock": JSON.stringify({
        lockfileVersion: 1,
        configVersion: 1,
        workspaces: {
          "": { name: "journal", dependencies: { "is-number": "7.0.0" } },
        },
        packages: {
          "is-number": [
            "is-number@7.0.0",
            "",
            {},
            "sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==",
          ],
        },
      }),
      "article.html":
        html + '<section style="width:550px">Wide content</section>',
      "server.cjs": server,
    },
    async (input) => {
      const pages = await previewSite({
        ...input,
        routes: ["/posts/first", "/missing"],
      });
      expect(pages.map((s) => s.status)).toEqual([200, 200, 404, 404]);
      expect(pages[0]).toMatchObject({ mode: "server", overflow: 0 });
      expect(pages[1]!.overflow).toBeGreaterThan(0);
    },
  );
}, 240000);

test("invalid paths, private settings, links and ambiguous toolchains cannot launch a preview", async () => {
  await fixture({ "index.html": html }, async (input) => {
    for (const value of [
      "https://example.org",
      "//host",
      "/../outside",
      "/x\\y",
      "/x?token=key",
    ]) {
      await expect(
        previewSite({ ...input, routes: [value] }),
      ).rejects.toMatchObject({ code: "INVALID_PATH" });
    }
    await expect(
      previewSite({ ...input, publicConfig: { SECRET: "value" } }),
    ).rejects.toMatchObject({ code: "INVALID_PUBLIC_CONFIGURATION" });
    await symlink("index.html", join(input.directory, "alias.html"));
    await expect(previewSite(input)).rejects.toMatchObject({
      code: "GITHUB_UNSAFE",
    });
  });
  await fixture(
    {
      "package.json": pkg({ build: "true" }),
      "package-lock.json": lock,
      "yarn.lock": "",
    },
    async (input) => {
      await expect(previewSite(input)).rejects.toMatchObject({
        code: "AMBIGUOUS_LOCKFILE",
      });
    },
  );
}, 30000);

test("a required install script cannot run and failure cleans up containers and networks", async () => {
  await fixture(
    {
      "package.json": pkg({
        build: "test -f /tmp/prepared",
        postinstall: "touch /tmp/prepared",
      }),
      "package-lock.json": lock,
    },
    async (input) => {
      await expect(previewSite(input)).rejects.toMatchObject({
        code: "BUILD_FAILED",
      });
    },
  );
}, 60000);

for (const phase of ["build", "render"])
  test(
    "a new worker cleans the correct orphaned " + phase + " before replay",
    async () => {
      const marker = 'require("node:fs").writeFileSync("/tmp/reached","yes");';
      const serve =
        'require("node:http").createServer(()=>{' +
        marker +
        '}).listen(Number(process.env.PORT),"127.0.0.1");';
      await fixture(
        {
          "package.json": pkg({
            build: "node build.cjs",
            start: "node server.cjs",
          }),
          "package-lock.json": lock,
          "build.cjs":
            phase === "build" ? marker + "setTimeout(()=>{},90000);" : "",
          "server.cjs": serve,
        },
        async (input) => {
          const entry = new URL("../src/sandbox/index.ts", import.meta.url)
            .pathname;
          const worker = Bun.spawn(
            [
              "bun",
              "--no-env-file",
              "-e",
              "import {previewSite} from " +
                JSON.stringify(entry) +
                ";await previewSite(JSON.parse(await Bun.stdin.text()))",
            ],
            { stdin: "pipe", stdout: "ignore", stderr: "pipe" },
          );
          worker.stdin.write(JSON.stringify(input));
          worker.stdin.end();
          const { name } = names(input.id);
          let reached = false;
          try {
            for (let i = 0; i < 120 && worker.exitCode === null; i++) {
              reached = await localDocker([
                "exec",
                name,
                "test",
                "-f",
                "/tmp/reached",
              ]).then(
                () => true,
                () => false,
              );
              if (reached) break;
              await Bun.sleep(250);
            }
            expect(reached).toBeTrue();
          } finally {
            if (worker.exitCode === null) worker.kill("SIGKILL");
            await worker.exited;
          }
          expect(
            (
              await localDocker([
                "inspect",
                "--format",
                "{{.State.Running}}",
                name,
              ])
            )
              .toString()
              .trim(),
          ).toBe("true");
          await cleanupSandbox(randomUUID());
          expect(
            (
              await localDocker([
                "inspect",
                "--format",
                "{{.State.Running}}",
                name,
              ])
            )
              .toString()
              .trim(),
          ).toBe("true");
          await writeFile(join(input.directory, "package.json"), pkg({}));
          await writeFile(join(input.directory, "index.html"), html);
          const shots = await buildPreview(
            { ...input, routes: ["/"] },
            { NODE_ENV: "development" },
            randomUUID(),
          );
          expect(shots[0]?.heading).toBe("First article");
        },
      );
    },
    120000,
  );

test("Agent37 requires explicit per-project authorization before creating or uploading to a remote VM", async () => {
  const projectId = randomUUID(),
    sibling = randomUUID();
  const env = {
    PUBLICATION_SANDBOX: "agent37",
    AGENT37_API_KEY: randomUUID(),
    AGENT37_ALLOWED_PROJECT_IDS: sibling + ", " + projectId.toUpperCase(),
  };
  expect(sandboxAuthorized(projectId, env)).toBe(true);
  expect(sandboxAuthorized(sibling, env)).toBe(true);
  expect(sandboxAuthorized(randomUUID(), env)).toBe(false);
  expect(
    sandboxAuthorized("*", { ...env, AGENT37_ALLOWED_PROJECT_IDS: "*" }),
  ).toBe(false);
  expect(sandboxAuthorized(projectId, { PUBLICATION_SANDBOX: "docker" })).toBe(
    true,
  );
  const input = {
    id: sibling,
    directory: join(tmpdir(), randomUUID()),
    root: "",
    routes: ["/"],
    viewports: [{ width: 390, height: 844 }],
    publicConfig: {},
  };
  for (const ids of [
    undefined,
    "",
    "*",
    sibling,
    projectId + "x",
    projectId.slice(0, 8),
  ]) {
    await expect(
      buildPreview(
        input,
        { ...env, AGENT37_ALLOWED_PROJECT_IDS: ids },
        projectId,
      ),
    ).rejects.toMatchObject({ code: "SANDBOX_UNAUTHORIZED" });
  }
});

test("production without a provider, unknown providers and unconfigured remote builds fail closed", async () => {
  await fixture({ "index.html": html }, async (input) => {
    for (const env of [
      { NODE_ENV: "production" },
      { PUBLICATION_SANDBOX: "unknown" },
      { PUBLICATION_SANDBOX: "agent37" },
      { PUBLICATION_SANDBOX: "agent37", AGENT37_API_KEY: " " },
    ]) {
      await expect(
        buildPreview(input, env, randomUUID()),
      ).rejects.toMatchObject({
        code: "SANDBOX_UNAVAILABLE",
      });
      await expect(discardPreview(input.id, env)).rejects.toMatchObject({
        code: "SANDBOX_UNAVAILABLE",
      });
    }
  });
}, 30000);

test("the private VM relay transfers binary captures once and refuses invalid tickets inside a local container", async () => {
  const id = randomUUID();
  const { name, label } = names(id);
  try {
    await localDocker(
      [
        "run",
        "--rm",
        "-d",
        "--name",
        name,
        "--label",
        label,
        ...restrictions,
        "--user=1000:1000",
        "--network=none",
        "--memory=160m",
        "--tmpfs=/transfer:uid=1000,gid=1000,size=12m",
        "-e",
        "TICKET=" + randomUUID(),
        "-e",
        "PORT=8374",
        image,
        "node",
        "-e",
        transferServer,
      ],
      undefined,
      120000,
    );
    const result = await localDocker([
      "exec",
      name,
      "node",
      "-e",
      String.raw`
const {randomBytes,randomUUID}=require("node:crypto");
const url="http://127.0.0.1:"+process.env.PORT+"/"+randomUUID();
const headers={"X-Transfer":process.env.TICKET};
(async()=>{
 const body=randomBytes(1024*1024);
 const blocked=await fetch(url,{method:"PUT",body,headers:{"X-Transfer":randomUUID()}});
 const upload=await fetch(url,{method:"PUT",body,headers});
 const denied=await fetch(url);
 const download=await fetch(url,{headers});
 const identical=Buffer.from(await download.arrayBuffer()).equals(body);
 const consumed=await fetch(url,{headers});
 console.log(JSON.stringify([blocked.status,upload.status,denied.status,download.status,identical,consumed.status]));
})();
`,
    ]);
    expect(JSON.parse(result.toString())).toEqual([
      403,
      201,
      403,
      200,
      true,
      404,
    ]);
    await discardPreview(id, { PUBLICATION_SANDBOX: "docker" });
    const remains = await localDocker([
      "container",
      "ls",
      "-aq",
      "--filter",
      "label=" + label,
    ]);
    expect(remains.length).toBe(0);
  } finally {
    await cleanupSandbox(id);
  }
}, 180000);

test("native article verification follows real links, expands answers and rejects broken rendering on both screen sizes", async () => {
  const article = {
    route: "/posts/first",
    listing: "/posts",
    home: "/",
    url: "https://example.org/posts/first",
    title: "First article",
    description: "How to choose a class.",
    markdown:
      "# First article\n\nChoose a [class](/classes) with a 12.50% deposit.\n\n## Class times\n\nPick a time before registering.\n\n## Questions\n\n### Where?\n\nAttend online.\n\n[Read on](/journal/exams#dates)",
    faq: [{ question: "Where?", answer: "Attend online." }],
    images: 1,
    forwarded: ["/journal"],
    author: { name: "Ava" },
  };
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        headline: article.title,
        description: article.description,
        author: { "@type": "Person", name: "Ava" },
        publisher: { "@type": "Organization", name: "College" },
        mainEntityOfPage: { "@id": article.url },
        datePublished: "2026-12-01",
        dateModified: "2026-12-02",
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "Where?",
            acceptedAnswer: { "@type": "Answer", text: "Attend online." },
          },
        ],
      },
    ],
  };
  const typography =
    "@media(min-width:700px){.prose h2{font-size:1.5rem;font-weight:600}}@media(max-width:699px){.prose{display:grid;gap:1rem}}";
  const page =
    '<title>First article | School</title><meta name=description content="How to choose a class."><link rel=canonical href="' +
    article.url +
    '"><script type="application/ld+json">' +
    JSON.stringify(schema) +
    "</script><style>h2,p{font:inherit;margin:0}header{min-height:110vh}" +
    typography +
    '</style><main><article><header><h1>First article</h1><img src="/class.svg" alt="Class timetable"></header><p>Choose a <a href="/classes">class</a> with a 12.50% deposit.</p>' +
    '<section class="prose"><h2>Class times</h2><p>Pick a time before registering.</p></section>' +
    '<details><summary>Sections</summary><a href="#questions">Questions</a></details><h2 id="questions">Questions</h2><details><summary>Where?</summary>Attend online.</details><a href="/journal/exams#dates">Read on</a><a href="/posts">All articles</a></article>' +
    "<section><h2>Related classes</h2><p>Explore more lessons.</p></section></main>";
  const card = `<article><h2><a href="${article.url}">First article</a></h2><p>Class guide.</p><a href="${article.route}">Read more</a></article>`;
  const listing = `<main><h1>Articles</h1><section>${card}<article hidden><a href="${article.route}">Hidden</a></article></section><nav><a href="${article.route}">Latest</a></nav></main><footer><a href="${article.route}">First article</a></footer>`;
  await fixture(
    {
      "index.html":
        '<main><h1>School</h1><a href="/posts">Read the journal</a></main>',
      "posts/index.html": listing
        .replace(
          card,
          card +
            card
              .replace(article.url, article.route + "/")
              .replace("Class guide.", "Another excerpt."),
        )
        .replaceAll("<a ", '<a onclick="return false" ')
        .replaceAll("First article", "Generic link"),
      "posts/first/index.html": page
        .replace(typography, "")
        .replace("12.50%", "1250")
        .replace('href="#questions"', 'href="#unavailable"')
        .replace("class.svg", "missing.svg")
        .replace('"/classes"', '"/error"')
        .replace("rel=canonical", "rel=alternate")
        .replace("BlogPosting", "WebPage")
        .replace(
          "<main>",
          '<main style="width:700px;font-family:monospace"><style>body{font-family:monospace}</style>',
        ),
      "classes/index.html": "<h1>Classes</h1>",
      "class.svg":
        '<svg width="100" height="60" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="30" r="10"/></svg>',
    },
    async (input) => {
      const request = {
        ...input,
        routes: [article.home, article.listing, article.route],
        article,
      };
      expect(
        forwardedUrls({
          ...article,
          markdown:
            article.markdown +
            "\n[Duplicate](https://example.org/journal/exams) [Other](https://external.example.org/journal/abc) `[Code](/journal/code)`",
        }),
      ).toEqual(["https://example.org/journal/exams"]);
      const running = previewSite(request);
      await expect(previewSite(request)).rejects.toMatchObject({
        code: "SANDBOX_BUSY",
      });
      const failed = await running;
      expect(failed[2]!.issues?.join(" ")).toContain("visible, working link");
      expect(failed[2]!.issues?.join(" ")).toContain("approved title");
      for (const shot of failed.slice(2, 4))
        expect(shot.issues?.join(" ")).toContain("Remove duplicate cards");
      const issues = failed[5]!.issues?.join(" ");
      for (const phrase of [
        "overflow",
        "canonical",
        "JSON-LD",
        "images",
        "missing or changed",
        "internal page",
        "section link",
        "citations",
        "typefaces",
      ])
        expect(issues).toContain(phrase);
      expect(failed[4]!.issues?.join(" ")).not.toContain("overflow");
      for (const shot of failed.slice(4))
        expect(shot.issues?.join(" ")).toContain("scoped h2 and p rules");
      await writeFile(join(input.directory, "posts/index.html"), listing);
      await writeFile(join(input.directory, "posts/first/index.html"), page);
      const repaired = await previewSite(request);
      expect(repaired).toHaveLength(6);
      for (const capture of repaired) {
        expect(capture.issues).toEqual([]);
        expect(capture.checks).toContain("Navigation");
        expect(capture).not.toHaveProperty("observation");
      }
      expect(repaired[5]!.checks).toContain("Structured data");
      for (const shot of repaired.slice(2, 4))
        expect(shot.checks).toContain("Unique listing entry");
      for (const shot of repaired.slice(4)) {
        expect(shot.body?.length).toBeGreaterThan(0);
        expect(shot.body?.equals(shot.image)).toBe(false);
        for (const capture of [shot.image, shot.body!]) {
          const data = visualData(capture);
          expect(data.length).toBeLessThanOrEqual(1200000);
          const viewport = PNG.sync.read(Buffer.from(data, "base64"));
          expect(viewport.height).toBe(shot.height);
          expect(viewport.width).toBe(shot.width);
        }
        expect(shot.checks).toContain("Article typography");
      }
      expect(repaired.slice(0, 4).every((shot) => !shot.body)).toBe(true);
      expect(repaired[5]!.warnings?.join(" ")).toContain("Hosted links");

      const path = "/classes";
      const anchor = "class guide";
      const expected = {
        ...request,
        routes: [...request.routes, path],
        article: {
          ...article,
          linkOnly: true,
          markdown: "Read our [class guide](/posts/first).",
          incoming: [{ path, anchor, consolidate: false }],
        },
      };
      const change = (label: string) =>
        writeFile(
          join(input.directory, "classes/index.html"),
          '<main><article><h1>Classes</h1><p>Read our <a href="/posts/first">' +
            label +
            "</a>.</p></article></main>",
        );
      await change(anchor);
      const linked = await previewSite(expected);
      expect(linked).toHaveLength(8);
      for (const shot of linked) expect(shot.issues).toEqual([]);
      for (const shot of linked.slice(6))
        expect(shot.checks).toContain("Incoming link");
      for (const shot of linked.slice(4, 6))
        expect(shot.checks).toContain("Link target");
      await change("other guide");
      const absent = await previewSite(expected);
      for (const shot of absent.slice(6))
        expect(shot.issues?.join(" ")).toContain("working article link");
    },
  );
}, 120000);

test("a failed compile keeps actionable public file coordinates while excluding repository output and private data", async () => {
  await fixture(
    {
      "package.json": pkg({ build: "node compile.cjs" }),
      "package-lock.json": lock,
      "compile.cjs":
        'console.error("./app/news/[slug]/page.tsx:17:9\\nType error: Cannot find name secretValue.\\n./secret.ts:15:1\\nAPI_KEY=privateExample");process.exit(1)',
    },
    async (input) => {
      await expect(previewSite(input)).rejects.toMatchObject({
        code: "BUILD_FAILED",
        diagnostics: "app/news/[slug]/page.tsx:17:9\nUndefined identifier",
      });
    },
  );
}, 30000);
