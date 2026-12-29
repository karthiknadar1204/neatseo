import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultAutomationModel,
  defaultUtilityModel,
  type EditorialRevision,
} from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  workspaceService,
  siteService,
} from "../src";
import { connect } from "../src/connection";
import { currentReview } from "../src/article-review-state";
import { articleRuns } from "../src/article-schema";
import {
  contextSources,
  contextDocuments,
  contextFacts,
} from "../src/context-schema";
import {
  recordSupport,
  refreshSupport,
  recheckContextArticles,
  contextArticleReferences,
  invalidSupport,
  proofChanged,
} from "../src/context-dependencies";
import { selectContext, selectionCurrent } from "../src/context-selection";
import { editEvidence } from "../src/owner-context";
import { readImprovements } from "../src/improvements";
import { matches } from "../src/provider-targets";
import { tenant } from "../src/tenant";
import { projectCredential } from "./project-credential";
import { improvementData } from "./improvement-data";
const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(raw).hostname))
    throw new Error("Use local PostgreSQL for article context tests.");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const admin = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const owner = {
  id: randomUUID(),
  name: "Editor",
  email: randomUUID() + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
const route = {
  supplier: defaultAutomationModel.supplier,
  model: defaultAutomationModel.model,
};
const site = "https://reports.invalid/";
const market = { country: "US", language: "en" } as const;
const statement = "The ledger subscription costs $17 per month.";
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
});
afterEach(async () => {
  await db`delete from workspaces where owner_id=${owner.id}`;
});
afterAll(async () => {
  await db`delete from "user" where id=${owner.id}`;
  await Promise.all([api.close(), admin.close(), db.close()]);
});
async function project() {
  const service = workspaceService(api, owner);
  const workspaceId = (await service.createWorkspace("Reports")).id;
  const projectId = (await service.createProject(workspaceId, "Accounting")).id;
  const otherId = (await service.createProject(workspaceId, "Unrelated")).id;
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(api, owner);
  await siteService(api, owner, workspaceId, projectId).add({ url: site });
  await projectCredential(
    api,
    owner,
    workspaceId,
    projectId,
    route.supplier,
    randomBytes(32).toString("base64"),
  );
  const { primary } = await improvementData(api, admin, db, owner, scope);
  const docs = [];
  for (const provider of ["google-docs", "notion"] as const) {
    const sourceId = randomUUID();
    const documentId = randomUUID();
    await admin.db.insert(contextSources).values({
      ...scope,
      id: sourceId,
      ownerId: owner.id,
      provider,
      externalId: sourceId,
      accountId: sourceId,
      title: "Internal memo",
      status: "current",
      generation: 1,
      failures: 0,
      sealed: randomUUID(),
      sync: { ai: route },
    });
    await admin.db.insert(contextDocuments).values({
      ...scope,
      id: documentId,
      sourceId,
      title: "Ledger",
      url: "https://internal.invalid/private",
      hash: randomUUID(),
      importedAt: new Date(),
      passages: [
        { location: "Pricing", text: "Confidential discussion: $17." },
      ],
    });
    docs.push({ documentId, index: 0 });
  }
  const key = randomUUID(),
    id = randomUUID();
  const record = {
    ...scope,
    key,
    status: "approved" as const,
    proofs: docs,
    uses: [],
    detail: {
      publicText: statement,
      market: "United States",
      language: "en",
      route,
    },
    createdAt: new Date(),
    decidedAt: new Date(),
  };
  await admin.db.insert(contextFacts).values({ ...record, id });
  const task = {
    text: "Subscription costs for ledgers",
    market,
    at: new Date(),
  };
  const select = (request: typeof task) =>
    scoped(workspaceId, projectId, "read", (tx) =>
      selectContext(tx, scope, request, [route]),
    );
  const selection = await select(task);
  expect(selection.facts).toHaveLength(1);
  expect(selection.facts[0]!.matched).toContain("ledger");
  expect(JSON.stringify(selection)).not.toContain("Confidential");
  expect(JSON.stringify(selection)).not.toContain("internal.invalid");
  expect(
    (await select({ ...task, text: "Growing red roses" })).facts,
  ).toBeEmpty();
  expect(
    (
      await scoped(workspaceId, projectId, "read", (tx) =>
        selectContext(
          tx,
          scope,
          { ...task, market: { country: "CA", language: "en" } },
          [route],
        ),
      )
    ).facts,
  ).toBeEmpty();
  expect(
    (
      await scoped(workspaceId, projectId, "read", (tx) =>
        selectContext(
          tx,
          scope,
          { ...task, market: { country: "US", language: "es" } },
          [route],
        ),
      )
    ).facts,
  ).toBeEmpty();
  expect(
    (
      await scoped(workspaceId, projectId, "read", (tx) =>
        selectContext(tx, scope, task, [route, defaultUtilityModel]),
      )
    ).facts,
  ).toBeEmpty();
  expect(
    (
      await scoped(workspaceId, otherId, "read", (tx) =>
        selectContext(tx, scope, task, [route]),
      )
    ).facts,
  ).toBeEmpty();
  return { scope, scoped, primary, id, record, selection };
}
test("Only dependent sections are blocked. Alternative proof preserves approval and a live change creates one correction.", async () => {
  const { scope, scoped, primary, id, record, selection } = await project();
  const { workspaceId, projectId } = scope;
  const ids: string[] = [];
  for (const kind of ["first", "second", "other", "live"]) {
    const linked = kind !== "other";
    const markdown =
      "## Price\n\n" +
      (linked ? "The monthly ledger fee is $17." : "Retain your records.");
    const revision: EditorialRevision = {
      revision: 1,
      origin: "writer",
      title: kind,
      description: kind,
      markdown,
      at: new Date().toISOString(),
      faq: [],
      ownerFacts: [statement],
      report: {
        at: new Date().toISOString(),
        score: 100,
        issues: [],
        scores: {},
        fixes: [],
        claims: linked
          ? [
              {
                text: "The monthly ledger fee is $17.",
                section: "Price",
                quote: statement,
                reason: "Approved",
                verdict: "supported",
                factIds: [],
                confidence: 1,
              },
            ]
          : [],
      },
    };
    recordSupport(
      revision,
      { business: selection, instructions: "Plain text." },
      [],
    );
    expect(revision.support?.uses.length).toBe(linked ? 1 : 0);
    const idea = randomUUID();
    const article = randomUUID();
    ids.push(article);
    const status = kind === "live" ? "published" : "review";
    const context =
      kind === "live"
        ? { publication: { live: { status: "live", url: primary } } }
        : {};
    const input = {
      market,
      keyword: "ledger subscription " + kind,
      profile: { url: site },
      ownerFacts: [statement],
    };
    const editorial = {
      revisions: [revision],
      state: "approved",
      decisions: [{ revision: 1, action: "approve" }],
    };
    await db`insert into content_ideas(id,workspace_id,project_id,site,keyword,title,source,status) values(${idea},${workspaceId},${projectId},${site},${kind},${kind},'owner',${status})`;
    await db`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,evidence,plan,draft,editorial) values (${article},${workspaceId},${projectId},${idea},${owner.id},${JSON.stringify(context)}::text::jsonb,${JSON.stringify(input)}::text::jsonb,'{}','completed','verify','done','{}','{}','{}',${JSON.stringify(editorial)}::text::jsonb)`;
  }
  const recheck = () =>
    scoped(workspaceId, projectId, "write", (tx) =>
      recheckContextArticles(tx, scope),
    );
  const results = () =>
    scoped(workspaceId, projectId, "read", async (tx) => {
      const rows = await tx
        .select({
          id: articleRuns.id,
          history: articleRuns.editorial,
          review: currentReview(["unrelated"]).review,
        })
        .from(articleRuns)
        .where(matches(scope, articleRuns));
      return ids.map((id) => rows.find((r) => r.id === id)!);
    });
  const refs = await scoped(workspaceId, projectId, "read", (tx) =>
    contextArticleReferences(tx, scope),
  );
  expect(refs.get(record.key)).toHaveLength(3);
  await db`update context_facts set retired_at=now() where id=${id}`;
  const other = randomUUID();
  await admin.db.insert(contextFacts).values({
    ...record,
    id: other,
    previous: id,
    proofs: record.proofs.slice(1),
  });
  await recheck();
  const current = await results();
  expect(current.map((r) => r.review)).toEqual([
    "approved",
    "approved",
    "approved",
    "approved",
  ]);
  expect(current[0]!.history?.revisions[0]?.support?.uses[0]?.fact?.id).toBe(
    other,
  );
  await db`update context_facts set retired_at=now() where id=${other}`;
  expect(
    await scoped(workspaceId, projectId, "read", (tx) =>
      selectionCurrent(tx, scope, selection, new Date()),
    ),
  ).toBeFalse();
  expect(
    await scoped(workspaceId, projectId, "read", (tx) =>
      proofChanged(tx, scope, current[0]!.history, [], new Date()),
    ),
  ).toBeTrue();
  await recheck();
  await recheck();
  expect((await results()).map((r) => r.review)).toEqual([
    "blocked",
    "blocked",
    "approved",
    "approved",
  ]);
  const updates = (
    await scoped(workspaceId, projectId, "read", (tx) =>
      readImprovements(tx, scope, new Date()),
    )
  ).items.filter((r) => r.contextCorrection);
  expect(updates).toHaveLength(1);
  expect(updates[0]?.url).toBe(primary);
  expect(updates[0]?.contextSections).toEqual(["Price"]);
  expect(updates[0]?.evidence[0]).toContain("Price");
  expect(updates[0]?.evidence[0]).toContain(other);
  const revision = current[0]!.history!.revisions[0]!;
  const old = { ...revision, support: undefined };
  expect(invalidSupport(old, [], ["unrelated"], new Date())).toBeTrue();
  const review = editEvidence(
    { title: "Ledger", description: "Terms", body: revision.markdown },
    [],
    selection,
    null,
    "",
    other,
  );
  expect(
    review.evaluate({
      uses_0: {
        type: "choice",
        choice: "section_1",
        confidence: 1,
        probabilities: { section_1: 1 },
      },
    }),
  ).toBeNull();
  expect(review.support.uses[0]?.section).toBe("Price");
  const stale = editEvidence(
    { title: "Ledger", description: "Terms", body: revision.markdown },
    [],
    { routes: [route], facts: [] },
    review.support,
    "",
    other,
  );
  expect(stale.evaluate({})).toContain("Price");
});

