import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  resourceId,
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
import { required } from "../src/tenant";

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
const key = randomBytes(32).toString("base64");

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
  const notion = await sync(actor, "notion", 2);
  const docs = await sync(actor, "google-docs", 3);
  console.log(JSON.stringify({ notion, docs }));
} finally {
  await Promise.all([db.close(), admin.close()]);
}
