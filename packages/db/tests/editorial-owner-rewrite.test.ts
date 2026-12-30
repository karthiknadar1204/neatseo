import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { updatePages } from "../src/owner-pages";
import { articleRepository } from "./article-fixture";
import { applyOwnerRewrite, ownerRewriteTask } from "../src/owner-rewrite";

const original = {
  title: "Escoger una clase",
  description: "Cómo adaptar tus estudios a tu horario.",
  body: [
    "Empieza hoy. Selecciona un turno.",
    "## Horarios",
    "Compara tu horario con el [calendario](https://example.org/fechas).",
    "Conviene comparar las fechas. Selecciona un turno.",
  ].join("\n\n"),
};

test("a rewrite reserves its shared collection until the request finishes", () => {
  const site = "https://studio.example.org/";
  const owner = randomUUID();
  const setup = articleRepository(owner, site, 9, "/notes/{slug}", true);
  const repo = setup.repository;
  const articles = setup.repositoryReview.inspection!.implementation!.articles;
  const path = "content/notes.json";
  articles.kind = "structured";
  articles.store = {
    format: "json",
    path,
    collection: ["notes"],
    slugKey: "slug",
    titleKey: "title",
    fields: ["title", "slug", "body"],
    order: "start",
    matched: 2,
  };
  const page = { url: site + "notes/one", path };
  const rewrite = {
    id: randomUUID(),
    head: repo.sha,
    sha: repo.sha,
    feedback: "Use shorter headings.",
    started: new Date().toISOString(),
  };
  const first = { ...page, rewrite };
  const busy = updatePages(setup, site, owner, repo, {
    before: null,
    page: first,
  });
  const second = {
    ...first,
    url: site + "notes/two",
    rewrite: { ...rewrite, id: randomUUID() },
  };
  expect(() =>
    updatePages(busy, site, owner, repo, { before: null, page: second }),
  ).toThrow("CONTENT_CHANGED");
  const ready = updatePages(busy, site, owner, repo, { before: first, page });
  expect(
    updatePages(ready, site, owner, repo, { before: null, page: second })
      .ownerPages?.pages,
  ).toEqual([page, second]);
});

test("a live rewrite applies separate edits to the latest Markdown without regenerating untouched sections", () => {
  const feedback = "Acorta el inicio y elimina la última línea.";
  const task = ownerRewriteTask(original, feedback, undefined);
  expect(task).toMatchObject({
    kind: "generate",
    search: false,
    format: "json",
    state: { original, feedback, ownerFacts: [], houseRules: "" },
  });
  const result = applyOwnerRewrite(
    original,
    JSON.stringify({
      changes: [
        {
          find: "Conviene comparar las fechas. Selecciona un turno.",
          replace: "",
        },
        { find: "Empieza hoy.", replace: "Primero, revisa tu agenda." },
      ],
    }),
  );
  expect(result).toEqual({
    ...original,
    body: "Primero, revisa tu agenda. Selecciona un turno.\n\n## Horarios\n\nCompara tu horario con el [calendario](https://example.org/fechas).",
  });
  expect(
    applyOwnerRewrite(
      original,
      JSON.stringify({ changes: [], title: "Horario de clases" }),
    ),
  ).toEqual({ ...original, title: "Horario de clases" });
});

test("unsafe, ambiguous, incomplete and stale patches fail together without modifying the source", () => {
  const edit = { find: "Empieza hoy.", replace: "Nueva introducción." };
  const patch = (changes: unknown[]) => JSON.stringify({ changes });
  for (const output of [
    '{"changes":[',
    JSON.stringify({ changes: [edit], path: "another.md" }),
    patch([edit, { find: "missing", replace: "text" }]),
    patch([{ find: "Selecciona un turno.", replace: "" }]),
    patch([edit, { find: "hoy.", replace: "" }]),
    patch([edit, { find: "Nueva introducción.", replace: "New text" }]),
    patch([{ ...edit, replace: "[nueva](https://example.org/nueva)" }]),
    patch([{ ...edit, replace: "https://example.org/nueva" }]),
    patch([{ ...edit, replace: "<script>alert(1)</script>" }]),
    patch([{ ...edit, replace: "Aquí {content}." }]),
    patch([{ ...edit, replace: "# Otro título" }]),
    JSON.stringify({ changes: [], description: "title\n---" }),
  ])
    expect(() => applyOwnerRewrite(original, output)).toThrow(
      "REWRITE_INVALID",
    );
  expect(() => applyOwnerRewrite(original, patch([]))).toThrow(
    "REWRITE_UNCHANGED",
  );
});

test("60Q · only verified page edits retain the previous and actually merged GitHub sources", () => {
  const site = "https://studio.example.org/";
  const owner = randomUUID();
  const setup = articleRepository(owner, site, 9, "/notes/{slug}", true);
  const repo = setup.repository;
  const page = {
    url: site + "notes/start",
    path: "notes/start.md",
    title: "Before",
  };
  const first = {
    ...page,
    change: {
      id: randomUUID(),
      action: "edit" as const,
      baseSha: repo.sha,
      headSha: "b".repeat(40),
      number: 13,
      prior: null,
      started: new Date().toISOString(),
    },
  };
  const busy = updatePages(setup, site, owner, repo, {
    before: null,
    page: first,
  });
  expect(busy.ownerPages?.pages[0]?.revisions).toBeUndefined();
  const verifiedHead = "c".repeat(40);
  const verified = {
    ...page,
    title: "After",
    verification: {
      action: "edit" as const,
      status: "verified" as const,
      checkedAt: new Date().toISOString(),
      reason: "Verified",
    },
  };
  const done = updatePages(busy, site, owner, repo, {
    before: first,
    page: verified,
    ownerHash: randomUUID(),
    verifiedHead,
  });
  const current = done.ownerPages!.pages[0]!;
  expect(current.revisions).toMatchObject([
    { origin: "before-edit", head: repo.sha },
    { origin: "edit", head: verifiedHead, id: first.change.id },
  ]);
  expect(
    updatePages(done, site, owner, repo, { before: current, page: first })
      .ownerPages?.pages[0]?.revisions,
  ).toEqual(current.revisions);
  expect(() =>
    updatePages(done, site, owner, repo, {
      before: first,
      page: verified,
      ownerHash: randomUUID(),
      verifiedHead,
    }),
  ).toThrow("CONTENT_CHANGED");
});
