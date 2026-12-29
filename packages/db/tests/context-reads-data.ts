import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  resourceId,
  type ContextClaim,
  type ContextProvider,
  type CurrentUser,
} from "@repo/contracts";
import {
  businessContext,
  claimContext,
  dueContext,
  finishContext,
  openDatabase,
} from "../src";
import { connect } from "../src/connection";
import {
  contextPassageId,
  contextRules,
  discussionInputs,
  validatedClaims,
} from "../src/context-analysis-claims";
import { contextRoute, publicContextFacts } from "../src/context-public";
import { contextSources } from "../src/context-schema";
import { readSources } from "../src/context-store";
import { required, tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  assert(["localhost", "127.0.0.1"].includes(new URL(url).hostname));
}
const scope = {
  workspaceId: resourceId.parse(process.argv[2]),
  projectId: resourceId.parse(process.argv[3]),
};
const db = openDatabase(config);
const admin = connect(DATABASE_URL_UNPOOLED, 1);
const key = await Bun.stdin.text();
assert.equal(Buffer.from(key, "base64").length, 32);

async function discussion(user: CurrentUser) {
  const context = businessContext(db, user, scope, key);
  const externalId = randomUUID();
  const accountId = randomUUID();
  const url = "https://docs.google.com/document/d/" + externalId;
  const comment = "Does the course include mentoring?";
  const reply = "Every course includes weekly mentoring.";
  const thread = externalId + "/" + randomUUID();
  const passages = [comment, reply].map((text, index) => ({
    kind: "feedback" as const,
    stage: "discussion" as const,
    discussionId: thread,
    messageId: randomUUID(),
    location: thread + "/" + index,
    reply: index === 1,
    text,
    url,
  }));
  const document = {
    status: "ok" as const,
    account: user.email,
    accountId,
    externalId,
    url,
    title: "Mentoring",
    author: user.name,
    modifiedAt: new Date().toISOString(),
    cursor: randomUUID(),
    passages,
  };
  await context.connect(
    "google-docs",
    { userId: user.id, accountId, drive: true, comments: true },
    [document],
  );
  const data = await context.get();
  const source = required(
    data.sources.find((s) => s.provider === "google-docs"),
  );
  const route = required(data.route);
  assert.equal(data.facts.filter((f) => f.kind === "feedback").length, 2);
  assert(!data.facts.some((f) => f.detail?.discussion));
  await context.processing(source.id, route, true);
  const job = required((await dueContext(db, source.id))[0]);
  const lease = required(await claimContext(db, job, key));
  await finishContext(db, lease, document);
  await tenant(db, user).scoped(
    scope.workspaceId,
    scope.projectId,
    "write",
    async (tx) => {
      const row = required(
        (await readSources(tx, scope)).find((s) => s.id === source.id),
      );
      const { passage } = required(discussionInputs(row, passages)[0]);
      const id = contextPassageId(route, passage);
      const claim: ContextClaim = {
        quote: reply,
        subject: "course",
        property: "support",
        value: "weekly mentoring",
        valueMode: "multiple",
        product: null,
        plan: null,
        audience: null,
        market: null,
        units: null,
        period: null,
        language: "en",
        effectiveFrom: null,
        effectiveUntil: null,
        stage: null,
        uncertain: false,
        negated: false,
        replaces: false,
      };
      const results = required(
        validatedClaims(new Map([[id, passage]]), {
          passages: [{ id, claims: [claim] }],
        }),
      );
      await tx
        .update(contextSources)
        .set({
          sync: {
            ...row.sync,
            analysis: {
              status: "complete",
              rules: contextRules,
              model: route.model,
              pending: 0,
              receipts: [],
              results,
            },
          },
        })
        .where(eq(contextSources.id, row.id));
    },
  );
  const { facts } = await context.get();
  const suggestion = required(facts.find((f) => f.detail?.discussion));
  assert.equal(suggestion.status, "suggested");
  return { comment, reply, url, suggestion: suggestion.id };
}

async function publicStatements(user: CurrentUser) {
  return tenant(db, user).scoped(
    scope.workspaceId,
    scope.projectId,
    "read",
    async (tx) => {
      const route = required(await contextRoute(tx, scope));
      const facts = await publicContextFacts(tx, scope, new Date(), route);
      return facts.map((f) => f.text);
    },
  );
}

async function sync(
  user: CurrentUser,
  provider: ContextProvider,
  hoursAgo: number,
) {
  const context = businessContext(db, user, scope, key);
  const drive = provider === "google-docs";
  const externalId = randomUUID().replaceAll("-", "");
  const accountId = randomUUID();
  const fullRead = new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const document = {
    status: "ok" as const,
    account: user.email,
    accountId,
    externalId,
    title: drive ? "Course fees" : "Course schedule",
    url:
      (drive
        ? "https://docs.google.com/document/d/"
        : "https://www.notion.so/") + externalId,
    modifiedAt: fullRead,
    author: user.name,
    cursor: drive ? randomUUID() : null,
    passages: [
      {
        location: "Overview",
        text: drive ? "Classes cost £30." : "Classes start in May.",
      },
    ],
    notion: drive
      ? undefined
      : {
          descendants: false,
          pages: {
            [externalId]: { version: randomUUID(), blocks: [randomUUID()] },
          },
        },
  };
  await context.connect(provider, { userId: user.id, accountId, drive }, [
    document,
  ]);
  const source = (await context.get()).sources.find(
    (s) => s.provider === provider,
  );
  assert(source && source.lastRead === "full");
  await admin`update context_sources set sync=jsonb_set(sync,'{reconciledAt}',to_jsonb(${fullRead}::text)) where id=${source.id}`;
  await context.control(source.id, "sync");
  const [job] = await dueContext(db, source.id);
  assert(job);
  const lease = await claimContext(db, job, key);
  assert(lease?.previous);
  if (drive) {
    await finishContext(db, lease, {
      status: "unchanged",
      accountId,
      externalId,
      modifiedAt: fullRead,
      cursor: randomUUID(),
    });
    const versions =
      await admin`select id from context_documents where source_id=${source.id}`;
    assert.equal(versions.length, 1);
  } else {
    await finishContext(db, lease, {
      ...document,
      incremental: true,
      passages: [
        ...document.passages,
        {
          kind: "feedback",
          location: "Discussion",
          text: "Please confirm the dates.",
        },
      ],
    });
  }
  return fullRead;
}

try {
  const [user] =
    await admin`select id,name,email from "user" where id=${required(process.argv[4])}`;
  const actor = required(user) as CurrentUser;
  if (process.argv[5] === "discussion") {
    console.log(JSON.stringify(await discussion(actor)));
  } else if (process.argv[5] === "public") {
    console.log(JSON.stringify(await publicStatements(actor)));
  } else {
    const notion = await sync(actor, "notion", 2);
    const docs = await sync(actor, "google-docs", 3);
    console.log(JSON.stringify({ notion, docs }));
  }
} finally {
  await Promise.all([db.close(), admin.close()]);
}