test("Future publication, expiry, scoped replacement and bilingual retrieval use the project's approved evidence", async () => {
  const { scope, scoped, id, record, selection } = await project();
  const { workspaceId, projectId } = scope;
  const now = new Date();
  const later = new Date(+now + 86400000);
  const due = new Date(+later + 86400000);
  const keyword = "Subscription costs for ledgers";
  const select = (text: string, at: Date, publishAt: Date | null) =>
    scoped(workspaceId, projectId, "read", (tx) =>
      selectContext(tx, scope, { text, at, publishAt, market }, [route]),
    );
  await db`update context_facts set retired_at=now() where id=${id}`;
  await admin.db.insert(contextFacts).values({
    ...record,
    id: randomUUID(),
    detail: { ...record.detail, market: "Canada" },
  });
  const edit = editEvidence(
    { title: "Fee", description: "Rate", body: "## Price\n\n" + statement },
    [],
    selection,
    null,
    "",
    "initial",
  );
  expect(
    edit.evaluate({
      uses_0: {
        type: "choice",
        choice: "section_1",
        probabilities: { section_1: 1 },
        confidence: 1,
      },
    }),
  ).toBeNull();
  const refresh = (at: Date) =>
    scoped(workspaceId, projectId, "read", (tx) =>
      refreshSupport(tx, scope, edit.support, [], at),
    );
  expect((await refresh(now)).stale).toEqual(["Price"]);
  const replacement = randomUUID();
  await admin.db.insert(contextFacts).values({
    ...record,
    id: replacement,
    key: randomUUID(),
    detail: { ...record.detail, effectiveUntil: later.toISOString() },
  });
  const active = await refresh(now);
  expect(active.uses[0]?.fact?.id).toBe(replacement);
  expect(active.stale).toBeUndefined();
  expect((await select(keyword, now, due)).facts).toBeEmpty();
  expect((await select(keyword, now, null)).facts[0]?.id).toBe(replacement);
  expect((await refresh(later)).stale).toEqual(["Price"]);
  await admin.db.insert(contextFacts).values({
    ...record,
    id: randomUUID(),
    key: randomUUID(),
    status: "scheduled",
    detail: {
      ...record.detail,
      language: "en-US",
      publicText: "Ledger subscriptions come with support.",
      effectiveFrom: later.toISOString(),
    },
  });
  expect((await select(keyword, now, due)).facts).toBeEmpty();
  expect((await select(keyword, due, null)).facts).toHaveLength(1);
  await admin.db.insert(contextFacts).values({
    ...record,
    id: randomUUID(),
    key: randomUUID(),
    detail: {
      ...record.detail,
      language: "es-US",
      publicText: "El precio de los libros incluye impuestos.",
    },
  });
  const localized = await scoped(workspaceId, projectId, "read", (tx) =>
    selectContext(
      tx,
      scope,
      {
        text: "Precios del libro",
        at: due,
        market: { country: "US", language: "es" },
      },
      [route],
    ),
  );
  expect(localized.facts[0]?.matched.length).toBe(2);
});
